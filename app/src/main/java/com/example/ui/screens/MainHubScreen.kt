package com.example.ui.screens

import android.content.Context
import android.content.ContextWrapper
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.Logout
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.Hub
import androidx.compose.material.icons.outlined.Terminal
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.Hub
import androidx.compose.material.icons.rounded.Settings
import androidx.compose.material.icons.rounded.Terminal
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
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
    TERMINAL("ターミナル", Icons.Rounded.Terminal, Icons.Outlined.Terminal, "tab_terminal"),
    AGENT("AI", Icons.Rounded.AutoAwesome, Icons.Outlined.AutoAwesome, "tab_agent"),
    CONNECTORS("開発連携", Icons.Rounded.Hub, Icons.Outlined.Hub, "tab_connectors")
}

private enum class ConnectorsSection(val label: String, val testTag: String) {
    WIZARD("連携・MCP", "subtab_setup_wizard"),
    ORCHESTRATE("自律制御・CI/CD", "subtab_orchestrate"),
    VAULT("設計保存", "subtab_vault")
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

    // Post-login entry lands on Terminal workspace!
    var currentTab by rememberSaveable { mutableStateOf(HubTab.TERMINAL) }
    var connectorsSection by rememberSaveable { mutableStateOf(ConnectorsSection.WIZARD) }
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

    if (currentTab == HubTab.CONNECTORS && connectorsSection != ConnectorsSection.WIZARD) {
        BackHandler {
            connectorsSection = ConnectorsSection.WIZARD
        }
    } else if (currentTab != HubTab.TERMINAL) {
        BackHandler {
            currentTab = HubTab.TERMINAL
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
                                text = userEmail.ifBlank { "Developer Session" },
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.primary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    },
                    actions = {
                        Surface(
                            color = if (termuxWsStatus.connectionState == TermuxWsConnectionState.CONNECTED) {
                                MaterialTheme.colorScheme.secondaryContainer
                            } else {
                                MaterialTheme.colorScheme.surfaceVariant
                            },
                            shape = RoundedCornerShape(8.dp)
                        ) {
                            Text(
                                text = termuxWsStatus.connectionState.label,
                                style = MaterialTheme.typography.labelSmall,
                                color = if (termuxWsStatus.connectionState == TermuxWsConnectionState.CONNECTED) {
                                    MaterialTheme.colorScheme.onSecondaryContainer
                                } else {
                                    MaterialTheme.colorScheme.onSurfaceVariant
                                },
                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
                            )
                        }
                        Spacer(modifier = Modifier.width(4.dp))
                        IconButton(
                            onClick = { showSettingsScreen = true },
                            modifier = Modifier.testTag("open_settings_button")
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.Settings,
                                contentDescription = "セキュア設定"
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
                                contentDescription = "ロック / サインアウト"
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
                                onClick = { currentTab = tab },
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
                                onClick = { currentTab = tab },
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

                        HubTab.CONNECTORS -> Column(
                            modifier = Modifier.fillMaxSize(),
                            horizontalAlignment = Alignment.CenterHorizontally
                        ) {
                            Row(
                                modifier = Modifier
                                    .widthIn(max = 880.dp)
                                    .fillMaxWidth()
                                    .horizontalScroll(rememberScrollState())
                                    .padding(horizontal = 14.dp, vertical = 6.dp),
                                horizontalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                ConnectorsSection.entries.forEach { sec ->
                                    FilterChip(
                                        selected = connectorsSection == sec,
                                        onClick = { connectorsSection = sec },
                                        label = { Text(sec.label, maxLines = 1) },
                                        modifier = Modifier.testTag(sec.testTag)
                                    )
                                }
                            }

                            when (connectorsSection) {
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
                                    githubRepoConfigured = credentials.githubOwnerRepo.isNotBlank() &&
                                        (credentials.githubPat.isNotBlank() || credentials.gc2223BearerToken.isNotBlank()),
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
                    }
                }
            }
        }
    }
}
