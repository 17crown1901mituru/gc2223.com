package com.example.security

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.json.JSONObject
import java.security.KeyStore
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec

data class AppLockState(
    val accountKey: String = "",
    val approvedEmail: String = "",
    val approvedToken: String = "",
    val hasPassword: Boolean = false,
    val is2FaEnabled: Boolean = false,
    val is2FaVerifiedThisSession: Boolean = false
) {
    val requiresPasswordSetup: Boolean get() = !hasPassword
    val requiresTwoFactorUnlock: Boolean get() = hasPassword && !is2FaVerifiedThisSession
    val isFullyUnlocked: Boolean get() = hasPassword && is2FaEnabled && is2FaVerifiedThisSession
}

object AppPasswordHasher {
    private const val PBKDF2_ITERATIONS = 12_000
    private const val SALT_BYTES = 16
    private const val HASH_BITS = 256
    private const val MIN_PASSWORD_LENGTH = 6

    data class SaltedHash(val saltHex: String, val hashHex: String)

    fun validateNewPassword(password: String, confirm: String): String? {
        if (password.length < MIN_PASSWORD_LENGTH) {
            return "パスワードは ${MIN_PASSWORD_LENGTH} 文字以上で設定してください。"
        }
        if (password != confirm) {
            return "確認用パスワードが一致しません。"
        }
        return null
    }

    fun hashPassword(password: String): SaltedHash {
        val salt = ByteArray(SALT_BYTES).also { SecureRandom().nextBytes(it) }
        val hash = pbkdf2(password, salt)
        return SaltedHash(
            saltHex = salt.toHexString(),
            hashHex = hash.toHexString()
        )
    }

    fun verifyPassword(password: String, saltHex: String, expectedHashHex: String): Boolean {
        if (password.isEmpty() || saltHex.isBlank() || expectedHashHex.isBlank()) return false
        val salt = hexToBytes(saltHex) ?: return false
        val expected = hexToBytes(expectedHashHex) ?: return false
        val actual = pbkdf2(password, salt)
        return MessageDigest.isEqual(actual, expected)
    }

    private fun pbkdf2(password: String, salt: ByteArray): ByteArray {
        val spec = PBEKeySpec(password.toCharArray(), salt, PBKDF2_ITERATIONS, HASH_BITS)
        return try {
            SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
        } finally {
            spec.clearPassword()
        }
    }

    private fun ByteArray.toHexString(): String = joinToString("") { "%02x".format(it) }

    private fun hexToBytes(hex: String): ByteArray? {
        if (hex.length % 2 != 0) return null
        return runCatching {
            ByteArray(hex.length / 2) { i ->
                hex.substring(i * 2, i * 2 + 2).toInt(16).toByte()
            }
        }.getOrNull()
    }
}

object InMemoryAppLockSession {
    private val _unlockedAccounts = MutableStateFlow<Set<String>>(emptySet())
    val unlockedAccounts: StateFlow<Set<String>> = _unlockedAccounts.asStateFlow()

    fun isUnlocked(accountKey: String): Boolean =
        accountKey.isNotBlank() && _unlockedAccounts.value.contains(accountKey)

    fun markUnlocked(accountKey: String) {
        if (accountKey.isBlank()) return
        _unlockedAccounts.value = _unlockedAccounts.value + accountKey
    }

    fun lock(accountKey: String) {
        _unlockedAccounts.value = _unlockedAccounts.value - accountKey
    }

    fun clearAll() {
        _unlockedAccounts.value = emptySet()
    }
}

class AppLockStore(context: Context) {
    private val appContext = context.applicationContext
    private val prefs = appContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    companion object {
        private const val PREFS_NAME = "antigravity_app_lock_vault"
        private const val KEYSTORE_PROVIDER = "AndroidKeyStore"
        private const val KEY_ALIAS = "antigravity_app_lock_aes_key"
        private const val KEY_APPROVED_ACCOUNT = "approved_gc2223_account"
        private const val KEY_APPROVED_TOKEN = "approved_gc2223_token"
    }

    fun saveApprovedGc2223Credential(accountEmail: String, accountToken: String) {
        val cleanEmail = accountEmail.trim().lowercase()
        val cleanToken = accountToken.trim()
        if (cleanEmail.isBlank()) return
        prefs.edit()
            .putString(KEY_APPROVED_ACCOUNT, cleanEmail)
            .putString(KEY_APPROVED_TOKEN, encryptString(cleanToken))
            .apply()
    }

    fun getApprovedGc2223Email(): String =
        prefs.getString(KEY_APPROVED_ACCOUNT, "").orEmpty().trim()

    fun getApprovedGc2223Token(): String {
        val enc = prefs.getString(KEY_APPROVED_TOKEN, "").orEmpty()
        if (enc.isBlank()) return ""
        return runCatching { decryptString(enc) }.getOrDefault("")
    }

    fun clearApprovedGc2223Credential() {
        prefs.edit()
            .remove(KEY_APPROVED_ACCOUNT)
            .remove(KEY_APPROVED_TOKEN)
            .apply()
    }

    fun loadState(accountKey: String): AppLockState {
        val cleanKey = sanitizeAccountKey(accountKey)
        val json = loadRecordJson(cleanKey)
        val hasPassword = json.optString("hashHex").isNotBlank() && json.optString("saltHex").isNotBlank()
        val is2FaEnabled = json.optBoolean("twoFaEnabled", false)
        return AppLockState(
            accountKey = cleanKey,
            approvedEmail = getApprovedGc2223Email(),
            approvedToken = getApprovedGc2223Token(),
            hasPassword = hasPassword,
            is2FaEnabled = is2FaEnabled,
            is2FaVerifiedThisSession = InMemoryAppLockSession.isUnlocked(cleanKey)
        )
    }

    fun savePassword(accountKey: String, password: String): AppLockState {
        val cleanKey = sanitizeAccountKey(accountKey)
        val salted = AppPasswordHasher.hashPassword(password)
        val json = loadRecordJson(cleanKey).apply {
            put("saltHex", salted.saltHex)
            put("hashHex", salted.hashHex)
        }
        saveRecordJson(cleanKey, json)
        return loadState(cleanKey)
    }

    fun verifyPassword(accountKey: String, password: String): Boolean {
        val cleanKey = sanitizeAccountKey(accountKey)
        val json = loadRecordJson(cleanKey)
        return AppPasswordHasher.verifyPassword(
            password = password,
            saltHex = json.optString("saltHex"),
            expectedHashHex = json.optString("hashHex")
        )
    }

    fun setTwoFactorEnabledAndUnlock(accountKey: String, enabled: Boolean): AppLockState {
        val cleanKey = sanitizeAccountKey(accountKey)
        val json = loadRecordJson(cleanKey).apply {
            put("twoFaEnabled", enabled)
        }
        saveRecordJson(cleanKey, json)
        if (enabled) {
            InMemoryAppLockSession.markUnlocked(cleanKey)
        }
        return loadState(cleanKey)
    }

    fun markUnlocked(accountKey: String): AppLockState {
        val cleanKey = sanitizeAccountKey(accountKey)
        InMemoryAppLockSession.markUnlocked(cleanKey)
        return loadState(cleanKey)
    }

    fun lockSession(accountKey: String): AppLockState {
        val cleanKey = sanitizeAccountKey(accountKey)
        InMemoryAppLockSession.lock(cleanKey)
        return loadState(cleanKey)
    }

    private fun sanitizeAccountKey(raw: String): String =
        raw.trim().lowercase().replace(Regex("[^a-z0-9@._-]"), "_").ifBlank { "default" }

    private fun loadRecordJson(accountKey: String): JSONObject {
        val encrypted = prefs.getString("lock_$accountKey", "").orEmpty()
        if (encrypted.isBlank()) return JSONObject()
        return runCatching { JSONObject(decryptString(encrypted)) }.getOrElse { JSONObject() }
    }

    private fun saveRecordJson(accountKey: String, json: JSONObject) {
        val encrypted = encryptString(json.toString())
        prefs.edit().putString("lock_$accountKey", encrypted).apply()
    }

    private fun getOrCreateKey(): SecretKey {
        val ks = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }
        val existing = ks.getKey(KEY_ALIAS, null) as? SecretKey
        if (existing != null) return existing
        val kpg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER)
        kpg.init(
            KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        )
        return kpg.generateKey()
    }

    private fun encryptString(plain: String): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
        val iv = Base64.encodeToString(cipher.iv, Base64.NO_WRAP)
        val ct = Base64.encodeToString(cipher.doFinal(plain.toByteArray(Charsets.UTF_8)), Base64.NO_WRAP)
        return "$iv:$ct"
    }

    private fun decryptString(encoded: String): String {
        val parts = encoded.split(":", limit = 2)
        if (parts.size != 2) return ""
        val iv = Base64.decode(parts[0], Base64.NO_WRAP)
        val ct = Base64.decode(parts[1], Base64.NO_WRAP)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), GCMParameterSpec(128, iv))
        return String(cipher.doFinal(ct), Charsets.UTF_8)
    }
}
