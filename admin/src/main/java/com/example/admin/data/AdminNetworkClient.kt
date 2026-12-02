package com.example.admin.data

import com.example.admin.model.AdminDefaults
import com.example.admin.model.AdminMailboxMessage
import com.example.admin.model.AdminMailboxSummary
import com.example.admin.model.AdminOverview
import com.example.admin.model.RegistrationRecord
import com.example.admin.model.TunnelInfo
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.net.URI
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

class AdminNetworkClient(
    private val httpClient: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .build()
) {

    fun normalizeAndValidateBaseUrl(rawUrl: String): String {
        val trimmed = rawUrl.trim().trimEnd('/')
        require(trimmed.isNotEmpty()) { "エンドポイント URL が空です" }
        val uri = URI(trimmed)
        val scheme = uri.scheme?.lowercase().orEmpty()
        val host = uri.host?.lowercase().orEmpty()
        val isLocalTest = host == "127.0.0.1" || host == "localhost"
        require(scheme == "https" || (scheme == "http" && isLocalTest)) {
            "HTTPS エンドポイントのみ許可されています ($trimmed)"
        }
        return trimmed
    }

    suspend fun fetchOverview(
        baseUrl: String,
        adminBearerToken: String
    ): Result<AdminOverview> = withContext(Dispatchers.IO) {
        runCatching {
            val base = normalizeAndValidateBaseUrl(baseUrl)
            val token = adminBearerToken.trim()
            require(token.isNotEmpty()) { "運用設定タブで Worker ADMIN_API_KEY / Bearer Token を設定してください" }

            val req = Request.Builder()
                .url("$base/v1/admin/overview")
                .header("Authorization", "Bearer $token")
                .get()
                .build()

            httpClient.newCall(req).execute().use { resp ->
                val raw = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    val errDetail = runCatching { JSONObject(raw).optString("error") }.getOrDefault("")
                    throw IllegalStateException("Admin API HTTP ${resp.code}: ${errDetail.ifBlank { raw.take(180) }}")
                }
                parseOverviewJson(JSONObject(raw))
            }
        }
    }

    suspend fun decideRegistration(
        baseUrl: String,
        adminBearerToken: String,
        candidateAccount: String,
        action: String
    ): Result<RegistrationRecord> = withContext(Dispatchers.IO) {
        runCatching {
            val base = normalizeAndValidateBaseUrl(baseUrl)
            val token = adminBearerToken.trim()
            require(token.isNotEmpty()) { "Admin Bearer Token が未設定です" }
            val bodyJson = JSONObject().apply {
                put("account", candidateAccount.trim())
                put("action", action.trim().lowercase())
            }.toString()

            val req = Request.Builder()
                .url("$base/v1/admin/registrations/decide")
                .header("Authorization", "Bearer $token")
                .post(bodyJson.toRequestBody(JSON_MEDIA))
                .build()

            httpClient.newCall(req).execute().use { resp ->
                val raw = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    val msg = runCatching { JSONObject(raw).optString("error") }.getOrDefault(raw.take(160))
                    throw IllegalStateException("承認更新失敗 HTTP ${resp.code}: $msg")
                }
                val regObj = JSONObject(raw).getJSONObject("registration")
                parseRegistrationRecord(regObj)
            }
        }
    }

    suspend fun fetchInboxes(
        baseUrl: String,
        adminBearerToken: String
    ): Result<List<AdminMailboxSummary>> = withContext(Dispatchers.IO) {
        runCatching {
            val base = normalizeAndValidateBaseUrl(baseUrl)
            val token = adminBearerToken.trim()
            require(token.isNotEmpty()) { "Admin Bearer Token が未設定です" }
            val req = Request.Builder()
                .url("$base/v1/mail/inboxes")
                .header("Authorization", "Bearer $token")
                .get()
                .build()
            httpClient.newCall(req).execute().use { resp ->
                val raw = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    throw IllegalStateException("受信箱一覧取得失敗 HTTP ${resp.code}")
                }
                val arr = JSONObject(raw).optJSONArray("inboxes") ?: return@use emptyList()
                buildList {
                    for (i in 0 until arr.length()) {
                        val obj = arr.getJSONObject(i)
                        add(
                            AdminMailboxSummary(
                                address = obj.optString("address"),
                                count = obj.optInt("count", 0),
                                unreadCount = obj.optInt("unreadCount", 0)
                            )
                        )
                    }
                }
            }
        }
    }

    suspend fun registerManualInbox(
        baseUrl: String,
        adminBearerToken: String,
        address: String
    ): Result<String> = withContext(Dispatchers.IO) {
        runCatching {
            val base = normalizeAndValidateBaseUrl(baseUrl)
            val token = adminBearerToken.trim()
            val clean = address.trim()
            require(token.isNotEmpty()) { "Admin Bearer Token が未設定です" }
            val payload = JSONObject().put("address", clean).toString()
            val req = Request.Builder()
                .url("$base/v1/mail/inboxes")
                .header("Authorization", "Bearer $token")
                .post(payload.toRequestBody(JSON_MEDIA))
                .build()
            httpClient.newCall(req).execute().use { resp ->
                val raw = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    val err = runCatching { JSONObject(raw).optString("error") }.getOrDefault(raw)
                    throw IllegalStateException("受信箱追加エラー HTTP ${resp.code}: $err")
                }
                JSONObject(raw).optString("address", clean)
            }
        }
    }

    suspend fun fetchMailboxMessages(
        baseUrl: String,
        adminBearerToken: String,
        mailbox: String
    ): Result<List<AdminMailboxMessage>> = withContext(Dispatchers.IO) {
        runCatching {
            val base = normalizeAndValidateBaseUrl(baseUrl)
            val token = adminBearerToken.trim()
            require(token.isNotEmpty()) { "Admin Bearer Token が未設定です" }
            val encodedBox = URLEncoder.encode(mailbox.trim(), "UTF-8")
            val req = Request.Builder()
                .url("$base/v1/mail/messages?mailbox=$encodedBox")
                .header("Authorization", "Bearer $token")
                .get()
                .build()
            httpClient.newCall(req).execute().use { resp ->
                val raw = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    throw IllegalStateException("メール取得失敗 HTTP ${resp.code}")
                }
                val arr = JSONObject(raw).optJSONArray("messages") ?: return@use emptyList()
                buildList {
                    for (i in 0 until arr.length()) {
                        val obj = arr.getJSONObject(i)
                        add(
                            AdminMailboxMessage(
                                id = obj.optString("id"),
                                mailbox = obj.optString("mailbox", mailbox),
                                from = obj.optString("from"),
                                fromName = obj.optString("fromName"),
                                to = obj.optString("to"),
                                subject = obj.optString("subject"),
                                body = obj.optString("body"),
                                receivedAt = obj.optString("receivedAt"),
                                direction = obj.optString("direction", "INBOUND"),
                                replied = obj.optBoolean("replied", false)
                            )
                        )
                    }
                }
            }
        }
    }

    suspend fun sendManualMail(
        baseUrl: String,
        adminBearerToken: String,
        from: String,
        to: String,
        subject: String,
        body: String,
        replyToId: String = ""
    ): Result<String> = withContext(Dispatchers.IO) {
        runCatching {
            val base = normalizeAndValidateBaseUrl(baseUrl)
            val token = adminBearerToken.trim()
            require(token.isNotEmpty()) { "Admin Bearer Token が未設定です" }
            val json = JSONObject().apply {
                put("from", from.trim())
                put("to", to.trim())
                put("subject", subject.trim())
                put("body", body.trim())
                if (replyToId.isNotBlank()) put("replyToId", replyToId.trim())
            }.toString()
            val req = Request.Builder()
                .url("$base/v1/mail/send")
                .header("Authorization", "Bearer $token")
                .post(json.toRequestBody(JSON_MEDIA))
                .build()
            httpClient.newCall(req).execute().use { resp ->
                val raw = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    val err = runCatching { JSONObject(raw).optString("error") }.getOrDefault(raw)
                    throw IllegalStateException("送信エラー HTTP ${resp.code}: $err")
                }
                JSONObject(raw).optString("transport", "mailbox-store")
            }
        }
    }

    suspend fun fetchCloudflareTunnelsLive(
        accountId: String,
        cloudflareApiToken: String,
        cloudflareApiBaseUrl: String = "https://api.cloudflare.com"
    ): Result<List<TunnelInfo>> = withContext(Dispatchers.IO) {
        runCatching {
            val base = normalizeAndValidateBaseUrl(cloudflareApiBaseUrl)
            val cleanAccount = accountId.trim()
            val token = cloudflareApiToken.trim()
            require(cleanAccount.matches(Regex("^[a-fA-F0-9]{16,64}$"))) {
                "Cloudflare Account ID 形式が不正です"
            }
            require(token.isNotEmpty()) { "Cloudflare API Token が未設定です" }

            val req = Request.Builder()
                .url("$base/client/v4/accounts/$cleanAccount/cfd_tunnel?is_deleted=false")
                .header("Authorization", "Bearer $token")
                .get()
                .build()

            httpClient.newCall(req).execute().use { resp ->
                val raw = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    throw IllegalStateException("Cloudflare API HTTP ${resp.code}")
                }
                val root = JSONObject(raw)
                val resultArr = root.optJSONArray("result") ?: return@use AdminDefaults.KNOWN_PUBLIC_TUNNELS
                val liveById = mutableMapOf<String, JSONObject>()
                for (i in 0 until resultArr.length()) {
                    val item = resultArr.getJSONObject(i)
                    liveById[item.optString("id")] = item
                }
                val merged = AdminDefaults.KNOWN_PUBLIC_TUNNELS.map { known ->
                    val live = liveById.remove(known.tunnelId)
                    if (live != null) {
                        val conns = live.optJSONArray("connections")?.length() ?: 0
                        known.copy(
                            status = live.optString("status", known.status).uppercase(),
                            activeConnections = conns,
                            remoteName = live.optString("name", "")
                        )
                    } else known
                }.toMutableList()
                liveById.values.forEach { extra ->
                    merged.add(
                        TunnelInfo(
                            tunnelId = extra.optString("id"),
                            label = extra.optString("name", "Cloudflare Tunnel"),
                            hostnameHint = extra.optString("tun_type", "cfd_tunnel"),
                            status = extra.optString("status", "UNKNOWN").uppercase(),
                            activeConnections = extra.optJSONArray("connections")?.length() ?: 0,
                            remoteName = extra.optString("name", "")
                        )
                    )
                }
                merged
            }
        }
    }

    private fun parseOverviewJson(json: JSONObject): AdminOverview {
        val edge = json.optJSONObject("edge") ?: JSONObject()
        val bindings = json.optJSONObject("bindings") ?: JSONObject()
        val mailArr = json.optJSONArray("mailboxes")
        val mailboxes = buildList {
            if (mailArr != null) {
                for (i in 0 until mailArr.length()) {
                    val o = mailArr.getJSONObject(i)
                    add(
                        AdminMailboxSummary(
                            address = o.optString("address"),
                            count = o.optInt("count", 0),
                            unreadCount = o.optInt("unreadCount", 0)
                        )
                    )
                }
            }
        }
        val regArr = json.optJSONArray("registrations")
        val registrations = buildList {
            if (regArr != null) {
                for (i in 0 until regArr.length()) {
                    add(parseRegistrationRecord(regArr.getJSONObject(i)))
                }
            }
        }
        val tunArr = json.optJSONArray("tunnels")
        val tunnels = if (tunArr != null && tunArr.length() > 0) {
            buildList {
                for (i in 0 until tunArr.length()) {
                    val o = tunArr.getJSONObject(i)
                    add(
                        TunnelInfo(
                            tunnelId = o.optString("tunnelId"),
                            label = o.optString("label"),
                            hostnameHint = o.optString("hostnameHint"),
                            status = o.optString("status", "CONFIGURED"),
                            activeConnections = o.optInt("activeConnections", 0),
                            remoteName = o.optString("remoteName", "")
                        )
                    )
                }
            }
        } else {
            AdminDefaults.KNOWN_PUBLIC_TUNNELS
        }

        return AdminOverview(
            edgeOk = edge.optBoolean("ok", true),
            edgeMode = edge.optString("mode", "stateless-mcp-zero-pii"),
            edgeHost = edge.optString("host", ""),
            zeroPii = edge.optBoolean("zeroPii", true),
            adminConfigured = bindings.optBoolean("adminConfigured", true),
            cloudflareTokenConfigured = bindings.optBoolean("cloudflareTokenConfigured", false),
            sendEmailBound = bindings.optBoolean("sendEmailBound", false),
            mailKvBound = bindings.optBoolean("mailKvBound", false),
            mailboxes = mailboxes,
            registrations = registrations,
            tunnels = tunnels
        )
    }

    private fun parseRegistrationRecord(o: JSONObject): RegistrationRecord {
        return RegistrationRecord(
            id = o.optString("id"),
            email = o.optString("email"),
            candidateAccount = o.optString("candidateAccount"),
            provider = o.optString("provider", "email"),
            status = o.optString("status", "PENDING"),
            createdAt = o.optString("createdAt"),
            updatedAt = o.optString("updatedAt")
        )
    }

    private companion object {
        val JSON_MEDIA = "application/json; charset=utf-8".toMediaType()
    }
}
