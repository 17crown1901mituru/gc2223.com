package com.example.admin.data

import com.example.admin.model.AdminDefaults
import com.example.admin.model.AdminMailboxMessage
import com.example.admin.model.AdminMailboxSummary
import com.example.admin.model.AdminOverview
import com.example.admin.model.RegistrationRecord
import com.example.admin.model.SiteBlock
import com.example.admin.model.SiteBlockType
import com.example.admin.model.SiteDirectoryFolder
import com.example.admin.model.SiteEditorMode
import com.example.admin.model.SiteGlobalLink
import com.example.admin.model.SiteGlobals
import com.example.admin.model.SitePage
import com.example.admin.model.SiteThemePreset
import com.example.admin.model.TunnelInfo
import com.example.admin.model.WhitelistEntry
import com.example.admin.model.buildSiteFoldersFromPages
import com.example.admin.model.buildSiteHostsFromPages
import com.example.admin.model.normalizeSiteHost
import com.example.admin.model.normalizeSiteScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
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

    suspend fun fetchWhitelist(
        baseUrl: String,
        adminBearerToken: String
    ): Result<List<WhitelistEntry>> = withContext(Dispatchers.IO) {
        runCatching {
            val base = normalizeAndValidateBaseUrl(baseUrl)
            val token = adminBearerToken.trim()
            require(token.isNotEmpty()) { "Admin Bearer Token が未設定です" }
            val req = Request.Builder()
                .url("$base/v1/admin/whitelist")
                .header("Authorization", "Bearer $token")
                .get()
                .build()
            httpClient.newCall(req).execute().use { resp ->
                val raw = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    val msg = runCatching { JSONObject(raw).optString("error") }.getOrDefault(raw.take(160))
                    throw IllegalStateException("ホワイトリスト取得失敗 HTTP ${resp.code}: $msg")
                }
                parseWhitelistArray(JSONObject(raw).optJSONArray("whitelist"))
            }
        }
    }

    suspend fun upsertWhitelistEntry(
        baseUrl: String,
        adminBearerToken: String,
        entry: WhitelistEntry
    ): Result<List<WhitelistEntry>> = withContext(Dispatchers.IO) {
        runCatching {
            val base = normalizeAndValidateBaseUrl(baseUrl)
            val token = adminBearerToken.trim()
            require(token.isNotEmpty()) { "Admin Bearer Token が未設定です" }
            val bodyJson = JSONObject().apply {
                put("email", entry.email.trim().lowercase())
                put("role", if (entry.role.equals("admin", ignoreCase = true)) "admin" else "dev")
                put("enabled", entry.enabled)
                put("linkedAccounts", JSONArray().apply {
                    entry.linkedAccounts.forEach { put(it.trim().lowercase()) }
                })
                put("note", entry.note.trim())
            }.toString()
            val req = Request.Builder()
                .url("$base/v1/admin/whitelist")
                .header("Authorization", "Bearer $token")
                .post(bodyJson.toRequestBody(JSON_MEDIA))
                .build()
            httpClient.newCall(req).execute().use { resp ->
                val raw = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    val msg = runCatching { JSONObject(raw).optString("error") }.getOrDefault(raw.take(160))
                    throw IllegalStateException("ホワイトリスト保存失敗 HTTP ${resp.code}: $msg")
                }
                parseWhitelistArray(JSONObject(raw).optJSONArray("whitelist"))
            }
        }
    }

    suspend fun deleteWhitelistEntry(
        baseUrl: String,
        adminBearerToken: String,
        email: String
    ): Result<List<WhitelistEntry>> = withContext(Dispatchers.IO) {
        runCatching {
            val base = normalizeAndValidateBaseUrl(baseUrl)
            val token = adminBearerToken.trim()
            require(token.isNotEmpty()) { "Admin Bearer Token が未設定です" }
            val encodedEmail = java.net.URLEncoder.encode(email.trim().lowercase(), "UTF-8")
            val req = Request.Builder()
                .url("$base/v1/admin/whitelist?email=$encodedEmail")
                .header("Authorization", "Bearer $token")
                .delete()
                .build()
            httpClient.newCall(req).execute().use { resp ->
                val raw = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    val msg = runCatching { JSONObject(raw).optString("error") }.getOrDefault(raw.take(160))
                    throw IllegalStateException("ホワイトリスト削除失敗 HTTP ${resp.code}: $msg")
                }
                parseWhitelistArray(JSONObject(raw).optJSONArray("whitelist"))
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

        val wlArr = json.optJSONArray("whitelist")
        val whitelist = if (wlArr != null) {
            parseWhitelistArray(wlArr)
        } else {
            AdminDefaults.DEFAULT_WHITELIST_ENTRIES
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
            whitelist = whitelist,
            tunnels = tunnels
        )
    }

    private fun parseWhitelistArray(arr: JSONArray?): List<WhitelistEntry> {
        if (arr == null) return emptyList()
        return buildList {
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                val linkedArr = o.optJSONArray("linkedAccounts") ?: JSONArray()
                val linked = buildList {
                    for (j in 0 until linkedArr.length()) {
                        val acc = linkedArr.optString(j).trim().lowercase()
                        if (acc.isNotEmpty()) add(acc)
                    }
                }
                add(
                    WhitelistEntry(
                        email = o.optString("email").trim().lowercase(),
                        role = o.optString("role", "dev"),
                        enabled = o.optBoolean("enabled", true),
                        linkedAccounts = linked,
                        note = o.optString("note", ""),
                        updatedAt = o.optString("updatedAt", "")
                    )
                )
            }
        }
    }

    data class SiteTreeSyncResult(
        val hosts: List<String>,
        val folders: List<SiteDirectoryFolder>,
        val pages: List<SitePage>,
        val globalsList: List<SiteGlobals>
    )

    suspend fun fetchSiteTree(
        baseUrl: String,
        adminBearerToken: String,
        directoryFilter: String = "",
        hostFilter: String = ""
    ): Result<SiteTreeSyncResult> = withContext(Dispatchers.IO) {
        runCatching {
            val base = normalizeAndValidateBaseUrl(baseUrl)
            val token = adminBearerToken.trim()
            require(token.isNotEmpty()) { "Admin Bearer Token が未設定です" }
            val params = buildList {
                if (directoryFilter.isNotBlank()) {
                    add("directory=${URLEncoder.encode(directoryFilter.trim(), "UTF-8")}")
                }
                if (hostFilter.isNotBlank()) {
                    add("host=${URLEncoder.encode(normalizeSiteHost(hostFilter), "UTF-8")}")
                }
            }
            val query = if (params.isEmpty()) "" else "?${params.joinToString("&")}"
            val req = Request.Builder()
                .url("$base/v1/admin/pages$query")
                .header("Authorization", "Bearer $token")
                .get()
                .build()
            httpClient.newCall(req).execute().use { resp ->
                val raw = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    val err = runCatching { JSONObject(raw).optString("error") }.getOrDefault(raw.take(160))
                    throw IllegalStateException("ページツリー取得失敗 HTTP ${resp.code}: $err")
                }
                val root = JSONObject(raw)
                val pages = parseSitePagesArray(root.optJSONArray("pages"))
                val extraHosts = buildList {
                    val arr = root.optJSONArray("hosts")
                    if (arr != null) {
                        for (i in 0 until arr.length()) add(arr.optString(i))
                    }
                }
                val hosts = buildSiteHostsFromPages(pages, extraHosts)
                val folders = buildSiteFoldersFromPages(pages)
                val globalsList = parseSiteGlobalsArray(root.optJSONArray("globalsList"))
                SiteTreeSyncResult(hosts, folders, pages, globalsList)
            }
        }
    }

    suspend fun upsertSitePage(
        baseUrl: String,
        adminBearerToken: String,
        page: SitePage
    ): Result<Pair<SitePage, List<SitePage>>> = withContext(Dispatchers.IO) {
        runCatching {
            val base = normalizeAndValidateBaseUrl(baseUrl)
            val token = adminBearerToken.trim()
            require(token.isNotEmpty()) { "Admin Bearer Token が未設定です" }
            val payload = serializeSitePage(page).toString()
            val req = Request.Builder()
                .url("$base/v1/admin/pages")
                .header("Authorization", "Bearer $token")
                .post(payload.toRequestBody(JSON_MEDIA))
                .build()
            httpClient.newCall(req).execute().use { resp ->
                val raw = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    val err = runCatching { JSONObject(raw).optString("error") }.getOrDefault(raw.take(160))
                    throw IllegalStateException("ページ保存エラー HTTP ${resp.code}: $err")
                }
                val root = JSONObject(raw)
                val saved = parseSitePageObject(root.getJSONObject("page"))
                val pages = parseSitePagesArray(root.optJSONArray("pages"))
                    .ifEmpty { listOf(saved) }
                saved to pages
            }
        }
    }

    suspend fun deleteSitePage(
        baseUrl: String,
        adminBearerToken: String,
        path: String,
        host: String = "gc2223.com"
    ): Result<List<SitePage>> = withContext(Dispatchers.IO) {
        runCatching {
            val base = normalizeAndValidateBaseUrl(baseUrl)
            val token = adminBearerToken.trim()
            require(token.isNotEmpty()) { "Admin Bearer Token が未設定です" }
            val encodedPath = URLEncoder.encode(path.trim(), "UTF-8")
            val encodedHost = URLEncoder.encode(normalizeSiteHost(host), "UTF-8")
            val req = Request.Builder()
                .url("$base/v1/admin/pages?host=$encodedHost&path=$encodedPath")
                .header("Authorization", "Bearer $token")
                .delete()
                .build()
            httpClient.newCall(req).execute().use { resp ->
                val raw = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    val err = runCatching { JSONObject(raw).optString("error") }.getOrDefault(raw.take(160))
                    throw IllegalStateException("ページ削除エラー HTTP ${resp.code}: $err")
                }
                val root = JSONObject(raw)
                parseSitePagesArray(root.optJSONArray("pages"))
            }
        }
    }

    suspend fun fetchSiteGlobals(
        baseUrl: String,
        adminBearerToken: String
    ): Result<List<SiteGlobals>> = withContext(Dispatchers.IO) {
        runCatching {
            val base = normalizeAndValidateBaseUrl(baseUrl)
            val token = adminBearerToken.trim()
            require(token.isNotEmpty()) { "Admin Bearer Token が未設定です" }
            val req = Request.Builder()
                .url("$base/v1/admin/site-globals")
                .header("Authorization", "Bearer $token")
                .get()
                .build()
            httpClient.newCall(req).execute().use { resp ->
                val raw = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    val err = runCatching { JSONObject(raw).optString("error") }.getOrDefault(raw.take(160))
                    throw IllegalStateException("共通要素取得エラー HTTP ${resp.code}: $err")
                }
                val root = JSONObject(raw)
                parseSiteGlobalsArray(root.optJSONArray("globalsList"))
            }
        }
    }

    suspend fun upsertSiteGlobals(
        baseUrl: String,
        adminBearerToken: String,
        globals: SiteGlobals
    ): Result<Pair<SiteGlobals, List<SiteGlobals>>> = withContext(Dispatchers.IO) {
        runCatching {
            val base = normalizeAndValidateBaseUrl(baseUrl)
            val token = adminBearerToken.trim()
            require(token.isNotEmpty()) { "Admin Bearer Token が未設定です" }
            val payload = serializeSiteGlobals(globals).toString()
            val req = Request.Builder()
                .url("$base/v1/admin/site-globals")
                .header("Authorization", "Bearer $token")
                .post(payload.toRequestBody(JSON_MEDIA))
                .build()
            httpClient.newCall(req).execute().use { resp ->
                val raw = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    val err = runCatching { JSONObject(raw).optString("error") }.getOrDefault(raw.take(160))
                    throw IllegalStateException("共通要素保存エラー HTTP ${resp.code}: $err")
                }
                val root = JSONObject(raw)
                val saved = parseSiteGlobalsObject(root.getJSONObject("globals"))
                val list = parseSiteGlobalsArray(root.optJSONArray("globalsList"))
                    .ifEmpty { listOf(saved) }
                saved to list
            }
        }
    }

    private fun serializeSitePage(page: SitePage): JSONObject {
        return JSONObject().apply {
            put("host", normalizeSiteHost(page.host))
            put("path", page.path)
            put("title", page.title)
            put("theme", page.theme.id)
            put("published", page.published)
            put("editorMode", page.editorMode.id)
            put("rawSource", page.rawSource)
            put("headScript", page.headScript)
            put("embedHtml", page.embedHtml)
            put("blocks", JSONArray().apply {
                page.blocks.forEach { blk ->
                    put(JSONObject().apply {
                        put("id", blk.id)
                        put("type", blk.type.id)
                        put("heading", blk.heading)
                        put("body", blk.body)
                        put("primaryLabel", blk.primaryLabel)
                        put("primaryHref", blk.primaryHref)
                        put("items", JSONArray().apply { blk.items.forEach { put(it) } })
                    })
                }
            })
        }
    }

    private fun serializeSiteGlobals(globals: SiteGlobals): JSONObject {
        return JSONObject().apply {
            put("scope", normalizeSiteScope(globals.scope))
            put("siteBrandName", globals.siteBrandName)
            put("announcementBanner", globals.announcementBanner)
            put("headerLinks", JSONArray().apply {
                globals.headerLinks.forEach { lnk ->
                    put(JSONObject().apply {
                        put("label", lnk.label)
                        put("href", lnk.href)
                    })
                }
            })
            put("headerHtml", globals.headerHtml)
            put("footerHtml", globals.footerHtml)
            put("globalHeadScript", globals.globalHeadScript)
            put("globalBodyScript", globals.globalBodyScript)
        }
    }

    private fun parseSiteGlobalsArray(arr: JSONArray?): List<SiteGlobals> {
        if (arr == null) return emptyList()
        return buildList {
            for (i in 0 until arr.length()) {
                add(parseSiteGlobalsObject(arr.getJSONObject(i)))
            }
        }
    }

    private fun parseSiteGlobalsObject(obj: JSONObject): SiteGlobals {
        val linksArr = obj.optJSONArray("headerLinks") ?: JSONArray()
        val links = buildList {
            for (i in 0 until linksArr.length()) {
                val o = linksArr.optJSONObject(i) ?: continue
                val label = o.optString("label").trim()
                val href = o.optString("href").trim()
                if (label.isNotEmpty()) add(SiteGlobalLink(label, href.ifBlank { "#" }))
            }
        }
        return SiteGlobals(
            scope = normalizeSiteScope(obj.optString("scope", "*")),
            siteBrandName = obj.optString("siteBrandName"),
            announcementBanner = obj.optString("announcementBanner"),
            headerLinks = links,
            headerHtml = obj.optString("headerHtml"),
            footerHtml = obj.optString("footerHtml"),
            globalHeadScript = obj.optString("globalHeadScript"),
            globalBodyScript = obj.optString("globalBodyScript"),
            updatedBy = obj.optString("updatedBy", "admin-apk"),
            updatedAt = obj.optString("updatedAt", "")
        )
    }

    private fun parseSitePagesArray(arr: JSONArray?): List<SitePage> {
        if (arr == null) return emptyList()
        return buildList {
            for (i in 0 until arr.length()) {
                add(parseSitePageObject(arr.getJSONObject(i)))
            }
        }
    }

    private fun parseSitePageObject(obj: JSONObject): SitePage {
        val blocksArr = obj.optJSONArray("blocks") ?: JSONArray()
        val blocks = buildList {
            for (i in 0 until blocksArr.length()) {
                val b = blocksArr.getJSONObject(i)
                val itemsArr = b.optJSONArray("items") ?: JSONArray()
                val items = buildList {
                    for (j in 0 until itemsArr.length()) {
                        val s = itemsArr.optString(j).trim()
                        if (s.isNotEmpty()) add(s)
                    }
                }
                add(
                    SiteBlock(
                        id = b.optString("id", "blk-${i + 1}"),
                        type = SiteBlockType.fromId(b.optString("type", "TEXT")),
                        heading = b.optString("heading"),
                        body = b.optString("body"),
                        primaryLabel = b.optString("primaryLabel"),
                        primaryHref = b.optString("primaryHref"),
                        items = items
                    )
                )
            }
        }
        val host = normalizeSiteHost(obj.optString("host", "gc2223.com"))
        val path = obj.optString("path", "/services/page")
        val directory = obj.optString("directory").ifBlank {
            val idx = path.lastIndexOf('/')
            if (idx <= 0) "/" else path.substring(0, idx)
        }
        val slug = obj.optString("slug").ifBlank { path.substringAfterLast('/') }
        val rawSource = obj.optString("rawSource")
        val rawMode = obj.optString("editorMode")
        val editorMode = if (rawMode.isNotBlank()) {
            SiteEditorMode.fromId(rawMode)
        } else if (rawSource.isNotBlank() && blocks.isEmpty()) {
            SiteEditorMode.TEXT
        } else {
            SiteEditorMode.BLOCKS
        }
        return SitePage(
            host = host,
            path = path,
            directory = directory,
            slug = slug,
            title = obj.optString("title"),
            theme = SiteThemePreset.fromId(obj.optString("theme", "clean-light")),
            published = obj.optBoolean("published", false),
            editorMode = editorMode,
            rawSource = rawSource,
            headScript = obj.optString("headScript"),
            embedHtml = obj.optString("embedHtml"),
            updatedBy = obj.optString("updatedBy", "admin-apk"),
            updatedAt = obj.optString("updatedAt", ""),
            blocks = blocks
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
