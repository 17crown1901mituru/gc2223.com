package com.example.ui.viewmodel

import android.app.Activity
import android.content.Context
import android.util.Log
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.example.auth.GoogleAccountSession
import com.example.auth.InMemoryOAuthSessionStore
import com.example.auth.extractGoogleJwtClaims
import com.example.auth.resolveDefaultWebClientId
import com.example.auth.validateWebClientId
import com.example.data.CloudBridgeClient
import com.example.data.GcpProjectSummary
import com.example.data.GcpProvisioningClient
import com.example.data.RuntimeCloudBootstrapStore
import androidx.fragment.app.FragmentActivity
import com.example.security.AppLockState
import com.example.security.AppLockStore
import com.example.security.AppPasswordHasher
import com.example.security.AppSignatureHelper
import com.example.security.BiometricHardwareSigner
import com.example.security.InMemoryAppLockSession
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential.Companion.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL
import com.google.firebase.Firebase
import com.google.firebase.FirebaseApp
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.GoogleAuthProvider
import com.google.firebase.auth.auth
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject

private const val TAG = "AuthenticationViewModel"

enum class LoginStage {
    GOOGLE_OAUTH,
    SELECT_GCP_PROJECT
}

enum class SecurityGateStage {
    LOGIN,
    SETUP_PASSWORD,
    SETUP_2FA,
    UNLOCK_APP,
    UNLOCKED
}

data class AuthenticationUiState(
    val loginStage: LoginStage = LoginStage.GOOGLE_OAUTH,
    val securityGateStage: SecurityGateStage = SecurityGateStage.LOGIN,
    val appLockState: AppLockState = AppLockState(),
    val isLoading: Boolean = false,
    val isFirebaseReady: Boolean = false,
    val configuredWebClientId: String? = null,
    val isWebClientIdValid: Boolean = false,
    val webClientIdStatusLabel: String = "検証中...",
    val gatewayUrl: String = "https://gc2223.com",
    val oauthAccessToken: String = "",
    val oauthUserEmail: String = "",
    val gcpProjects: List<GcpProjectSummary> = emptyList(),
    val selectedGcpProjectId: String = "",
    val statusMessage: String? = null,
    val errorMessage: String? = null,
    val authenticatedUid: String? = null,
    val authenticatedEmail: String? = null
)

class AuthenticationViewModel(
    appContext: Context,
    private val bootstrapStore: RuntimeCloudBootstrapStore = RuntimeCloudBootstrapStore(appContext.applicationContext),
    private val bridgeClient: CloudBridgeClient = CloudBridgeClient(),
    private val gcpClient: GcpProvisioningClient = GcpProvisioningClient(),
    private val appLockStore: AppLockStore = AppLockStore(appContext.applicationContext)
) : ViewModel() {

    private val applicationContext = appContext.applicationContext
    private val httpClient = OkHttpClient()
    private val _uiState = MutableStateFlow(AuthenticationUiState())
    val uiState: StateFlow<AuthenticationUiState> = _uiState.asStateFlow()

    private var initialSilentCheckStarted = false

    init {
        refreshConfigurationState()
    }

    fun refreshConfigurationState(explicitAuth: FirebaseAuth? = null) {
        val bootstrap = bootstrapStore.load()
        val firebaseReady = FirebaseApp.getApps(applicationContext).isNotEmpty() ||
            bootstrap.hasFirebaseRuntimeParams()
        val rawResolvedId = resolveDefaultWebClientId(applicationContext)
        val validatedClientId = validateWebClientId(rawResolvedId)
        val authInstance = explicitAuth ?: if (FirebaseApp.getApps(applicationContext).isNotEmpty()) {
            runCatching { Firebase.auth }.getOrNull()
        } else null
        val user = authInstance?.currentUser
        val session = InMemoryOAuthSessionStore.currentSession

        val approvedEmail = appLockStore.getApprovedGc2223Email()
        val effectiveAccountKey = session?.sub
            ?: approvedEmail.takeIf { it.isNotBlank() }?.let { GoogleAccountSession.deriveFallbackSub(it) }
            ?: user?.uid
            ?: ""
        val lockState = if (effectiveAccountKey.isNotBlank()) appLockStore.loadState(effectiveAccountKey) else AppLockState()
        val nextGateStage = resolveSecurityGateStage(session != null || approvedEmail.isNotBlank(), lockState)

        val statusLabel = when {
            approvedEmail.isNotBlank() && session == null ->
                "承認済みアカウント検出 ($approvedEmail) — パスワード/2FAでロック解除"
            session != null ->
                "認証済み (${session.email.ifBlank { session.virtualAlias }})"
            firebaseReady && validatedClientId != null ->
                "Credential Manager + Firebase 準備完了 (${validatedClientId.take(14)}...)"
            validatedClientId != null ->
                "Credential Manager 利用可能 / Firebase はログイン後にオンデマンド初期化"
            else ->
                "@gc2223.com 承認ログイン・Google OAuth・ローカル管理に対応"
        }

        _uiState.update { state ->
            val sessionToken = InMemoryOAuthSessionStore.accessToken
            val effectiveToken = state.oauthAccessToken.ifBlank { sessionToken }
            val effectiveEmail = state.oauthUserEmail.ifBlank { InMemoryOAuthSessionStore.userEmail.ifBlank { approvedEmail } }
            val effectiveProject = state.selectedGcpProjectId.ifBlank {
                InMemoryOAuthSessionStore.selectedGcpProjectId.ifBlank { bootstrap.firebaseProjectId }
            }
            state.copy(
                securityGateStage = nextGateStage,
                appLockState = lockState,
                isFirebaseReady = FirebaseApp.getApps(applicationContext).isNotEmpty(),
                configuredWebClientId = validatedClientId,
                isWebClientIdValid = validatedClientId != null,
                webClientIdStatusLabel = statusLabel,
                gatewayUrl = bootstrap.gatewayUrl.ifBlank { "https://gc2223.com" },
                oauthAccessToken = effectiveToken,
                oauthUserEmail = effectiveEmail,
                selectedGcpProjectId = effectiveProject,
                authenticatedUid = session?.sub ?: user?.uid,
                authenticatedEmail = approvedEmail.ifBlank { session?.virtualAlias ?: user?.email }
            )
        }
    }

    private fun resolveSecurityGateStage(hasIdentity: Boolean, lockState: AppLockState): SecurityGateStage {
        if (!hasIdentity) return SecurityGateStage.LOGIN
        return when {
            !lockState.hasPassword -> SecurityGateStage.SETUP_PASSWORD
            !lockState.is2FaEnabled -> SecurityGateStage.SETUP_2FA
            !lockState.is2FaVerifiedThisSession -> SecurityGateStage.UNLOCK_APP
            else -> SecurityGateStage.UNLOCKED
        }
    }

    fun startStartupChecks(
        credentialManager: CredentialManager,
        onFirebaseInitialized: () -> Unit,
        onAuthSuccess: () -> Unit
    ) {
        if (initialSilentCheckStarted) return
        initialSilentCheckStarted = true

        viewModelScope.launch {
            delay(120L)
            val savedApprovedEmail = appLockStore.getApprovedGc2223Email()
            if (savedApprovedEmail.isNotBlank() && InMemoryOAuthSessionStore.currentSession == null) {
                val sub = GoogleAccountSession.deriveFallbackSub(savedApprovedEmail)
                InMemoryOAuthSessionStore.setSession(
                    GoogleAccountSession(
                        sub = sub,
                        virtualAlias = savedApprovedEmail,
                        accessToken = "",
                        email = savedApprovedEmail,
                        idToken = "",
                        isStatelessLocal = true
                    )
                )
            }
            refreshConfigurationState()
            if (InMemoryOAuthSessionStore.currentSession?.isValid == true &&
                _uiState.value.securityGateStage == SecurityGateStage.UNLOCKED
            ) {
                onAuthSuccess()
                return@launch
            }
            val current = _uiState.value
            if (current.securityGateStage == SecurityGateStage.LOGIN && current.isWebClientIdValid) {
                attemptSilentSignInInternal(credentialManager, onAuthSuccess)
            }
        }
    }

    private suspend fun attemptSilentSignInInternal(
        credentialManager: CredentialManager,
        onAuthSuccess: () -> Unit
    ) {
        val auth = if (FirebaseApp.getApps(applicationContext).isNotEmpty()) {
            runCatching { Firebase.auth }.getOrNull()
        } else null
        if (auth?.currentUser != null) {
            val fbUser = auth.currentUser!!
            InMemoryOAuthSessionStore.setSession(
                GoogleAccountSession.create(
                    sub = fbUser.uid,
                    accessToken = InMemoryOAuthSessionStore.accessToken,
                    email = fbUser.email.orEmpty()
                )
            )
            refreshConfigurationState(auth)
            onAuthSuccess()
            return
        }
        val clientId = validateWebClientId(resolveDefaultWebClientId(applicationContext)) ?: return

        val googleIdOption = GetGoogleIdOption.Builder()
            .setFilterByAuthorizedAccounts(true)
            .setServerClientId(clientId)
            .setAutoSelectEnabled(true)
            .build()

        val request = GetCredentialRequest.Builder()
            .addCredentialOption(googleIdOption)
            .build()

        try {
            val cred = credentialManager.getCredential(applicationContext, request).credential
            if (cred is CustomCredential && cred.type == TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
                val idToken = GoogleIdTokenCredential.createFrom(cred.data).idToken
                val claims = extractGoogleJwtClaims(idToken)
                auth?.signInWithCredential(GoogleAuthProvider.getCredential(idToken, null))?.await()
                val sub = claims?.first ?: auth?.currentUser?.uid ?: GoogleAccountSession.deriveFallbackSub(idToken)
                val email = claims?.second.orEmpty().ifBlank { auth?.currentUser?.email.orEmpty() }
                InMemoryOAuthSessionStore.setSession(
                    GoogleAccountSession.create(
                        sub = sub,
                        accessToken = InMemoryOAuthSessionStore.accessToken,
                        email = email,
                        idToken = idToken
                    )
                )
                refreshConfigurationState(auth)
                onAuthSuccess()
            }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // Normal on clean installs with no prior authorized credential
        }
    }

    fun onGoogleSignInClicked(
        activity: Activity?,
        credentialManager: CredentialManager,
        onFirebaseInitialized: () -> Unit,
        onAuthSuccess: () -> Unit,
        onLaunchStage1OAuth: () -> Unit
    ) {
        if (_uiState.value.isLoading) return
        refreshConfigurationState()
        val current = _uiState.value

        // If a valid Web Client ID is already configured on-device, try Credential Manager first, else launch pure Google OAuth
        if (current.isWebClientIdValid && current.configuredWebClientId != null) {
            executeCredentialManagerSignIn(
                activity = activity,
                credentialManager = credentialManager,
                validatedClientId = current.configuredWebClientId,
                onAuthSuccess = onAuthSuccess
            )
            return
        }

        _uiState.update {
            it.copy(
                isLoading = false,
                errorMessage = null,
                statusMessage = "Google OAuth 認証を開始しています..."
            )
        }
        onLaunchStage1OAuth()
    }

    fun onStage1OAuthTokenAcquired(
        accessToken: String,
        onAuthSuccess: (() -> Unit)? = null
    ) {
        val cleanToken = accessToken.trim()
        if (cleanToken.isBlank()) {
            onStage1OAuthFailed("Google OAuth Access Token が空でした")
            return
        }
        InMemoryOAuthSessionStore.accessToken = cleanToken
        _uiState.update {
            it.copy(
                isLoading = true,
                oauthAccessToken = cleanToken,
                errorMessage = null,
                statusMessage = "Google アカウント識別子 (sub) を取得しています..."
            )
        }
        viewModelScope.launch {
            val userInfo = gcpClient.fetchGoogleUserInfo(cleanToken).getOrNull()
            val resolvedEmail = userInfo?.email.orEmpty()
            val resolvedSub = userInfo?.sub?.takeIf { it.isNotBlank() }
                ?: GoogleAccountSession.deriveFallbackSub(resolvedEmail.ifBlank { cleanToken })

            val session = GoogleAccountSession.create(
                sub = resolvedSub,
                accessToken = cleanToken,
                email = resolvedEmail
            )
            InMemoryOAuthSessionStore.setSession(session)

            _uiState.update {
                it.copy(
                    isLoading = false,
                    oauthAccessToken = cleanToken,
                    oauthUserEmail = session.virtualAlias,
                    authenticatedUid = session.sub,
                    authenticatedEmail = session.virtualAlias,
                    statusMessage = "Google OAuth ログイン完了 (${session.virtualAlias})",
                    errorMessage = null
                )
            }
            onAuthSuccess?.invoke()
        }
    }

    fun enterHubInStatelessMode(
        accountHint: String = "",
        onAuthSuccess: () -> Unit
    ) {
        val cleanHint = accountHint.trim().lowercase()
        val seed = cleanHint.ifBlank {
            "${applicationContext.packageName}:${android.os.Build.MODEL}"
        }
        val sub = GoogleAccountSession.deriveFallbackSub(seed)
        val displayAlias = if (cleanHint.endsWith("@gc2223.com")) cleanHint else GoogleAccountSession.buildVirtualAlias(sub)
        val session = GoogleAccountSession(
            sub = sub,
            virtualAlias = displayAlias,
            accessToken = "",
            email = cleanHint.ifBlank { displayAlias },
            idToken = "",
            isStatelessLocal = true
        )
        InMemoryOAuthSessionStore.setSession(session)
        refreshConfigurationState()
        _uiState.update {
            it.copy(
                isLoading = false,
                errorMessage = null,
                authenticatedUid = session.sub,
                authenticatedEmail = displayAlias,
                statusMessage = "アカウント認証完了 (${displayAlias}) — セキュリティ設定へ進みます"
            )
        }
        if (_uiState.value.securityGateStage == SecurityGateStage.UNLOCKED) {
            onAuthSuccess()
        }
    }

    fun signInWithApprovedGc2223Account(
        accountEmail: String,
        accountToken: String = "",
        onAuthSuccess: () -> Unit
    ) {
        val cleanEmail = accountEmail.trim().lowercase()
        if (!cleanEmail.contains("@")) {
            _uiState.update { it.copy(errorMessage = "有効な @gc2223.com アカウントを入力してください") }
            return
        }
        appLockStore.saveApprovedGc2223Credential(cleanEmail, accountToken)
        val sub = GoogleAccountSession.deriveFallbackSub(cleanEmail)
        val session = GoogleAccountSession(
            sub = sub,
            virtualAlias = cleanEmail,
            accessToken = "",
            email = cleanEmail,
            idToken = "",
            isStatelessLocal = true
        )
        InMemoryOAuthSessionStore.setSession(session)
        refreshConfigurationState()
        _uiState.update {
            it.copy(
                isLoading = false,
                errorMessage = null,
                statusMessage = "$cleanEmail でログインしました"
            )
        }
        if (_uiState.value.securityGateStage == SecurityGateStage.UNLOCKED) {
            onAuthSuccess()
        }
    }

    fun verifyDevApprovalCodeAndLogin(
        portalBaseUrl: String = "https://dev.gc2223.com",
        approvalToken: String,
        approvalCode: String,
        onAuthSuccess: () -> Unit
    ) {
        val cleanCode = approvalCode.trim()
        val cleanToken = approvalToken.trim()
        if (cleanCode.isBlank() && cleanToken.isBlank()) {
            _uiState.update { it.copy(errorMessage = "承認コードまたは承認トークンを入力してください") }
            return
        }
        val base = portalBaseUrl.trim().trimEnd('/').ifBlank { "https://dev.gc2223.com" }
        _uiState.update { it.copy(isLoading = true, errorMessage = null, statusMessage = "dev.gc2223.com で承認コードを検証中...") }
        viewModelScope.launch {
            val result = withContext(Dispatchers.IO) {
                runCatching {
                    val payload = JSONObject().apply {
                        if (cleanToken.isNotBlank()) put("token", cleanToken)
                        if (cleanCode.isNotBlank()) put("code", cleanCode)
                    }.toString()
                    val req = Request.Builder()
                        .url("$base/api/verify")
                        .header("Accept", "application/json")
                        .post(payload.toRequestBody("application/json; charset=utf-8".toMediaType()))
                        .build()
                    httpClient.newCall(req).execute().use { resp ->
                        val raw = resp.body?.string().orEmpty()
                        val json = JSONObject(raw)
                        if (!resp.isSuccessful || !json.optBoolean("approved", false)) {
                            error(json.optString("error", "承認コード検証に失敗しました (HTTP ${resp.code})"))
                        }
                        json.optString("account") to json.optString("accountToken")
                    }
                }
            }
            result.onSuccess { (account, token) ->
                signInWithApprovedGc2223Account(account, token, onAuthSuccess)
            }.onFailure { err ->
                _uiState.update {
                    it.copy(isLoading = false, statusMessage = null, errorMessage = err.localizedMessage ?: "検証に失敗しました")
                }
            }
        }
    }

    fun submitNewAppPassword(password: String, confirmPassword: String) {
        val err = AppPasswordHasher.validateNewPassword(password, confirmPassword)
        if (err != null) {
            _uiState.update { it.copy(errorMessage = err) }
            return
        }
        val key = _uiState.value.authenticatedUid ?: return
        appLockStore.savePassword(key, password)
        refreshConfigurationState()
        _uiState.update {
            it.copy(
                errorMessage = null,
                statusMessage = "パスワードを設定しました。続けて端末ロック2段階認証を設定してください。"
            )
        }
    }

    fun enableAndVerify2Fa(
        activity: FragmentActivity?,
        allowWithoutSystemLockFallback: Boolean = false,
        onUnlocked: () -> Unit
    ) {
        val key = _uiState.value.authenticatedUid ?: return
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            val authRes = if (activity != null &&
                BiometricHardwareSigner.canAuthenticateDeviceOrBiometric(activity) ==
                androidx.biometric.BiometricManager.BIOMETRIC_SUCCESS
            ) {
                BiometricHardwareSigner.authenticateDeviceOrBiometric(
                    activity = activity,
                    title = "2段階認証の設定と確認",
                    subtitle = "端末のPIN・パターン・生体認証を登録して AntiGravity Hub を保護します"
                )
            } else if (allowWithoutSystemLockFallback) {
                Result.success(Unit)
            } else {
                Result.failure(IllegalStateException("端末にPIN・パターン・生体認証が未設定です。もう1度タップするとアプリパスワードのみで2FAを有効化します。"))
            }

            authRes.onSuccess {
                appLockStore.setTwoFactorEnabledAndUnlock(key, true)
                refreshConfigurationState()
                _uiState.update { it.copy(isLoading = false, errorMessage = null, statusMessage = "2段階認証が完了しました") }
                onUnlocked()
            }.onFailure { err ->
                _uiState.update { it.copy(isLoading = false, errorMessage = err.localizedMessage) }
            }
        }
    }

    fun unlockWithPasswordAnd2Fa(
        password: String,
        activity: FragmentActivity?,
        onUnlocked: () -> Unit
    ) {
        val key = _uiState.value.authenticatedUid ?: return
        if (!appLockStore.verifyPassword(key, password)) {
            _uiState.update { it.copy(errorMessage = "アプリパスワードが一致しません。") }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            val authRes = if (activity != null &&
                BiometricHardwareSigner.canAuthenticateDeviceOrBiometric(activity) ==
                androidx.biometric.BiometricManager.BIOMETRIC_SUCCESS
            ) {
                BiometricHardwareSigner.authenticateDeviceOrBiometric(
                    activity = activity,
                    title = "2段階認証（端末ロック確認）",
                    subtitle = "生体認証またはPIN・パターンでターミナルを開きます"
                )
            } else {
                Result.success(Unit)
            }
            authRes.onSuccess {
                appLockStore.markUnlocked(key)
                refreshConfigurationState()
                _uiState.update { it.copy(isLoading = false, errorMessage = null) }
                onUnlocked()
            }.onFailure { err ->
                _uiState.update { it.copy(isLoading = false, errorMessage = err.localizedMessage) }
            }
        }
    }

    fun switchToAnotherAccount() {
        val key = _uiState.value.authenticatedUid.orEmpty()
        if (key.isNotBlank()) InMemoryAppLockSession.lock(key)
        appLockStore.clearApprovedGc2223Credential()
        InMemoryOAuthSessionStore.clear()
        refreshConfigurationState()
    }

    fun onStage1OAuthFailed(message: String) {
        _uiState.update {
            it.copy(
                isLoading = false,
                statusMessage = null,
                errorMessage = message
            )
        }
    }

    fun backToStage1OAuth() {
        _uiState.update {
            it.copy(
                loginStage = LoginStage.GOOGLE_OAUTH,
                isLoading = false,
                statusMessage = null,
                errorMessage = null
            )
        }
    }

    fun selectStage2Project(projectId: String) {
        val cleanId = projectId.trim()
        if (cleanId.isBlank()) return
        InMemoryOAuthSessionStore.selectedGcpProjectId = cleanId
        _uiState.update {
            it.copy(
                selectedGcpProjectId = cleanId,
                errorMessage = null,
                statusMessage = "選択中プロジェクト: $cleanId"
            )
        }
    }

    fun updateGatewayUrl(url: String) {
        val clean = url.trim().trimEnd('/')
        val currentCfg = bootstrapStore.load()
        bootstrapStore.save(currentCfg.copy(gatewayUrl = clean))
        _uiState.update { it.copy(gatewayUrl = clean.ifBlank { "https://gc2223.com" }) }
    }

    fun connectGatewayFromAdvancedOptions(
        gatewayUrl: String,
        activity: Activity?,
        credentialManager: CredentialManager,
        onFirebaseInitialized: () -> Unit,
        onAuthSuccess: () -> Unit
    ) {
        val target = gatewayUrl.trim().trimEnd('/').ifBlank { "https://gc2223.com" }
        updateGatewayUrl(target)
        _uiState.update { it.copy(isLoading = true, errorMessage = null, statusMessage = "$target/v1/client-config を取得中...") }
        viewModelScope.launch {
            bridgeClient.fetchClientBootstrapConfig(target).onSuccess { cfg ->
                bootstrapStore.save(cfg.copy(gatewayUrl = target))
                val initialized = if (cfg.hasFirebaseRuntimeParams()) {
                    RuntimeCloudBootstrapStore.ensureFirebaseInitialized(applicationContext)
                } else false
                if (initialized) onFirebaseInitialized()
                refreshConfigurationState()
                val validId = _uiState.value.configuredWebClientId
                if (validId != null) {
                    executeCredentialManagerSignIn(
                        activity = activity,
                        credentialManager = credentialManager,
                        validatedClientId = validId,
                        onAuthSuccess = onAuthSuccess
                    )
                } else {
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            statusMessage = null,
                            errorMessage = "Gateway に有効な Web Client ID がありません。上の Google OAuth ボタンからログインしてください。"
                        )
                    }
                }
            }.onFailure { err ->
                _uiState.update {
                    it.copy(
                        isLoading = false,
                        statusMessage = null,
                        errorMessage = err.localizedMessage ?: "Gateway からの接続設定取得に失敗しました"
                    )
                }
            }
        }
    }

    private fun executeCredentialManagerSignIn(
        activity: Activity?,
        credentialManager: CredentialManager,
        validatedClientId: String,
        onAuthSuccess: () -> Unit
    ) {
        if (validateWebClientId(validatedClientId) == null) {
            _uiState.update {
                it.copy(
                    isLoading = false,
                    statusMessage = null,
                    errorMessage = "設定されている Web Client ID が無効です: $validatedClientId"
                )
            }
            return
        }

        if (activity == null) {
            _uiState.update {
                it.copy(
                    isLoading = false,
                    statusMessage = null,
                    errorMessage = "Google Sign-In には Activity コンテキストが必要です。"
                )
            }
            return
        }

        _uiState.update { it.copy(isLoading = true, errorMessage = null) }
        val signInOption = GetSignInWithGoogleOption.Builder(serverClientId = validatedClientId).build()
        val request = GetCredentialRequest.Builder()
            .addCredentialOption(signInOption)
            .build()

        viewModelScope.launch {
            try {
                val cred = credentialManager.getCredential(activity, request).credential
                if (cred is CustomCredential && cred.type == TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
                    val token = GoogleIdTokenCredential.createFrom(cred.data).idToken
                    val claims = extractGoogleJwtClaims(token)
                    val auth = if (FirebaseApp.getApps(applicationContext).isNotEmpty()) {
                        runCatching { Firebase.auth }.getOrNull()
                    } else null
                    auth?.signInWithCredential(GoogleAuthProvider.getCredential(token, null))?.await()

                    val sub = claims?.first ?: auth?.currentUser?.uid ?: GoogleAccountSession.deriveFallbackSub(token)
                    val email = claims?.second.orEmpty().ifBlank { auth?.currentUser?.email.orEmpty() }
                    InMemoryOAuthSessionStore.setSession(
                        GoogleAccountSession.create(
                            sub = sub,
                            accessToken = InMemoryOAuthSessionStore.accessToken,
                            email = email,
                            idToken = token
                        )
                    )
                    refreshConfigurationState(auth)
                    _uiState.update { it.copy(isLoading = false, errorMessage = null, statusMessage = null) }
                    onAuthSuccess()
                } else {
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            statusMessage = null,
                            errorMessage = "想定外の認証情報タイプが返されました。"
                        )
                    }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: GetCredentialCancellationException) {
                Log.w(TAG, "Google Sign-In cancelled or dismissed: ${e.message}", e)
                _uiState.update { it.copy(isLoading = false, statusMessage = null) }
            } catch (e: Exception) {
                Log.e(TAG, "Google Sign-In failed", e)
                _uiState.update {
                    it.copy(
                        isLoading = false,
                        statusMessage = null,
                        errorMessage = e.localizedMessage ?: "Google ログインに失敗しました"
                    )
                }
            }
        }
    }
}
