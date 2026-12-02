package com.example.admin.data

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import com.example.admin.model.AdminCredentials
import com.example.admin.model.AdminDefaults
import org.json.JSONArray
import java.security.KeyStore
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec

class AdminSecurityVault(context: Context) {

    private val prefs: SharedPreferences =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    private val appContext = context.applicationContext

    fun hasPasscodeConfigured(): Boolean {
        val hash = prefs.getString(KEY_PASSCODE_HASH, "").orEmpty()
        val salt = prefs.getString(KEY_PASSCODE_SALT, "").orEmpty()
        return hash.isNotBlank() && salt.isNotBlank()
    }

    fun setPasscode(rawPasscode: String): Result<Unit> {
        val trimmed = rawPasscode.trim()
        if (trimmed.length < 6) {
            return Result.failure(IllegalArgumentException("管理者パスコードは6文字以上で設定してください"))
        }
        val salt = ByteArray(16).also { SecureRandom().nextBytes(it) }
        val hash = pbkdf2Hash(trimmed, salt)
        prefs.edit()
            .putString(KEY_PASSCODE_SALT, Base64.encodeToString(salt, Base64.NO_WRAP))
            .putString(KEY_PASSCODE_HASH, Base64.encodeToString(hash, Base64.NO_WRAP))
            .apply()
        return Result.success(Unit)
    }

    fun verifyPasscode(rawPasscode: String): Boolean {
        val saltB64 = prefs.getString(KEY_PASSCODE_SALT, "").orEmpty()
        val hashB64 = prefs.getString(KEY_PASSCODE_HASH, "").orEmpty()
        if (saltB64.isBlank() || hashB64.isBlank()) return false
        val salt = Base64.decode(saltB64, Base64.NO_WRAP)
        val expected = Base64.decode(hashB64, Base64.NO_WRAP)
        val actual = pbkdf2Hash(rawPasscode.trim(), salt)
        return MessageDigest.isEqual(expected, actual)
    }

    fun clearPasscode() {
        prefs.edit()
            .remove(KEY_PASSCODE_SALT)
            .remove(KEY_PASSCODE_HASH)
            .apply()
    }

    fun saveCredentials(creds: AdminCredentials) {
        prefs.edit()
            .putString(KEY_GC_ENDPOINT, creds.gc2223Endpoint.trim().ifBlank { AdminDefaults.DEFAULT_GC2223_ENDPOINT })
            .putString(KEY_DEV_ENDPOINT, creds.devEndpoint.trim().ifBlank { AdminDefaults.DEFAULT_DEV_ENDPOINT })
            .putString(KEY_ADMIN_TOKEN, sealSecret(creds.adminBearerToken.trim()))
            .putString(KEY_CF_ACCOUNT_ID, creds.cloudflareAccountId.trim().ifBlank { AdminDefaults.DEFAULT_CLOUDFLARE_ACCOUNT_ID })
            .putString(KEY_CF_TOKEN, sealSecret(creds.cloudflareApiToken.trim()))
            .putString(KEY_GH_PAT, sealSecret(creds.githubPat.trim()))
            .putString(KEY_GH_REPO, creds.githubRepo.trim())
            .apply()
    }

    fun loadCredentials(): AdminCredentials {
        return AdminCredentials(
            gc2223Endpoint = prefs.getString(KEY_GC_ENDPOINT, AdminDefaults.DEFAULT_GC2223_ENDPOINT)
                .orEmpty().ifBlank { AdminDefaults.DEFAULT_GC2223_ENDPOINT },
            devEndpoint = prefs.getString(KEY_DEV_ENDPOINT, AdminDefaults.DEFAULT_DEV_ENDPOINT)
                .orEmpty().ifBlank { AdminDefaults.DEFAULT_DEV_ENDPOINT },
            adminBearerToken = unsealSecret(prefs.getString(KEY_ADMIN_TOKEN, "").orEmpty()),
            cloudflareAccountId = prefs.getString(KEY_CF_ACCOUNT_ID, AdminDefaults.DEFAULT_CLOUDFLARE_ACCOUNT_ID)
                .orEmpty().ifBlank { AdminDefaults.DEFAULT_CLOUDFLARE_ACCOUNT_ID },
            cloudflareApiToken = unsealSecret(prefs.getString(KEY_CF_TOKEN, "").orEmpty()),
            githubPat = unsealSecret(prefs.getString(KEY_GH_PAT, "").orEmpty()),
            githubRepo = prefs.getString(KEY_GH_REPO, "").orEmpty()
        )
    }

    fun loadManualInboxes(): List<String> {
        val raw = prefs.getString(KEY_MANUAL_INBOXES, null) ?: return AdminDefaults.DEFAULT_MANUAL_INBOXES
        return runCatching {
            val arr = JSONArray(raw)
            buildList {
                for (i in 0 until arr.length()) {
                    val item = arr.optString(i).trim()
                    if (item.isNotBlank() && !contains(item)) add(item)
                }
            }.ifEmpty { AdminDefaults.DEFAULT_MANUAL_INBOXES }
        }.getOrElse { AdminDefaults.DEFAULT_MANUAL_INBOXES }
    }

    fun saveManualInboxes(inboxes: List<String>) {
        val clean = inboxes.map { it.trim() }.filter { it.isNotBlank() }.distinct()
            .ifEmpty { AdminDefaults.DEFAULT_MANUAL_INBOXES }
        val arr = JSONArray().apply { clean.forEach { put(it) } }
        prefs.edit().putString(KEY_MANUAL_INBOXES, arr.toString()).apply()
    }

    private fun pbkdf2Hash(passcode: String, salt: ByteArray): ByteArray {
        val spec = PBEKeySpec(passcode.toCharArray(), salt, PBKDF2_ITERATIONS, 256)
        return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
    }

    private fun getOrCreateKeystoreSecretKey(): SecretKey? {
        return runCatching {
            val ks = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }
            val existing = ks.getKey(KEYSTORE_ALIAS, null) as? SecretKey
            if (existing != null) return@runCatching existing
            val keyGen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER)
            val spec = KeyGenParameterSpec.Builder(
                KEYSTORE_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
            keyGen.init(spec)
            keyGen.generateKey()
        }.getOrNull()
    }

    private fun sealSecret(plain: String): String {
        if (plain.isEmpty()) return ""
        val key = getOrCreateKeystoreSecretKey() ?: return "$FALLBACK_PREFIX$plain"
        return runCatching {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, key)
            val ct = cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
            val ivB64 = Base64.encodeToString(cipher.iv, Base64.NO_WRAP)
            val ctB64 = Base64.encodeToString(ct, Base64.NO_WRAP)
            "$GCM_PREFIX$ivB64:$ctB64"
        }.getOrElse { "$FALLBACK_PREFIX$plain" }
    }

    private fun unsealSecret(stored: String): String {
        if (stored.isBlank()) return ""
        if (stored.startsWith(FALLBACK_PREFIX)) return stored.removePrefix(FALLBACK_PREFIX)
        if (!stored.startsWith(GCM_PREFIX)) return stored
        val body = stored.removePrefix(GCM_PREFIX)
        val sep = body.indexOf(':')
        if (sep <= 0) return ""
        val iv = Base64.decode(body.substring(0, sep), Base64.NO_WRAP)
        val ct = Base64.decode(body.substring(sep + 1), Base64.NO_WRAP)
        val key = getOrCreateKeystoreSecretKey() ?: return ""
        return runCatching {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, iv))
            String(cipher.doFinal(ct), Charsets.UTF_8)
        }.getOrDefault("")
    }

    fun getAppPackageName(): String = appContext.packageName

    private companion object {
        const val PREFS_NAME = "gc2223_admin_secure_vault"
        const val KEYSTORE_PROVIDER = "AndroidKeyStore"
        const val KEYSTORE_ALIAS = "gc2223_admin_vault_key_v1"
        const val PBKDF2_ITERATIONS = 120_000
        const val GCM_PREFIX = "gcm1:"
        const val FALLBACK_PREFIX = "raw1:"

        const val KEY_PASSCODE_SALT = "passcode_salt"
        const val KEY_PASSCODE_HASH = "passcode_hash"
        const val KEY_GC_ENDPOINT = "gc_endpoint"
        const val KEY_DEV_ENDPOINT = "dev_endpoint"
        const val KEY_ADMIN_TOKEN = "admin_token"
        const val KEY_CF_ACCOUNT_ID = "cf_account_id"
        const val KEY_CF_TOKEN = "cf_token"
        const val KEY_GH_PAT = "gh_pat"
        const val KEY_GH_REPO = "gh_repo"
        const val KEY_MANUAL_INBOXES = "manual_inboxes"
    }
}
