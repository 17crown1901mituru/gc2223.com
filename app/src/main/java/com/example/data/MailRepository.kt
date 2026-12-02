package com.example.data

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

data class MailInbox(
    val address: String,
    val displayName: String,
    val unreadCount: Int = 0,
    val isPinned: Boolean = false
)

data class MailMessage(
    val id: String,
    val mailbox: String,
    val from: String,
    val fromName: String = "",
    val to: String,
    val subject: String,
    val body: String,
    val receivedAt: String,
    val direction: String = "INBOUND",
    val replied: Boolean = false,
    val customerPhone: String = "",
    val workLocation: String = ""
)

object InboxAddressValidator {
    private val EMAIL_REGEX = Regex("^[A-Za-z0-9.!#\$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}$")

    fun normalize(raw: String): String = raw.trim().lowercase()

    fun isValidEmail(raw: String): Boolean = EMAIL_REGEX.matches(raw.trim())

    fun addInboxWithoutDuplicates(
        existing: List<MailInbox>,
        rawAddress: String,
        displayName: String = ""
    ): Result<List<MailInbox>> {
        val trimmed = rawAddress.trim()
        if (!isValidEmail(trimmed)) {
            return Result.failure(IllegalArgumentException("有効なメールアドレスを入力してください（例: shop@gc2223.com）"))
        }
        val normalizedNew = normalize(trimmed)
        if (existing.any { normalize(it.address) == normalizedNew }) {
            return Result.failure(IllegalArgumentException("すでに受信箱に追加済みです: $trimmed"))
        }
        val label = displayName.trim().ifBlank { trimmed.substringBefore("@") }
        return Result.success(
            existing + MailInbox(address = trimmed, displayName = label, unreadCount = 0, isPinned = false)
        )
    }

    fun removeInbox(existing: List<MailInbox>, targetAddress: String): List<MailInbox> {
        val normalizedTarget = normalize(targetAddress)
        return existing.filterNot { normalize(it.address) == normalizedTarget }
    }
}

class MailRepository(
    context: Context,
    private val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .build()
) {
    private val appContext = context.applicationContext
    private val prefs = appContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    private val jsonMedia = "application/json; charset=utf-8".toMediaType()

    private val _inboxes = MutableStateFlow(loadInboxesFromPrefs())
    val inboxes: StateFlow<List<MailInbox>> = _inboxes.asStateFlow()

    private val _selectedMailbox = MutableStateFlow(
        _inboxes.value.firstOrNull()?.address ?: DEFAULT_MITSURU_INBOX
    )
    val selectedMailbox: StateFlow<String> = _selectedMailbox.asStateFlow()

    private val _messages = MutableStateFlow<List<MailMessage>>(loadCachedMessages(_selectedMailbox.value))
    val messages: StateFlow<List<MailMessage>> = _messages.asStateFlow()

    companion object {
        private const val PREFS_NAME = "antigravity_manual_mail_store"
        private const val KEY_INBOXES = "manual_inboxes_json"
        const val DEFAULT_MITSURU_INBOX = "MITSURU-DENKI@gc2223.com"
        const val DEFAULT_DEV_INBOX = "dev@gc2223.com"
    }

    fun ensureAccountInboxPresent(accountEmail: String) {
        val clean = accountEmail.trim()
        if (!InboxAddressValidator.isValidEmail(clean)) return
        val current = _inboxes.value
        if (current.none { InboxAddressValidator.normalize(it.address) == InboxAddressValidator.normalize(clean) }) {
            val updated = current + MailInbox(
                address = clean,
                displayName = "承認アカウント",
                unreadCount = 0,
                isPinned = false
            )
            saveInboxesToPrefs(updated)
            _inboxes.value = updated
        }
    }

    fun selectMailbox(address: String) {
        _selectedMailbox.value = address
        _messages.value = loadCachedMessages(address)
    }

    fun addManualInbox(address: String, displayName: String = ""): Result<MailInbox> {
        val result = InboxAddressValidator.addInboxWithoutDuplicates(_inboxes.value, address, displayName)
        return result.map { updated ->
            saveInboxesToPrefs(updated)
            _inboxes.value = updated
            val added = updated.last()
            selectMailbox(added.address)
            added
        }
    }

    fun removeManualInbox(address: String) {
        val updated = InboxAddressValidator.removeInbox(_inboxes.value, address)
            .ifEmpty { defaultInboxes() }
        saveInboxesToPrefs(updated)
        _inboxes.value = updated
        if (InboxAddressValidator.normalize(_selectedMailbox.value) == InboxAddressValidator.normalize(address)) {
            selectMailbox(updated.first().address)
        }
    }

    suspend fun syncSelectedMailbox(
        gatewayUrl: String,
        accountToken: String = "",
        idToken: String = "",
        virtualAlias: String = ""
    ): Result<List<MailMessage>> = withContext(Dispatchers.IO) {
        val mailbox = _selectedMailbox.value
        val base = gatewayUrl.trim().trimEnd('/').ifBlank { "https://gc2223.com" }
        val encodedMailbox = URLEncoder.encode(mailbox, "UTF-8")
        runCatching {
            val reqBuilder = Request.Builder()
                .url("$base/v1/mail/messages?mailbox=$encodedMailbox")
                .get()
            applyAuthHeaders(reqBuilder, accountToken, idToken, virtualAlias)
            client.newCall(reqBuilder.build()).execute().use { resp ->
                val raw = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    throw IllegalStateException("受信箱同期 HTTP ${resp.code}: ${raw.take(200)}")
                }
                val arr = JSONObject(raw).optJSONArray("messages") ?: JSONArray()
                val parsed = (0 until arr.length()).mapNotNull { i ->
                    val o = arr.optJSONObject(i) ?: return@mapNotNull null
                    MailMessage(
                        id = o.optString("id"),
                        mailbox = o.optString("mailbox", mailbox),
                        from = o.optString("from"),
                        fromName = o.optString("fromName"),
                        to = o.optString("to", mailbox),
                        subject = o.optString("subject", "(件名なし)"),
                        body = o.optString("body"),
                        receivedAt = o.optString("receivedAt"),
                        direction = o.optString("direction", "INBOUND"),
                        replied = o.optBoolean("replied", false),
                        customerPhone = o.optString("customerPhone"),
                        workLocation = o.optString("workLocation")
                    )
                }
                cacheMessages(mailbox, parsed)
                if (InboxAddressValidator.normalize(_selectedMailbox.value) == InboxAddressValidator.normalize(mailbox)) {
                    _messages.value = parsed
                }
                val unread = parsed.count { it.direction == "INBOUND" && !it.replied }
                val updatedInboxes = _inboxes.value.map { box ->
                    if (InboxAddressValidator.normalize(box.address) == InboxAddressValidator.normalize(mailbox)) {
                        box.copy(unreadCount = unread)
                    } else box
                }
                saveInboxesToPrefs(updatedInboxes)
                _inboxes.value = updatedInboxes
                parsed
            }
        }
    }

    suspend fun sendManualMail(
        gatewayUrl: String,
        from: String,
        to: String,
        subject: String,
        body: String,
        replyToId: String? = null,
        accountToken: String = "",
        idToken: String = "",
        virtualAlias: String = ""
    ): Result<String> = withContext(Dispatchers.IO) {
        val base = gatewayUrl.trim().trimEnd('/').ifBlank { "https://gc2223.com" }
        runCatching {
            val payload = JSONObject().apply {
                put("from", from.trim())
                put("to", to.trim())
                put("subject", subject.trim())
                put("body", body)
                if (!replyToId.isNullOrBlank()) put("replyToId", replyToId)
            }.toString()

            val reqBuilder = Request.Builder()
                .url("$base/v1/mail/send")
                .post(payload.toRequestBody(jsonMedia))
            applyAuthHeaders(reqBuilder, accountToken, idToken, virtualAlias)

            client.newCall(reqBuilder.build()).execute().use { resp ->
                val raw = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    throw IllegalStateException("メール送信 HTTP ${resp.code}: ${raw.take(200)}")
                }
                val json = runCatching { JSONObject(raw) }.getOrNull()
                val transport = json?.optString("transport", "worker").orEmpty()
                val sentObj = json?.optJSONObject("message")
                if (sentObj != null) {
                    val sentMsg = MailMessage(
                        id = sentObj.optString("id"),
                        mailbox = from.trim(),
                        from = from.trim(),
                        to = to.trim(),
                        subject = subject.trim(),
                        body = body,
                        receivedAt = sentObj.optString("receivedAt"),
                        direction = "OUTBOUND",
                        replied = true
                    )
                    val updated = listOf(sentMsg) + _messages.value.map { msg ->
                        if (!replyToId.isNullOrBlank() && msg.id == replyToId) msg.copy(replied = true) else msg
                    }
                    cacheMessages(from.trim(), updated)
                    if (InboxAddressValidator.normalize(_selectedMailbox.value) == InboxAddressValidator.normalize(from)) {
                        _messages.value = updated
                    }
                }
                "送信完了 ($to • 経路: $transport)"
            }
        }
    }

    private fun applyAuthHeaders(
        builder: Request.Builder,
        accountToken: String,
        idToken: String,
        virtualAlias: String
    ) {
        if (accountToken.isNotBlank()) builder.header("X-Account-Token", accountToken.trim())
        if (idToken.isNotBlank()) builder.header("X-Google-Id-Token", idToken.trim())
        if (virtualAlias.isNotBlank()) builder.header("X-Virtual-Alias", virtualAlias.trim())
    }

    private fun defaultInboxes(): List<MailInbox> = listOf(
        MailInbox(DEFAULT_MITSURU_INBOX, "満電気工事 見積", isPinned = true),
        MailInbox(DEFAULT_DEV_INBOX, "開発者登録・承認", isPinned = true)
    )

    private fun loadInboxesFromPrefs(): List<MailInbox> {
        val raw = prefs.getString(KEY_INBOXES, "").orEmpty()
        if (raw.isBlank()) return defaultInboxes()
        return runCatching {
            val arr = JSONArray(raw)
            (0 until arr.length()).mapNotNull { idx ->
                val o = arr.optJSONObject(idx) ?: return@mapNotNull null
                val addr = o.optString("address").trim()
                if (addr.isBlank()) null else MailInbox(
                    address = addr,
                    displayName = o.optString("displayName", addr.substringBefore("@")),
                    unreadCount = o.optInt("unreadCount", 0),
                    isPinned = o.optBoolean("isPinned", false)
                )
            }.ifEmpty { defaultInboxes() }
        }.getOrElse { defaultInboxes() }
    }

    private fun saveInboxesToPrefs(list: List<MailInbox>) {
        val arr = JSONArray()
        list.forEach { box ->
            arr.put(JSONObject().apply {
                put("address", box.address)
                put("displayName", box.displayName)
                put("unreadCount", box.unreadCount)
                put("isPinned", box.isPinned)
            })
        }
        prefs.edit().putString(KEY_INBOXES, arr.toString()).apply()
    }

    private fun cacheMessages(mailbox: String, list: List<MailMessage>) {
        val arr = JSONArray()
        list.take(100).forEach { m ->
            arr.put(JSONObject().apply {
                put("id", m.id)
                put("mailbox", m.mailbox)
                put("from", m.from)
                put("fromName", m.fromName)
                put("to", m.to)
                put("subject", m.subject)
                put("body", m.body)
                put("receivedAt", m.receivedAt)
                put("direction", m.direction)
                put("replied", m.replied)
                put("customerPhone", m.customerPhone)
                put("workLocation", m.workLocation)
            })
        }
        prefs.edit().putString("msgs_${InboxAddressValidator.normalize(mailbox)}", arr.toString()).apply()
    }

    private fun loadCachedMessages(mailbox: String): List<MailMessage> {
        val raw = prefs.getString("msgs_${InboxAddressValidator.normalize(mailbox)}", "").orEmpty()
        if (raw.isBlank()) return emptyList()
        return runCatching {
            val arr = JSONArray(raw)
            (0 until arr.length()).mapNotNull { i ->
                val o = arr.optJSONObject(i) ?: return@mapNotNull null
                MailMessage(
                    id = o.optString("id"),
                    mailbox = o.optString("mailbox", mailbox),
                    from = o.optString("from"),
                    fromName = o.optString("fromName"),
                    to = o.optString("to", mailbox),
                    subject = o.optString("subject"),
                    body = o.optString("body"),
                    receivedAt = o.optString("receivedAt"),
                    direction = o.optString("direction", "INBOUND"),
                    replied = o.optBoolean("replied", false),
                    customerPhone = o.optString("customerPhone"),
                    workLocation = o.optString("workLocation")
                )
            }
        }.getOrElse { emptyList() }
    }
}
