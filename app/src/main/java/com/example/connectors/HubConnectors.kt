package com.example.connectors

import com.example.data.CloudBridgeClient
import com.example.model.ExternalCredentials
import com.example.model.GitHubRepoSummary
import com.example.model.McpEndpointEntry
import com.example.model.SyncHealthState
import com.example.model.TermuxPresetCommand
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

enum class ConnectorKind(val label: String) {
    GITHUB_OAUTH("GitHub OAuth"),
    TERMUX_CLI("Termux Local CLI"),
    LOCAL_LLM("Local LLM (Ollama/OpenAI)"),
    WEB_LLM("WebLLM (WebGPU/Bridge)"),
    CUSTOM_MCP("MCP Server")
}

data class ConnectorContext(
    val googleSub: String,
    val virtualAlias: String,
    val oauthAccessToken: String = "",
    val gcpProjectId: String = "",
    val googleIdToken: String = "",
    val accountToken: String = ""
)

data class ConnectorStatus(
    val connectorId: String,
    val kind: ConnectorKind,
    val title: String,
    val connected: Boolean,
    val detail: String,
    val accountScope: String = ""
)

data class McpToolDefinition(
    val name: String,
    val description: String,
    val inputSchemaJson: String = "{}",
    val providerId: String = ""
)

data class McpToolExecutionResult(
    val ok: Boolean,
    val toolName: String,
    val output: String,
    val endpointUrl: String = ""
)

data class GitHubDeviceCodeChallenge(
    val deviceCode: String,
    val userCode: String,
    val verificationUri: String,
    val expiresInSec: Int = 900,
    val intervalSec: Int = 5
)

data class GitHubOrganizationSummary(
    val login: String,
    val description: String = ""
)

data class GitHubIdentitySummary(
    val login: String,
    val organizations: List<GitHubOrganizationSummary> = emptyList(),
    val repos: List<GitHubRepoSummary> = emptyList()
)

interface HubConnector {
    val id: String
    val kind: ConnectorKind
    val displayName: String
    suspend fun checkStatus(
        context: ConnectorContext,
        credentials: ExternalCredentials
    ): ConnectorStatus
}

interface McpToolProvider : HubConnector {
    suspend fun listTools(
        context: ConnectorContext,
        credentials: ExternalCredentials
    ): Result<List<McpToolDefinition>>

    suspend fun callTool(
        context: ConnectorContext,
        credentials: ExternalCredentials,
        toolName: String,
        argumentsJson: JSONObject = JSONObject()
    ): Result<McpToolExecutionResult>
}

class GitHubOAuthConnector(
    private val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .build(),
    private val githubWebBaseUrl: String = "https://github.com",
    private val githubApiBaseUrl: String = "https://api.github.com",
    private val bridgeClient: CloudBridgeClient = CloudBridgeClient(githubApiBaseUrl = githubApiBaseUrl)
) : McpToolProvider {

    override val id: String = "github_oauth"
    override val kind: ConnectorKind = ConnectorKind.GITHUB_OAUTH
    override val displayName: String = "GitHub (OAuth Device Flow / Org)"

    private val cleanWebBase = githubWebBaseUrl.trimEnd('/')
    private val cleanApiBase = githubApiBaseUrl.trimEnd('/')
    private val formMediaType = "application/x-www-form-urlencoded; charset=utf-8".toMediaType()

    suspend fun startDeviceFlow(
        clientId: String,
        scopes: String = "repo workflow read:org"
    ): Result<GitHubDeviceCodeChallenge> = withContext(Dispatchers.IO) {
        runCatching {
            val cleanClientId = clientId.trim()
            require(cleanClientId.isNotBlank()) {
                "GitHub OAuth App Client ID を入力してください（Client Secret 不要の Device Flow 対応 App）"
            }
            val formBody = "client_id=${URLEncoder.encode(cleanClientId, "UTF-8")}" +
                "&scope=${URLEncoder.encode(scopes.trim(), "UTF-8")}"
            val req = Request.Builder()
                .url("$cleanWebBase/login/device/code")
                .header("Accept", "application/json")
                .post(formBody.toRequestBody(formMediaType))
                .build()
            client.newCall(req).execute().use { resp ->
                val raw = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    throw IllegalStateException("GitHub Device Flow HTTP ${resp.code}: ${raw.take(200)}")
                }
                val json = JSONObject(raw)
                val err = json.optString("error", "")
                if (err.isNotBlank()) {
                    throw IllegalStateException(json.optString("error_description", err))
                }
                val deviceCode = json.optString("device_code", "").trim()
                val userCode = json.optString("user_code", "").trim()
                val verificationUri = json.optString("verification_uri", "https://github.com/login/device").trim()
                require(deviceCode.isNotBlank() && userCode.isNotBlank()) {
                    "GitHub Device Flow のレスポンスに device_code / user_code がありません"
                }
                GitHubDeviceCodeChallenge(
                    deviceCode = deviceCode,
                    userCode = userCode,
                    verificationUri = verificationUri,
                    expiresInSec = json.optInt("expires_in", 900),
                    intervalSec = json.optInt("interval", 5).coerceAtLeast(1)
                )
            }
        }
    }

    suspend fun pollDeviceFlowToken(
        clientId: String,
        deviceCode: String,
        intervalSec: Int = 5,
        maxAttempts: Int = 24
    ): Result<String> = withContext(Dispatchers.IO) {
        runCatching {
            val cleanClientId = clientId.trim()
            val cleanDeviceCode = deviceCode.trim()
            require(cleanClientId.isNotBlank() && cleanDeviceCode.isNotBlank()) {
                "clientId と deviceCode が必要です"
            }
            var waitMs = (intervalSec.coerceAtLeast(1) * 1000L)
            repeat(maxAttempts) { attempt ->
                if (attempt > 0) {
                    delay(waitMs)
                }
                val formBody = "client_id=${URLEncoder.encode(cleanClientId, "UTF-8")}" +
                    "&device_code=${URLEncoder.encode(cleanDeviceCode, "UTF-8")}" +
                    "&grant_type=${URLEncoder.encode("urn:ietf:params:oauth:grant-type:device_code", "UTF-8")}"
                val req = Request.Builder()
                    .url("$cleanWebBase/login/oauth/access_token")
                    .header("Accept", "application/json")
                    .post(formBody.toRequestBody(formMediaType))
                    .build()
                client.newCall(req).execute().use { resp ->
                    val raw = resp.body?.string().orEmpty()
                    if (!resp.isSuccessful) {
                        throw IllegalStateException("GitHub OAuth Token HTTP ${resp.code}: ${raw.take(200)}")
                    }
                    val json = JSONObject(raw)
                    val accessToken = json.optString("access_token", "").trim()
                    if (accessToken.isNotBlank()) {
                        return@runCatching accessToken
                    }
                    val error = json.optString("error", "").trim()
                    when (error) {
                        "authorization_pending" -> Unit
                        "slow_down" -> waitMs += 5000L
                        else -> throw IllegalStateException(
                            json.optString("error_description", error.ifBlank { "GitHub OAuth 承認に失敗しました" })
                        )
                    }
                }
            }
            throw IllegalStateException("GitHub Device Flow のブラウザ承認がタイムアウトしました。再度「承認完了を確認」を押してください。")
        }
    }

    suspend fun fetchUserAndOrgs(
        accessToken: String,
        selectedOrg: String = ""
    ): Result<GitHubIdentitySummary> = withContext(Dispatchers.IO) {
        runCatching {
            val cleanToken = accessToken.trim()
            require(cleanToken.isNotBlank()) { "GitHub トークンが未設定です" }

            val login = executeGitHubJsonGet("/user", cleanToken)
                ?.let { JSONObject(it).optString("login", "").trim() }
                .orEmpty()
            require(login.isNotBlank()) { "GitHub アカウント情報を取得できませんでした" }

            val orgsRaw = runCatching { executeGitHubJsonGet("/user/orgs?per_page=30", cleanToken) }.getOrNull()
            val orgs = if (!orgsRaw.isNullOrBlank()) {
                val arr = JSONArray(orgsRaw)
                (0 until arr.length()).mapNotNull { idx ->
                    val obj = arr.optJSONObject(idx) ?: return@mapNotNull null
                    val orgLogin = obj.optString("login", "").trim()
                    if (orgLogin.isBlank()) return@mapNotNull null
                    GitHubOrganizationSummary(
                        login = orgLogin,
                        description = obj.optString("description", "")
                    )
                }
            } else {
                emptyList()
            }

            val reposPath = if (selectedOrg.isNotBlank()) {
                "/orgs/${URLEncoder.encode(selectedOrg.trim(), "UTF-8")}/repos?per_page=30&sort=updated"
            } else {
                "/user/repos?per_page=30&sort=updated&affiliation=owner,organization_member"
            }
            val reposRaw = runCatching { executeGitHubJsonGet(reposPath, cleanToken) }.getOrNull()
            val repos = if (!reposRaw.isNullOrBlank()) {
                val arr = JSONArray(reposRaw)
                (0 until arr.length()).mapNotNull { idx ->
                    val obj = arr.optJSONObject(idx) ?: return@mapNotNull null
                    val fullName = obj.optString("full_name", "").trim()
                    if (fullName.isBlank()) return@mapNotNull null
                    GitHubRepoSummary(
                        fullName = fullName,
                        defaultBranch = obj.optString("default_branch", "main"),
                        isPrivate = obj.optBoolean("private", false),
                        openIssuesCount = obj.optInt("open_issues_count", 0),
                        pushedAt = obj.optString("pushed_at", "")
                    )
                }
            } else {
                emptyList()
            }

            GitHubIdentitySummary(
                login = login,
                organizations = orgs,
                repos = repos
            )
        }
    }

    private fun executeGitHubJsonGet(path: String, token: String): String? {
        val req = Request.Builder()
            .url("$cleanApiBase$path")
            .header("Authorization", "Bearer $token")
            .header("Accept", "application/vnd.github+json")
            .get()
            .build()
        client.newCall(req).execute().use { resp ->
            val raw = resp.body?.string().orEmpty()
            if (!resp.isSuccessful) {
                throw IllegalStateException("GitHub API $path HTTP ${resp.code}: ${raw.take(160)}")
            }
            return raw
        }
    }

    override suspend fun checkStatus(
        context: ConnectorContext,
        credentials: ExternalCredentials
    ): ConnectorStatus {
        val token = credentials.githubPat.trim()
        if (token.isBlank()) {
            return ConnectorStatus(
                connectorId = id,
                kind = kind,
                title = displayName,
                connected = false,
                detail = "GitHub OAuth Device Flow または PAT 未連携 (sub=${context.googleSub.take(8)}…)",
                accountScope = context.virtualAlias
            )
        }
        return fetchUserAndOrgs(token, credentials.githubSelectedOrg).fold(
            onSuccess = { summary ->
                val orgNote = if (credentials.githubSelectedOrg.isNotBlank()) {
                    "Org:${credentials.githubSelectedOrg}"
                } else {
                    "Orgs:${summary.organizations.size}"
                }
                ConnectorStatus(
                    connectorId = id,
                    kind = kind,
                    title = displayName,
                    connected = true,
                    detail = "@${summary.login} ($orgNote, ${summary.repos.size} repos)",
                    accountScope = summary.login
                )
            },
            onFailure = { err ->
                ConnectorStatus(
                    connectorId = id,
                    kind = kind,
                    title = displayName,
                    connected = false,
                    detail = err.localizedMessage ?: "GitHub verification failed",
                    accountScope = context.virtualAlias
                )
            }
        )
    }

    override suspend fun listTools(
        context: ConnectorContext,
        credentials: ExternalCredentials
    ): Result<List<McpToolDefinition>> = Result.success(
        listOf(
            McpToolDefinition(
                name = "github_list_orgs_and_repos",
                description = "連携中アカウント/所属 GitHub Organization のリポジトリ一覧を取得",
                inputSchemaJson = """{"type":"object","properties":{"org":{"type":"string"}}}""",
                providerId = id
            ),
            McpToolDefinition(
                name = "github_dispatch_workflow",
                description = "指定リポジトリの GitHub Actions workflow_dispatch を実行",
                inputSchemaJson = """{"type":"object","properties":{"repo":{"type":"string"},"workflow":{"type":"string"},"ref":{"type":"string"}},"required":["repo","workflow"]}""",
                providerId = id
            )
        )
    )

    override suspend fun callTool(
        context: ConnectorContext,
        credentials: ExternalCredentials,
        toolName: String,
        argumentsJson: JSONObject
    ): Result<McpToolExecutionResult> = runCatching {
        val token = credentials.githubPat.trim()
        require(token.isNotBlank()) { "GitHub トークンが sub=${context.googleSub.take(8)}… のローカルボルトにありません" }
        when (toolName) {
            "github_list_orgs_and_repos" -> {
                val org = argumentsJson.optString("org", credentials.githubSelectedOrg).trim()
                val summary = fetchUserAndOrgs(token, org).getOrThrow()
                val out = JSONObject().apply {
                    put("login", summary.login)
                    put("organizations", JSONArray(summary.organizations.map { it.login }))
                    put("repos", JSONArray(summary.repos.map { it.fullName }))
                }.toString(2)
                McpToolExecutionResult(ok = true, toolName = toolName, output = out, endpointUrl = cleanApiBase)
            }
            "github_dispatch_workflow" -> {
                val repo = argumentsJson.optString("repo", credentials.githubOwnerRepo).trim()
                val workflow = argumentsJson.optString("workflow", credentials.githubWorkflowFile).trim()
                val ref = argumentsJson.optString("ref", "main").trim().ifBlank { "main" }
                require(repo.contains("/")) { "owner/repo が未設定です" }
                val res = bridgeClient.dispatchGitHubWorkflow(
                    pat = token,
                    ownerRepo = repo,
                    workflowFile = workflow,
                    ref = ref
                )
                McpToolExecutionResult(ok = res.success, toolName = toolName, output = res.message, endpointUrl = cleanApiBase)
            }
            else -> throw IllegalArgumentException("Unsupported GitHub connector tool: $toolName")
        }
    }
}

class TermuxCliConnector(
    private val localClient: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(4, TimeUnit.SECONDS)
        .readTimeout(10, TimeUnit.SECONDS)
        .writeTimeout(4, TimeUnit.SECONDS)
        .build(),
    private val bridgeClient: CloudBridgeClient = CloudBridgeClient()
) : McpToolProvider {

    override val id: String = "termux_cli"
    override val kind: ConnectorKind = ConnectorKind.TERMUX_CLI
    override val displayName: String = "Termux / Local CLI Daemon"

    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()

    override suspend fun checkStatus(
        context: ConnectorContext,
        credentials: ExternalCredentials
    ): ConnectorStatus = withContext(Dispatchers.IO) {
        val cleanUrl = credentials.termuxAgentUrl.trim().trimEnd('/').ifBlank { "http://127.0.0.1:8787" }
        val reqBuilder = Request.Builder()
            .url("$cleanUrl/status")
            .header("X-Google-Sub", context.googleSub)
            .header("X-Virtual-Alias", context.virtualAlias)
            .apply {
                if (context.gcpProjectId.isNotBlank()) header("X-GCP-Project", context.gcpProjectId)
                if (credentials.termuxAgentToken.isNotBlank()) {
                    header("Authorization", "Bearer ${credentials.termuxAgentToken.trim()}")
                }
            }
            .get()
        runCatching {
            localClient.newCall(reqBuilder.build()).execute().use { resp ->
                val raw = resp.body?.string().orEmpty().take(240)
                if (resp.isSuccessful) {
                    ConnectorStatus(
                        connectorId = id,
                        kind = kind,
                        title = displayName,
                        connected = true,
                        detail = "Online ($cleanUrl) HTTP ${resp.code}: ${raw.ifBlank { "OK" }}",
                        accountScope = context.virtualAlias
                    )
                } else {
                    ConnectorStatus(
                        connectorId = id,
                        kind = kind,
                        title = displayName,
                        connected = false,
                        detail = "HTTP ${resp.code} ($cleanUrl)",
                        accountScope = context.virtualAlias
                    )
                }
            }
        }.getOrElse { err ->
            val sync = bridgeClient.fetchTermuxAgentStatus(cleanUrl, credentials.termuxAgentToken)
            ConnectorStatus(
                connectorId = id,
                kind = kind,
                title = displayName,
                connected = sync.health == SyncHealthState.CONNECTED,
                detail = sync.summaryMessage.ifBlank { err.localizedMessage ?: "Termux offline" },
                accountScope = context.virtualAlias
            )
        }
    }

    override suspend fun listTools(
        context: ConnectorContext,
        credentials: ExternalCredentials
    ): Result<List<McpToolDefinition>> = Result.success(
        TermuxPresetCommand.entries.map { preset ->
            McpToolDefinition(
                name = "termux_${preset.presetId}",
                description = "ローカル Termux CLI プリセット '${preset.label}' をセッション付きで実行",
                inputSchemaJson = """{"type":"object","properties":{"workdir":{"type":"string"}}}""",
                providerId = id
            )
        }
    )

    override suspend fun callTool(
        context: ConnectorContext,
        credentials: ExternalCredentials,
        toolName: String,
        argumentsJson: JSONObject
    ): Result<McpToolExecutionResult> = withContext(Dispatchers.IO) {
        runCatching {
            val presetId = toolName.removePrefix("termux_")
            val preset = TermuxPresetCommand.entries.firstOrNull { it.presetId == presetId }
                ?: throw IllegalArgumentException("許可されていない Termux プリセットです: $toolName")
            val cleanUrl = credentials.termuxAgentUrl.trim().trimEnd('/').ifBlank { "http://127.0.0.1:8787" }
            val workdir = argumentsJson.optString("workdir", "~/OrchestraAntiGravity")
            val bodyJson = JSONObject().apply {
                put("preset", preset.presetId)
                put("workdir", workdir)
                put("googleSub", context.googleSub)
                put("virtualAlias", context.virtualAlias)
                if (context.gcpProjectId.isNotBlank()) put("gcpProjectId", context.gcpProjectId)
            }.toString()
            val reqBuilder = Request.Builder()
                .url("$cleanUrl/run")
                .header("X-Google-Sub", context.googleSub)
                .header("X-Virtual-Alias", context.virtualAlias)
                .apply {
                    if (context.gcpProjectId.isNotBlank()) header("X-GCP-Project", context.gcpProjectId)
                    if (credentials.termuxAgentToken.isNotBlank()) {
                        header("Authorization", "Bearer ${credentials.termuxAgentToken.trim()}")
                    }
                }
                .post(bodyJson.toRequestBody(jsonMediaType))
            localClient.newCall(reqBuilder.build()).execute().use { resp ->
                val raw = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    throw IllegalStateException("Termux /run HTTP ${resp.code}: ${raw.take(240)}")
                }
                val parsed = runCatching { JSONObject(raw) }.getOrNull()
                val ok = parsed?.optBoolean("ok", true) ?: true
                val outText = parsed?.optString("stdout", raw).orEmpty().ifBlank { raw }
                McpToolExecutionResult(ok = ok, toolName = toolName, output = outText, endpointUrl = cleanUrl)
            }
        }
    }
}

class RemoteMcpConnector(
    private val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .build()
) : McpToolProvider {

    override val id: String = "remote_mcp"
    override val kind: ConnectorKind = ConnectorKind.CUSTOM_MCP
    override val displayName: String = "Stateless / Custom MCP Server"

    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()
    private val mcpSessionIds = ConcurrentHashMap<String, String>()

    fun resolveActiveEndpoint(credentials: ExternalCredentials): McpEndpointEntry {
        val active = credentials.mcpEndpoints.firstOrNull { it.isActive }
            ?: credentials.mcpEndpoints.firstOrNull()
        return active ?: McpEndpointEntry(
            id = "default_gc2223",
            label = "gc2223.com Stateless MCP",
            url = credentials.gc2223Endpoint.trim().trimEnd('/').ifBlank { "https://gc2223.com" },
            bearerToken = credentials.gc2223BearerToken.trim(),
            isActive = true
        )
    }

    private fun resolveMcpRpcUrl(rawUrl: String): String {
        val clean = rawUrl.trim().trimEnd('/')
        val lower = clean.lowercase()
        return if (lower.endsWith("/mcp") || lower.endsWith("/mcp/rpc") || lower.endsWith("/sse")) {
            clean
        } else {
            "$clean/mcp"
        }
    }

    private fun resolveMcpHealthUrl(rawUrl: String): String {
        val clean = rawUrl.trim().trimEnd('/')
        val lower = clean.lowercase()
        val base = when {
            lower.endsWith("/mcp/rpc") -> clean.dropLast(8)
            lower.endsWith("/mcp") -> clean.dropLast(4)
            lower.endsWith("/sse") -> clean.dropLast(4)
            else -> clean
        }
        return "$base/health"
    }

    private fun Request.Builder.applyMcpHeaders(
        context: ConnectorContext,
        bearer: String
    ): Request.Builder {
        header("X-Virtual-Alias", context.virtualAlias)
        header("X-Google-Sub", context.googleSub)
        if (context.googleIdToken.isNotBlank()) {
            header("X-Google-Id-Token", context.googleIdToken)
            header("X-Firebase-Token", context.googleIdToken)
        }
        val acctTok = context.accountToken.trim().ifBlank {
            val b = bearer.trim()
            if (b.split(".").size == 2) b else ""
        }
        if (acctTok.isNotBlank()) {
            header("X-Account-Token", acctTok)
        }
        if (bearer.isNotBlank()) {
            header("Authorization", "Bearer ${bearer.trim()}")
        } else if (acctTok.isNotBlank()) {
            header("Authorization", "Bearer $acctTok")
        } else if (context.googleIdToken.isNotBlank()) {
            header("Authorization", "Bearer ${context.googleIdToken}")
        }
        return this
    }

    private fun parseMcpJsonOrSse(raw: String, contentType: String): JSONObject {
        val trimmed = raw.trim()
        if (trimmed.startsWith("{")) return JSONObject(trimmed)
        if (contentType.contains("event-stream", ignoreCase = true) || trimmed.contains("data:")) {
            var lastObj: JSONObject? = null
            trimmed.lineSequence()
                .filter { it.startsWith("data:") }
                .map { it.removePrefix("data:").trim() }
                .filter { it.startsWith("{") }
                .forEach { dataLine ->
                    runCatching { JSONObject(dataLine) }.getOrNull()?.let { obj ->
                        lastObj = obj
                        if (obj.has("result") || obj.has("error")) {
                            return obj
                        }
                    }
                }
            lastObj?.let { return it }
        }
        return JSONObject(trimmed)
    }

    private fun performInitializeHandshake(
        rpcUrl: String,
        bearer: String,
        context: ConnectorContext
    ): JSONObject {
        val initParams = JSONObject().apply {
            put("protocolVersion", "2024-11-05")
            put("capabilities", JSONObject())
            put("clientInfo", JSONObject().apply {
                put("name", "AntiGravityHub-Android")
                put("version", "4.0")
            })
        }
        val initBody = JSONObject().apply {
            put("jsonrpc", "2.0")
            put("id", "mcp-init-${System.currentTimeMillis()}")
            put("method", "initialize")
            put("params", initParams)
        }.toString()

        val initReq = Request.Builder()
            .url(rpcUrl)
            .header("Content-Type", "application/json")
            .header("Accept", "application/json, text/event-stream")
            .applyMcpHeaders(context, bearer)
            .post(initBody.toRequestBody(jsonMediaType))
            .build()

        val initRoot = client.newCall(initReq).execute().use { resp ->
            val sid = resp.header("Mcp-Session-Id")?.trim().orEmpty()
            if (sid.isNotBlank()) {
                mcpSessionIds[rpcUrl] = sid
            }
            val raw = resp.body?.string().orEmpty()
            if (!resp.isSuccessful) {
                throw IllegalStateException("MCP initialize HTTP ${resp.code}: ${raw.take(240)}")
            }
            val root = parseMcpJsonOrSse(raw, resp.header("Content-Type").orEmpty())
            val errObj = root.optJSONObject("error")
            if (errObj != null) {
                throw IllegalStateException("MCP initialize error ${errObj.optInt("code", -32000)}: ${errObj.optString("message", raw)}")
            }
            root.optJSONObject("result") ?: root
        }

        // Send best-effort notifications/initialized
        runCatching {
            val notifyBody = JSONObject().apply {
                put("jsonrpc", "2.0")
                put("method", "notifications/initialized")
                put("params", JSONObject())
            }.toString()
            val notifyReq = Request.Builder()
                .url(rpcUrl)
                .header("Content-Type", "application/json")
                .header("Accept", "application/json, text/event-stream")
                .applyMcpHeaders(context, bearer)
                .apply {
                    mcpSessionIds[rpcUrl]?.takeIf { it.isNotBlank() }?.let { header("Mcp-Session-Id", it) }
                }
                .post(notifyBody.toRequestBody(jsonMediaType))
                .build()
            client.newCall(notifyReq).execute().close()
        }
        return initRoot
    }

    override suspend fun checkStatus(
        context: ConnectorContext,
        credentials: ExternalCredentials
    ): ConnectorStatus = withContext(Dispatchers.IO) {
        val endpoint = resolveActiveEndpoint(credentials)
        val cleanUrl = endpoint.url.trim().trimEnd('/')
        if (cleanUrl.isBlank()) {
            return@withContext ConnectorStatus(id, kind, displayName, false, "MCP エンドポイント URL 未設定", context.virtualAlias)
        }
        val bearer = endpoint.bearerToken.ifBlank { credentials.gc2223BearerToken }.trim()
        val healthUrl = resolveMcpHealthUrl(cleanUrl)
        val rpcUrl = resolveMcpRpcUrl(cleanUrl)
        val req = Request.Builder()
            .url(healthUrl)
            .applyMcpHeaders(context, bearer)
            .get()
            .build()
        runCatching {
            client.newCall(req).execute().use { resp ->
                val raw = resp.body?.string().orEmpty().take(200)
                if (resp.isSuccessful) {
                    return@runCatching ConnectorStatus(
                        connectorId = id,
                        kind = kind,
                        title = "${endpoint.label} (${cleanUrl})",
                        connected = true,
                        detail = "MCP HTTP ${resp.code}: $raw",
                        accountScope = context.virtualAlias
                    )
                }
                if (resp.code == 404 || resp.code == 405) {
                    val initResult = performInitializeHandshake(rpcUrl, bearer, context)
                    val serverName = initResult.optJSONObject("serverInfo")?.optString("name", "MCP").orEmpty().ifBlank { "MCP" }
                    val proto = initResult.optString("protocolVersion", "").ifBlank { "2024-11-05" }
                    return@runCatching ConnectorStatus(
                        connectorId = id,
                        kind = kind,
                        title = "${endpoint.label} (${cleanUrl})",
                        connected = true,
                        detail = "Streamable MCP OK: $serverName ($proto)",
                        accountScope = context.virtualAlias
                    )
                }
                ConnectorStatus(
                    connectorId = id,
                    kind = kind,
                    title = "${endpoint.label} (${cleanUrl})",
                    connected = false,
                    detail = "HTTP ${resp.code}: $raw",
                    accountScope = context.virtualAlias
                )
            }
        }.getOrElse { err ->
            ConnectorStatus(
                connectorId = id,
                kind = kind,
                title = endpoint.label,
                connected = false,
                detail = err.localizedMessage ?: "MCP unreachable",
                accountScope = context.virtualAlias
            )
        }
    }

    override suspend fun listTools(
        context: ConnectorContext,
        credentials: ExternalCredentials
    ): Result<List<McpToolDefinition>> = withContext(Dispatchers.IO) {
        runCatching {
            val endpoint = resolveActiveEndpoint(credentials)
            val resultJson = executeMcpRpc(endpoint, credentials, context, "tools/list", JSONObject())
            val toolsArr = resultJson.optJSONArray("tools") ?: JSONArray()
            (0 until toolsArr.length()).mapNotNull { idx ->
                val item = toolsArr.optJSONObject(idx) ?: return@mapNotNull null
                val name = item.optString("name", "").trim()
                if (name.isBlank()) return@mapNotNull null
                McpToolDefinition(
                    name = name,
                    description = item.optString("description", ""),
                    inputSchemaJson = item.optJSONObject("inputSchema")?.toString() ?: "{}",
                    providerId = endpoint.id
                )
            }
        }
    }

    override suspend fun callTool(
        context: ConnectorContext,
        credentials: ExternalCredentials,
        toolName: String,
        argumentsJson: JSONObject
    ): Result<McpToolExecutionResult> = withContext(Dispatchers.IO) {
        runCatching {
            val endpoint = resolveActiveEndpoint(credentials)
            val params = JSONObject().apply {
                put("name", toolName)
                put("arguments", argumentsJson)
            }
            val resultJson = executeMcpRpc(endpoint, credentials, context, "tools/call", params)
            val isError = resultJson.optBoolean("isError", false)
            val contentArr = resultJson.optJSONArray("content") ?: JSONArray()
            val textOutput = buildString {
                for (i in 0 until contentArr.length()) {
                    val part = contentArr.optJSONObject(i) ?: continue
                    val t = part.optString("text", "").trim()
                    if (t.isNotBlank()) {
                        if (isNotEmpty()) appendLine()
                        append(t)
                    }
                }
            }.ifBlank { resultJson.toString(2) }
            McpToolExecutionResult(
                ok = !isError,
                toolName = toolName,
                output = textOutput,
                endpointUrl = endpoint.url
            )
        }
    }

    private fun executeMcpRpc(
        endpoint: McpEndpointEntry,
        credentials: ExternalCredentials,
        context: ConnectorContext,
        method: String,
        params: JSONObject,
        retryOnSessionError: Boolean = true
    ): JSONObject {
        val cleanUrl = endpoint.url.trim().trimEnd('/')
        require(cleanUrl.startsWith("https://") || cleanUrl.startsWith("http://127.0.0.1") || cleanUrl.startsWith("http://localhost")) {
            "MCP URL は https:// またはローカル (127.0.0.1) を指定してください"
        }
        val rpcUrl = resolveMcpRpcUrl(cleanUrl)
        val bearer = endpoint.bearerToken.ifBlank { credentials.gc2223BearerToken }.trim()
        val rpcBody = JSONObject().apply {
            put("jsonrpc", "2.0")
            put("id", "mcp-${System.currentTimeMillis()}")
            put("method", method)
            put("params", params)
        }.toString()

        val req = Request.Builder()
            .url(rpcUrl)
            .header("Content-Type", "application/json")
            .header("Accept", "application/json, text/event-stream")
            .applyMcpHeaders(context, bearer)
            .apply {
                mcpSessionIds[rpcUrl]?.takeIf { it.isNotBlank() }?.let { header("Mcp-Session-Id", it) }
            }
            .post(rpcBody.toRequestBody(jsonMediaType))
            .build()

        client.newCall(req).execute().use { resp ->
            val sid = resp.header("Mcp-Session-Id")?.trim().orEmpty()
            if (sid.isNotBlank()) {
                mcpSessionIds[rpcUrl] = sid
            }
            val raw = resp.body?.string().orEmpty()
            if (retryOnSessionError && method != "initialize" && (resp.code == 400 || resp.code == 404)) {
                mcpSessionIds.remove(rpcUrl)
                performInitializeHandshake(rpcUrl, bearer, context)
                return executeMcpRpc(endpoint, credentials, context, method, params, retryOnSessionError = false)
            }
            if (!resp.isSuccessful) {
                throw IllegalStateException("MCP $method HTTP ${resp.code}: ${raw.take(240)}")
            }
            val root = parseMcpJsonOrSse(raw, resp.header("Content-Type").orEmpty())
            val errObj = root.optJSONObject("error")
            if (errObj != null) {
                val errCode = errObj.optInt("code", -32000)
                if (retryOnSessionError && method != "initialize" && errCode == -32000) {
                    mcpSessionIds.remove(rpcUrl)
                    performInitializeHandshake(rpcUrl, bearer, context)
                    return executeMcpRpc(endpoint, credentials, context, method, params, retryOnSessionError = false)
                }
                throw IllegalStateException("MCP Error $errCode: ${errObj.optString("message", raw)}")
            }
            return root.optJSONObject("result") ?: root
        }
    }
}

data class LocalLlmDiscoveryResult(
    val activeBaseUrl: String,
    val backendType: String,
    val models: List<String>
)

class LocalLlmConnector(
    private val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(1500, TimeUnit.MILLISECONDS)
        .readTimeout(45, TimeUnit.SECONDS)
        .writeTimeout(10, TimeUnit.SECONDS)
        .build()
) : McpToolProvider {

    override val id: String = "local_llm"
    override val kind: ConnectorKind = ConnectorKind.LOCAL_LLM
    override val displayName: String = "Local LLM (Ollama / llama.cpp)"

    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()

    suspend fun discoverModels(
        configuredUrl: String,
        apiKey: String = ""
    ): Result<LocalLlmDiscoveryResult> = withContext(Dispatchers.IO) {
        runCatching {
            val candidates = linkedSetOf<String>().apply {
                val primary = configuredUrl.trim().trimEnd('/')
                if (primary.isNotBlank()) add(primary)
                add("http://127.0.0.1:11434")
                add("http://127.0.0.1:8080")
                add("http://127.0.0.1:1234")
            }

            var lastError: Throwable? = null
            for (base in candidates) {
                // 1) Probe Ollama /api/tags
                val ollamaRes = runCatching {
                    val req = Request.Builder()
                        .url("$base/api/tags")
                        .apply { if (apiKey.isNotBlank()) header("Authorization", "Bearer ${apiKey.trim()}") }
                        .get()
                        .build()
                    client.newCall(req).execute().use { resp ->
                        val raw = resp.body?.string().orEmpty()
                        if (!resp.isSuccessful) error("HTTP ${resp.code}")
                        val arr = JSONObject(raw).optJSONArray("models") ?: JSONArray()
                        val models = (0 until arr.length()).mapNotNull { idx ->
                            arr.optJSONObject(idx)?.optString("name", "")?.trim()?.takeIf { it.isNotBlank() }
                        }
                        LocalLlmDiscoveryResult(base, "ollama", models)
                    }
                }
                if (ollamaRes.isSuccess) return@runCatching ollamaRes.getOrThrow()

                // 2) Probe OpenAI-compatible /v1/models
                val oaiRes = runCatching {
                    val req = Request.Builder()
                        .url("$base/v1/models")
                        .apply { if (apiKey.isNotBlank()) header("Authorization", "Bearer ${apiKey.trim()}") }
                        .get()
                        .build()
                    client.newCall(req).execute().use { resp ->
                        val raw = resp.body?.string().orEmpty()
                        if (!resp.isSuccessful) error("HTTP ${resp.code}")
                        val arr = JSONObject(raw).optJSONArray("data") ?: JSONArray()
                        val models = (0 until arr.length()).mapNotNull { idx ->
                            arr.optJSONObject(idx)?.optString("id", "")?.trim()?.takeIf { it.isNotBlank() }
                        }
                        LocalLlmDiscoveryResult(base, "openai-compatible", models)
                    }
                }
                if (oaiRes.isSuccess) return@runCatching oaiRes.getOrThrow()
                lastError = oaiRes.exceptionOrNull() ?: ollamaRes.exceptionOrNull()
            }
            throw IllegalStateException(lastError?.localizedMessage ?: "ローカル LLM サーバーが未検出です")
        }
    }

    suspend fun generateChat(
        baseUrl: String,
        model: String,
        apiKey: String,
        prompt: String
    ): Result<String> = withContext(Dispatchers.IO) {
        runCatching {
            val cleanBase = baseUrl.trim().trimEnd('/').ifBlank { "http://127.0.0.1:11434" }
            val discovered = discoverModels(cleanBase, apiKey).getOrNull()
            val effectiveBase = discovered?.activeBaseUrl ?: cleanBase
            val effectiveModel = model.trim().ifBlank {
                discovered?.models?.firstOrNull().orEmpty().ifBlank { "llama3.2" }
            }
            val isOllama = discovered?.backendType == "ollama" || effectiveBase.endsWith(":11434")

            if (isOllama) {
                val body = JSONObject().apply {
                    put("model", effectiveModel)
                    put("stream", false)
                    put("messages", JSONArray().put(JSONObject().apply {
                        put("role", "user")
                        put("content", prompt)
                    }))
                }.toString()
                val req = Request.Builder()
                    .url("$effectiveBase/api/chat")
                    .apply { if (apiKey.isNotBlank()) header("Authorization", "Bearer ${apiKey.trim()}") }
                    .post(body.toRequestBody(jsonMediaType))
                    .build()
                client.newCall(req).execute().use { resp ->
                    val raw = resp.body?.string().orEmpty()
                    if (!resp.isSuccessful) error("Ollama HTTP ${resp.code}: ${raw.take(200)}")
                    val msg = JSONObject(raw).optJSONObject("message")?.optString("content", "").orEmpty()
                    msg.ifBlank { raw }
                }
            } else {
                val body = JSONObject().apply {
                    put("model", effectiveModel)
                    put("messages", JSONArray().put(JSONObject().apply {
                        put("role", "user")
                        put("content", prompt)
                    }))
                }.toString()
                val req = Request.Builder()
                    .url("$effectiveBase/v1/chat/completions")
                    .apply { if (apiKey.isNotBlank()) header("Authorization", "Bearer ${apiKey.trim()}") }
                    .post(body.toRequestBody(jsonMediaType))
                    .build()
                client.newCall(req).execute().use { resp ->
                    val raw = resp.body?.string().orEmpty()
                    if (!resp.isSuccessful) error("Local OpenAI HTTP ${resp.code}: ${raw.take(200)}")
                    val choices = JSONObject(raw).optJSONArray("choices")
                    choices?.optJSONObject(0)?.optJSONObject("message")?.optString("content", "").orEmpty()
                        .ifBlank { raw }
                }
            }
        }
    }

    override suspend fun checkStatus(
        context: ConnectorContext,
        credentials: ExternalCredentials
    ): ConnectorStatus = discoverModels(credentials.localLlmUrl, credentials.localLlmApiKey).fold(
        onSuccess = { res ->
            val modelLabel = credentials.localLlmModel.ifBlank { res.models.firstOrNull().orEmpty().ifBlank { "default" } }
            ConnectorStatus(
                connectorId = id,
                kind = kind,
                title = displayName,
                connected = true,
                detail = "${res.backendType} (${res.activeBaseUrl}) • ${res.models.size} models [$modelLabel]",
                accountScope = context.virtualAlias
            )
        },
        onFailure = {
            ConnectorStatus(
                connectorId = id,
                kind = kind,
                title = displayName,
                connected = false,
                detail = "ローカル LLM 未検出 (${credentials.localLlmUrl.ifBlank { "127.0.0.1:11434" }})",
                accountScope = context.virtualAlias
            )
        }
    )

    override suspend fun listTools(
        context: ConnectorContext,
        credentials: ExternalCredentials
    ): Result<List<McpToolDefinition>> = Result.success(
        listOf(
            McpToolDefinition(
                name = "local_llm_discover",
                description = "ローカル Ollama / llama.cpp / OpenAI互換モデルの稼働状況とモデル一覧を検出",
                inputSchemaJson = """{"type":"object","properties":{}}""",
                providerId = id
            ),
            McpToolDefinition(
                name = "local_llm_chat",
                description = "検出済みローカル LLM にプロンプトを実行させる",
                inputSchemaJson = """{"type":"object","properties":{"prompt":{"type":"string"},"model":{"type":"string"}},"required":["prompt"]}""",
                providerId = id
            )
        )
    )

    override suspend fun callTool(
        context: ConnectorContext,
        credentials: ExternalCredentials,
        toolName: String,
        argumentsJson: JSONObject
    ): Result<McpToolExecutionResult> = runCatching {
        when (toolName) {
            "local_llm_discover" -> {
                val res = discoverModels(credentials.localLlmUrl, credentials.localLlmApiKey).getOrThrow()
                val out = JSONObject().apply {
                    put("activeBaseUrl", res.activeBaseUrl)
                    put("backendType", res.backendType)
                    put("models", JSONArray(res.models))
                }.toString(2)
                McpToolExecutionResult(ok = true, toolName = toolName, output = out, endpointUrl = res.activeBaseUrl)
            }
            "local_llm_chat" -> {
                val prompt = argumentsJson.optString("prompt", "Hello from AntiGravity MCP").ifBlank { "Status check" }
                val model = argumentsJson.optString("model", credentials.localLlmModel)
                val reply = generateChat(credentials.localLlmUrl, model, credentials.localLlmApiKey, prompt).getOrThrow()
                McpToolExecutionResult(ok = true, toolName = toolName, output = reply, endpointUrl = credentials.localLlmUrl)
            }
            else -> throw IllegalArgumentException("Unsupported Local LLM tool: $toolName")
        }
    }
}

class WebLlmConnector(
    private val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(2, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .writeTimeout(10, TimeUnit.SECONDS)
        .build()
) : McpToolProvider {

    override val id: String = "web_llm"
    override val kind: ConnectorKind = ConnectorKind.WEB_LLM
    override val displayName: String = "WebLLM (WebGPU / Bridge)"

    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()

    suspend fun generateChat(
        credentials: ExternalCredentials,
        prompt: String
    ): Result<String> {
        val bridgeUrl = credentials.webLlmBridgeUrl.trim().trimEnd('/')
        val modelId = credentials.webLlmModelId.trim().ifBlank { "Llama-3.2-1B-Instruct-q4f16_1-MLC" }
        if (bridgeUrl.isNotBlank()) {
            return withContext(Dispatchers.IO) {
                runCatching {
                    val body = JSONObject().apply {
                        put("model", modelId)
                        put("messages", JSONArray().put(JSONObject().apply {
                            put("role", "user")
                            put("content", prompt)
                        }))
                    }.toString()
                    val req = Request.Builder()
                        .url("$bridgeUrl/v1/chat/completions")
                        .post(body.toRequestBody(jsonMediaType))
                        .build()
                    client.newCall(req).execute().use { resp ->
                        val raw = resp.body?.string().orEmpty()
                        if (!resp.isSuccessful) error("WebLLM Bridge HTTP ${resp.code}: ${raw.take(200)}")
                        val choices = JSONObject(raw).optJSONArray("choices")
                        choices?.optJSONObject(0)?.optJSONObject("message")?.optString("content", "").orEmpty()
                            .ifBlank { raw }
                    }
                }
            }
        }
        return WebLlmBridgeController.generateChat(prompt, modelId)
    }

    override suspend fun checkStatus(
        context: ConnectorContext,
        credentials: ExternalCredentials
    ): ConnectorStatus {
        val bridgeUrl = credentials.webLlmBridgeUrl.trim().trimEnd('/')
        if (bridgeUrl.isNotBlank()) {
            return withContext(Dispatchers.IO) {
                runCatching {
                    val req = Request.Builder().url("$bridgeUrl/v1/models").get().build()
                    client.newCall(req).execute().use { resp ->
                        if (resp.isSuccessful) {
                            ConnectorStatus(
                                connectorId = id,
                                kind = kind,
                                title = displayName,
                                connected = true,
                                detail = "External WebLLM Bridge 接続済み ($bridgeUrl)",
                                accountScope = context.virtualAlias
                            )
                        } else {
                            ConnectorStatus(id, kind, displayName, false, "WebLLM Bridge HTTP ${resp.code}", context.virtualAlias)
                        }
                    }
                }.getOrElse { err ->
                    ConnectorStatus(id, kind, displayName, false, err.localizedMessage ?: "WebLLM Bridge 未接続", context.virtualAlias)
                }
            }
        }

        val rt = WebLlmBridgeController.state.value
        val connected = rt.engineReady || rt.webGpuSupported == true
        return ConnectorStatus(
            connectorId = id,
            kind = kind,
            title = displayName,
            connected = connected,
            detail = rt.detail,
            accountScope = context.virtualAlias
        )
    }

    override suspend fun listTools(
        context: ConnectorContext,
        credentials: ExternalCredentials
    ): Result<List<McpToolDefinition>> = Result.success(
        listOf(
            McpToolDefinition(
                name = "webllm_status",
                description = "端末内 WebGPU / WebLLM ランタイムと Bridge URL の状態を確認",
                inputSchemaJson = """{"type":"object","properties":{}}""",
                providerId = id
            ),
            McpToolDefinition(
                name = "webllm_chat",
                description = "WebGPU WebLLM または WebLLM Bridge 経由でオフライン/エッジ推論を実行",
                inputSchemaJson = """{"type":"object","properties":{"prompt":{"type":"string"}},"required":["prompt"]}""",
                providerId = id
            )
        )
    )

    override suspend fun callTool(
        context: ConnectorContext,
        credentials: ExternalCredentials,
        toolName: String,
        argumentsJson: JSONObject
    ): Result<McpToolExecutionResult> = runCatching {
        when (toolName) {
            "webllm_status" -> {
                val st = checkStatus(context, credentials)
                McpToolExecutionResult(
                    ok = st.connected,
                    toolName = toolName,
                    output = st.detail,
                    endpointUrl = credentials.webLlmBridgeUrl.ifBlank { "webview://webgpu" }
                )
            }
            "webllm_chat" -> {
                val prompt = argumentsJson.optString("prompt", "Hello WebLLM")
                val reply = generateChat(credentials, prompt).getOrThrow()
                McpToolExecutionResult(
                    ok = true,
                    toolName = toolName,
                    output = reply,
                    endpointUrl = credentials.webLlmBridgeUrl.ifBlank { "webview://webgpu" }
                )
            }
            else -> throw IllegalArgumentException("Unsupported WebLLM tool: $toolName")
        }
    }
}

class HubConnectorRegistry(
    val gitHubConnector: GitHubOAuthConnector = GitHubOAuthConnector(),
    val termuxConnector: TermuxCliConnector = TermuxCliConnector(),
    val localLlmConnector: LocalLlmConnector = LocalLlmConnector(),
    val webLlmConnector: WebLlmConnector = WebLlmConnector(),
    val remoteMcpConnector: RemoteMcpConnector = RemoteMcpConnector()
) {
    val allConnectors: List<McpToolProvider> = listOf(
        gitHubConnector,
        termuxConnector,
        localLlmConnector,
        webLlmConnector,
        remoteMcpConnector
    )

    suspend fun refreshAllStatuses(
        context: ConnectorContext,
        credentials: ExternalCredentials
    ): List<ConnectorStatus> = allConnectors.map { connector ->
        connector.checkStatus(context, credentials)
    }

    suspend fun collectAllTools(
        context: ConnectorContext,
        credentials: ExternalCredentials
    ): List<McpToolDefinition> = buildList {
        allConnectors.forEach { provider ->
            provider.listTools(context, credentials).onSuccess { addAll(it) }
        }
    }
}
