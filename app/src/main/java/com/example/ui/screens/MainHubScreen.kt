package com.example.ui.screens

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.rounded.Logout
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.Home
import androidx.compose.material.icons.outlined.Hub
import androidx.compose.material.icons.outlined.Terminal
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.Bookmark
import androidx.compose.material.icons.rounded.CloudSync
import androidx.compose.material.icons.rounded.Home
import androidx.compose.material.icons.rounded.Hub
import androidx.compose.material.icons.rounded.Security
import androidx.compose.material.icons.rounded.Settings
import androidx.compose.material.icons.rounded.Terminal
import androidx.compose.material.icons.rounded.Tune
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationRail
import androidx.compose.material3.NavigationRailItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.credentials.CredentialManager
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import com.example.auth.signOutUser
import com.example.security.InMemoryAppLockSession
import com.example.terminal.TermuxWsConnectionState
import com.example.ui.components.findFragmentActivity
import com.example.ui.viewmodel.HubViewModel
import kotlinx.coroutines.launch

enum class HubTab(
    val label: String,
    val selectedIcon: ImageVector,
    val unselectedIcon: ImageVector,
    val testTag: String
) {
    HOME("ホーム", Icons.Rounded.Home, Icons.Outlined.Home, "tab_home"),
    TERMINAL("ターミナル", Icons.Rounded.Terminal, Icons.Outlined.Terminal, "tab_terminal"),
    AGENT("AI", Icons.Rounded.AutoAwesome, Icons.Outlined.AutoAwesome, "tab_agent"),
    CONNECTORS("連携", Icons.Rounded.Hub, Icons.Outlined.Hub, "tab_connectors")
}

private enum class ConnectorsSection(val label: String, val testTag: String) {
    OVERVIEW("メニュー", "subtab_overview"),
    STATUS("ステータス・同期", "subtab_status"),
    ORCHESTRATE("承認・安全制御", "subtab_orchestrate"),
    VAULT("設計メモ", "subtab_vault"),
    WIZARD("詳細設定ウィザード", "subtab_setup_wizard")
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MainHubScreen(
    viewModel: HubViewModel,
    userEmail: String
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val signOutScope = (context as? ComponentActivity)?.lifecycleScope ?: scope
    val credentialManager = remember(context) { CredentialManager.create(context) }
    val snackbarHostState = remember { SnackbarHostState() }

    // Land on clean Home monitor overview
    var currentTab by rememberSaveable { mutableStateOf(HubTab.HOME) }
    var connectorsSection by rememberSaveable { mutableStateOf(ConnectorsSection.OVERVIEW) }
    var showSettingsScreen by rememberSaveable { mutableStateOf(false) }

    val blueprintsState by viewModel.blueprintsState.collectAsStateWithLifecycle()
    val aiState by viewModel.aiState.collectAsStateWithLifecycle()
    val inferenceTarget by viewModel.inferenceTarget.collectAsStateWithLifecycle()
    val attachedSources by viewModel.attachedSources.collectAsStateWithLifecycle()
    val isCrawlingWeb by viewModel.isCrawlingWeb.collectAsStateWithLifecycle()
    val lastCrawlPreview by viewModel.lastCrawlPreview.collectAsStateWithLifecycle()
    val credentials by viewModel.credentials.collectAsStateWithLifecycle()
    val vaultMetadata by viewModel.vaultMetadata.collectAsStateWithLifecycle()
    val statusBanner by viewModel.statusBanner.collectAsStateWithLifecycle()
    val isBusyNodeAction by viewModel.isBusyNodeAction.collectAsStateWithLifecycle()
    val verificationStatus by viewModel.settingsVerificationStatus.collectAsStateWithLifecycle()
    val gcpWizardState by viewModel.gcpWizardState.collectAsStateWithLifecycle()
    val connectorStatuses by viewModel.connectorStatuses.collectAsStateWithLifecycle()
    val mcpTools by viewModel.mcpTools.collectAsStateWithLifecycle()
    val gitHubDeviceChallenge by viewModel.gitHubDeviceChallenge.collectAsStateWithLifecycle()
    val gitHubOrganizations by viewModel.gitHubOrganizations.collectAsStateWithLifecycle()
    val gitHubDiscoveredRepos by viewModel.gitHubDiscoveredRepos.collectAsStateWithLifecycle()
    val lastMcpToolResult by viewModel.lastMcpToolResult.collectAsStateWithLifecycle()
    val localLlmModels by viewModel.localLlmModels.collectAsStateWithLifecycle()
    val lastIssuedUnifiedKey by viewModel.lastIssuedUnifiedKey.collectAsStateWithLifecycle()
    val unifiedIntegrationSummary by viewModel.unifiedIntegrationSummary.collectAsStateWithLifecycle()
    val webLlmState by viewModel.webLlmState.collectAsStateWithLifecycle()

    val terminalLines by viewModel.terminalLines.collectAsStateWithLifecycle()
    val terminalPromptPath by viewModel.terminalPromptPath.collectAsStateWithLifecycle()
    val isTerminalBusy by viewModel.isTerminalBusy.collectAsStateWithLifecycle()
    val termuxWsStatus by viewModel.termuxWsStatus.collectAsStateWithLifecycle()
    val streamToTermuxWs by viewModel.streamToTermuxWs.collectAsStateWithLifecycle()
    val webTerminalUrl = remember(credentials.gc2223Endpoint, userEmail) { viewModel.resolveWebTerminalUrl() }

    val syncSnapshot by viewModel.syncSnapshotState.collectAsStateWithLifecycle()
    val syncSettings by viewModel.syncSettingsState.collectAsStateWithLifecycle()
    val syncWorkState by viewModel.syncWorkState.collectAsStateWithLifecycle()
    val isRunningTermuxCommand by viewModel.isRunningTermuxCommand.collectAsStateWithLifecycle()
    val lastTermuxCommandResult by viewModel.lastTermuxCommandResult.collectAsStateWithLifecycle()

    val hardeningState by viewModel.hardeningState.collectAsStateWithLifecycle()
    val isHardeningBusy by viewModel.isHardeningBusy.collectAsStateWithLifecycle()
    val isOrchestrating by viewModel.isOrchestrating.collectAsStateWithLifecycle()
    val lastOrchestrationResult by viewModel.lastOrchestrationResult.collectAsStateWithLifecycle()
    val lastAskResult by viewModel.lastAskResult.collectAsStateWithLifecycle()
    val isAskingRag by viewModel.isAskingRag.collectAsStateWithLifecycle()
    val lastSubagentSpawn by viewModel.lastSubagentSpawn.collectAsStateWithLifecycle()

    LaunchedEffect(statusBanner) {
        val msg = statusBanner
        if (msg != null) {
            snackbarHostState.showSnackbar(msg)
            viewModel.clearBanner()
        }
    }

    if (showSettingsScreen) {
        SettingsScreen(
            userEmail = userEmail,
            credentials = credentials,
            vaultMetadata = vaultMetadata,
            isBusy = isBusyNodeAction,
            verificationStatus = verificationStatus,
            snackbarHostState = snackbarHostState,
            onSaveCredentials = viewModel::saveCredentials,
            onClearVault = viewModel::clearEncryptedVault,
            onVerifyGitHub = viewModel::verifyGitHubFromSettings,
            onVerifyCloudflare = viewModel::verifyCloudflareFromSettings,
            onVerifyGc2223 = viewModel::verifyGc2223FromSettings,
            onVerifyTermux = viewModel::verifyTermuxFromSettings,
            onNavigateBack = {
                viewModel.clearVerificationStatus()
                showSettingsScreen = false
            }
        )
        return
    }

    if (currentTab == HubTab.CONNECTORS && connectorsSection != ConnectorsSection.OVERVIEW) {
        BackHandler {
            connectorsSection = ConnectorsSection.OVERVIEW
        }
    } else if (currentTab != HubTab.HOME) {
        BackHandler {
            currentTab = HubTab.HOME
        }
    }

    BoxWithConstraints(modifier = Modifier.fillMaxSize()) {
        val useRail = maxWidth >= 600.dp

        Scaffold(
            contentWindowInsets = WindowInsets.safeDrawing,
            snackbarHost = { SnackbarHost(hostState = snackbarHostState) },
            topBar = {
                TopAppBar(
                    title = {
                        Column {
                            Text(
                                text = "AntiGravity Hub",
                                style = MaterialTheme.typography.titleLarge,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            Text(
                                text = userEmail.ifBlank { "ローカルモード" },
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.primary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    },
                    actions = {
                        val connected = termuxWsStatus.connectionState == TermuxWsConnectionState.CONNECTED
                        Surface(
                            color = if (connected) {
                                MaterialTheme.colorScheme.secondaryContainer
                            } else {
                                MaterialTheme.colorScheme.surfaceVariant
                            },
                            shape = RoundedCornerShape(999.dp),
                            modifier = Modifier.clickable { currentTab = HubTab.TERMINAL }
                        ) {
                            Text(
                                text = if (connected) "接続中" else "待機中",
                                style = MaterialTheme.typography.labelSmall,
                                color = if (connected) {
                                    MaterialTheme.colorScheme.onSecondaryContainer
                                } else {
                                    MaterialTheme.colorScheme.onSurfaceVariant
                                },
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp)
                            )
                        }
                        Spacer(modifier = Modifier.width(4.dp))
                        IconButton(
                            onClick = { showSettingsScreen = true },
                            modifier = Modifier.testTag("open_settings_button")
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.Settings,
                                contentDescription = "接続・セキュア設定"
                            )
                        }
                        IconButton(
                            onClick = {
                                InMemoryAppLockSession.clearAll()
                                viewModel.onUserSignedOut()
                                signOutUser(credentialManager, signOutScope)
                            },
                            modifier = Modifier.testTag("sign_out_button")
                        ) {
                            Icon(
                                imageVector = Icons.AutoMirrored.Rounded.Logout,
                                contentDescription = "ログアウト"
                            )
                        }
                    },
                    colors = TopAppBarDefaults.topAppBarColors(
                        containerColor = MaterialTheme.colorScheme.surface
                    )
                )
            },
            bottomBar = {
                if (!useRail) {
                    NavigationBar(containerColor = MaterialTheme.colorScheme.surface) {
                        HubTab.entries.forEach { tab ->
                            val selected = currentTab == tab
                            NavigationBarItem(
                                selected = selected,
                                onClick = {
                                    currentTab = tab
                                    if (tab != HubTab.CONNECTORS) {
                                        connectorsSection = ConnectorsSection.OVERVIEW
                                    }
                                },
                                icon = {
                                    Icon(
                                        imageVector = if (selected) tab.selectedIcon else tab.unselectedIcon,
                                        contentDescription = tab.label,
                                        modifier = Modifier.size(22.dp)
                                    )
                                },
                                label = { Text(tab.label, maxLines = 1) },
                                modifier = Modifier.testTag(tab.testTag)
                            )
                        }
                    }
                }
            }
        ) { innerPadding ->
            Row(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(innerPadding)
            ) {
                if (useRail) {
                    NavigationRail(containerColor = MaterialTheme.colorScheme.surface) {
                        HubTab.entries.forEach { tab ->
                            val selected = currentTab == tab
                            NavigationRailItem(
                                selected = selected,
                                onClick = {
                                    currentTab = tab
                                    if (tab != HubTab.CONNECTORS) {
                                        connectorsSection = ConnectorsSection.OVERVIEW
                                    }
                                },
                                icon = {
                                    Icon(
                                        imageVector = if (selected) tab.selectedIcon else tab.unselectedIcon,
                                        contentDescription = tab.label
                                    )
                                },
                                label = { Text(tab.label) },
                                modifier = Modifier.testTag(tab.testTag)
                            )
                        }
                    }
                }

                Box(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxSize(),
                    contentAlignment = Alignment.TopCenter
                ) {
                    when (currentTab) {
                        HubTab.HOME -> HomeMonitorScreen(
                            termuxWsStatus = termuxWsStatus,
                            terminalLines = terminalLines,
                            snapshot = syncSnapshot,
                            syncWorkState = syncWorkState,
                            hardeningState = hardeningState,
                            onConnectTermuxWs = { viewModel.connectTermuxWebSocket() },
                            onDisconnectTermuxWs = viewModel::disconnectTermuxWebSocket,
                            onSyncNow = viewModel::triggerBackgroundSyncNow,
                            onOpenTerminal = { currentTab = HubTab.TERMINAL },
                            onOpenAgent = { currentTab = HubTab.AGENT },
                            onOpenConnectors = {
                                currentTab = HubTab.CONNECTORS
                                connectorsSection = ConnectorsSection.OVERVIEW
                            },
                            onOpenApprovals = {
                                currentTab = HubTab.CONNECTORS
                                connectorsSection = ConnectorsSection.ORCHESTRATE
                            },
                            onOpenSettings = { showSettingsScreen = true }
                        )

                        HubTab.TERMINAL -> TerminalScreen(
                            environmentMode = viewModel.terminalEnvironmentMode,
                            promptPath = terminalPromptPath,
                            lines = terminalLines,
                            isBusy = isTerminalBusy,
                            onRunCommand = viewModel::runTerminalCommand,
                            onClearOutput = viewModel::clearTerminalOutput,
                            termuxWsStatus = termuxWsStatus,
                            streamToTermuxWs = streamToTermuxWs,
                            webTerminalUrl = webTerminalUrl,
                            androidTermuxWsBridge = viewModel.androidTermuxWsBridge,
                            onConnectTermuxWs = { viewModel.connectTermuxWebSocket() },
                            onDisconnectTermuxWs = viewModel::disconnectTermuxWebSocket,
                            onInterruptTermuxWs = viewModel::interruptTermuxWebSocket,
                            onToggleStreamToTermuxWs = viewModel::setStreamToTermuxWs
                        )

                        HubTab.AGENT -> AgentChatScreen(
                            aiState = aiState,
                            inferenceTarget = inferenceTarget,
                            gc2223Endpoint = credentials.gc2223Endpoint,
                            localLlmModelLabel = credentials.localLlmModel,
                            webLlmState = webLlmState,
                            webLlmModelId = credentials.webLlmModelId,
                            attachedSources = attachedSources,
                            isCrawlingWeb = isCrawlingWeb,
                            lastCrawlPreview = lastCrawlPreview,
                            onCrawlUrlOrDomain = viewModel::crawlDomainOrUrl,
                            onAttachDeviceScreenshot = viewModel::attachDeviceScreenshotBitmap,
                            onAddSourceUris = viewModel::addAttachedUris,
                            onRemoveSource = viewModel::removeAttachedSource,
                            onSelectTarget = viewModel::setInferenceTarget,
                            onLoadWebLlmEngine = viewModel::loadWebLlmEngine,
                            onAutoIntegrateAll = viewModel::autoIntegrateAll,
                            onSendPrompt = viewModel::runPrompt,
                            onSavePlanAsBlueprint = { title, cat, summary, content ->
                                viewModel.saveBlueprint(title, cat, summary, content)
                            },
                            onShowMessage = { msg ->
                                scope.launch { snackbarHostState.showSnackbar(msg) }
                            }
                        )

                        HubTab.CONNECTORS -> Column(
                            modifier = Modifier.fillMaxSize(),
                            horizontalAlignment = Alignment.CenterHorizontally
                        ) {
                            if (connectorsSection != ConnectorsSection.OVERVIEW) {
                                Surface(
                                    color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f),
                                    modifier = Modifier.fillMaxWidth()
                                ) {
                                    Row(
                                        modifier = Modifier
                                            .widthIn(max = 880.dp)
                                            .fillMaxWidth()
                                            .padding(horizontal = 8.dp, vertical = 4.dp),
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        TextButton(
                                            onClick = { connectorsSection = ConnectorsSection.OVERVIEW },
                                            modifier = Modifier.testTag("connectors_back_to_menu")
                                        ) {
                                            Icon(
                                                imageVector = Icons.AutoMirrored.Rounded.ArrowBack,
                                                contentDescription = null,
                                                modifier = Modifier.size(18.dp)
                                            )
                                            Spacer(modifier = Modifier.width(6.dp))
                                            Text("メニューに戻る")
                                        }
                                        Spacer(modifier = Modifier.width(8.dp))
                                        Text(
                                            text = connectorsSection.label,
                                            style = MaterialTheme.typography.titleSmall,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant
                                        )
                                    }
                                }
                            }

                            when (connectorsSection) {
                                ConnectorsSection.OVERVIEW -> ConnectorsMenuOverview(
                                    summaryText = unifiedIntegrationSummary,
                                    pendingApprovalCount = hardeningState.approvalsCount,
                                    onAutoIntegrateAll = viewModel::autoIntegrateAll,
                                    onOpenStatus = { connectorsSection = ConnectorsSection.STATUS },
                                    onOpenOrchestrate = { connectorsSection = ConnectorsSection.ORCHESTRATE },
                                    onOpenVault = { connectorsSection = ConnectorsSection.VAULT },
                                    onOpenWizard = { connectorsSection = ConnectorsSection.WIZARD },
                                    onOpenSettings = { showSettingsScreen = true }
                                )

                                ConnectorsSection.STATUS -> StatusDashboardScreen(
                                    snapshot = syncSnapshot,
                                    syncSettings = syncSettings,
                                    syncWorkState = syncWorkState,
                                    isRunningTermuxCommand = isRunningTermuxCommand,
                                    lastTermuxCommandResult = lastTermuxCommandResult,
                                    onRunTermuxPreset = viewModel::runTermuxPresetCommand,
                                    onEscalateTermuxErrorToSelfHeal = {
                                        connectorsSection = ConnectorsSection.ORCHESTRATE
                                    },
                                    onSyncNow = viewModel::triggerBackgroundSyncNow,
                                    onSyncTermuxNow = viewModel::triggerTermuxSyncNow,
                                    onToggleBackgroundSync = viewModel::setBackgroundSyncEnabled,
                                    onSelectIntervalMinutes = viewModel::setBackgroundSyncInterval,
                                    onOpenSelfHeal = { connectorsSection = ConnectorsSection.ORCHESTRATE },
                                    onOpenSettings = { showSettingsScreen = true }
                                )

                                ConnectorsSection.WIZARD -> WorkflowSetupWizardScreen(
                                    userEmail = userEmail,
                                    wizardState = gcpWizardState,
                                    credentials = credentials,
                                    connectorStatuses = connectorStatuses,
                                    mcpTools = mcpTools,
                                    gitHubDeviceChallenge = gitHubDeviceChallenge,
                                    gitHubOrganizations = gitHubOrganizations,
                                    gitHubDiscoveredRepos = gitHubDiscoveredRepos,
                                    lastMcpToolResult = lastMcpToolResult,
                                    localLlmModels = localLlmModels,
                                    lastIssuedUnifiedKey = lastIssuedUnifiedKey,
                                    unifiedIntegrationSummary = unifiedIntegrationSummary,
                                    webLlmState = webLlmState,
                                    onAutoIntegrateAll = viewModel::autoIntegrateAll,
                                    onSaveLlmSettings = viewModel::saveLlmSettings,
                                    onLoadWebLlmEngine = viewModel::loadWebLlmEngine,
                                    onGenerateUnifiedOriginalKey = viewModel::generateUnifiedOriginalKey,
                                    onRestoreUnifiedOriginalKey = viewModel::restoreFromUnifiedOriginalKey,
                                    onOAuthTokenAcquired = viewModel::onGcpOAuthTokenAcquired,
                                    onOAuthError = viewModel::onGcpOAuthFailed,
                                    onLoadProjects = viewModel::discoverAccountResources,
                                    onSelectOrganization = viewModel::selectOrganizationFilter,
                                    onSelectProject = viewModel::selectGcpProject,
                                    onSelectGeminiModel = viewModel::selectGeminiModel,
                                    onCreateProject = viewModel::createGcpProjectAndSelect,
                                    onLinkBillingAccount = viewModel::linkGcpBillingAccount,
                                    onToggleApiSelection = viewModel::toggleGcpApiSelection,
                                    onRefreshApis = viewModel::refreshEnabledGcpApis,
                                    onEnableSelectedApis = viewModel::enableSelectedGcpApis,
                                    onSyncFirebase = viewModel::syncFirebaseForSelectedProject,
                                    onStartGitHubDeviceFlow = viewModel::startGitHubDeviceFlow,
                                    onCompleteGitHubDeviceFlow = viewModel::completeGitHubDeviceFlowPolling,
                                    onSelectGitHubOrg = viewModel::selectGitHubOrganization,
                                    onSelectGitHubRepo = viewModel::selectGitHubRepository,
                                    onAddCustomMcpEndpoint = viewModel::addCustomMcpEndpoint,
                                    onSwitchMcpEndpoint = viewModel::switchActiveMcpEndpoint,
                                    onRemoveMcpEndpoint = viewModel::removeCustomMcpEndpoint,
                                    onRefreshConnectors = viewModel::refreshAllConnectors,
                                    onExecuteMcpTool = { toolName -> viewModel.executeMcpTool(toolName) },
                                    onExportPortableBackupJson = viewModel::exportPortableBootstrapJson,
                                    onApplyAllWorkflows = viewModel::applyWizardToWorkflowNodesAndSync,
                                    onVerifyCloudflareGateway = { url ->
                                        viewModel.verifyGc2223FromSettings(url, credentials.gc2223BearerToken)
                                    },
                                    onVerifyGitHubSso = {
                                        viewModel.verifyGitHubFromSettings(credentials.githubPat)
                                    },
                                    onVerifyTermux = { url ->
                                        viewModel.verifyTermuxFromSettings(url, credentials.termuxAgentToken)
                                    },
                                    onShowMessage = { msg ->
                                        scope.launch { snackbarHostState.showSnackbar(msg) }
                                    }
                                )

                                ConnectorsSection.ORCHESTRATE -> DeployKitScreen(
                                    isBusy = isBusyNodeAction,
                                    isOrchestrating = isOrchestrating,
                                    isHardeningBusy = isHardeningBusy,
                                    lastOrchestrationResult = lastOrchestrationResult,
                                    hardeningState = hardeningState,
                                    lastAskResult = lastAskResult,
                                    isAskingRag = isAskingRag,
                                    githubRepoConfigured = credentials.githubOwnerRepo.isNotBlank(),
                                    onPushTemplateToGitHub = viewModel::pushTemplateToGitHub,
                                    onPushAllOrchestrationStack = viewModel::pushAllOrchestrationStackToGitHub,
                                    onDispatchTerraform = viewModel::dispatchTerraformRun,
                                    onRunOrchestrationTask = viewModel::runOrchestrationTask,
                                    onRefreshHardening = viewModel::refreshHardeningState,
                                    onDecideApproval = { approvalId, approve ->
                                        viewModel.decideApprovalZeroTrust(
                                            activity = context.findFragmentActivity(),
                                            approvalId = approvalId,
                                            approve = approve
                                        )
                                    },
                                    onToggleSafeMode = viewModel::setCircuitBreakerSafeMode,
                                    onSetOperatingMode = viewModel::setSustainabilityMode,
                                    onSyncPolicy = viewModel::syncGovernancePolicy,
                                    onVerifyAuditChain = viewModel::verifyAuditChain,
                                    onRunChaosDrill = viewModel::runChaosDrill,
                                    onRegisterLocalNode = viewModel::registerLocalNode,
                                    onTriggerAutoTune = viewModel::triggerPolicyAutoTune,
                                    onCreateDrSnapshot = viewModel::createDrSnapshot,
                                    onRestoreDrSnapshot = viewModel::restoreLatestDrSnapshot,
                                    onPingDeadmanSwitch = viewModel::pingDeadmanSwitch,
                                    onRegisterBiometricKey = viewModel::registerBiometricHardwareKey,
                                    onAskAuditRag = viewModel::askAuditKnowledge,
                                    lastSubagentSpawn = lastSubagentSpawn,
                                    onBindOrcidAnchor = { orcid, displayName ->
                                        viewModel.bindOrcidAnchor(orcid, displayName)
                                    },
                                    onSpawnSandboxSubagent = viewModel::spawnSandboxSubagent,
                                    onReportLastSubagent = { ok, summary, rawError ->
                                        viewModel.reportLastSubagent(ok = ok, summary = summary, rawError = rawError)
                                    },
                                    onSpawnProductionSubagentWithOtp = viewModel::spawnProductionSubagentWithBiometricOtp,
                                    onCompleteSolutionPurge = viewModel::completeSolutionAndPurge,
                                    onSaveTemplate = { tpl ->
                                        viewModel.saveBlueprint(
                                            title = tpl.title,
                                            category = tpl.category,
                                            summary = tpl.subtitle,
                                            content = tpl.content
                                        )
                                    },
                                    onShowMessage = { msg ->
                                        scope.launch { snackbarHostState.showSnackbar(msg) }
                                    }
                                )

                                ConnectorsSection.VAULT -> BlueprintsScreen(
                                    blueprintsState = blueprintsState,
                                    onCreateBlueprint = { title, cat, summary, content ->
                                        viewModel.saveBlueprint(title, cat, summary, content)
                                    },
                                    onUpdateStatus = viewModel::updateBlueprintStatus,
                                    onDeleteBlueprint = viewModel::deleteBlueprint,
                                    onShowMessage = { msg ->
                                        scope.launch { snackbarHostState.showSnackbar(msg) }
                                    }
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ConnectorsMenuOverview(
    summaryText: String,
    pendingApprovalCount: Int,
    onAutoIntegrateAll: () -> Unit,
    onOpenStatus: () -> Unit,
    onOpenOrchestrate: () -> Unit,
    onOpenVault: () -> Unit,
    onOpenWizard: () -> Unit,
    onOpenSettings: () -> Unit
) {
    Box(
        modifier = Modifier.fillMaxSize(),
        contentAlignment = Alignment.TopCenter
    ) {
        Column(
            modifier = Modifier
                .widthIn(max = 760.dp)
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 16.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Card(
                colors = CardDefaults.cardColors(
                    containerColor = MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.28f)
                ),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.primary.copy(alpha = 0.45f)),
                shape = RoundedCornerShape(20.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(
                    modifier = Modifier.padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Text(
                        text = "かんたん自動セットアップ",
                        style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold)
                    )
                    Text(
                        text = summaryText.ifBlank {
                            "つながっている GitHub・Cloudflare・Termux・ローカルAI をワンタップで自動認識します。"
                        },
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Button(
                        onClick = onAutoIntegrateAll,
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(48.dp)
                            .testTag("connectors_auto_integrate_button"),
                        shape = RoundedCornerShape(14.dp)
                    ) {
                        Icon(Icons.Rounded.AutoAwesome, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(modifier = Modifier.width(8.dp))
                        Text("すべて自動チェック・連携する", fontWeight = FontWeight.Bold)
                    }
                }
            }

            ConnectorMenuItemCard(
                title = "接続状態・定期チェック",
                subtitle = "GitHub・Cloudflare・Termux の稼働状況を見る",
                icon = Icons.Rounded.CloudSync,
                onClick = onOpenStatus,
                testTag = "menu_status_dashboard"
            )
            ConnectorMenuItemCard(
                title = if (pendingApprovalCount > 0) {
                    "承認・安全管理（${pendingApprovalCount}件の承認待ち）"
                } else {
                    "承認・安全管理・CI/CD"
                },
                subtitle = "本番反映の承認・緊急停止（Safe Mode）・修復",
                icon = Icons.Rounded.Security,
                onClick = onOpenOrchestrate,
                testTag = "menu_orchestrate"
            )
            ConnectorMenuItemCard(
                title = "保存した設計メモ",
                subtitle = "AI が作成した構成プランやコマンドメモを見る",
                icon = Icons.Rounded.Bookmark,
                onClick = onOpenVault,
                testTag = "menu_vault"
            )
            ConnectorMenuItemCard(
                title = "詳細セットアップ（上級者向け）",
                subtitle = "GCP プロジェクト・GitHub OAuth・MCP・WebLLM 設定",
                icon = Icons.Rounded.Tune,
                onClick = onOpenWizard,
                testTag = "menu_setup_wizard"
            )
            ConnectorMenuItemCard(
                title = "URL・セキュア設定",
                subtitle = "ゲートウェイ URL・ローカル接続設定",
                icon = Icons.Rounded.Settings,
                onClick = onOpenSettings,
                testTag = "menu_settings"
            )

            Spacer(modifier = Modifier.height(12.dp))
        }
    }
}

@Composable
private fun ConnectorMenuItemCard(
    title: String,
    subtitle: String,
    icon: ImageVector,
    onClick: () -> Unit,
    testTag: String
) {
    Card(
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
        shape = RoundedCornerShape(18.dp),
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .testTag(testTag)
    ) {
        Row(
            modifier = Modifier.padding(16.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            Surface(
                color = MaterialTheme.colorScheme.primary.copy(alpha = 0.12f),
                shape = RoundedCornerShape(12.dp)
            ) {
                Icon(
                    imageVector = icon,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.primary,
                    modifier = Modifier
                        .padding(10.dp)
                        .size(22.dp)
                )
            }
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = title,
                    style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold)
                )
                Text(
                    text = subtitle,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
            Icon(
                imageVector = Icons.AutoMirrored.Rounded.KeyboardArrowRight,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
    }
}
