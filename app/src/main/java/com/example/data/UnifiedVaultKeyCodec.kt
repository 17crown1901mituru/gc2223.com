package com.example.data

import android.util.Base64
import com.example.model.ExternalCredentials
import com.example.model.McpEndpointEntry
import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec

data class UnifiedBundlePayload(
    val virtualAlias: String,
    val selectedGeminiModel: String,
    val credentials: ExternalCredentials
)

/**
 * Encodes all workflow credentials, OAuth tokens, Local LLM, WebLLM, and MCP endpoints
 * into a single portable encrypted "original key" string (`ag1.<salt>.<iv>.<ciphertext>`),
 * using PBKDF2WithHmacSHA256 + AES-256-GCM.
 */
object UnifiedVaultKeyCodec {
    private const val PREFIX = "ag1"
    private const val PBKDF2_ITERATIONS = 100_000
    private const val KEY_BITS = 256
    private const val SALT_BYTES = 16
    private const val IV_BYTES = 12
    private const val GCM_TAG_BITS = 128

    fun encodeUnifiedKey(
        credentials: ExternalCredentials,
        virtualAlias: String,
        selectedGeminiModel: String,
        passphrase: String
    ): Result<String> = runCatching {
        val cleanSecret = passphrase.trim().ifBlank { virtualAlias.trim() }
        require(cleanSecret.length >= 6) {
            "統合キー暗号化には6文字以上のパスフレーズまたは仮想エイリアスが必要です"
        }

        val mcpArr = JSONArray().apply {
            credentials.mcpEndpoints.forEach { ep ->
                if (ep.url.isNotBlank()) {
                    put(JSONObject().apply {
                        put("id", ep.id)
                        put("label", ep.label)
                        put("url", ep.url)
                        put("bearerToken", ep.bearerToken)
                        put("isActive", ep.isActive)
                    })
                }
            }
        }

        val json = JSONObject().apply {
            put("v", 1)
            put("virtualAlias", virtualAlias.trim())
            put("selectedGeminiModel", selectedGeminiModel.trim())
            put("gc2223Endpoint", credentials.gc2223Endpoint.trim())
            put("gc2223BearerToken", credentials.gc2223BearerToken.trim())
            put("cloudflareApiToken", credentials.cloudflareApiToken.trim())
            put("cloudflareAccountId", credentials.cloudflareAccountId.trim())
            put("githubPat", credentials.githubPat.trim())
            put("githubOwnerRepo", credentials.githubOwnerRepo.trim())
            put("githubWorkflowFile", credentials.githubWorkflowFile.trim())
            put("githubOAuthClientId", credentials.githubOAuthClientId.trim())
            put("githubAccountLogin", credentials.githubAccountLogin.trim())
            put("githubSelectedOrg", credentials.githubSelectedOrg.trim())
            put("gcpProjectId", credentials.gcpProjectId.trim())
            put("gcpApiKeyOrToken", credentials.gcpApiKeyOrToken.trim())
            put("gcpBillingAccountId", credentials.gcpBillingAccountId.trim())
            put("termuxAgentUrl", credentials.termuxAgentUrl.trim())
            put("termuxAgentToken", credentials.termuxAgentToken.trim())
            put("localLlmUrl", credentials.localLlmUrl.trim())
            put("localLlmModel", credentials.localLlmModel.trim())
            put("localLlmApiKey", credentials.localLlmApiKey.trim())
            put("webLlmBridgeUrl", credentials.webLlmBridgeUrl.trim())
            put("webLlmModelId", credentials.webLlmModelId.trim())
            put("mcpEndpoints", mcpArr)
        }.toString()

        val rng = SecureRandom()
        val salt = ByteArray(SALT_BYTES).also { rng.nextBytes(it) }
        val iv = ByteArray(IV_BYTES).also { rng.nextBytes(it) }
        val aesKey = deriveKey(cleanSecret, salt)

        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, aesKey, GCMParameterSpec(GCM_TAG_BITS, iv))
        val ciphertext = cipher.doFinal(json.toByteArray(Charsets.UTF_8))

        listOf(
            PREFIX,
            b64UrlEncode(salt),
            b64UrlEncode(iv),
            b64UrlEncode(ciphertext)
        ).joinToString(".")
    }

    fun decodeUnifiedKey(
        unifiedKey: String,
        passphrase: String
    ): Result<UnifiedBundlePayload> = runCatching {
        val parts = unifiedKey.trim().split(".")
        require(parts.size == 4 && parts[0] == PREFIX) {
            "統合キー形式が不正です（ag1.<salt>.<iv>.<payload> が必要です）"
        }
        val cleanSecret = passphrase.trim()
        require(cleanSecret.isNotBlank()) { "復号パスフレーズ（または元の仮想エイリアス）を入力してください" }

        val salt = b64UrlDecode(parts[1])
        val iv = b64UrlDecode(parts[2])
        val ciphertext = b64UrlDecode(parts[3])
        val aesKey = deriveKey(cleanSecret, salt)

        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, aesKey, GCMParameterSpec(GCM_TAG_BITS, iv))
        val plaintext = String(cipher.doFinal(ciphertext), Charsets.UTF_8)
        val json = JSONObject(plaintext)

        val endpoint = json.optString("gc2223Endpoint", "https://gc2223.com").ifBlank { "https://gc2223.com" }
        val mcpArr = json.optJSONArray("mcpEndpoints")
        val mcpList = mutableListOf<McpEndpointEntry>()
        if (mcpArr != null) {
            for (i in 0 until mcpArr.length()) {
                val obj = mcpArr.optJSONObject(i) ?: continue
                val url = obj.optString("url", "").trim().trimEnd('/')
                if (url.isBlank()) continue
                mcpList.add(
                    McpEndpointEntry(
                        id = obj.optString("id", "mcp_$i"),
                        label = obj.optString("label", url),
                        url = url,
                        bearerToken = obj.optString("bearerToken", ""),
                        isActive = obj.optBoolean("isActive", false)
                    )
                )
            }
        }
        if (mcpList.isEmpty()) {
            mcpList.add(
                McpEndpointEntry(
                    id = "default_gc2223",
                    label = "gc2223.com Stateless MCP",
                    url = endpoint,
                    isActive = true
                )
            )
        }

        val creds = ExternalCredentials(
            gc2223Endpoint = endpoint,
            gc2223BearerToken = json.optString("gc2223BearerToken", ""),
            cloudflareApiToken = json.optString("cloudflareApiToken", ""),
            cloudflareAccountId = json.optString("cloudflareAccountId", ""),
            githubPat = json.optString("githubPat", ""),
            githubOwnerRepo = json.optString("githubOwnerRepo", "gc2223-com/gc2223_workspace")
                .ifBlank { "gc2223-com/gc2223_workspace" },
            githubWorkflowFile = json.optString("githubWorkflowFile", "android-apk-build.yml")
                .ifBlank { "android-apk-build.yml" },
            githubOAuthClientId = json.optString("githubOAuthClientId", ""),
            githubAccountLogin = json.optString("githubAccountLogin", ""),
            githubSelectedOrg = json.optString("githubSelectedOrg", "gc2223-com")
                .ifBlank { "gc2223-com" },
            gcpProjectId = json.optString("gcpProjectId", ""),
            gcpApiKeyOrToken = json.optString("gcpApiKeyOrToken", ""),
            gcpBillingAccountId = json.optString("gcpBillingAccountId", ""),
            termuxAgentUrl = json.optString("termuxAgentUrl", "http://127.0.0.1:8787")
                .ifBlank { "http://127.0.0.1:8787" },
            termuxAgentToken = json.optString("termuxAgentToken", ""),
            localLlmUrl = json.optString("localLlmUrl", "http://127.0.0.1:11434")
                .ifBlank { "http://127.0.0.1:11434" },
            localLlmModel = json.optString("localLlmModel", ""),
            localLlmApiKey = json.optString("localLlmApiKey", ""),
            webLlmBridgeUrl = json.optString("webLlmBridgeUrl", ""),
            webLlmModelId = json.optString("webLlmModelId", "Llama-3.2-1B-Instruct-q4f16_1-MLC")
                .ifBlank { "Llama-3.2-1B-Instruct-q4f16_1-MLC" },
            unifiedKeyId = fingerprint(unifiedKey),
            mcpEndpoints = mcpList
        )

        UnifiedBundlePayload(
            virtualAlias = json.optString("virtualAlias", ""),
            selectedGeminiModel = json.optString("selectedGeminiModel", ""),
            credentials = creds
        )
    }

    fun fingerprint(unifiedKey: String): String {
        if (unifiedKey.isBlank()) return ""
        val digest = MessageDigest.getInstance("SHA-256").digest(unifiedKey.toByteArray(Charsets.UTF_8))
        return "agk_" + digest.take(6).joinToString("") { "%02x".format(it) }
    }

    private fun deriveKey(passphrase: String, salt: ByteArray): SecretKeySpec {
        val factory = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
        val spec = PBEKeySpec(passphrase.toCharArray(), salt, PBKDF2_ITERATIONS, KEY_BITS)
        val raw = factory.generateSecret(spec).encoded
        return SecretKeySpec(raw, "AES")
    }

    private fun b64UrlEncode(bytes: ByteArray): String =
        Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)

    private fun b64UrlDecode(text: String): ByteArray =
        Base64.decode(text, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
}
