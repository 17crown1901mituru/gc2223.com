package com.example.admin.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.AdminPanelSettings
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.CloudDone
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.Email
import androidx.compose.material.icons.rounded.Fingerprint
import androidx.compose.material.icons.rounded.Lock
import androidx.compose.material.icons.rounded.LockOpen
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.automirrored.rounded.Reply
import androidx.compose.material.icons.rounded.Router
import androidx.compose.material.icons.rounded.Settings
import androidx.compose.material.icons.rounded.Tune
import androidx.compose.material.icons.rounded.Web
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationRail
import androidx.compose.material3.NavigationRailItem
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import com.example.admin.model.AdminCredentials
import com.example.admin.model.AdminMailboxMessage
import com.example.admin.model.AdminTab
import com.example.admin.model.AdminUiState
import com.example.admin.model.SiteBlock
import com.example.admin.model.SiteBlockType
import com.example.admin.model.SiteEditorMode
import com.example.admin.model.SiteGlobals
import com.example.admin.model.SitePage
import com.example.admin.model.SiteThemePreset
import com.example.admin.model.WhitelistEntry

@Composable
fun AdminLockScreen(
    hasPasscodeConfigured: Boolean,
    errorBanner: String?,
    biometricAvailable: Boolean,
    onSetupPasscode: (String, String) -> Unit,
    onUnlockPasscode: (String) -> Unit,
    onRequestBiometricUnlock: () -> Unit
) {
    var passcodeInput by rememberSaveable { mutableStateOf("") }
    var confirmInput by rememberSaveable { mutableStateOf("") }

    Scaffold(contentWindowInsets = WindowInsets(0, 0, 0, 0)) { padding ->
        Box(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .padding(24.dp),
            contentAlignment = Alignment.Center
        ) {
            Card(
                modifier = Modifier.widthIn(max = 480.dp).fillMaxWidth(),
                shape = RoundedCornerShape(20.dp),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
            ) {
                Column(
                    modifier = Modifier.padding(24.dp),
                    verticalArrangement = Arrangement.spacedBy(14.dp)
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(
                            imageVector = Icons.Rounded.AdminPanelSettings,
                            contentDescription = "管理者専用アプリ",
                            tint = MaterialTheme.colorScheme.primary,
                            modifier = Modifier.size(32.dp)
                        )
                        Spacer(modifier = Modifier.width(10.dp))
                        Column {
                            Text(
                                text = "Gc2223 Private Admin",
                                style = MaterialTheme.typography.headlineSmall
                            )
                            Text(
                                text = "非配布・管理者専用メール & 運用コンソール",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }

                    if (!errorBanner.isNullOrBlank()) {
                        Surface(
                            color = MaterialTheme.colorScheme.errorContainer,
                            shape = RoundedCornerShape(10.dp),
                            modifier = Modifier.fillMaxWidth().testTag("admin_lock_error")
                        ) {
                            Text(
                                text = errorBanner,
                                color = MaterialTheme.colorScheme.onErrorContainer,
                                style = MaterialTheme.typography.bodySmall,
                                modifier = Modifier.padding(12.dp)
                            )
                        }
                    }

                    if (!hasPasscodeConfigured) {
                        Text(
                            text = "初回起動：この端末専用の管理者パスコード (6文字以上) を設定してください。",
                            style = MaterialTheme.typography.bodyMedium
                        )
                        OutlinedTextField(
                            value = passcodeInput,
                            onValueChange = { passcodeInput = it },
                            label = { Text("管理者パスコード (6文字以上)") },
                            visualTransformation = PasswordVisualTransformation(),
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth().testTag("admin_setup_passcode_input")
                        )
                        OutlinedTextField(
                            value = confirmInput,
                            onValueChange = { confirmInput = it },
                            label = { Text("確認用パスコード") },
                            visualTransformation = PasswordVisualTransformation(),
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth().testTag("admin_setup_confirm_input")
                        )
                        Button(
                            onClick = { onSetupPasscode(passcodeInput, confirmInput) },
                            modifier = Modifier.fillMaxWidth().height(50.dp).testTag("admin_setup_submit_button")
                        ) {
                            Icon(Icons.Rounded.LockOpen, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(modifier = Modifier.width(8.dp))
                            Text("パスコードを設定して開く", fontWeight = FontWeight.Bold)
                        }
                    } else {
                        OutlinedTextField(
                            value = passcodeInput,
                            onValueChange = { passcodeInput = it },
                            label = { Text("管理者パスコード") },
                            visualTransformation = PasswordVisualTransformation(),
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth().testTag("admin_unlock_passcode_input")
                        )
                        Button(
                            onClick = { onUnlockPasscode(passcodeInput) },
                            modifier = Modifier.fillMaxWidth().height(50.dp).testTag("admin_unlock_button")
                        ) {
                            Icon(Icons.Rounded.LockOpen, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(modifier = Modifier.width(8.dp))
                            Text("パスコードで解除", fontWeight = FontWeight.Bold)
                        }
                        if (biometricAvailable) {
                            OutlinedButton(
                                onClick = onRequestBiometricUnlock,
                                modifier = Modifier.fillMaxWidth().height(48.dp).testTag("admin_biometric_unlock_button")
                            ) {
                                Icon(Icons.Rounded.Fingerprint, contentDescription = null, modifier = Modifier.size(20.dp))
                                Spacer(modifier = Modifier.width(8.dp))
                                Text("生体認証 / 端末 PIN で解除")
                            }
                        }
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AdminHubScreen(
    state: AdminUiState,
    onSelectTab: (AdminTab) -> Unit,
    onLock: () -> Unit,
    onSelectInbox: (String) -> Unit,
    onAddManualInbox: (String) -> Unit,
    onRemoveManualInbox: (String) -> Unit,
    onRefreshMailbox: () -> Unit,
    onSendManualMail: (from: String, to: String, subject: String, body: String, replyToId: String) -> Unit,
    onRefreshOverview: () -> Unit,
    onCheckCloudflareTunnelsLive: () -> Unit,
    onDecideRegistration: (account: String, action: String) -> Unit,
    onUpsertWhitelistEntry: (email: String, linkedAccountsCsv: String, role: String, enabled: Boolean, note: String) -> Unit = { _, _, _, _, _ -> },
    onToggleWhitelistEntry: (WhitelistEntry) -> Unit = {},
    onDeleteWhitelistEntry: (String) -> Unit = {},
    onSaveCredentials: (AdminCredentials) -> Unit,
    onResetPasscodeLock: () -> Unit,
    onSelectSiteHost: (String) -> Unit = {},
    onAddCustomSiteHost: (String) -> Unit = {},
    onNavigateSiteDirectory: (String) -> Unit = {},
    onNavigateUpSiteDirectory: () -> Unit = {},
    onRefreshSiteTree: () -> Unit = {},
    onCreateSitePage: (host: String, directory: String, slug: String, title: String, editorMode: SiteEditorMode) -> Unit = { _, _, _, _, _ -> },
    onOpenSitePageForEdit: (SitePage) -> Unit = {},
    onCloseSitePageEditor: () -> Unit = {},
    onUpdateSitePageMeta: (title: String, theme: SiteThemePreset, published: Boolean) -> Unit = { _, _, _ -> },
    onUpdateSitePageSource: (rawSource: String?, headScript: String?, embedHtml: String?, editorMode: SiteEditorMode?) -> Unit = { _, _, _, _ -> },
    onAddSiteBlock: (SiteBlockType) -> Unit = {},
    onMoveSiteBlock: (blockId: String, delta: Int) -> Unit = { _, _ -> },
    onUpdateSiteBlock: (SiteBlock) -> Unit = {},
    onRemoveSiteBlock: (blockId: String) -> Unit = {},
    onSaveEditingSitePage: () -> Unit = {},
    onDeleteSitePage: (host: String, path: String) -> Unit = { _, _ -> },
    onOpenSiteGlobalsEditor: (String) -> Unit = {},
    onCloseSiteGlobalsEditor: () -> Unit = {},
    onSelectSiteGlobalsScope: (String) -> Unit = {},
    onUpdateSiteGlobals: (SiteGlobals) -> Unit = {},
    onSaveSiteGlobals: () -> Unit = {},
    onShowMessage: (String) -> Unit
) {
    var showAddInboxDialog by remember { mutableStateOf(false) }
    var showComposeDialog by remember { mutableStateOf(false) }
    var showCreateSitePageDialog by remember { mutableStateOf(false) }
    var replyTargetMessage by remember { mutableStateOf<AdminMailboxMessage?>(null) }

    Scaffold(
        topBar = {
            TopAppBar(
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = MaterialTheme.colorScheme.surface
                ),
                title = {
                    Column {
                        Text("Gc2223 Admin Console", style = MaterialTheme.typography.titleMedium)
                        Text(
                            text = if (state.credentials.adminBearerToken.isBlank()) {
                                "運用設定タブで ADMIN_API_KEY を設定してください"
                            } else {
                                state.credentials.devEndpoint
                            },
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                },
                actions = {
                    IconButton(
                        onClick = onLock,
                        modifier = Modifier.size(48.dp).testTag("admin_lock_action_button")
                    ) {
                        Icon(Icons.Rounded.Lock, contentDescription = "コンソールをロック")
                    }
                }
            )
        },
        floatingActionButton = {
            if (state.activeTab == AdminTab.MAIL) {
                FloatingActionButton(
                    onClick = { showComposeDialog = true },
                    modifier = Modifier.testTag("admin_compose_mail_fab")
                ) {
                    Icon(Icons.Rounded.Edit, contentDescription = "新規メール作成")
                }
            } else if (state.activeTab == AdminTab.SITE_BUILDER && state.editingSitePage == null && state.editingSiteGlobals == null) {
                FloatingActionButton(
                    onClick = { showCreateSitePageDialog = true },
                    modifier = Modifier.testTag("admin_create_site_page_fab")
                ) {
                    Icon(Icons.Rounded.Add, contentDescription = "新規ファイル作成")
                }
            }
        }
    ) { padding ->
        BoxWithConstraints(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
        ) {
            val useRail = maxWidth >= 700.dp

            Column(modifier = Modifier.fillMaxSize()) {
                if (state.isBusy) {
                    LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
                }
                if (!state.errorBanner.isNullOrBlank()) {
                    Surface(
                        color = MaterialTheme.colorScheme.errorContainer,
                        modifier = Modifier.fillMaxWidth().testTag("admin_error_banner")
                    ) {
                        Text(
                            text = state.errorBanner,
                            color = MaterialTheme.colorScheme.onErrorContainer,
                            style = MaterialTheme.typography.bodySmall,
                            modifier = Modifier.padding(horizontal = 16.dp, vertical = 10.dp)
                        )
                    }
                } else if (!state.statusBanner.isNullOrBlank()) {
                    Surface(
                        color = MaterialTheme.colorScheme.secondaryContainer,
                        modifier = Modifier.fillMaxWidth().testTag("admin_status_banner")
                    ) {
                        Text(
                            text = state.statusBanner,
                            color = MaterialTheme.colorScheme.onSecondaryContainer,
                            style = MaterialTheme.typography.bodySmall,
                            modifier = Modifier.padding(horizontal = 16.dp, vertical = 10.dp)
                        )
                    }
                }

                if (useRail) {
                    Row(modifier = Modifier.weight(1f).fillMaxWidth()) {
                        NavigationRail(modifier = Modifier.fillMaxHeight()) {
                            AdminTab.entries.forEach { tab ->
                                NavigationRailItem(
                                    selected = state.activeTab == tab,
                                    onClick = { onSelectTab(tab) },
                                    icon = { AdminTabIcon(tab) },
                                    label = { Text(tab.label) },
                                    modifier = Modifier.testTag("admin_nav_${tab.name.lowercase()}")
                                )
                            }
                        }
                        Box(modifier = Modifier.weight(1f).fillMaxHeight()) {
                            AdminTabBody(
                                state = state,
                                onSelectInbox = onSelectInbox,
                                onOpenAddInbox = { showAddInboxDialog = true },
                                onRemoveManualInbox = onRemoveManualInbox,
                                onRefreshMailbox = onRefreshMailbox,
                                onReplyMessage = { replyTargetMessage = it },
                                onSelectSiteHost = onSelectSiteHost,
                                onAddCustomSiteHost = onAddCustomSiteHost,
                                onNavigateSiteDirectory = onNavigateSiteDirectory,
                                onNavigateUpSiteDirectory = onNavigateUpSiteDirectory,
                                onRefreshSiteTree = onRefreshSiteTree,
                                onOpenNewSitePageDialog = { showCreateSitePageDialog = true },
                                onOpenSitePageForEdit = onOpenSitePageForEdit,
                                onCloseSitePageEditor = onCloseSitePageEditor,
                                onUpdateSitePageMeta = onUpdateSitePageMeta,
                                onUpdateSitePageSource = onUpdateSitePageSource,
                                onAddSiteBlock = onAddSiteBlock,
                                onMoveSiteBlock = onMoveSiteBlock,
                                onUpdateSiteBlock = onUpdateSiteBlock,
                                onRemoveSiteBlock = onRemoveSiteBlock,
                                onSaveEditingSitePage = onSaveEditingSitePage,
                                onDeleteSitePage = onDeleteSitePage,
                                onOpenSiteGlobalsEditor = onOpenSiteGlobalsEditor,
                                onCloseSiteGlobalsEditor = onCloseSiteGlobalsEditor,
                                onSelectSiteGlobalsScope = onSelectSiteGlobalsScope,
                                onUpdateSiteGlobals = onUpdateSiteGlobals,
                                onSaveSiteGlobals = onSaveSiteGlobals,
                                onRefreshOverview = onRefreshOverview,
                                onCheckCloudflareTunnelsLive = onCheckCloudflareTunnelsLive,
                                onDecideRegistration = onDecideRegistration,
                                onUpsertWhitelistEntry = onUpsertWhitelistEntry,
                                onToggleWhitelistEntry = onToggleWhitelistEntry,
                                onDeleteWhitelistEntry = onDeleteWhitelistEntry,
                                onSaveCredentials = onSaveCredentials,
                                onResetPasscodeLock = onResetPasscodeLock,
                                onShowMessage = onShowMessage
                            )
                        }
                    }
                } else {
                    Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
                        AdminTabBody(
                            state = state,
                            onSelectInbox = onSelectInbox,
                            onOpenAddInbox = { showAddInboxDialog = true },
                            onRemoveManualInbox = onRemoveManualInbox,
                            onRefreshMailbox = onRefreshMailbox,
                            onReplyMessage = { replyTargetMessage = it },
                            onSelectSiteHost = onSelectSiteHost,
                            onAddCustomSiteHost = onAddCustomSiteHost,
                            onNavigateSiteDirectory = onNavigateSiteDirectory,
                            onNavigateUpSiteDirectory = onNavigateUpSiteDirectory,
                            onRefreshSiteTree = onRefreshSiteTree,
                            onOpenNewSitePageDialog = { showCreateSitePageDialog = true },
                            onOpenSitePageForEdit = onOpenSitePageForEdit,
                            onCloseSitePageEditor = onCloseSitePageEditor,
                            onUpdateSitePageMeta = onUpdateSitePageMeta,
                            onUpdateSitePageSource = onUpdateSitePageSource,
                            onAddSiteBlock = onAddSiteBlock,
                            onMoveSiteBlock = onMoveSiteBlock,
                            onUpdateSiteBlock = onUpdateSiteBlock,
                            onRemoveSiteBlock = onRemoveSiteBlock,
                            onSaveEditingSitePage = onSaveEditingSitePage,
                            onDeleteSitePage = onDeleteSitePage,
                            onOpenSiteGlobalsEditor = onOpenSiteGlobalsEditor,
                            onCloseSiteGlobalsEditor = onCloseSiteGlobalsEditor,
                            onSelectSiteGlobalsScope = onSelectSiteGlobalsScope,
                            onUpdateSiteGlobals = onUpdateSiteGlobals,
                            onSaveSiteGlobals = onSaveSiteGlobals,
                            onRefreshOverview = onRefreshOverview,
                            onCheckCloudflareTunnelsLive = onCheckCloudflareTunnelsLive,
                            onDecideRegistration = onDecideRegistration,
                            onUpsertWhitelistEntry = onUpsertWhitelistEntry,
                            onToggleWhitelistEntry = onToggleWhitelistEntry,
                            onDeleteWhitelistEntry = onDeleteWhitelistEntry,
                            onSaveCredentials = onSaveCredentials,
                            onResetPasscodeLock = onResetPasscodeLock,
                            onShowMessage = onShowMessage
                        )
                    }
                    NavigationBar {
                        AdminTab.entries.forEach { tab ->
                            NavigationBarItem(
                                selected = state.activeTab == tab,
                                onClick = { onSelectTab(tab) },
                                icon = { AdminTabIcon(tab) },
                                label = { Text(tab.label, maxLines = 1) },
                                modifier = Modifier.testTag("admin_nav_${tab.name.lowercase()}")
                            )
                        }
                    }
                }
            }
        }
    }

    if (showAddInboxDialog) {
        var newAddress by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { showAddInboxDialog = false },
            title = { Text("自ドメイン受信箱を手動追加") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        text = "新しいアドレスを作っても自動では増えません。必要なアドレスのみここで手動登録してください。",
                        style = MaterialTheme.typography.bodySmall
                    )
                    OutlinedTextField(
                        value = newAddress,
                        onValueChange = { newAddress = it },
                        label = { Text("メールアドレス (例: info@gc2223.com)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth().testTag("admin_add_inbox_input")
                    )
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        onAddManualInbox(newAddress)
                        showAddInboxDialog = false
                    },
                    modifier = Modifier.testTag("admin_add_inbox_confirm")
                ) { Text("追加") }
            },
            dismissButton = {
                TextButton(onClick = { showAddInboxDialog = false }) { Text("キャンセル") }
            }
        )
    }

    val composeOrReply = replyTargetMessage != null || showComposeDialog
    if (composeOrReply) {
        val initialReply = replyTargetMessage
        var fromInput by remember(initialReply, state.selectedInbox) {
            mutableStateOf(state.selectedInbox)
        }
        var toInput by remember(initialReply) {
            mutableStateOf(initialReply?.from.orEmpty())
        }
        var subjectInput by remember(initialReply) {
            val baseSubj = initialReply?.subject.orEmpty()
            mutableStateOf(
                if (initialReply == null) "" else if (baseSubj.startsWith("Re:", ignoreCase = true)) baseSubj else "Re: $baseSubj"
            )
        }
        var bodyInput by remember(initialReply) { mutableStateOf("") }

        AlertDialog(
            onDismissRequest = {
                showComposeDialog = false
                replyTargetMessage = null
            },
            title = { Text(if (initialReply != null) "手動返信を作成" else "新規メール送信") },
            text = {
                Column(
                    modifier = Modifier.verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    OutlinedTextField(
                        value = fromInput,
                        onValueChange = { fromInput = it },
                        label = { Text("送信元 (@gc2223.com)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    OutlinedTextField(
                        value = toInput,
                        onValueChange = { toInput = it },
                        label = { Text("宛先") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth().testTag("admin_mail_to_input")
                    )
                    OutlinedTextField(
                        value = subjectInput,
                        onValueChange = { subjectInput = it },
                        label = { Text("件名") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth().testTag("admin_mail_subject_input")
                    )
                    OutlinedTextField(
                        value = bodyInput,
                        onValueChange = { bodyInput = it },
                        label = { Text("本文 (顧客への手動返信)") },
                        minLines = 4,
                        modifier = Modifier.fillMaxWidth().testTag("admin_mail_body_input")
                    )
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        onSendManualMail(fromInput, toInput, subjectInput, bodyInput, initialReply?.id.orEmpty())
                        showComposeDialog = false
                        replyTargetMessage = null
                    },
                    modifier = Modifier.testTag("admin_mail_send_confirm")
                ) { Text("送信") }
            },
            dismissButton = {
                TextButton(onClick = {
                    showComposeDialog = false
                    replyTargetMessage = null
                }) { Text("閉じる") }
            }
        )
    }
    if (showCreateSitePageDialog) {
        CreateSitePageDialog(
            availableHosts = state.siteHosts,
            defaultHost = state.selectedSiteHost,
            defaultDirectory = state.currentSiteDirectory,
            onDismiss = { showCreateSitePageDialog = false },
            onCreate = { host, dir, slug, title, mode ->
                showCreateSitePageDialog = false
                onCreateSitePage(host, dir, slug, title, mode)
            }
        )
    }
}

@Composable
private fun AdminTabIcon(tab: AdminTab) {
    val icon = when (tab) {
        AdminTab.MAIL -> Icons.Rounded.Email
        AdminTab.SITE_BUILDER -> Icons.Rounded.Web
        AdminTab.OPS_CONSOLE -> Icons.Rounded.Tune
        AdminTab.SETTINGS -> Icons.Rounded.Settings
    }
    Icon(icon, contentDescription = tab.label)
}

@Composable
private fun AdminTabBody(
    state: AdminUiState,
    onSelectInbox: (String) -> Unit,
    onOpenAddInbox: () -> Unit,
    onRemoveManualInbox: (String) -> Unit,
    onRefreshMailbox: () -> Unit,
    onReplyMessage: (AdminMailboxMessage) -> Unit,
    onSelectSiteHost: (String) -> Unit,
    onAddCustomSiteHost: (String) -> Unit,
    onNavigateSiteDirectory: (String) -> Unit,
    onNavigateUpSiteDirectory: () -> Unit,
    onRefreshSiteTree: () -> Unit,
    onOpenNewSitePageDialog: () -> Unit,
    onOpenSitePageForEdit: (SitePage) -> Unit,
    onCloseSitePageEditor: () -> Unit,
    onUpdateSitePageMeta: (title: String, theme: SiteThemePreset, published: Boolean) -> Unit,
    onUpdateSitePageSource: (rawSource: String?, headScript: String?, embedHtml: String?, editorMode: SiteEditorMode?) -> Unit,
    onAddSiteBlock: (SiteBlockType) -> Unit,
    onMoveSiteBlock: (blockId: String, delta: Int) -> Unit,
    onUpdateSiteBlock: (SiteBlock) -> Unit,
    onRemoveSiteBlock: (blockId: String) -> Unit,
    onSaveEditingSitePage: () -> Unit,
    onDeleteSitePage: (host: String, path: String) -> Unit,
    onOpenSiteGlobalsEditor: (String) -> Unit,
    onCloseSiteGlobalsEditor: () -> Unit,
    onSelectSiteGlobalsScope: (String) -> Unit,
    onUpdateSiteGlobals: (SiteGlobals) -> Unit,
    onSaveSiteGlobals: () -> Unit,
    onRefreshOverview: () -> Unit,
    onCheckCloudflareTunnelsLive: () -> Unit,
    onDecideRegistration: (String, String) -> Unit,
    onUpsertWhitelistEntry: (String, String, String, Boolean, String) -> Unit,
    onToggleWhitelistEntry: (WhitelistEntry) -> Unit,
    onDeleteWhitelistEntry: (String) -> Unit,
    onSaveCredentials: (AdminCredentials) -> Unit,
    onResetPasscodeLock: () -> Unit,
    onShowMessage: (String) -> Unit
) {
    when (state.activeTab) {
        AdminTab.MAIL -> AdminMailTab(
            state = state,
            onSelectInbox = onSelectInbox,
            onOpenAddInbox = onOpenAddInbox,
            onRemoveManualInbox = onRemoveManualInbox,
            onRefreshMailbox = onRefreshMailbox,
            onReplyMessage = onReplyMessage
        )
        AdminTab.SITE_BUILDER -> AdminSiteBuilderTab(
            state = state,
            onSelectHost = onSelectSiteHost,
            onAddCustomHost = onAddCustomSiteHost,
            onNavigateToDirectory = onNavigateSiteDirectory,
            onNavigateUpDirectory = onNavigateUpSiteDirectory,
            onRefreshSiteTree = onRefreshSiteTree,
            onOpenNewPageDialog = onOpenNewSitePageDialog,
            onOpenPageForEdit = onOpenSitePageForEdit,
            onClosePageEditor = onCloseSitePageEditor,
            onUpdatePageMeta = onUpdateSitePageMeta,
            onUpdatePageSource = onUpdateSitePageSource,
            onAddBlock = onAddSiteBlock,
            onMoveBlock = onMoveSiteBlock,
            onUpdateBlock = onUpdateSiteBlock,
            onRemoveBlock = onRemoveSiteBlock,
            onSavePage = onSaveEditingSitePage,
            onDeletePage = onDeleteSitePage,
            onOpenGlobalsEditor = onOpenSiteGlobalsEditor,
            onCloseGlobalsEditor = onCloseSiteGlobalsEditor,
            onSelectGlobalsScope = onSelectSiteGlobalsScope,
            onUpdateGlobals = onUpdateSiteGlobals,
            onSaveGlobals = onSaveSiteGlobals,
            onShowMessage = onShowMessage
        )
        AdminTab.OPS_CONSOLE -> AdminOpsConsoleTab(
            state = state,
            onRefreshOverview = onRefreshOverview,
            onCheckCloudflareTunnelsLive = onCheckCloudflareTunnelsLive,
            onDecideRegistration = onDecideRegistration,
            onUpsertWhitelistEntry = onUpsertWhitelistEntry,
            onToggleWhitelistEntry = onToggleWhitelistEntry,
            onDeleteWhitelistEntry = onDeleteWhitelistEntry,
            onShowMessage = onShowMessage
        )
        AdminTab.SETTINGS -> AdminOpsSettingsTab(
            credentials = state.credentials,
            onSaveCredentials = onSaveCredentials,
            onResetPasscodeLock = onResetPasscodeLock
        )
    }
}

@Composable
private fun AdminMailTab(
    state: AdminUiState,
    onSelectInbox: (String) -> Unit,
    onOpenAddInbox: () -> Unit,
    onRemoveManualInbox: (String) -> Unit,
    onRefreshMailbox: () -> Unit,
    onReplyMessage: (AdminMailboxMessage) -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            state.manualInboxes.forEach { addr ->
                val summary = state.inboxSummaries.firstOrNull { it.address.equals(addr, ignoreCase = true) }
                val labelText = if (summary != null) "$addr (${summary.count})" else addr
                FilterChip(
                    selected = state.selectedInbox.equals(addr, ignoreCase = true),
                    onClick = { onSelectInbox(addr) },
                    label = { Text(labelText) },
                    trailingIcon = if (state.manualInboxes.size > 1) {
                        {
                            IconButton(
                                onClick = { onRemoveManualInbox(addr) },
                                modifier = Modifier.size(20.dp)
                            ) {
                                Icon(
                                    Icons.Rounded.Close,
                                    contentDescription = "$addr をタブから外す",
                                    modifier = Modifier.size(14.dp)
                                )
                            }
                        }
                    } else null,
                    modifier = Modifier.testTag("admin_inbox_chip_${addr.lowercase()}")
                )
            }
            OutlinedButton(
                onClick = onOpenAddInbox,
                modifier = Modifier.height(48.dp).testTag("admin_add_inbox_button")
            ) {
                Icon(Icons.Rounded.Add, contentDescription = null, modifier = Modifier.size(16.dp))
                Spacer(modifier = Modifier.width(4.dp))
                Text("受信箱を手動追加")
            }
        }

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = "選択中: ${state.selectedInbox}",
                style = MaterialTheme.typography.titleSmall,
                color = MaterialTheme.colorScheme.secondary
            )
            OutlinedButton(
                onClick = onRefreshMailbox,
                enabled = !state.isBusy,
                modifier = Modifier.height(48.dp).testTag("admin_refresh_mail_button")
            ) {
                Icon(Icons.Rounded.Refresh, contentDescription = null, modifier = Modifier.size(16.dp))
                Spacer(modifier = Modifier.width(6.dp))
                Text("受信箱を同期")
            }
        }

        if (state.messages.isEmpty()) {
            Card(
                modifier = Modifier.fillMaxWidth(),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
            ) {
                Text(
                    text = "受信メッセージはまだありません。「受信箱を同期」を押すか、gc2223.com の見積フォーム・メールルーティング受信を確認してください。（満電気工事の顧客への自動返信は無効化されており、ここで手動返信を行います）",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(16.dp)
                )
            }
        } else {
            LazyColumn(
                modifier = Modifier.weight(1f).fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                items(state.messages, key = { it.id }) { msg ->
                    Card(
                        modifier = Modifier.fillMaxWidth(),
                        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
                    ) {
                        Column(
                            modifier = Modifier.padding(14.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Surface(
                                    color = if (msg.direction == "INBOUND") {
                                        MaterialTheme.colorScheme.secondaryContainer
                                    } else {
                                        MaterialTheme.colorScheme.tertiaryContainer
                                    },
                                    shape = RoundedCornerShape(6.dp)
                                ) {
                                    Text(
                                        text = if (msg.direction == "INBOUND") {
                                            if (msg.replied) "INBOUND • 返信済" else "INBOUND • 未返信"
                                        } else {
                                            "OUTBOUND"
                                        },
                                        style = MaterialTheme.typography.labelSmall,
                                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
                                    )
                                }
                                Text(
                                    text = msg.receivedAt.take(19).replace("T", " "),
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                            Text(msg.subject, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                            Text(
                                text = "From: ${msg.from} -> To: ${msg.to}",
                                style = MaterialTheme.typography.labelMedium,
                                color = MaterialTheme.colorScheme.secondary
                            )
                            Text(
                                text = msg.body,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurface
                            )
                            if (msg.direction == "INBOUND") {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.End
                                ) {
                                    Button(
                                        onClick = { onReplyMessage(msg) },
                                        modifier = Modifier.height(48.dp)
                                    ) {
                                        Icon(Icons.AutoMirrored.Rounded.Reply, contentDescription = null, modifier = Modifier.size(16.dp))
                                        Spacer(modifier = Modifier.width(6.dp))
                                        Text("手動返信")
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
private fun AdminOpsConsoleTab(
    state: AdminUiState,
    onRefreshOverview: () -> Unit,
    onCheckCloudflareTunnelsLive: () -> Unit,
    onDecideRegistration: (String, String) -> Unit,
    onUpsertWhitelistEntry: (email: String, linkedAccountsCsv: String, role: String, enabled: Boolean, note: String) -> Unit,
    onToggleWhitelistEntry: (WhitelistEntry) -> Unit,
    onDeleteWhitelistEntry: (String) -> Unit,
    onShowMessage: (String) -> Unit
) {
    val context = LocalContext.current
    val ov = state.overview
    var showAddWhitelistDialog by remember { mutableStateOf(false) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Button(
                onClick = onRefreshOverview,
                enabled = !state.isBusy,
                modifier = Modifier.weight(1f).height(48.dp).testTag("admin_refresh_overview_button")
            ) {
                Icon(Icons.Rounded.Refresh, contentDescription = null, modifier = Modifier.size(16.dp))
                Spacer(modifier = Modifier.width(6.dp))
                Text("Edge 状態更新")
            }
            OutlinedButton(
                onClick = onCheckCloudflareTunnelsLive,
                enabled = !state.isBusy,
                modifier = Modifier.weight(1f).height(48.dp).testTag("admin_check_tunnels_button")
            ) {
                Icon(Icons.Rounded.Router, contentDescription = null, modifier = Modifier.size(16.dp))
                Spacer(modifier = Modifier.width(6.dp))
                Text("Tunnel ライブ照会")
            }
        }

        // Edge Worker Summary Card
        Card(
            modifier = Modifier.fillMaxWidth(),
            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
        ) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Rounded.CloudDone, contentDescription = null, tint = MaterialTheme.colorScheme.tertiary)
                    Spacer(modifier = Modifier.width(8.dp))
                    Text("gc2223.com / dev.gc2223.com Edge 運用ステータス", style = MaterialTheme.typography.titleMedium)
                }
                Text("Mode: ${ov.edgeMode.ifBlank { "未同期" }} | Host: ${ov.edgeHost.ifBlank { state.credentials.devEndpoint }}", style = MaterialTheme.typography.bodySmall)
                Text(
                    text = "SEND_EMAIL: ${if (ov.sendEmailBound) "Bound" else "Memory/Resend"} • MAIL_KV: ${if (ov.mailKvBound) "Bound" else "In-Memory"} • CF Token: ${if (ov.cloudflareTokenConfigured) "Worker設定済" else "未設定"}",
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.secondary
                )
            }
        }

        // Cloudflare Named Tunnels Card (Public UUIDs ONLY — NEVER TunnelSecret)
        Text("Cloudflare Named Tunnels (公開 UUID のみ管理)", style = MaterialTheme.typography.titleMedium)
        Text(
            text = "Account ID: ${state.credentials.cloudflareAccountId}",
            style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        ov.tunnels.forEach { tunnel ->
            Card(
                modifier = Modifier.fillMaxWidth(),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(tunnel.label, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                        Surface(
                            color = MaterialTheme.colorScheme.secondaryContainer,
                            shape = RoundedCornerShape(6.dp)
                        ) {
                            Text(
                                text = "${tunnel.status} (${tunnel.activeConnections} conn)",
                                style = MaterialTheme.typography.labelSmall,
                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
                            )
                        }
                    }
                    Text(
                        text = "Tunnel UUID: ${tunnel.tunnelId}",
                        style = MaterialTheme.typography.labelMedium,
                        fontFamily = FontFamily.Monospace,
                        color = MaterialTheme.colorScheme.primary
                    )
                    Text(tunnel.hostnameHint, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    OutlinedButton(
                        onClick = {
                            val snippet = "cloudflared tunnel --config ~/.cloudflared/config.yml run ${tunnel.tunnelId}"
                            copyToClipboard(context, "cloudflared command", snippet)
                            onShowMessage("cloudflared 起動コマンドをコピーしました (${tunnel.tunnelId.take(8)}...)")
                        },
                        modifier = Modifier.height(48.dp)
                    ) {
                        Icon(Icons.Rounded.ContentCopy, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(modifier = Modifier.width(6.dp))
                        Text("cloudflared 起動コマンドをコピー")
                    }
                }
            }
        }

        // Public Whitelist Management (dev.gc2223.com)
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text("公開ホワイトリスト (dev.gc2223.com)", style = MaterialTheme.typography.titleMedium)
                Text(
                    text = "登録済みメールアドレスおよび紐づく @gc2223.com アカウントのみ公開",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
            Button(
                onClick = { showAddWhitelistDialog = true },
                enabled = !state.isBusy,
                modifier = Modifier.height(48.dp).testTag("admin_add_whitelist_button")
            ) {
                Text("＋ 追加")
            }
        }
        ov.whitelist.forEach { entry ->
            Card(
                modifier = Modifier.fillMaxWidth().testTag("admin_whitelist_card_${entry.email}"),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(entry.email, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                            Text(
                                text = if (entry.role == "admin") "権限: 管理者 (Admin + Dev)" else "権限: 開発者 (Dev限定)",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.secondary
                            )
                        }
                        Surface(
                            color = if (entry.enabled) MaterialTheme.colorScheme.tertiaryContainer else MaterialTheme.colorScheme.errorContainer,
                            shape = RoundedCornerShape(6.dp)
                        ) {
                            Text(
                                text = if (entry.enabled) "公開中" else "停止",
                                style = MaterialTheme.typography.labelSmall,
                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
                            )
                        }
                    }
                    if (entry.linkedAccounts.isNotEmpty()) {
                        Text(
                            text = "紐付アカウント: ${entry.linkedAccounts.joinToString(", ")}",
                            style = MaterialTheme.typography.labelMedium,
                            fontFamily = FontFamily.Monospace,
                            color = MaterialTheme.colorScheme.primary
                        )
                    }
                    if (entry.note.isNotBlank()) {
                        Text(
                            text = entry.note,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(
                            onClick = { onToggleWhitelistEntry(entry) },
                            enabled = !state.isBusy,
                            modifier = Modifier.weight(1f).height(48.dp)
                        ) {
                            Text(if (entry.enabled) "停止にする" else "有効にする")
                        }
                        OutlinedButton(
                            onClick = { onDeleteWhitelistEntry(entry.email) },
                            enabled = !state.isBusy,
                            modifier = Modifier.weight(1f).height(48.dp)
                        ) {
                            Icon(Icons.Rounded.DeleteOutline, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(modifier = Modifier.width(6.dp))
                            Text("削除")
                        }
                    }
                }
            }
        }

        // Developer Registration Approvals
        Text("開発者登録承認キュー (dev.gc2223.com)", style = MaterialTheme.typography.titleMedium)
        if (ov.registrations.isEmpty()) {
            Card(
                modifier = Modifier.fillMaxWidth(),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
            ) {
                Text(
                    text = "現在、承認待ち・登録済みの開発者レコードはありません。「Edge 状態更新」で最新化できます。",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(14.dp)
                )
            }
        } else {
            ov.registrations.forEach { reg ->
                Card(
                    modifier = Modifier.fillMaxWidth(),
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
                ) {
                    Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Text(reg.candidateAccount, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                            Text(
                                text = reg.status,
                                style = MaterialTheme.typography.labelMedium,
                                color = if (reg.status == "APPROVED") MaterialTheme.colorScheme.tertiary else MaterialTheme.colorScheme.primary
                            )
                        }
                        Text("申請メール: ${reg.email} • Provider: ${reg.provider}", style = MaterialTheme.typography.bodySmall)
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(
                                onClick = { onDecideRegistration(reg.candidateAccount, "approve") },
                                enabled = !state.isBusy,
                                modifier = Modifier.weight(1f).height(48.dp)
                            ) {
                                Icon(Icons.Rounded.CheckCircle, contentDescription = null, modifier = Modifier.size(16.dp))
                                Spacer(modifier = Modifier.width(6.dp))
                                Text("承認")
                            }
                            OutlinedButton(
                                onClick = { onDecideRegistration(reg.candidateAccount, "revoke") },
                                enabled = !state.isBusy,
                                modifier = Modifier.weight(1f).height(48.dp)
                            ) {
                                Icon(Icons.Rounded.DeleteOutline, contentDescription = null, modifier = Modifier.size(16.dp))
                                Spacer(modifier = Modifier.width(6.dp))
                                Text("取消")
                            }
                        }
                    }
                }
            }
        }
    }

    if (showAddWhitelistDialog) {
        var emailInput by remember { mutableStateOf("") }
        var linkedInput by remember { mutableStateOf("") }
        var roleInput by remember { mutableStateOf("dev") }
        var noteInput by remember { mutableStateOf("") }

        AlertDialog(
            onDismissRequest = { showAddWhitelistDialog = false },
            title = { Text("ホワイトリストにアカウント追加") },
            text = {
                Column(
                    modifier = Modifier.verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Text(
                        text = "ここで追加したメールアドレスと紐づく @gc2223.com アカウントに dev.gc2223.com が公開されます。",
                        style = MaterialTheme.typography.bodySmall
                    )
                    OutlinedTextField(
                        value = emailInput,
                        onValueChange = { emailInput = it },
                        label = { Text("許可メールアドレス *") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth().testTag("admin_whitelist_email_input")
                    )
                    OutlinedTextField(
                        value = linkedInput,
                        onValueChange = { linkedInput = it },
                        label = { Text("紐づく @gc2223.com (カンマ区切り・任意)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        FilterChip(
                            selected = roleInput == "dev",
                            onClick = { roleInput = "dev" },
                            label = { Text("開発者 (Dev)") }
                        )
                        FilterChip(
                            selected = roleInput == "admin",
                            onClick = { roleInput = "admin" },
                            label = { Text("管理者 (Admin)") }
                        )
                    }
                    OutlinedTextField(
                        value = noteInput,
                        onValueChange = { noteInput = it },
                        label = { Text("メモ (任意)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        onUpsertWhitelistEntry(emailInput, linkedInput, roleInput, true, noteInput)
                        showAddWhitelistDialog = false
                    },
                    modifier = Modifier.testTag("admin_whitelist_save_confirm")
                ) { Text("保存") }
            },
            dismissButton = {
                TextButton(onClick = { showAddWhitelistDialog = false }) { Text("閉じる") }
            }
        )
    }
}

@Composable
private fun AdminOpsSettingsTab(
    credentials: AdminCredentials,
    onSaveCredentials: (AdminCredentials) -> Unit,
    onResetPasscodeLock: () -> Unit
) {
    var gcEndpoint by rememberSaveable(credentials.gc2223Endpoint) { mutableStateOf(credentials.gc2223Endpoint) }
    var devEndpoint by rememberSaveable(credentials.devEndpoint) { mutableStateOf(credentials.devEndpoint) }
    var adminBearerToken by rememberSaveable(credentials.adminBearerToken) { mutableStateOf(credentials.adminBearerToken) }
    var cfAccountId by rememberSaveable(credentials.cloudflareAccountId) { mutableStateOf(credentials.cloudflareAccountId) }
    var cfToken by rememberSaveable(credentials.cloudflareApiToken) { mutableStateOf(credentials.cloudflareApiToken) }
    var ghRepo by rememberSaveable(credentials.githubRepo) { mutableStateOf(credentials.githubRepo) }
    var ghPat by rememberSaveable(credentials.githubPat) { mutableStateOf(credentials.githubPat) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text("管理者シークレット Vault (Keystore AES-256-GCM)", style = MaterialTheme.typography.titleMedium)
        Text(
            text = "Cloudflare / Worker 管理トークン・メール運用資格情報は配布用 AntiGravityHub.apk には一切含めず、この非配布 Admin APK の端末 Vault にのみ保存します。",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )

        OutlinedTextField(
            value = devEndpoint,
            onValueChange = { devEndpoint = it },
            label = { Text("Worker Admin / Portal URL (例: https://dev.gc2223.com)") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth().testTag("admin_dev_endpoint_input")
        )
        OutlinedTextField(
            value = gcEndpoint,
            onValueChange = { gcEndpoint = it },
            label = { Text("メインドメイン URL (例: https://gc2223.com)") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth()
        )
        OutlinedTextField(
            value = adminBearerToken,
            onValueChange = { adminBearerToken = it },
            label = { Text("Worker ADMIN_API_KEY (Bearer Token)") },
            visualTransformation = PasswordVisualTransformation(),
            singleLine = true,
            modifier = Modifier.fillMaxWidth().testTag("admin_bearer_token_input")
        )
        OutlinedTextField(
            value = cfAccountId,
            onValueChange = { cfAccountId = it },
            label = { Text("Cloudflare Account ID") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth()
        )
        OutlinedTextField(
            value = cfToken,
            onValueChange = { cfToken = it },
            label = { Text("Cloudflare API Token (Tunnel 照会用)") },
            visualTransformation = PasswordVisualTransformation(),
            singleLine = true,
            modifier = Modifier.fillMaxWidth().testTag("admin_cf_token_input")
        )
        OutlinedTextField(
            value = ghRepo,
            onValueChange = { ghRepo = it },
            label = { Text("運用リポジトリ (owner/repo)") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth()
        )
        OutlinedTextField(
            value = ghPat,
            onValueChange = { ghPat = it },
            label = { Text("GitHub PAT (任意・非配布運用用)") },
            visualTransformation = PasswordVisualTransformation(),
            singleLine = true,
            modifier = Modifier.fillMaxWidth()
        )

        Button(
            onClick = {
                onSaveCredentials(
                    AdminCredentials(
                        gc2223Endpoint = gcEndpoint,
                        devEndpoint = devEndpoint,
                        adminBearerToken = adminBearerToken,
                        cloudflareAccountId = cfAccountId,
                        cloudflareApiToken = cfToken,
                        githubPat = ghPat,
                        githubRepo = ghRepo
                    )
                )
            },
            modifier = Modifier.fillMaxWidth().height(50.dp).testTag("admin_save_vault_button")
        ) {
            Text("運用設定を暗号化保存", fontWeight = FontWeight.Bold)
        }

        OutlinedButton(
            onClick = onResetPasscodeLock,
            modifier = Modifier.fillMaxWidth().height(48.dp)
        ) {
            Text("管理者パスコードロックを初期化")
        }
    }
}

private fun copyToClipboard(context: Context, label: String, text: String) {
    val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return
    cm.setPrimaryClip(ClipData.newPlainText(label, text))
}
