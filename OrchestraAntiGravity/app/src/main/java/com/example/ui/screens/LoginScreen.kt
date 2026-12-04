package com.example.ui.screens

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.net.Uri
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
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.CloudDone
import androidx.compose.material.icons.rounded.Code
import androidx.compose.material.icons.rounded.ExpandLess
import androidx.compose.material.icons.rounded.ExpandMore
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
import androidx.compose.ui.unit.dp
import androidx.credentials.CredentialManager
import androidx.lifecycle.ViewModelProvider.AndroidViewModelFactory.Companion.APPLICATION_KEY
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.example.R
import com.example.auth.HubAuthExchangeState
import com.example.auth.InMemoryOAuthSessionStore
import com.example.auth.buildHostedGoogleLoginUrl
import com.example.auth.buildHostedProviderLoginUrl
import com.example.auth.extractGcpAccessTokenFromIntent
import com.example.auth.requestGcpOAuthAuthorization
import com.example.ui.viewmodel.AuthenticationUiState
import com.example.ui.viewmodel.AuthenticationViewModel

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun LoginScreen(
    onAuthSuccess: () -> Unit,
    isFirebaseReady: Boolean = false,
    onFirebaseInitialized: () -> Unit = {},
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
    val credentialManager = remember(context) { CredentialManager.create(context) }
    val uiState by authViewModel.uiState.collectAsStateWithLifecycle()
    val exchangeState by InMemoryOAuthSessionStore.authExchangeStateFlow.collectAsStateWithLifecycle()

    val effectiveIsLoading = uiState.isLoading || exchangeState.isExchanging
    val effectiveStatusMessage = exchangeState.statusMessage?.takeIf { it.isNotBlank() } ?: uiState.statusMessage
    val effectiveErrorMessage = exchangeState.errorMessage?.takeIf { it.isNotBlank() } ?: uiState.errorMessage

    val oauthLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.StartIntentSenderForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK) {
            extractGcpAccessTokenFromIntent(context, result.data)
                .onSuccess { token ->
                    authViewModel.onStage1OAuthTokenAcquired(token, onAuthSuccess)
                }
                .onFailure { err ->
                    authViewModel.signInViaTermuxGoogleBridge(
                        onAuthSuccess = onAuthSuccess,
                        fallbackErrorMessage = err.localizedMessage ?: "Google OAuth トークン取得に失敗しました"
                    )
                }
        } else {
            val detail = extractGcpAccessTokenFromIntent(context, result.data).exceptionOrNull()?.localizedMessage
            val reason = detail ?: "GMS Google OAuth が中断されました (APK SHA-1 未登録の可能性)"
            authViewModel.signInViaTermuxGoogleBridge(
                onAuthSuccess = onAuthSuccess,
                fallbackErrorMessage = reason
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
                        authViewModel.onStage1OAuthTokenAcquired(token, onAuthSuccess)
                    },
                    onResolutionRequired = { senderReq -> oauthLauncher.launch(senderReq) },
                    onError = { msg ->
                        authViewModel.signInViaTermuxGoogleBridge(
                            onAuthSuccess = onAuthSuccess,
                            fallbackErrorMessage = msg
                        )
                    }
                )
            }
        }
    }

    val launchHostedGc2223OAuth: () -> Unit = remember(context, uiState.gatewayUrl) {
        {
            val loginUrl = buildHostedGoogleLoginUrl(uiState.gatewayUrl)
            InMemoryOAuthSessionStore.setAuthExchangeState(
                HubAuthExchangeState(
                    isExchanging = false,
                    statusMessage = "自ドメイン ($loginUrl) で Google 認証を開いています..."
                )
            )
            runCatching {
                val intent = Intent(Intent.ACTION_VIEW, Uri.parse(loginUrl)).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(intent)
            }.onFailure { err ->
                InMemoryOAuthSessionStore.setAuthExchangeState(
                    HubAuthExchangeState(
                        isExchanging = false,
                        errorMessage = "ブラウザ起動に失敗しました: ${err.localizedMessage ?: "ACTION_VIEW 不可"}"
                    )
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
        uiState.gatewayUrl.removePrefix("https://").removePrefix("http://").trimEnd('/').ifBlank { "gc2223.com" }
    }

    var advancedExpanded by rememberSaveable { mutableStateOf(false) }
    var gatewayInput by rememberSaveable(uiState.gatewayUrl) { mutableStateOf(uiState.gatewayUrl) }
    var manualOAuthInput by rememberSaveable { mutableStateOf("") }
    var senderEmailInput by rememberSaveable(uiState.oauthUserEmail) { mutableStateOf(uiState.oauthUserEmail) }
    var desiredAliasInput by rememberSaveable { mutableStateOf("") }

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

            if (!effectiveStatusMessage.isNullOrBlank()) {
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
                        if (effectiveIsLoading) {
                            CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
                            Spacer(modifier = Modifier.width(10.dp))
                        }
                        Text(
                            text = effectiveStatusMessage,
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onPrimaryContainer
                        )
                    }
                }
            }

            if (!effectiveErrorMessage.isNullOrBlank()) {
                Surface(
                    color = MaterialTheme.colorScheme.errorContainer,
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("login_error_banner")
                ) {
                    Text(
                        text = effectiveErrorMessage,
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onErrorContainer,
                        modifier = Modifier.padding(14.dp)
                    )
                }
            }

            Text(
                text = "送信元メールアドレス（または @gc2223.com アカウント）を登録した時点で Google アカウントログインを通過せず AntiGravity Hub を即座に利用できます。他ワークフロー連携（Google / GCP / GitHub / Termux）が一切ない場合も、内蔵ローカルCLI単体で稼働します。",
                style = MaterialTheme.typography.bodyLarge,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )

            // Primary Entry: Direct Sender Email Registration (NO Google Login Required)
            Card(
                colors = CardDefaults.cardColors(
                    containerColor = MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.35f)
                ),
                border = BorderStroke(1.5.dp, MaterialTheme.colorScheme.primary),
                shape = RoundedCornerShape(20.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(
                        text = "送信元メール登録で即時開始 (Googleログイン不要)",
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold
                    )
                    OutlinedTextField(
                        value = senderEmailInput,
                        onValueChange = { senderEmailInput = it },
                        label = { Text("送信元メールアドレス (例: you@example.com)") },
                        singleLine = true,
                        modifier = Modifier
                            .fillMaxWidth()
                            .testTag("login_sender_email_input")
                    )
                    OutlinedTextField(
                        value = desiredAliasInput,
                        onValueChange = { desiredAliasInput = it },
                        label = { Text("希望する @gc2223.com アカウント名 (任意・自動割当可)") },
                        singleLine = true,
                        modifier = Modifier
                            .fillMaxWidth()
                            .testTag("login_desired_alias_input")
                    )
                    Button(
                        onClick = {
                            authViewModel.registerEmailAndEnterHub(
                                senderEmail = senderEmailInput,
                                desiredAlias = desiredAliasInput,
                                onAuthSuccess = onAuthSuccess
                            )
                        },
                        enabled = !effectiveIsLoading && senderEmailInput.isNotBlank(),
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(54.dp)
                            .testTag("email_register_sign_in_button"),
                        shape = RoundedCornerShape(16.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = MaterialTheme.colorScheme.primary,
                            contentColor = MaterialTheme.colorScheme.onPrimary
                        )
                    ) {
                        if (effectiveIsLoading) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(22.dp),
                                color = MaterialTheme.colorScheme.onPrimary,
                                strokeWidth = 2.5.dp
                            )
                        } else {
                            Text(
                                text = "送信元メールを登録して Hub & ローカルCLI を開始",
                                style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold)
                            )
                        }
                    }
                }
            }

            Card(
                colors = CardDefaults.cardColors(
                    containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.55f)
                ),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                shape = RoundedCornerShape(20.dp)
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text(text = "単体ローカルCLI + 任意外部連携構成", style = MaterialTheme.typography.titleMedium)
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        StackPill(Icons.Rounded.Terminal, "端末内蔵ローカルCLI (単体稼働)")
                        StackPill(Icons.Rounded.AutoAwesome, "送信元メール登録 (Google不要)")
                        StackPill(Icons.Rounded.CloudDone, "$workerLabel/mcp 任意連携")
                        StackPill(Icons.Rounded.Security, "GCP / GitHub / Termux (任意)")
                    }
                }
            }

            OutlinedButton(
                onClick = launchHostedGc2223OAuth,
                enabled = !effectiveIsLoading,
                modifier = Modifier
                    .fillMaxWidth()
                    .height(50.dp)
                    .testTag("google_sign_in_button"),
                shape = RoundedCornerShape(16.dp)
            ) {
                Text(
                    text = "任意: Google アカウントで外部連携ログイン ($workerLabel)",
                    style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.SemiBold)
                )
            }

            OutlinedButton(
                onClick = {
                    authViewModel.signInViaTermuxGoogleBridge(onAuthSuccess = onAuthSuccess)
                },
                enabled = !effectiveIsLoading,
                modifier = Modifier
                    .fillMaxWidth()
                    .height(50.dp)
                    .testTag("termux_google_sign_in_button"),
                shape = RoundedCornerShape(16.dp)
            ) {
                Icon(Icons.Rounded.Terminal, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(modifier = Modifier.width(8.dp))
                Text(
                    text = "Termux Google 認証 (gcloud) を引き継ぐ",
                    style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.SemiBold)
                )
            }

            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                listOf(
                    "github" to "GitHub",
                    "apple" to "Apple",
                    "meta" to "Meta",
                    "hub_web" to "Hub WebUI (/hub)"
                ).forEach { (providerId, label) ->
                    OutlinedButton(
                        onClick = {
                            val targetUrl = buildHostedProviderLoginUrl(uiState.gatewayUrl, providerId)
                            runCatching {
                                context.startActivity(
                                    Intent(Intent.ACTION_VIEW, Uri.parse(targetUrl)).apply {
                                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                                    }
                                )
                            }
                        },
                        enabled = !effectiveIsLoading,
                        shape = RoundedCornerShape(12.dp)
                    ) {
                        Text(text = label, style = MaterialTheme.typography.labelLarge)
                    }
                }
            }

            OutlinedButton(
                onClick = { advancedExpanded = !advancedExpanded },
                enabled = !effectiveIsLoading,
                modifier = Modifier
                    .fillMaxWidth()
                    .height(48.dp)
                    .testTag("auth_advanced_options_button"),
                shape = RoundedCornerShape(16.dp)
            ) {
                Icon(Icons.Rounded.Tune, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(modifier = Modifier.width(8.dp))
                Text("詳細オプション (MCP URL / 予備ログイン)")
                Spacer(modifier = Modifier.width(6.dp))
                Icon(if (advancedExpanded) Icons.Rounded.ExpandLess else Icons.Rounded.ExpandMore, contentDescription = null)
            }

            AnimatedVisibility(visible = advancedExpanded) {
                Card(
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                    shape = RoundedCornerShape(16.dp)
                ) {
                    Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text("自ドメイン MCP 設定・予備手段", style = MaterialTheme.typography.titleSmall)
                        OutlinedTextField(
                            value = gatewayInput,
                            onValueChange = { gatewayInput = it },
                            label = { Text("MCP Server Base URL") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth().testTag("login_gateway_url_input")
                        )
                        OutlinedButton(
                            onClick = {
                                authViewModel.updateGatewayUrl(gatewayInput)
                                val customLoginUrl = buildHostedGoogleLoginUrl(gatewayInput)
                                runCatching {
                                    context.startActivity(
                                        Intent(Intent.ACTION_VIEW, Uri.parse(customLoginUrl)).apply {
                                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                                        }
                                    )
                                }
                            },
                            enabled = !effectiveIsLoading && gatewayInput.isNotBlank(),
                            modifier = Modifier.fillMaxWidth().height(48.dp).testTag("login_gateway_connect_button")
                        ) {
                            Text("この MCP サーバーで Google ログイン")
                        }
                        OutlinedButton(
                            onClick = {
                                authViewModel.onGoogleSignInClicked(
                                    activity = activity,
                                    credentialManager = credentialManager,
                                    onFirebaseInitialized = onFirebaseInitialized,
                                    onAuthSuccess = onAuthSuccess,
                                    onLaunchStage1OAuth = launchStage1OAuth
                                )
                            },
                            enabled = !effectiveIsLoading,
                            modifier = Modifier.fillMaxWidth().height(48.dp)
                        ) {
                            Text("端末 GMS 直接 OAuth (SHA-1 登録済み向け)")
                        }
                        OutlinedTextField(
                            value = manualOAuthInput,
                            onValueChange = { manualOAuthInput = it },
                            label = { Text("手動 Google OAuth Token (任意: ya29...)") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth().testTag("login_manual_oauth_input")
                        )
                        OutlinedButton(
                            onClick = { authViewModel.onStage1OAuthTokenAcquired(manualOAuthInput, onAuthSuccess) },
                            enabled = !effectiveIsLoading && manualOAuthInput.isNotBlank(),
                            modifier = Modifier.fillMaxWidth().height(48.dp).testTag("login_manual_oauth_submit")
                        ) {
                            Text("OAuth トークンでログイン")
                        }
                        OutlinedButton(
                            onClick = {
                                authViewModel.enterHubInStatelessMode(
                                    accountHint = uiState.oauthUserEmail,
                                    onAuthSuccess = onAuthSuccess
                                )
                            },
                            enabled = !effectiveIsLoading,
                            modifier = Modifier.fillMaxWidth().height(48.dp).testTag("enter_hub_stateless_button")
                        ) {
                            Text("オフライン / 仮想セッションで開く (Google 連携なし)")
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
            .height(168.dp)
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
                    text = "STATELESS OAUTH + ON-DEMAND CLOUD",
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
    val ready = uiState.authenticatedUid != null || (uiState.isFirebaseReady && uiState.isWebClientIdValid)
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
