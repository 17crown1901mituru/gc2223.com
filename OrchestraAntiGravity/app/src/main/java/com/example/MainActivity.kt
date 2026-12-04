package com.example

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.os.Bundle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.ViewModelProvider.AndroidViewModelFactory.Companion.APPLICATION_KEY
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import com.example.auth.GoogleAccountSession
import com.example.auth.HubAuthExchangeState
import com.example.auth.InMemoryOAuthSessionStore
import com.example.data.CloudBridgeClient
import com.example.data.FirestoreRepository
import com.example.data.LocalSecretsStore
import com.example.data.RuntimeCloudBootstrapStore
import com.example.data.SyncSnapshotStore
import com.example.firebase.configureAppCheck
import com.example.ui.screens.LoginScreen
import com.example.ui.screens.MainHubScreen
import com.example.ui.theme.AntiGravityTheme
import com.example.ui.viewmodel.HubViewModel
import com.google.firebase.Firebase
import com.google.firebase.FirebaseApp
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.FirebaseUser
import com.google.firebase.auth.auth
import com.google.firebase.firestore.FirebaseFirestore
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.launch

const val ROUTE_LOGIN = "login"
const val ROUTE_MAIN_HUB = "main_hub"

class MainActivity : FragmentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // App Check / Firebase MUST NOT run eagerly on startup before Google OAuth + GCP discovery
        enableEdgeToEdge()
        handleHostedAuthDeepLink(intent)
        setContent {
            AntiGravityTheme {
                AppNavigation()
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleHostedAuthDeepLink(intent)
    }

    private fun handleHostedAuthDeepLink(incomingIntent: Intent?) {
        val uri = incomingIntent?.data ?: return
        if (uri.scheme != "antigravity" || uri.host != "auth") return
        if (uri.path?.startsWith("/callback") != true) return

        // Clear URI data immediately so configuration changes don't replay the one-time code
        incomingIntent.data = null

        val oauthError = uri.getQueryParameter("error")?.trim().orEmpty()
        if (oauthError.isNotBlank()) {
            InMemoryOAuthSessionStore.setAuthExchangeState(
                HubAuthExchangeState(
                    isExchanging = false,
                    errorMessage = "Google 認証が中断されました ($oauthError)"
                )
            )
            return
        }

        val code = uri.getQueryParameter("code")?.trim().orEmpty()
        if (code.isBlank()) {
            InMemoryOAuthSessionStore.setAuthExchangeState(
                HubAuthExchangeState(
                    isExchanging = false,
                    errorMessage = "認証コールバックにコードが含まれていません"
                )
            )
            return
        }

        val bootstrapStore = RuntimeCloudBootstrapStore(applicationContext)
        val gatewayUrl = bootstrapStore.load().gatewayUrl.ifBlank { "https://gc2223.com" }
        InMemoryOAuthSessionStore.setAuthExchangeState(
            HubAuthExchangeState(
                isExchanging = true,
                statusMessage = "gc2223.com MCP 認証コードを検証しセッションを確立中..."
            )
        )

        lifecycleScope.launch {
            CloudBridgeClient()
                .exchangeGc2223HubAuthCode(baseUrl = gatewayUrl, code = code)
                .onSuccess { payload ->
                    val resolvedSub = payload.sub.ifBlank {
                        GoogleAccountSession.deriveFallbackSub(
                            payload.email.ifBlank { payload.tenantAlias.ifBlank { payload.accessToken } }
                        )
                    }
                    val resolvedGateway = payload.mcpUrl
                        .removeSuffix("/mcp")
                        .trimEnd('/')
                        .ifBlank { gatewayUrl }
                    val resolvedAlias = payload.tenantAlias.ifBlank {
                        if (payload.email.isNotBlank()) GoogleAccountSession.deriveTenantAliasFromEmail(payload.email)
                        else GoogleAccountSession.buildVirtualAlias(resolvedSub)
                    }
                    val existingCfg = bootstrapStore.load()
                    bootstrapStore.save(
                        existingCfg.copy(
                            gatewayUrl = resolvedGateway,
                            registeredSenderEmail = payload.email.ifBlank { existingCfg.registeredSenderEmail },
                            registeredTenantAlias = resolvedAlias,
                            registeredProvider = payload.provider.ifBlank { "email" },
                            hubBridgeKey = payload.bridgeKey.ifBlank { existingCfg.hubBridgeKey }
                        )
                    )

                    InMemoryOAuthSessionStore.gc2223BridgeKey = payload.bridgeKey
                    InMemoryOAuthSessionStore.setSession(
                        GoogleAccountSession.create(
                            sub = resolvedSub,
                            accessToken = payload.accessToken,
                            email = payload.email,
                            idToken = payload.idToken,
                            virtualAlias = resolvedAlias,
                            provider = payload.provider.ifBlank { "email" },
                            isStatelessLocal = payload.accessToken.isBlank() && payload.idToken.isBlank()
                        )
                    )
                    InMemoryOAuthSessionStore.setAuthExchangeState(
                        HubAuthExchangeState(
                            isExchanging = false,
                            statusMessage = "認証完了 (${payload.email.ifBlank { resolvedAlias }} → $resolvedAlias)"
                        )
                    )
                }
                .onFailure { err ->
                    InMemoryOAuthSessionStore.setAuthExchangeState(
                        HubAuthExchangeState(
                            isExchanging = false,
                            errorMessage = "gc2223.com 認証コード交換に失敗しました: ${err.localizedMessage ?: "ネットワークエラー"}"
                        )
                    )
                }
        }
    }
}

internal fun FirebaseAuth.authStateFlow(): Flow<FirebaseUser?> = callbackFlow {
    val listener = FirebaseAuth.AuthStateListener { auth ->
        trySend(auth.currentUser)
    }
    addAuthStateListener(listener)
    awaitClose { removeAuthStateListener(listener) }
}

@Composable
fun AppNavigation(auth: FirebaseAuth? = null) {
    val context = LocalContext.current
    val navController = rememberNavController()
    var bootstrapRevision by remember { mutableIntStateOf(0) }

    val oauthSession by InMemoryOAuthSessionStore.sessionFlow.collectAsStateWithLifecycle()

    // Inspect Firebase only if already initialized on-device; never require it at boot
    val resolvedAuth = remember(auth, context, bootstrapRevision) {
        auth ?: runCatching {
            if (FirebaseApp.getApps(context).isNotEmpty()) Firebase.auth else null
        }.getOrNull()
    }

    val currentUserFlow = remember(resolvedAuth) {
        resolvedAuth?.authStateFlow() ?: flowOf(null)
    }
    val firebaseUser by currentUserFlow.collectAsStateWithLifecycle(initialValue = resolvedAuth?.currentUser)

    // Primary session gate: GoogleAccountSession (immutable sub + virtualAlias + OAuth token)
    val effectiveSession: GoogleAccountSession? = remember(oauthSession, firebaseUser) {
        oauthSession ?: firebaseUser?.let { fbUser ->
            GoogleAccountSession.create(
                sub = fbUser.uid,
                accessToken = InMemoryOAuthSessionStore.accessToken,
                email = fbUser.email.orEmpty()
            )
        }
    }

    val isAuthenticated = effectiveSession != null
    val initialDestination = remember {
        if (isAuthenticated) ROUTE_MAIN_HUB else ROUTE_LOGIN
    }

    LaunchedEffect(isAuthenticated) {
        val currentRoute = navController.currentBackStackEntry?.destination?.route
        if (isAuthenticated && currentRoute != ROUTE_MAIN_HUB) {
            navController.navigate(ROUTE_MAIN_HUB) {
                popUpTo(ROUTE_LOGIN) { inclusive = true }
                launchSingleTop = true
            }
        } else if (!isAuthenticated && currentRoute != ROUTE_LOGIN) {
            navController.navigate(ROUTE_LOGIN) {
                popUpTo(ROUTE_MAIN_HUB) { inclusive = true }
                launchSingleTop = true
            }
        }
    }

    NavHost(
        navController = navController,
        startDestination = initialDestination
    ) {
        composable(ROUTE_LOGIN) {
            LoginScreen(
                onAuthSuccess = {
                    bootstrapRevision++
                    if (navController.currentBackStackEntry?.destination?.route != ROUTE_MAIN_HUB) {
                        navController.navigate(ROUTE_MAIN_HUB) {
                            popUpTo(ROUTE_LOGIN) { inclusive = true }
                            launchSingleTop = true
                        }
                    }
                },
                isFirebaseReady = resolvedAuth != null,
                onFirebaseInitialized = {
                    configureAppCheck(context, context.findHostActivity()?.intent)
                    bootstrapRevision++
                }
            )
        }

        composable(ROUTE_MAIN_HUB) {
            val session = effectiveSession
            if (session != null) {
                val sub = session.sub
                val accountDisplay = session.email.ifBlank { session.virtualAlias }
                val optionalFirebaseRepo = remember(sub, resolvedAuth, firebaseUser, bootstrapRevision) {
                    val activeAuth = resolvedAuth
                    val activeFbUser = firebaseUser
                    if (activeAuth != null && activeFbUser != null && FirebaseApp.getApps(context).isNotEmpty()) {
                        runCatching {
                            val databaseId = RuntimeCloudBootstrapStore.resolveDatabaseId(context)
                            val db = FirebaseFirestore.getInstance(databaseId)
                            FirestoreRepository(db, activeAuth)
                        }.getOrNull()
                    } else {
                        null
                    }
                }

                key(sub) {
                    val hubViewModel: HubViewModel = viewModel(
                        key = sub,
                        factory = viewModelFactory {
                            initializer {
                                val app = checkNotNull(this[APPLICATION_KEY]) {
                                    "APPLICATION_KEY missing from CreationExtras"
                                }
                                HubViewModel(
                                    appContext = app,
                                    repository = optionalFirebaseRepo,
                                    secretsStore = LocalSecretsStore(app),
                                    syncSnapshotStore = SyncSnapshotStore(app),
                                    bridgeClient = CloudBridgeClient(),
                                    currentUserId = sub,
                                    userEmail = accountDisplay,
                                    onFirebaseProvisioned = {
                                        configureAppCheck(app, context.findHostActivity()?.intent)
                                        bootstrapRevision++
                                    }
                                )
                            }
                        }
                    )

                    LaunchedEffect(optionalFirebaseRepo) {
                        if (optionalFirebaseRepo != null) {
                            hubViewModel.attachCloudRepository(optionalFirebaseRepo)
                        }
                    }

                    MainHubScreen(
                        viewModel = hubViewModel,
                        userEmail = accountDisplay
                    )
                }
            }
        }
    }
}

private tailrec fun Context.findHostActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findHostActivity()
    else -> null
}
