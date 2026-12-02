package com.example.data

import com.example.auth.InMemoryOAuthSessionStore
import com.example.model.AskRagCitation
import com.example.model.AskRagResult
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.ConnectionSpec
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.TimeUnit

data class ApprovalChallengeResult(
    val success: Boolean,
    val statusCode: Int,
    val approvalId: String = "",
    val actionHash: String = "",
    val challenge: String = "",
    val keyId: String = "",
    val requiresHardwareSignature: Boolean = false,
    val message: String = ""
)

data class OtpChallengeResult(
    val success: Boolean,
    val statusCode: Int,
    val orcid: String = "",
    val actionHash: String = "",
    val challenge: String = "",
    val keyId: String = "",
    val signPayload: String = "",
    val requiresHardwareSignature: Boolean = false,
    val expiresInSec: Int = 300,
    val message: String = ""
)

data class OtpVerifyResult(
    val success: Boolean,
    val statusCode: Int,
    val otpGrantToken: String = "",
    val orcid: String = "",
    val actionHash: String = "",
    val singleUse: Boolean = true,
    val message: String = ""
)

data class SubagentSpawnResult(
    val success: Boolean,
    val statusCode: Int,
    val runId: String = "",
    val targetEnv: String = "",
    val blueprintHash: String = "",
    val variablesMutable: Boolean = false,
    val singleUse: Boolean = true,
    val singleUseSecret: String = "",
    val expiresAtMs: Long = 0L,
    val code: String = "",
    val action: String = "",
    val message: String = ""
)

data class SubagentReportResult(
    val success: Boolean,
    val statusCode: Int,
    val runId: String = "",
    val destroyed: Boolean = false,
    val secretRevoked: Boolean = false,
    val sandboxPassed: Boolean = false,
    val attempt: Int = 0,
    val action: String = "",
    val incidentId: String = "",
    val message: String = ""
)

data class SolutionCompleteResult(
    val success: Boolean,
    val statusCode: Int,
    val blueprintHash: String = "",
    val purgedBundlesCount: Int = 0,
    val retainedMainTfMetadata: Boolean = true,
    val auditHash: String = "",
    val traceId: String = "",
    val message: String = ""
)

class OrchestrationExtendedClient(
    private val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .connectionSpecs(listOf(ConnectionSpec.MODERN_TLS, ConnectionSpec.CLEARTEXT))
        .build()
) {
    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()

    suspend fun registerHardwarePublicKey(
        baseUrl: String,
        bearerToken: String,
        firebaseIdToken: String?,
        keyId: String,
        spkiB64: String,
        alg: String = "ECDSA_P256_SHA256"
    ): BridgeCallResult = withContext(Dispatchers.IO) {
        val cleanBase = normalizeUrl(baseUrl)
        val payload = JSONObject().apply {
            put("keyId", keyId)
            put("spkiB64", spkiB64)
            put("alg", alg)
        }.toString()
        executePost("$cleanBase/v1/approvals/register-key", bearerToken, firebaseIdToken, payload) { code, raw ->
            val json = runCatching { JSONObject(raw) }.getOrNull()
            val ok = code in 200..299 && (json?.optBoolean("ok", true) == true)
            val serverKeyId = json?.optString("keyId").orEmpty().ifBlank { keyId }
            BridgeCallResult(
                success = ok,
                statusCode = code,
                message = if (ok) {
                    "ハードウェア ECDSA P-256 公開鍵を登録しました (Key: $serverKeyId)"
                } else {
                    "生体署名鍵の登録失敗 (HTTP $code: ${raw.take(120)})"
                }
            )
        }
    }

    suspend fun requestApprovalChallenge(
        baseUrl: String,
        bearerToken: String,
        firebaseIdToken: String?,
        approvalId: String
    ): ApprovalChallengeResult = withContext(Dispatchers.IO) {
        val cleanBase = normalizeUrl(baseUrl)
        val payload = JSONObject().apply { put("approvalId", approvalId) }.toString()
        try {
            val builder = Request.Builder()
                .url("$cleanBase/v1/approvals/challenge")
                .header("traceparent", newTraceparent())
                .applyOrchestrationAuth(bearerToken, firebaseIdToken)
                .post(payload.toRequestBody(jsonMediaType))
            client.newCall(builder.build()).execute().use { resp ->
                val raw = resp.body?.string().orEmpty()
                val json = runCatching { JSONObject(raw) }.getOrNull()
                val ok = resp.code in 200..299 && (json?.optBoolean("ok", false) == true)
                ApprovalChallengeResult(
                    success = ok,
                    statusCode = resp.code,
                    approvalId = json?.optString("approvalId").orEmpty().ifBlank { approvalId },
                    actionHash = json?.optString("actionHash").orEmpty(),
                    challenge = json?.optString("challenge").orEmpty(),
                    keyId = json?.optString("keyId").orEmpty(),
                    requiresHardwareSignature = json?.optBoolean("requiresHardwareSignature", false) ?: false,
                    message = if (ok) "Challenge issued" else "チャレンジ取得失敗 (HTTP ${resp.code}: ${raw.take(120)})"
                )
            }
        } catch (e: Exception) {
            ApprovalChallengeResult(
                success = false,
                statusCode = 0,
                approvalId = approvalId,
                message = e.localizedMessage ?: "チャレンジ通信エラー"
            )
        }
    }

    suspend fun askAuditKnowledge(
        baseUrl: String,
        bearerToken: String,
        firebaseIdToken: String?,
        question: String
    ): AskRagResult = withContext(Dispatchers.IO) {
        val cleanBase = normalizeUrl(baseUrl)
        val cleanQ = question.trim()
        val payload = JSONObject().apply { put("question", cleanQ) }.toString()
        try {
            val builder = Request.Builder()
                .url("$cleanBase/v1/ask")
                .header("traceparent", newTraceparent())
                .applyOrchestrationAuth(bearerToken, firebaseIdToken)
                .post(payload.toRequestBody(jsonMediaType))
            client.newCall(builder.build()).execute().use { resp ->
                val raw = resp.body?.string().orEmpty()
                val json = runCatching { JSONObject(raw) }.getOrNull()
                val ok = resp.code in 200..299 && (json?.optBoolean("ok", false) == true)
                val citationsArr = json?.optJSONArray("citations")
                val citations = if (citationsArr != null) {
                    (0 until citationsArr.length()).mapNotNull { i ->
                        val item = citationsArr.optJSONObject(i) ?: return@mapNotNull null
                        AskRagCitation(
                            traceId = item.optString("traceId", "-"),
                            source = item.optString("source", "audit"),
                            summary = item.optString("summary", ""),
                            score = item.optDouble("score", 0.0)
                        )
                    }
                } else emptyList()
                AskRagResult(
                    ok = ok,
                    question = cleanQ,
                    answer = json?.optString("answer").orEmpty().ifBlank {
                        if (ok) "該当する監査ログが見つかりませんでした。" else "RAG 検索エラー (HTTP ${resp.code})"
                    },
                    citations = citations,
                    usedEmbeddings = json?.optBoolean("usedEmbeddings", false) ?: false,
                    traceId = json?.optString("traceId").orEmpty(),
                    statusMessage = if (ok) {
                        "監査知識RAG検索完了 (引用 ${citations.size}件)"
                    } else {
                        "RAG 照会失敗 (HTTP ${resp.code}: ${raw.take(120)})"
                    }
                )
            }
        } catch (e: Exception) {
            AskRagResult(
                ok = false,
                question = cleanQ,
                answer = e.localizedMessage ?: "通信エラー",
                statusMessage = "RAG 通信エラー: ${e.localizedMessage ?: "Unknown"}"
            )
        }
    }

    suspend fun bindOrcidAnchor(
        baseUrl: String,
        bearerToken: String,
        firebaseIdToken: String?,
        orcid: String,
        displayName: String,
        verifyPublic: Boolean = true
    ): BridgeCallResult = withContext(Dispatchers.IO) {
        val cleanBase = normalizeUrl(baseUrl)
        val payload = JSONObject().apply {
            put("orcid", orcid.trim())
            if (displayName.isNotBlank()) put("displayName", displayName.trim())
            put("verifyPublic", verifyPublic)
        }.toString()
        executePost("$cleanBase/v1/orcid/anchor", bearerToken, firebaseIdToken, payload) { code, raw ->
            val json = runCatching { JSONObject(raw) }.getOrNull()
            val ok = code in 200..299 && (json?.optBoolean("ok", false) == true)
            val anchor = json?.optJSONObject("anchor")
            val boundOrcid = anchor?.optString("orcid").orEmpty().ifBlank { orcid.trim() }
            val pubVerified = anchor?.optBoolean("publicVerified", false) ?: false
            BridgeCallResult(
                success = ok,
                statusCode = code,
                message = if (ok) {
                    "ORCID アンカー紐付け完了: $boundOrcid (Zero-Secret検証済${if (pubVerified) "・公開ID確認済" else ""})"
                } else {
                    val err = json?.optString("error").orEmpty().ifBlank { raw.take(140) }
                    "ORCID 登録拒否 (HTTP $code): $err"
                }
            )
        }
    }

    suspend fun requestOtpChallenge(
        baseUrl: String,
        bearerToken: String,
        firebaseIdToken: String?,
        orcid: String,
        targetEnv: String = "production",
        blueprintHash: String = "main.tf",
        action: String = "subagent_spawn_production"
    ): OtpChallengeResult = withContext(Dispatchers.IO) {
        val cleanBase = normalizeUrl(baseUrl)
        val payload = JSONObject().apply {
            put("orcid", orcid.trim())
            put("action", action)
            put("targetEnv", targetEnv)
            put("blueprintHash", blueprintHash)
        }.toString()
        try {
            val builder = Request.Builder()
                .url("$cleanBase/v1/auth/otp-challenge")
                .header("traceparent", newTraceparent())
                .applyOrchestrationAuth(bearerToken, firebaseIdToken)
                .post(payload.toRequestBody(jsonMediaType))
            client.newCall(builder.build()).execute().use { resp ->
                val raw = resp.body?.string().orEmpty()
                val json = runCatching { JSONObject(raw) }.getOrNull()
                val ok = resp.code in 200..299 && (json?.optBoolean("ok", false) == true)
                val resolvedOrcid = json?.optString("orcid").orEmpty().ifBlank { orcid.trim() }
                val actionHash = json?.optString("actionHash").orEmpty()
                val challenge = json?.optString("challenge").orEmpty()
                val signPayload = json?.optString("signPayload").orEmpty()
                    .ifBlank { if (actionHash.isNotBlank() && challenge.isNotBlank()) "$resolvedOrcid|$actionHash|$challenge" else "" }
                OtpChallengeResult(
                    success = ok,
                    statusCode = resp.code,
                    orcid = resolvedOrcid,
                    actionHash = actionHash,
                    challenge = challenge,
                    keyId = json?.optString("keyId").orEmpty(),
                    signPayload = signPayload,
                    requiresHardwareSignature = json?.optBoolean("requiresHardwareSignature", false) ?: false,
                    expiresInSec = json?.optInt("expiresInSec", 300) ?: 300,
                    message = if (ok) {
                        "OTP Challenge 発行済"
                    } else {
                        val err = json?.optString("error").orEmpty().ifBlank { raw.take(140) }
                        "OTP Challenge 失敗 (HTTP ${resp.code}): $err"
                    }
                )
            }
        } catch (e: Exception) {
            OtpChallengeResult(
                success = false,
                statusCode = 0,
                orcid = orcid.trim(),
                message = e.localizedMessage ?: "OTP Challenge 通信エラー"
            )
        }
    }

    suspend fun verifyOtpPass(
        baseUrl: String,
        bearerToken: String,
        firebaseIdToken: String?,
        orcid: String,
        actionHash: String,
        challenge: String,
        signatureB64: String
    ): OtpVerifyResult = withContext(Dispatchers.IO) {
        val cleanBase = normalizeUrl(baseUrl)
        val payload = JSONObject().apply {
            put("orcid", orcid.trim())
            put("actionHash", actionHash)
            put("challenge", challenge)
            put("signatureB64", signatureB64)
        }.toString()
        try {
            val builder = Request.Builder()
                .url("$cleanBase/v1/auth/otp-verify")
                .header("traceparent", newTraceparent())
                .applyOrchestrationAuth(bearerToken, firebaseIdToken)
                .post(payload.toRequestBody(jsonMediaType))
            client.newCall(builder.build()).execute().use { resp ->
                val raw = resp.body?.string().orEmpty()
                val json = runCatching { JSONObject(raw) }.getOrNull()
                val ok = resp.code in 200..299 && (json?.optBoolean("ok", false) == true)
                OtpVerifyResult(
                    success = ok,
                    statusCode = resp.code,
                    otpGrantToken = json?.optString("otpGrantToken").orEmpty(),
                    orcid = json?.optString("orcid").orEmpty().ifBlank { orcid.trim() },
                    actionHash = json?.optString("actionHash").orEmpty().ifBlank { actionHash },
                    singleUse = json?.optBoolean("singleUse", true) ?: true,
                    message = if (ok) {
                        "ORCID+FIDO ワンタイムパス発行済"
                    } else {
                        val err = json?.optString("error").orEmpty().ifBlank { raw.take(140) }
                        "OTP 署名検証失敗 (HTTP ${resp.code}): $err"
                    }
                )
            }
        } catch (e: Exception) {
            OtpVerifyResult(
                success = false,
                statusCode = 0,
                orcid = orcid.trim(),
                actionHash = actionHash,
                message = e.localizedMessage ?: "OTP 検証通信エラー"
            )
        }
    }

    suspend fun spawnSubagent(
        baseUrl: String,
        bearerToken: String,
        firebaseIdToken: String?,
        targetEnv: String,
        blueprintHash: String,
        task: String,
        timeoutSec: Int = 120,
        otpGrantToken: String? = null,
        approvalId: String? = null
    ): SubagentSpawnResult = withContext(Dispatchers.IO) {
        val cleanBase = normalizeUrl(baseUrl)
        val payload = JSONObject().apply {
            put("targetEnv", targetEnv)
            put("blueprintHash", blueprintHash)
            put("task", task)
            put("timeoutSec", timeoutSec)
            if (!otpGrantToken.isNullOrBlank()) put("otpGrantToken", otpGrantToken)
            if (!approvalId.isNullOrBlank()) put("approvalId", approvalId)
        }.toString()
        try {
            val builder = Request.Builder()
                .url("$cleanBase/v1/orchestrate/subagent/spawn")
                .header("traceparent", newTraceparent())
                .applyOrchestrationAuth(bearerToken, firebaseIdToken)
                .post(payload.toRequestBody(jsonMediaType))
            client.newCall(builder.build()).execute().use { resp ->
                val raw = resp.body?.string().orEmpty()
                val json = runCatching { JSONObject(raw) }.getOrNull()
                val ok = resp.code in 200..299 && (json?.optBoolean("ok", false) == true)
                val codeStr = json?.optString("code").orEmpty()
                val actionStr = json?.optString("action").orEmpty()
                val errStr = json?.optString("error").orEmpty().ifBlank { raw.take(150) }
                SubagentSpawnResult(
                    success = ok,
                    statusCode = resp.code,
                    runId = json?.optString("runId").orEmpty(),
                    targetEnv = json?.optString("targetEnv").orEmpty().ifBlank { targetEnv },
                    blueprintHash = json?.optString("blueprintHash").orEmpty().ifBlank { blueprintHash },
                    variablesMutable = json?.optBoolean("variablesMutable", false) ?: false,
                    singleUse = json?.optBoolean("singleUse", true) ?: true,
                    singleUseSecret = json?.optString("singleUseSecret").orEmpty(),
                    expiresAtMs = json?.optLong("expiresAtMs", 0L) ?: 0L,
                    code = codeStr,
                    action = actionStr,
                    message = if (ok) {
                        "使い捨てサブエージェント起動 (${json?.optString("runId")} / $targetEnv / 変数ロック)"
                    } else {
                        val prefix = listOfNotNull(codeStr.ifBlank { null }, actionStr.ifBlank { null }).joinToString("/")
                        if (prefix.isNotBlank()) "起動ブロック [$prefix] (HTTP ${resp.code}): $errStr"
                        else "起動ブロック (HTTP ${resp.code}): $errStr"
                    }
                )
            }
        } catch (e: Exception) {
            SubagentSpawnResult(
                success = false,
                statusCode = 0,
                targetEnv = targetEnv,
                blueprintHash = blueprintHash,
                message = e.localizedMessage ?: "Sub-Agent 起動通信エラー"
            )
        }
    }

    suspend fun reportSubagent(
        baseUrl: String,
        bearerToken: String,
        firebaseIdToken: String?,
        runId: String,
        executionSecret: String?,
        ok: Boolean,
        timedOut: Boolean = false,
        summary: String = "",
        rawError: String = ""
    ): SubagentReportResult = withContext(Dispatchers.IO) {
        val cleanBase = normalizeUrl(baseUrl)
        val payload = JSONObject().apply {
            put("runId", runId)
            if (!executionSecret.isNullOrBlank()) put("executionSecret", executionSecret)
            put("ok", ok)
            put("timedOut", timedOut)
            if (summary.isNotBlank()) put("summary", summary)
            if (rawError.isNotBlank()) put("rawError", rawError)
        }.toString()
        try {
            val builder = Request.Builder()
                .url("$cleanBase/v1/orchestrate/subagent/report")
                .header("traceparent", newTraceparent())
                .applyOrchestrationAuth(bearerToken, firebaseIdToken)
                .post(payload.toRequestBody(jsonMediaType))
            client.newCall(builder.build()).execute().use { resp ->
                val raw = resp.body?.string().orEmpty()
                val json = runCatching { JSONObject(raw) }.getOrNull()
                val success = resp.code in 200..299 && (json?.optBoolean("ok", false) == true)
                val actionStr = json?.optString("action").orEmpty()
                val incidentId = json?.optString("incidentId").orEmpty()
                val destroyed = json?.optBoolean("destroyed", false) ?: false
                val secretRevoked = json?.optBoolean("secretRevoked", false) ?: false
                val sandboxPassed = json?.optBoolean("sandboxPassed", false) ?: false
                val attempt = json?.optInt("attempt", 0) ?: 0
                val errStr = json?.optString("error").orEmpty().ifBlank { raw.take(150) }
                val msg = when {
                    !success -> "報告失敗 (HTTP ${resp.code}): $errStr"
                    ok -> "Sub-Agent $runId 完了・即座破棄 & シークレット失効済${if (sandboxPassed) " (Sandbox合格記録)" else ""}"
                    actionStr == "STOP_AND_INVESTIGATE_EXTERNAL" -> "2回失敗により停止 ($actionStr / Incident: $incidentId)・通知送信済"
                    else -> "失敗報告 #$attempt 記録・ErrorBundle 圧縮保存済 ($actionStr)"
                }
                SubagentReportResult(
                    success = success,
                    statusCode = resp.code,
                    runId = json?.optString("runId").orEmpty().ifBlank { runId },
                    destroyed = destroyed,
                    secretRevoked = secretRevoked,
                    sandboxPassed = sandboxPassed,
                    attempt = attempt,
                    action = actionStr,
                    incidentId = incidentId,
                    message = msg
                )
            }
        } catch (e: Exception) {
            SubagentReportResult(
                success = false,
                statusCode = 0,
                runId = runId,
                message = e.localizedMessage ?: "Sub-Agent 報告通信エラー"
            )
        }
    }

    suspend fun completeSolution(
        baseUrl: String,
        bearerToken: String,
        firebaseIdToken: String?,
        blueprintHash: String,
        solutionTitle: String
    ): SolutionCompleteResult = withContext(Dispatchers.IO) {
        val cleanBase = normalizeUrl(baseUrl)
        val payload = JSONObject().apply {
            put("blueprintHash", blueprintHash)
            put("solutionTitle", solutionTitle)
        }.toString()
        try {
            val builder = Request.Builder()
                .url("$cleanBase/v1/orchestrate/solution-complete")
                .header("traceparent", newTraceparent())
                .applyOrchestrationAuth(bearerToken, firebaseIdToken)
                .post(payload.toRequestBody(jsonMediaType))
            client.newCall(builder.build()).execute().use { resp ->
                val raw = resp.body?.string().orEmpty()
                val json = runCatching { JSONObject(raw) }.getOrNull()
                val ok = resp.code in 200..299 && (json?.optBoolean("ok", false) == true)
                val purged = json?.optInt("purgedBundlesCount", 0) ?: 0
                val auditHash = json?.optString("auditHash").orEmpty()
                SolutionCompleteResult(
                    success = ok,
                    statusCode = resp.code,
                    blueprintHash = json?.optString("blueprintHash").orEmpty().ifBlank { blueprintHash },
                    purgedBundlesCount = purged,
                    retainedMainTfMetadata = json?.optBoolean("retainedMainTfMetadata", true) ?: true,
                    auditHash = auditHash,
                    traceId = json?.optString("traceId").orEmpty(),
                    message = if (ok) {
                        "ソリューション完了: 失敗ログ ${purged}件を消去し main.tf メタデータと監査ハッシュを保持しました"
                    } else {
                        val err = json?.optString("error").orEmpty().ifBlank { raw.take(140) }
                        "ソリューション完了処理失敗 (HTTP ${resp.code}): $err"
                    }
                )
            }
        } catch (e: Exception) {
            SolutionCompleteResult(
                success = false,
                statusCode = 0,
                blueprintHash = blueprintHash,
                message = e.localizedMessage ?: "ソリューション完了通信エラー"
            )
        }
    }

    private fun newTraceparent(): String {
        val traceHex = UUID.randomUUID().toString().replace("-", "").lowercase()
        val spanHex = UUID.randomUUID().toString().replace("-", "").take(16).lowercase()
        return "00-$traceHex-$spanHex-01"
    }

    private fun Request.Builder.applyOrchestrationAuth(
        bearerToken: String,
        firebaseIdToken: String?
    ): Request.Builder {
        val session = InMemoryOAuthSessionStore.currentSession
        val effectiveIdToken = firebaseIdToken?.trim().orEmpty().ifBlank { session?.idToken.orEmpty() }
        val cleanBearer = bearerToken.trim()
        val accountTok = if (cleanBearer.split(".").size == 2) cleanBearer else ""

        session?.virtualAlias?.takeIf { it.isNotBlank() }?.let { header("X-Virtual-Alias", it) }
        if (accountTok.isNotBlank()) {
            header("X-Account-Token", accountTok)
        }
        if (cleanBearer.isNotBlank()) {
            header("Authorization", "Bearer $cleanBearer")
        } else if (effectiveIdToken.isNotBlank()) {
            header("Authorization", "Bearer $effectiveIdToken")
        }
        if (effectiveIdToken.isNotBlank()) {
            header("X-Google-Id-Token", effectiveIdToken)
            header("X-Firebase-Token", effectiveIdToken)
        }
        return this
    }

    private fun executePost(
        url: String,
        bearerToken: String,
        firebaseIdToken: String?,
        payload: String,
        mapper: (Int, String) -> BridgeCallResult
    ): BridgeCallResult {
        return try {
            val builder = Request.Builder()
                .url(url)
                .header("traceparent", newTraceparent())
                .applyOrchestrationAuth(bearerToken, firebaseIdToken)
                .post(payload.toRequestBody(jsonMediaType))
            client.newCall(builder.build()).execute().use { resp ->
                mapper(resp.code, resp.body?.string().orEmpty())
            }
        } catch (e: Exception) {
            BridgeCallResult(false, 0, e.localizedMessage ?: "Request failed")
        }
    }

    private fun normalizeUrl(raw: String): String {
        val trimmed = raw.trim().ifBlank { "https://gc2223.com" }
        val withScheme = if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) trimmed else "https://$trimmed"
        return withScheme.trimEnd('/')
    }
}
