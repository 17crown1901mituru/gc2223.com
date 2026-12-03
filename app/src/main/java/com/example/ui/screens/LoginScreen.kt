package com.example.ui.screens

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.CloudDone
import androidx.compose.material.icons.rounded.Code
import androidx.compose.material.icons.rounded.ExpandLess
import androidx.compose.material.icons.rounded.ExpandMore
import androidx.compose.material.icons.rounded.Fingerprint
import androidx.compose.material.icons.rounded.Key
import androidx.compose.material.icons.rounded.Lock
import androidx.compose.material.icons.rounded.Mail
import androidx.compose.material.icons.rounded.Security
import androidx.compose.material.icons.rounded.Terminal
import androidx.compose.material.icons.rounded.Tune
import androidx.compose.material.icons.rounded.VerifiedUser
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.credentials.CredentialManager
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.ViewModelProvider.AndroidViewModelFactory.Companion.APPLICATION_KEY
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.example.R
import com.example.auth.extractGcpAccessTokenFromIntent
import com.example.auth.requestGcpOAuthAuthorization
import com.example.security.BiometricHardwareSigner
import com.example.ui.viewmodel.AuthenticationUiState
import com.example.ui.viewmodel.AuthenticationViewModel
import com.example.ui.viewmodel.SecurityGateStage

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun LoginScreen(
    onAuthSuccess: () -> Unit,
    isFirebaseReady: Boolean = false,
    onFirebaseInitialized: () -> Unit = {},
    deepLinkAccount: String = "",
    deepLinkToken: String = "",
    authViewModel: AuthenticationViewModel = viewModel(
        factory = viewModelFactory {
            initializer {
                val app = checkNotNull(this[APPLICATION_KEY]) {
                    "APPLICATION_KEY missing from CreationExtras"
                }
                AuthenticationViewModel(appContext = app)
            }
        }
    )
) {
    val context = LocalContext.current
    val activity = remember(context) { context.findActivity() }
    val fragmentActivity = remember(context) { context.findFragmentActivity() }
    val credentialManager = remember(context) { CredentialManager.create(context) }
    val uiState by authViewModel.uiState.collectAsStateWithLifecycle()

    LaunchedEffect(deepLinkAccount, deepLinkToken) {
        if (deepLinkAccount.isNotBlank()) {
            authViewModel.signInWithApprovedGc2223Account(deepLinkAccount, deepLinkToken, onAuthSuccess)
        }
    }

    val oauthLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.StartIntentSenderForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK) {
            extractGcpAccessTokenFromIntent(context, result.data)
                .onSuccess { token ->
                    authViewModel.onStage1OAuthTokenAcquired(token) {
                        if (authViewModel.uiState.value.securityGateStage == SecurityGateStage.UNLOCKED) {
                            onAuthSuccess()
                        }
                    }
                }
                .onFailure { err ->
                    authViewModel.onStage1OAuthFailed(err.localizedMessage ?: "Google OAuth トークン取得に失敗しました")
                }
        } else {
            authViewModel.onStage1OAuthFailed(
                "Google OAuth 承認が中断されました（@gc2223.com 承認ログインまたは「ハブを開始」から続行できます）"
            )
        }
    }

    val launchStage1OAuth: () -> Unit = remember(activity, onAuthSuccess) {
        {
            if (activity == null) {
                authViewModel.onStage1OAuthFailed("Google OAuth には Activity コンテキストが必要です")
            } else {
                requestGcpOAuthAuthorization(
                    activity = activity,
                    includeUserInfoScopes = true,
                    onAccessToken = { token ->
                        authViewModel.onStage1OAuthTokenAcquired(token) {
                            if (authViewModel.uiState.value.securityGateStage == SecurityGateStage.UNLOCKED) {
                                onAuthSuccess()
                            }
                        }
                    },
                    onResolutionRequired = { senderReq -> oauthLauncher.launch(senderReq) },
                    onError = { msg -> authViewModel.onStage1OAuthFailed(msg) }
                )
            }
        }
    }

    LaunchedEffect(isFirebaseReady) {
        authViewModel.refreshConfigurationState()
        authViewModel.startStartupChecks(
            credentialManager = credentialManager,
            onFirebaseInitialized = onFirebaseInitialized,
            onAuthSuccess = onAuthSuccess
        )
    }

    val workerLabel = remember(uiState.gatewayUrl) {
        uiState.gatewayUrl.removePrefix("https://").removePrefix("http://").trimEnd('/').ifBlank { "Cloudflare MCP" }
    }

    var advancedExpanded by rememberSaveable { mutableStateOf(false) }
    var gatewayInput by rememberSaveable(uiState.gatewayUrl) { mutableStateOf(uiState.gatewayUrl) }
    var manualOAuthInput by rememberSaveable { mutableStateOf("") }

    // @gc2223.com & dev.gc2223.com verification fields
    var gc2223AccountInput by rememberSaveable { mutableStateOf("") }
    var gc2223TokenInput by rememberSaveable { mutableStateOf("") }
    var devApprovalCodeInput by rememberSaveable { mutableStateOf("") }
    var devApprovalTokenInput by rememberSaveable { mutableStateOf("") }

    // Password setup & unlock fields
    var newPasswordInput by rememberSaveable { mutableStateOf("") }
    var confirmPasswordInput by rememberSaveable { mutableStateOf("") }
    var unlockPasswordInput by rememberSaveable { mutableStateOf("") }
    var allowNoSystemLockFallback by rememberSaveable { mutableStateOf(false) }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(
                Brush.verticalGradient(
                    colors = listOf(
                        MaterialTheme.colorScheme.background,
                        MaterialTheme.colorScheme.surface
                    )
                )
            )
            .safeDrawingPadding()
            .padding(horizontal = 20.dp, vertical = 16.dp),
        contentAlignment = Alignment.Center
    ) {
        Column(
            modifier = Modifier
                .widthIn(max = 560.dp)
                .fillMaxWidth()
                .verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            HeroOrbitHeader()

            StatusBadgeSurface(uiState = uiState)

            if (!uiState.statusMessage.isNullOrBlank()) {
                Surface(
                    color = MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.55f),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("login_status_banner")
                ) {
                    Row(
                        modifier = Modifier.padding(12.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        if (uiState.isLoading) {
                            CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
                            Spacer(modifier = Modifier.width(10.dp))
                        }
                        Text(
                            text = uiState.statusMessage.orEmpty(),
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onPrimaryContainer
                        )
                    }
                }
            }

            if (!uiState.errorMessage.isNullOrBlank()) {
                Surface(
                    color = MaterialTheme.colorScheme.errorContainer,
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("login_error_banner")
                ) {
                    Text(
                        text = uiState.errorMessage.orEmpty(),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onErrorContainer,
                        modifier = Modifier.padding(14.dp)
                    )
                }
            }

            when (uiState.securityGateStage) {
                SecurityGateStage.SETUP_PASSWORD -> {
                    Card(
                        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.65f)),
                        border = BorderStroke(1.dp, MaterialTheme.colorScheme.primary),
                        shape = RoundedCornerShape(20.dp)
                    ) {
                        Column(
                            modifier = Modifier.padding(18.dp),
                            verticalArrangement = Arrangement.spacedBy(12.dp)
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Icon(Icons.Rounded.Key, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                                Spacer(modifier = Modifier.width(8.dp))
                                Text(
                                    text = "ステップ 1/2: アプリパスワード設定",
                                    style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold)
                                )
                            }
                            Text(
                                text = "アカウント (${uiState.authenticatedEmail ?: uiState.authenticatedUid}) 専用の起動パスワード（6文字以上）を設定してください。",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                            OutlinedTextField(
                                value = newPasswordInput,
                                onValueChange = { newPasswordInput = it },
                                label = { Text("新しいパスワード (6文字以上)") },
                                visualTransformation = PasswordVisualTransformation(),
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth().testTag("setup_password_input")
                            )
                            OutlinedTextField(
                                value = confirmPasswordInput,
                                onValueChange = { confirmPasswordInput = it },
                                label = { Text("パスワード確認") },
                                visualTransformation = PasswordVisualTransformation(),
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth().testTag("setup_password_confirm_input")
                            )
                            Button(
                                onClick = { authViewModel.submitNewAppPassword(newPasswordInput, confirmPasswordInput) },
                                enabled = newPasswordInput.isNotBlank() && confirmPasswordInput.isNotBlank(),
                                modifier = Modifier.fillMaxWidth().height(52.dp).testTag("save_app_password_button"),
                                shape = RoundedCornerShape(14.dp)
                            ) {
                                Text("パスワードを保存して 2FA 設定へ", fontWeight = FontWeight.Bold)
                            }
                            TextButton(
                                onClick = { authViewModel.switchToAnotherAccount() },
                                modifier = Modifier.align(Alignment.End)
                            ) {
                                Text("別アカウントに切り替え")
                            }
                        }
                    }
                }

                SecurityGateStage.SETUP_2FA -> {
                    val sysStatus = remember(context) {
                        BiometricHardwareSigner.canAuthenticateDeviceOrBiometric(context)
                    }
                    val hasSystemLock = sysStatus == androidx.biometric.BiometricManager.BIOMETRIC_SUCCESS
                    Card(
                        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.65f)),
                        border = BorderStroke(1.dp, MaterialTheme.colorScheme.secondary),
                        shape = RoundedCornerShape(20.dp)
                    ) {
                        Column(
                            modifier = Modifier.padding(18.dp),
                            verticalArrangement = Arrangement.spacedBy(12.dp)
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Icon(Icons.Rounded.Fingerprint, contentDescription = null, tint = MaterialTheme.colorScheme.secondary)
                                Spacer(modifier = Modifier.width(8.dp))
                                Text(
                                    text = "ステップ 2/2: 端末ロック 2段階認証",
                                    style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold)
                                )
                            }
                            Text(
                                text = "Android 端末の生体認証・PINコード・パターンによる2段階認証を有効化し、認証後にターミナルを起動します。",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                            if (!hasSystemLock) {
                                Text(
                                    text = "※ この端末に画面ロック/生体認証が未登録の場合は、下のボタンでアプリパスワード保護を完了できます。",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.tertiary
                                )
                            }
                            Button(
                                onClick = {
                                    authViewModel.enableAndVerify2Fa(
                                        activity = fragmentActivity,
                                        allowWithoutSystemLockFallback = allowNoSystemLockFallback,
                                        onUnlocked = onAuthSuccess
                                    )
                                    if (!hasSystemLock) allowNoSystemLockFallback = true
                                },
                                enabled = !uiState.isLoading,
                                modifier = Modifier.fillMaxWidth().height(54.dp).testTag("enable_2fa_button"),
                                shape = RoundedCornerShape(14.dp)
                            ) {
                                Icon(Icons.Rounded.Security, contentDescription = null)
                                Spacer(modifier = Modifier.width(8.dp))
                                Text(
                                    text = if (hasSystemLock) "生体認証 / PIN で 2FA 登録して開始" else "2FA 設定を完了してターミナルへ",
                                    fontWeight = FontWeight.Bold
                                )
                            }
                        }
                    }
                }

                SecurityGateStage.UNLOCK_APP -> {
                    Card(
                        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.65f)),
                        border = BorderStroke(1.dp, MaterialTheme.colorScheme.primary),
                        shape = RoundedCornerShape(20.dp)
                    ) {
                        Column(
                            modifier = Modifier.padding(18.dp),
                            verticalArrangement = Arrangement.spacedBy(12.dp)
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Icon(Icons.Rounded.Lock, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                                Spacer(modifier = Modifier.width(8.dp))
                                Text(
                                    text = "2段階ロック解除 (${uiState.authenticatedEmail ?: "@gc2223.com"})",
                                    style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold)
                                )
                            }
                            OutlinedTextField(
                                value = unlockPasswordInput,
                                onValueChange = { unlockPasswordInput = it },
                                label = { Text("アプリパスワード") },
                                visualTransformation = PasswordVisualTransformation(),
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth().testTag("unlock_password_input")
                            )
                            Button(
                                onClick = {
                                    authViewModel.unlockWithPasswordAnd2Fa(
                                        password = unlockPasswordInput,
                                        activity = fragmentActivity,
                                        onUnlocked = onAuthSuccess
                                    )
                                },
                                enabled = !uiState.isLoading && unlockPasswordInput.isNotBlank(),
                                modifier = Modifier.fillMaxWidth().height(54.dp).testTag("unlock_with_2fa_button"),
                                shape = RoundedCornerShape(14.dp)
                            ) {
                                Icon(Icons.Rounded.Fingerprint, contentDescription = null)
                                Spacer(modifier = Modifier.width(8.dp))
                                Text("パスワード + 生体認証/PIN で解除", fontWeight = FontWeight.Bold)
                            }
                            TextButton(
                                onClick = { authViewModel.switchToAnotherAccount() },
                                modifier = Modifier.align(Alignment.End)
                            ) {
                                Text("別アカウントでログイン")
                            }
                        }
                    }
                }

                SecurityGateStage.LOGIN, SecurityGateStage.UNLOCKED -> {
                    Card(
                        colors = CardDefaults.cardColors(
                            containerColor = MaterialTheme.colorScheme.surface
                        ),
                        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                        shape = RoundedCornerShape(22.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(
                            modifier = Modifier.padding(18.dp),
                            verticalArrangement = Arrangement.spacedBy(12.dp)
                        ) {
                            Text(
                                text = "はじめましょう",
                                style = MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.Bold)
                            )
                            Text(
                                text = "Google でログインしてクラウド連携するか、まずはそのままターミナル・AI画面を開けます。",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )

                            Button(
                                onClick = {
                                    authViewModel.onGoogleSignInClicked(
                                        activity = activity,
                                        credentialManager = credentialManager,
                                        onFirebaseInitialized = onFirebaseInitialized,
                                        onAuthSuccess = {
                                            if (authViewModel.uiState.value.securityGateStage == SecurityGateStage.UNLOCKED) {
                                                onAuthSuccess()
                                            }
                                        },
                                        onLaunchStage1OAuth = launchStage1OAuth
                                    )
                                },
                                enabled = !uiState.isLoading,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(54.dp)
                                    .testTag("google_sign_in_button"),
                                shape = RoundedCornerShape(16.dp),
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = MaterialTheme.colorScheme.primary,
                                    contentColor = MaterialTheme.colorScheme.onPrimary
                                )
                            ) {
                                if (uiState.isLoading) {
                                    CircularProgressIndicator(
                                        modifier = Modifier.size(22.dp),
                                        color = MaterialTheme.colorScheme.onPrimary,
                                        strokeWidth = 2.5.dp
                                    )
                                } else {
                                    Text(
                                        text = "Google でログイン",
                                        style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold)
                                    )
                                }
                            }

                            OutlinedButton(
                                onClick = {
                                    authViewModel.enterHubInStatelessMode(
                                        accountHint = gc2223AccountInput.ifBlank { uiState.oauthUserEmail },
                                        onAuthSuccess = onAuthSuccess
                                    )
                                },
                                enabled = !uiState.isLoading,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(50.dp)
                                    .testTag("enter_hub_stateless_button"),
                                shape = RoundedCornerShape(16.dp)
                            ) {
                                Icon(Icons.Rounded.Terminal, contentDescription = null, modifier = Modifier.size(18.dp))
                                Spacer(modifier = Modifier.width(8.dp))
                                Text(
                                    text = "すぐ始める（ローカル）",
                                    style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.SemiBold)
                                )
                            }
                        }
                    }

                    TextButton(
                        onClick = { advancedExpanded = !advancedExpanded },
                        enabled = !uiState.isLoading,
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(48.dp)
                            .testTag("auth_advanced_options_button")
                    ) {
                        Icon(Icons.Rounded.Tune, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(modifier = Modifier.width(8.dp))
                        Text("その他のログイン方法（@gc2223.com・承認コード・詳細）")
                        Spacer(modifier = Modifier.width(6.dp))
                        Icon(if (advancedExpanded) Icons.Rounded.ExpandLess else Icons.Rounded.ExpandMore, contentDescription = null)
                    }

                    AnimatedVisibility(visible = advancedExpanded) {
                        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                            Card(
                                colors = CardDefaults.cardColors(
                                    containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.45f)
                                ),
                                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                                shape = RoundedCornerShape(18.dp)
                            ) {
                                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Icon(Icons.Rounded.Mail, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                                        Spacer(modifier = Modifier.width(8.dp))
                                        Text(
                                            text = "@gc2223.com 承認アカウント / コード",
                                            style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold)
                                        )
                                    }
                                    OutlinedTextField(
                                        value = gc2223AccountInput,
                                        onValueChange = { gc2223AccountInput = it },
                                        label = { Text("承認済みメール (例: mitsuru@gc2223.com)") },
                                        singleLine = true,
                                        modifier = Modifier.fillMaxWidth().testTag("gc2223_account_input")
                                    )
                                    OutlinedTextField(
                                        value = gc2223TokenInput,
                                        onValueChange = { gc2223TokenInput = it },
                                        label = { Text("承認セッショントークン (任意)") },
                                        singleLine = true,
                                        modifier = Modifier.fillMaxWidth()
                                    )
                                    Button(
                                        onClick = {
                                            authViewModel.signInWithApprovedGc2223Account(
                                                accountEmail = gc2223AccountInput,
                                                accountToken = gc2223TokenInput,
                                                onAuthSuccess = onAuthSuccess
                                            )
                                        },
                                        enabled = !uiState.isLoading && gc2223AccountInput.contains("@"),
                                        modifier = Modifier.fillMaxWidth().height(48.dp).testTag("gc2223_account_login_button"),
                                        shape = RoundedCornerShape(14.dp)
                                    ) {
                                        Text("@gc2223.com でログイン", fontWeight = FontWeight.Bold)
                                    }

                                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                                        OutlinedTextField(
                                            value = devApprovalCodeInput,
                                            onValueChange = { devApprovalCodeInput = it },
                                            label = { Text("6桁コード") },
                                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                                            singleLine = true,
                                            modifier = Modifier.weight(1f).testTag("dev_approval_code_input")
                                        )
                                        OutlinedTextField(
                                            value = devApprovalTokenInput,
                                            onValueChange = { devApprovalTokenInput = it },
                                            label = { Text("トークン (任意)") },
                                            singleLine = true,
                                            modifier = Modifier.weight(1.2f)
                                        )
                                    }
                                    OutlinedButton(
                                        onClick = {
                                            authViewModel.verifyDevApprovalCodeAndLogin(
                                                approvalToken = devApprovalTokenInput,
                                                approvalCode = devApprovalCodeInput,
                                                onAuthSuccess = onAuthSuccess
                                            )
                                        },
                                        enabled = !uiState.isLoading && (devApprovalCodeInput.isNotBlank() || devApprovalTokenInput.isNotBlank()),
                                        modifier = Modifier.fillMaxWidth().height(48.dp).testTag("verify_dev_code_button"),
                                        shape = RoundedCornerShape(14.dp)
                                    ) {
                                        Text("承認コードを検証してログイン")
                                    }
                                }
                            }

                            Card(
                                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                                shape = RoundedCornerShape(18.dp)
                            ) {
                                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                    Text("ゲートウェイ / 手動トークン ($workerLabel)", style = MaterialTheme.typography.titleSmall)
                                    OutlinedTextField(
                                        value = gatewayInput,
                                        onValueChange = { gatewayInput = it },
                                        label = { Text("MCP Gateway URL") },
                                        singleLine = true,
                                        modifier = Modifier.fillMaxWidth().testTag("login_gateway_url_input")
                                    )
                                    OutlinedButton(
                                        onClick = {
                                            authViewModel.connectGatewayFromAdvancedOptions(
                                                gatewayUrl = gatewayInput,
                                                activity = activity,
                                                credentialManager = credentialManager,
                                                onFirebaseInitialized = onFirebaseInitialized,
                                                onAuthSuccess = onAuthSuccess
                                            )
                                        },
                                        enabled = !uiState.isLoading && gatewayInput.isNotBlank(),
                                        modifier = Modifier.fillMaxWidth().height(48.dp).testTag("login_gateway_connect_button")
                                    ) {
                                        Text("Gateway 経由で SSO ログイン")
                                    }
                                    OutlinedTextField(
                                        value = manualOAuthInput,
                                        onValueChange = { manualOAuthInput = it },
                                        label = { Text("手動 Google OAuth Token (ya29...)") },
                                        singleLine = true,
                                        modifier = Modifier.fillMaxWidth().testTag("login_manual_oauth_input")
                                    )
                                    OutlinedButton(
                                        onClick = { authViewModel.onStage1OAuthTokenAcquired(manualOAuthInput, onAuthSuccess) },
                                        enabled = !uiState.isLoading && manualOAuthInput.isNotBlank(),
                                        modifier = Modifier.fillMaxWidth().height(48.dp).testTag("login_manual_oauth_submit")
                                    ) {
                                        Text("OAuth トークンでログイン")
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun HeroOrbitHeader() {
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(148.dp)
            .clip(RoundedCornerShape(24.dp))
    ) {
        Image(
            painter = painterResource(id = R.drawable.img_hero_orbit_1795052714347),
            contentDescription = "AntiGravity cloud workflow constellation",
            contentScale = ContentScale.Crop,
            modifier = Modifier.fillMaxSize()
        )
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Brush.verticalGradient(colors = listOf(Color.Transparent, Color(0xCC080C16))))
        )
        Column(
            modifier = Modifier
                .align(Alignment.BottomStart)
                .padding(16.dp)
        ) {
            Surface(
                color = MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.9f),
                shape = RoundedCornerShape(8.dp)
            ) {
                Text(
                    text = "エージェント確認 & AI リモコン",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onPrimaryContainer,
                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
                )
            }
            Spacer(modifier = Modifier.height(6.dp))
            Text(
                text = "AntiGravity Hub",
                style = MaterialTheme.typography.displaySmall,
                color = Color.White
            )
        }
    }
}

@Composable
private fun StatusBadgeSurface(uiState: AuthenticationUiState) {
    val ready = uiState.securityGateStage == SecurityGateStage.UNLOCKED || uiState.authenticatedUid != null
    Surface(
        color = if (ready) MaterialTheme.colorScheme.secondaryContainer.copy(alpha = 0.55f)
        else MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.6f),
        shape = RoundedCornerShape(14.dp),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
        modifier = Modifier
            .fillMaxWidth()
            .testTag("login_web_client_status")
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Icon(
                imageVector = if (ready) Icons.Rounded.CheckCircle else Icons.Rounded.VerifiedUser,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.primary,
                modifier = Modifier.size(18.dp)
            )
            Spacer(modifier = Modifier.width(8.dp))
            Text(
                text = uiState.webClientIdStatusLabel,
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.onSurface
            )
        }
    }
}

@Composable
private fun StackPill(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String) {
    Surface(
        color = MaterialTheme.colorScheme.surface,
        shape = RoundedCornerShape(10.dp),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Icon(imageVector = icon, contentDescription = null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(16.dp))
            Spacer(modifier = Modifier.width(6.dp))
            Text(text = label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurface)
        }
    }
}

private tailrec fun Context.findActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
}

private tailrec fun Context.findFragmentActivity(): FragmentActivity? = when (this) {
    is FragmentActivity -> this
    is ContextWrapper -> baseContext.findFragmentActivity()
    else -> null
}
