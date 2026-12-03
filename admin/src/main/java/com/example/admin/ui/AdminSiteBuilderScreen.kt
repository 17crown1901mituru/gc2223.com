package com.example.admin.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.ArrowDownward
import androidx.compose.material.icons.rounded.ArrowUpward
import androidx.compose.material.icons.rounded.Article
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material.icons.rounded.Code
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.ContentPaste
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.Folder
import androidx.compose.material.icons.rounded.Home
import androidx.compose.material.icons.rounded.Language
import androidx.compose.material.icons.rounded.OpenInBrowser
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Save
import androidx.compose.material.icons.rounded.SmartToy
import androidx.compose.material.icons.rounded.Tune
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.admin.model.AdminUiState
import com.example.admin.model.SiteBlock
import com.example.admin.model.SiteBlockType
import com.example.admin.model.SiteEditorMode
import com.example.admin.model.SiteGlobalLink
import com.example.admin.model.SiteGlobals
import com.example.admin.model.SitePage
import com.example.admin.model.SiteThemePreset
import com.example.admin.model.listSiteDirectoryChildren
import com.example.admin.model.normalizeDirectoryAndSlug
import com.example.admin.model.normalizeSiteHost

@Composable
fun AdminSiteBuilderTab(
    state: AdminUiState,
    onSelectHost: (String) -> Unit,
    onAddCustomHost: (String) -> Unit,
    onNavigateToDirectory: (String) -> Unit,
    onNavigateUpDirectory: () -> Unit,
    onRefreshSiteTree: () -> Unit,
    onOpenNewPageDialog: () -> Unit,
    onOpenPageForEdit: (SitePage) -> Unit,
    onClosePageEditor: () -> Unit,
    onUpdatePageMeta: (title: String, theme: SiteThemePreset, published: Boolean) -> Unit,
    onUpdatePageSource: (rawSource: String?, headScript: String?, embedHtml: String?, editorMode: SiteEditorMode?) -> Unit,
    onAddBlock: (SiteBlockType) -> Unit,
    onMoveBlock: (blockId: String, delta: Int) -> Unit,
    onUpdateBlock: (SiteBlock) -> Unit,
    onRemoveBlock: (blockId: String) -> Unit,
    onSavePage: () -> Unit,
    onDeletePage: (host: String, path: String) -> Unit,
    onOpenGlobalsEditor: (scope: String) -> Unit,
    onCloseGlobalsEditor: () -> Unit,
    onSelectGlobalsScope: (scope: String) -> Unit,
    onUpdateGlobals: (SiteGlobals) -> Unit,
    onSaveGlobals: () -> Unit,
    onShowMessage: (String) -> Unit
) {
    val editingGlobals = state.editingSiteGlobals
    val editingPage = state.editingSitePage
    when {
        editingGlobals != null -> {
            BackHandler(onBack = onCloseGlobalsEditor)
            SiteGlobalsEditorScreen(
                globals = editingGlobals,
                availableHosts = state.siteHosts,
                isBusy = state.isBusy,
                onBack = onCloseGlobalsEditor,
                onSelectScope = onSelectGlobalsScope,
                onUpdateGlobals = onUpdateGlobals,
                onSave = onSaveGlobals,
                onShowMessage = onShowMessage
            )
        }
        editingPage != null -> {
            BackHandler(onBack = onClosePageEditor)
            SitePageFileEditorScreen(
                page = editingPage,
                gcEndpoint = state.credentials.gc2223Endpoint,
                isBusy = state.isBusy,
                onBack = onClosePageEditor,
                onUpdateMeta = onUpdatePageMeta,
                onUpdateSource = onUpdatePageSource,
                onAddBlock = onAddBlock,
                onMoveBlock = onMoveBlock,
                onUpdateBlock = onUpdateBlock,
                onRemoveBlock = onRemoveBlock,
                onSave = onSavePage,
                onShowMessage = onShowMessage
            )
        }
        else -> {
            SiteFileManagerScreen(
                state = state,
                onSelectHost = onSelectHost,
                onAddCustomHost = onAddCustomHost,
                onNavigateToDirectory = onNavigateToDirectory,
                onNavigateUpDirectory = onNavigateUpDirectory,
                onRefreshSiteTree = onRefreshSiteTree,
                onOpenNewPageDialog = onOpenNewPageDialog,
                onOpenPageForEdit = onOpenPageForEdit,
                onDeletePage = onDeletePage,
                onOpenGlobalsEditor = { onOpenGlobalsEditor("*") },
                onShowMessage = onShowMessage
            )
        }
    }
}

@Composable
private fun SiteFileManagerScreen(
    state: AdminUiState,
    onSelectHost: (String) -> Unit,
    onAddCustomHost: (String) -> Unit,
    onNavigateToDirectory: (String) -> Unit,
    onNavigateUpDirectory: () -> Unit,
    onRefreshSiteTree: () -> Unit,
    onOpenNewPageDialog: () -> Unit,
    onOpenPageForEdit: (SitePage) -> Unit,
    onDeletePage: (host: String, path: String) -> Unit,
    onOpenGlobalsEditor: () -> Unit,
    onShowMessage: (String) -> Unit
) {
    val context = LocalContext.current
    var deleteConfirmTarget by remember { mutableStateOf<SitePage?>(null) }
    var showAddHostDialog by remember { mutableStateOf(false) }

    val selectedHost = normalizeSiteHost(state.selectedSiteHost)
    val currentDir = state.currentSiteDirectory.ifBlank { "/" }
    val dirChildren = remember(state.sitePages, selectedHost, currentDir) {
        listSiteDirectoryChildren(state.sitePages, selectedHost, currentDir)
    }

    val hostCounts = remember(state.sitePages, state.siteHosts) {
        state.siteHosts.associateWith { h ->
            state.sitePages.count { normalizeSiteHost(it.host) == h }
        }
    }

    val breadcrumbSegments = remember(currentDir) {
        if (currentDir == "/") emptyList() else currentDir.trim('/').split('/').filter { it.isNotBlank() }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text("ファイルマネージャー", style = MaterialTheme.typography.titleMedium)
                Text(
                    text = "gc2223.com/ を起点にサブドメインは横並び、パスはネスト構造で編集",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
            Spacer(modifier = Modifier.width(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                OutlinedButton(
                    onClick = onOpenGlobalsEditor,
                    modifier = Modifier.height(48.dp).testTag("site_open_globals_button")
                ) {
                    Icon(Icons.Rounded.Tune, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(modifier = Modifier.width(4.dp))
                    Text("全ページ共通")
                }
                OutlinedButton(
                    onClick = onRefreshSiteTree,
                    enabled = !state.isBusy,
                    modifier = Modifier.height(48.dp).testTag("site_refresh_tree_button")
                ) {
                    Icon(Icons.Rounded.Refresh, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(modifier = Modifier.width(4.dp))
                    Text("同期")
                }
            }
        }

        // Subdomains side-by-side rooted at gc2223.com/
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            state.siteHosts.forEach { host ->
                val cnt = hostCounts[host] ?: 0
                FilterChip(
                    selected = selectedHost == host,
                    onClick = { onSelectHost(host) },
                    label = { Text("$host/ ($cnt)", fontFamily = FontFamily.Monospace) },
                    leadingIcon = {
                        Icon(Icons.Rounded.Language, contentDescription = null, modifier = Modifier.size(16.dp))
                    },
                    modifier = Modifier.testTag("site_host_chip_${host.replace('.', '_')}")
                )
            }
            OutlinedButton(
                onClick = { showAddHostDialog = true },
                modifier = Modifier.height(48.dp).testTag("site_add_host_button")
            ) {
                Icon(Icons.Rounded.Add, contentDescription = null, modifier = Modifier.size(16.dp))
                Spacer(modifier = Modifier.width(4.dp))
                Text("サブドメイン")
            }
        }

        // Nested Breadcrumb Bar
        Surface(
            color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.6f),
            shape = RoundedCornerShape(10.dp),
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
            modifier = Modifier.fillMaxWidth()
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState())
                    .padding(horizontal = 10.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                Surface(
                    color = if (currentDir == "/") MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surface,
                    shape = RoundedCornerShape(6.dp),
                    modifier = Modifier
                        .clickable { onNavigateToDirectory("/") }
                        .padding(vertical = 2.dp)
                        .testTag("site_breadcrumb_root")
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        Icon(Icons.Rounded.Home, contentDescription = "ルートへ", modifier = Modifier.size(15.dp))
                        Text(
                            text = "$selectedHost/",
                            style = MaterialTheme.typography.labelMedium,
                            fontFamily = FontFamily.Monospace,
                            fontWeight = FontWeight.Bold
                        )
                    }
                }
                breadcrumbSegments.forEachIndexed { idx, seg ->
                    val targetPath = "/" + breadcrumbSegments.take(idx + 1).joinToString("/")
                    val isLast = idx == breadcrumbSegments.lastIndex
                    Icon(
                        Icons.Rounded.ChevronRight,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.size(16.dp)
                    )
                    Surface(
                        color = if (isLast) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surface,
                        shape = RoundedCornerShape(6.dp),
                        modifier = Modifier
                            .clickable { onNavigateToDirectory(targetPath) }
                            .testTag("site_breadcrumb_${seg}")
                    ) {
                        Text(
                            text = "$seg/",
                            style = MaterialTheme.typography.labelMedium,
                            fontFamily = FontFamily.Monospace,
                            fontWeight = if (isLast) FontWeight.Bold else FontWeight.Normal,
                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 6.dp)
                        )
                    }
                }
            }
        }

        // File Manager Listing (.. parent + nested folders + files)
        LazyColumn(
            modifier = Modifier.weight(1f).fillMaxWidth(),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            if (currentDir != "/") {
                item(key = "parent_up_row") {
                    Card(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable(onClick = onNavigateUpDirectory)
                            .testTag("site_folder_up_row"),
                        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            Icon(Icons.AutoMirrored.Rounded.ArrowBack, contentDescription = "上の階層へ")
                            Text(
                                text = "..  (上の階層へ戻る)",
                                style = MaterialTheme.typography.bodyMedium,
                                fontFamily = FontFamily.Monospace,
                                fontWeight = FontWeight.Medium
                            )
                        }
                    }
                }
            }

            items(dirChildren.childDirectories, key = { "dir_$it" }) { childDir ->
                val segName = childDir.substringAfterLast('/')
                val prefix = "$childDir/"
                val nestedCount = state.sitePages.count {
                    normalizeSiteHost(it.host) == selectedHost &&
                        (it.directory == childDir || it.path.startsWith(prefix))
                }
                Card(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { onNavigateToDirectory(childDir) }
                        .testTag("site_folder_row_${segName}"),
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 14.dp, vertical = 14.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            Icon(
                                Icons.Rounded.Folder,
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.primary
                            )
                            Column {
                                Text(
                                    text = "$segName/",
                                    style = MaterialTheme.typography.titleSmall,
                                    fontFamily = FontFamily.Monospace,
                                    fontWeight = FontWeight.Bold
                                )
                                Text(
                                    text = "$selectedHost$childDir/",
                                    style = MaterialTheme.typography.labelSmall,
                                    fontFamily = FontFamily.Monospace,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                        }
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                            Surface(
                                color = MaterialTheme.colorScheme.secondaryContainer,
                                shape = RoundedCornerShape(6.dp)
                            ) {
                                Text(
                                    text = "$nestedCount 件",
                                    style = MaterialTheme.typography.labelSmall,
                                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
                                )
                            }
                            Icon(Icons.Rounded.ChevronRight, contentDescription = "フォルダを開く")
                        }
                    }
                }
            }

            items(dirChildren.files, key = { "file_${it.host}_${it.path}" }) { page ->
                SiteFileRowCard(
                    page = page,
                    onOpen = { onOpenPageForEdit(page) },
                    onPreview = {
                        val hostQuery = if (page.host != "gc2223.com") "&host=${Uri.encode(page.host)}" else ""
                        val base = if (page.host == "gc2223.com") state.credentials.gc2223Endpoint.trimEnd('/') else "https://${page.host}"
                        val targetUrl = if (page.published) {
                            "$base${page.path}"
                        } else {
                            "${state.credentials.gc2223Endpoint.trimEnd('/')}/site${page.path}?preview=1$hostQuery"
                        }
                        openBrowserUrl(context, targetUrl, onShowMessage)
                    },
                    onDelete = { deleteConfirmTarget = page }
                )
            }

            if (dirChildren.childDirectories.isEmpty() && dirChildren.files.isEmpty()) {
                item(key = "empty_folder_card") {
                    Card(
                        modifier = Modifier.fillMaxWidth(),
                        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
                    ) {
                        Column(
                            modifier = Modifier.padding(16.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Text(
                                text = "$selectedHost$currentDir にはまだファイルがありません",
                                style = MaterialTheme.typography.titleSmall
                            )
                            Text(
                                text = "新規作成ボタンから、このパスにテキスト / HTML ページや埋込スクリプト付きLPを追加できます。",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                            Button(
                                onClick = onOpenNewPageDialog,
                                modifier = Modifier.height(48.dp).testTag("site_empty_create_button")
                            ) {
                                Icon(Icons.Rounded.Add, contentDescription = null, modifier = Modifier.size(18.dp))
                                Spacer(modifier = Modifier.width(6.dp))
                                Text("この場所にファイル作成")
                            }
                        }
                    }
                }
            }
        }
    }

    val pendingDelete = deleteConfirmTarget
    if (pendingDelete != null) {
        AlertDialog(
            onDismissRequest = { deleteConfirmTarget = null },
            title = { Text("ページを削除しますか？") },
            text = { Text("${pendingDelete.title} (${pendingDelete.host}${pendingDelete.path}) を削除します。") },
            confirmButton = {
                Button(
                    onClick = {
                        onDeletePage(pendingDelete.host, pendingDelete.path)
                        deleteConfirmTarget = null
                    },
                    modifier = Modifier.testTag("site_delete_confirm_button")
                ) { Text("削除") }
            },
            dismissButton = {
                TextButton(onClick = { deleteConfirmTarget = null }) { Text("キャンセル") }
            }
        )
    }

    if (showAddHostDialog) {
        var hostInput by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { showAddHostDialog = false },
            title = { Text("サブドメインを追加") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        text = "ラベルのみ (例: shop) または完全ホスト名 (例: shop.gc2223.com) を入力してください。",
                        style = MaterialTheme.typography.bodySmall
                    )
                    OutlinedTextField(
                        value = hostInput,
                        onValueChange = { hostInput = it },
                        label = { Text("サブドメイン名") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth().testTag("site_add_host_input")
                    )
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        onAddCustomHost(hostInput)
                        showAddHostDialog = false
                    },
                    enabled = hostInput.trim().isNotEmpty(),
                    modifier = Modifier.testTag("site_add_host_confirm")
                ) { Text("追加") }
            },
            dismissButton = {
                TextButton(onClick = { showAddHostDialog = false }) { Text("キャンセル") }
            }
        )
    }
}

@Composable
private fun SiteFileRowCard(
    page: SitePage,
    onOpen: () -> Unit,
    onPreview: () -> Unit,
    onDelete: () -> Unit
) {
    val hasScripts = page.headScript.isNotBlank() || page.embedHtml.isNotBlank()
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onOpen)
            .testTag("site_page_card_${page.slug}"),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
    ) {
        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Surface(
                        color = if (page.published) {
                            MaterialTheme.colorScheme.tertiaryContainer
                        } else {
                            MaterialTheme.colorScheme.secondaryContainer
                        },
                        shape = RoundedCornerShape(6.dp)
                    ) {
                        Text(
                            text = if (page.published) "公開中" else "下書き",
                            style = MaterialTheme.typography.labelSmall,
                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
                        )
                    }
                    Surface(
                        color = MaterialTheme.colorScheme.surfaceVariant,
                        shape = RoundedCornerShape(6.dp)
                    ) {
                        Text(
                            text = if (page.editorMode == SiteEditorMode.TEXT) "TEXT/HTML" else "GUIブロック",
                            style = MaterialTheme.typography.labelSmall,
                            fontFamily = FontFamily.Monospace,
                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
                        )
                    }
                    if (hasScripts) {
                        Surface(
                            color = MaterialTheme.colorScheme.primaryContainer,
                            shape = RoundedCornerShape(6.dp)
                        ) {
                            Text(
                                text = "</> スクリプト",
                                style = MaterialTheme.typography.labelSmall,
                                modifier = Modifier.padding(horizontal = 7.dp, vertical = 3.dp)
                            )
                        }
                    }
                }
                Text(
                    text = if (page.updatedBy == "agent-mcp") "AI更新" else page.theme.label,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }

            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Icon(Icons.Rounded.Article, contentDescription = null, tint = MaterialTheme.colorScheme.secondary)
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = page.slug,
                        style = MaterialTheme.typography.titleSmall,
                        fontFamily = FontFamily.Monospace,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.primary
                    )
                    Text(
                        text = "${page.title}  •  ${page.host}${page.path}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Button(
                    onClick = onOpen,
                    modifier = Modifier.weight(1f).height(48.dp).testTag("site_edit_page_${page.slug}")
                ) {
                    Icon(Icons.Rounded.Edit, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(modifier = Modifier.width(6.dp))
                    Text("テキスト編集")
                }
                OutlinedButton(
                    onClick = onPreview,
                    modifier = Modifier.weight(1f).height(48.dp).testTag("site_preview_page_${page.slug}")
                ) {
                    Icon(Icons.Rounded.OpenInBrowser, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(modifier = Modifier.width(6.dp))
                    Text("表示確認")
                }
                IconButton(
                    onClick = onDelete,
                    modifier = Modifier.size(48.dp).testTag("site_delete_page_${page.slug}")
                ) {
                    Icon(Icons.Rounded.DeleteOutline, contentDescription = "${page.title} を削除")
                }
            }
        }
    }
}

@Composable
private fun SitePageFileEditorScreen(
    page: SitePage,
    gcEndpoint: String,
    isBusy: Boolean,
    onBack: () -> Unit,
    onUpdateMeta: (title: String, theme: SiteThemePreset, published: Boolean) -> Unit,
    onUpdateSource: (rawSource: String?, headScript: String?, embedHtml: String?, editorMode: SiteEditorMode?) -> Unit,
    onAddBlock: (SiteBlockType) -> Unit,
    onMoveBlock: (blockId: String, delta: Int) -> Unit,
    onUpdateBlock: (SiteBlock) -> Unit,
    onRemoveBlock: (blockId: String) -> Unit,
    onSave: () -> Unit,
    onShowMessage: (String) -> Unit
) {
    val context = LocalContext.current
    var activeEditorTab by rememberSaveable(page.host, page.path) {
        mutableIntStateOf(if (page.editorMode == SiteEditorMode.BLOCKS && page.rawSource.isBlank()) 2 else 0)
    }
    var editingBlock by remember { mutableStateOf<SiteBlock?>(null) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        // Editor Top Action Bar
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            OutlinedButton(
                onClick = onBack,
                modifier = Modifier.height(48.dp).testTag("site_editor_back_button")
            ) {
                Icon(Icons.AutoMirrored.Rounded.ArrowBack, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(modifier = Modifier.width(4.dp))
                Text("ファイル一覧")
            }
            Button(
                onClick = onSave,
                enabled = !isBusy,
                modifier = Modifier.height(48.dp).testTag("site_editor_save_button")
            ) {
                Icon(Icons.Rounded.Save, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(modifier = Modifier.width(6.dp))
                Text("保存・共有", fontWeight = FontWeight.Bold)
            }
        }

        // File Path Banner + Editor Mode Selector Tabs
        Surface(
            color = MaterialTheme.colorScheme.secondaryContainer,
            shape = RoundedCornerShape(10.dp),
            modifier = Modifier.fillMaxWidth()
        ) {
            Row(
                modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = "${page.host}${page.path}",
                    style = MaterialTheme.typography.labelLarge,
                    fontFamily = FontFamily.Monospace,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSecondaryContainer
                )
                Text(
                    text = if (page.editorMode == SiteEditorMode.TEXT) "TEXT/HTML" else "BLOCK GUI",
                    style = MaterialTheme.typography.labelSmall,
                    fontFamily = FontFamily.Monospace
                )
            }
        }

        Row(
            modifier = Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            FilterChip(
                selected = activeEditorTab == 0,
                onClick = {
                    activeEditorTab = 0
                    onUpdateSource(null, null, null, SiteEditorMode.TEXT)
                },
                label = { Text("テキスト / HTML") },
                leadingIcon = { Icon(Icons.Rounded.Edit, contentDescription = null, modifier = Modifier.size(16.dp)) },
                modifier = Modifier.testTag("site_editor_tab_text")
            )
            FilterChip(
                selected = activeEditorTab == 1,
                onClick = { activeEditorTab = 1 },
                label = { Text("埋込スクリプト (</>)") },
                leadingIcon = { Icon(Icons.Rounded.Code, contentDescription = null, modifier = Modifier.size(16.dp)) },
                modifier = Modifier.testTag("site_editor_tab_scripts")
            )
            FilterChip(
                selected = activeEditorTab == 2,
                onClick = {
                    activeEditorTab = 2
                    onUpdateSource(null, null, null, SiteEditorMode.BLOCKS)
                },
                label = { Text("ブロックGUI (${page.blocks.size})") },
                modifier = Modifier.testTag("site_editor_tab_blocks")
            )
        }

        when (activeEditorTab) {
            0 -> {
                // Text / HTML Source Editor Tab
                Card(
                    modifier = Modifier.fillMaxWidth(),
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
                ) {
                    Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text("ページ本文 (HTML / Markdownテキスト)", style = MaterialTheme.typography.titleSmall)
                            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                OutlinedButton(
                                    onClick = {
                                        val clip = readClipboardText(context)
                                        if (clip.isNullOrBlank()) {
                                            onShowMessage("クリップボードにテキストがありません")
                                        } else {
                                            val joined = if (page.rawSource.isBlank()) clip else "${page.rawSource}\n$clip"
                                            onUpdateSource(joined, null, null, SiteEditorMode.TEXT)
                                            onShowMessage("クリップボードから貼り付けました")
                                        }
                                    },
                                    modifier = Modifier.height(40.dp).testTag("site_raw_paste_button")
                                ) {
                                    Icon(Icons.Rounded.ContentPaste, contentDescription = null, modifier = Modifier.size(15.dp))
                                    Spacer(modifier = Modifier.width(4.dp))
                                    Text("貼付")
                                }
                                OutlinedButton(
                                    onClick = {
                                        writeClipboardText(context, "Page HTML Source", page.rawSource)
                                        onShowMessage("本文コードをコピーしました")
                                    },
                                    modifier = Modifier.height(40.dp)
                                ) {
                                    Icon(Icons.Rounded.ContentCopy, contentDescription = null, modifier = Modifier.size(15.dp))
                                    Spacer(modifier = Modifier.width(4.dp))
                                    Text("コピー")
                                }
                            }
                        }

                        // Quick HTML/Text Snippet Chips
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .horizontalScroll(rememberScrollState()),
                            horizontalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            val snippets = listOf(
                                "+ <h1>" to "<h1>見出し</h1>",
                                "+ <section>" to "<section>\n  <h2>セクション見出し</h2>\n  <p>本文テキスト</p>\n</section>",
                                "+ <a>ボタン" to "<a href=\"/contact/quote\" style=\"display:inline-block;padding:12px 20px;background:#0284c7;color:#fff;border-radius:10px;text-decoration:none;font-weight:700;\">無料相談する</a>",
                                "+ <div>フォーム枠" to "<div id=\"embed-box\">\n  <!-- ここにウィジェットを配置 -->\n</div>"
                            )
                            snippets.forEach { (label, snippet) ->
                                FilterChip(
                                    selected = false,
                                    onClick = {
                                        val next = if (page.rawSource.isBlank()) snippet else "${page.rawSource}\n$snippet"
                                        onUpdateSource(next, null, null, SiteEditorMode.TEXT)
                                    },
                                    label = { Text(label, fontFamily = FontFamily.Monospace) }
                                )
                            }
                        }

                        OutlinedTextField(
                            value = page.rawSource,
                            onValueChange = { onUpdateSource(it, null, null, SiteEditorMode.TEXT) },
                            label = { Text("HTML / テキストソースコード") },
                            minLines = 12,
                            textStyle = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 13.sp),
                            modifier = Modifier.fillMaxWidth().testTag("site_editor_raw_source_input")
                        )
                    }
                }
            }
            1 -> {
                // Embed Scripts Tab (<head> + </body>)
                Card(
                    modifier = Modifier.fillMaxWidth(),
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
                ) {
                    Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Text("ページ専用の埋込スクリプト・タグ", style = MaterialTheme.typography.titleSmall)
                        Text(
                            text = "計測タグ (GTM/GA4)・外部フォーム・iframe・カスタムJSなどをクリップボードからそのまま貼り付けできます。（全サイト共通タグは「全ページ共通」画面で設定）",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )

                        // Head Script Block
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text("<head> 末尾に挿入", style = MaterialTheme.typography.labelLarge, fontFamily = FontFamily.Monospace)
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                OutlinedButton(
                                    onClick = {
                                        val clip = readClipboardText(context)
                                        if (clip.isNullOrBlank()) {
                                            onShowMessage("クリップボードが空です")
                                        } else {
                                            val next = if (page.headScript.isBlank()) clip else "${page.headScript}\n$clip"
                                            onUpdateSource(null, next, null, null)
                                            onShowMessage("<head> スクリプトを貼り付けました")
                                        }
                                    },
                                    modifier = Modifier.height(40.dp).testTag("site_head_script_paste_button")
                                ) {
                                    Icon(Icons.Rounded.ContentPaste, contentDescription = null, modifier = Modifier.size(15.dp))
                                    Spacer(modifier = Modifier.width(4.dp))
                                    Text("貼付")
                                }
                                OutlinedButton(
                                    onClick = {
                                        writeClipboardText(context, "Head Script", page.headScript)
                                        onShowMessage("<head> スクリプトをコピーしました")
                                    },
                                    modifier = Modifier.height(40.dp)
                                ) {
                                    Icon(Icons.Rounded.ContentCopy, contentDescription = null, modifier = Modifier.size(15.dp))
                                    Spacer(modifier = Modifier.width(4.dp))
                                    Text("コピー")
                                }
                            }
                        }
                        OutlinedTextField(
                            value = page.headScript,
                            onValueChange = { onUpdateSource(null, it, null, null) },
                            label = { Text("<script> / <meta> / <style> (head)") },
                            minLines = 5,
                            textStyle = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 12.sp),
                            modifier = Modifier.fillMaxWidth().testTag("site_editor_head_script_input")
                        )

                        // Body Embed HTML / Widget Block
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text("</body> 前ウィジェット・iframe", style = MaterialTheme.typography.labelLarge, fontFamily = FontFamily.Monospace)
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                OutlinedButton(
                                    onClick = {
                                        val clip = readClipboardText(context)
                                        if (clip.isNullOrBlank()) {
                                            onShowMessage("クリップボードが空です")
                                        } else {
                                            val next = if (page.embedHtml.isBlank()) clip else "${page.embedHtml}\n$clip"
                                            onUpdateSource(null, null, next, null)
                                            onShowMessage("埋込HTML/スクリプトを貼り付けました")
                                        }
                                    },
                                    modifier = Modifier.height(40.dp).testTag("site_embed_html_paste_button")
                                ) {
                                    Icon(Icons.Rounded.ContentPaste, contentDescription = null, modifier = Modifier.size(15.dp))
                                    Spacer(modifier = Modifier.width(4.dp))
                                    Text("貼付")
                                }
                                OutlinedButton(
                                    onClick = {
                                        writeClipboardText(context, "Body Embed HTML", page.embedHtml)
                                        onShowMessage("埋込HTML/スクリプトをコピーしました")
                                    },
                                    modifier = Modifier.height(40.dp)
                                ) {
                                    Icon(Icons.Rounded.ContentCopy, contentDescription = null, modifier = Modifier.size(15.dp))
                                    Spacer(modifier = Modifier.width(4.dp))
                                    Text("コピー")
                                }
                            }
                        }
                        OutlinedTextField(
                            value = page.embedHtml,
                            onValueChange = { onUpdateSource(null, null, it, null) },
                            label = { Text("<iframe> / <script> / 外部タグ (body)") },
                            minLines = 6,
                            textStyle = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 12.sp),
                            modifier = Modifier.fillMaxWidth().testTag("site_editor_embed_html_input")
                        )
                    }
                }
            }
            else -> {
                // Visual Blocks Tab
                Text("ページ構成ブロック (${page.blocks.size})", style = MaterialTheme.typography.titleMedium)

                if (page.blocks.isEmpty()) {
                    Card(
                        modifier = Modifier.fillMaxWidth(),
                        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
                    ) {
                        Text(
                            text = "下のボタンからヒーロー・テキスト・特徴リスト・CTA・見積フォームを追加できます。",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.padding(16.dp)
                        )
                    }
                } else {
                    page.blocks.forEachIndexed { index, block ->
                        Card(
                            modifier = Modifier.fillMaxWidth().testTag("site_block_card_${block.id}"),
                            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
                        ) {
                            Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Surface(
                                        color = MaterialTheme.colorScheme.primaryContainer,
                                        shape = RoundedCornerShape(6.dp)
                                    ) {
                                        Text(
                                            text = "${index + 1}. ${block.type.label}",
                                            style = MaterialTheme.typography.labelSmall,
                                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
                                        )
                                    }
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        IconButton(
                                            onClick = { onMoveBlock(block.id, -1) },
                                            enabled = index > 0,
                                            modifier = Modifier.size(48.dp)
                                        ) {
                                            Icon(Icons.Rounded.ArrowUpward, contentDescription = "上へ移動")
                                        }
                                        IconButton(
                                            onClick = { onMoveBlock(block.id, 1) },
                                            enabled = index < page.blocks.lastIndex,
                                            modifier = Modifier.size(48.dp)
                                        ) {
                                            Icon(Icons.Rounded.ArrowDownward, contentDescription = "下へ移動")
                                        }
                                        IconButton(
                                            onClick = { onRemoveBlock(block.id) },
                                            modifier = Modifier.size(48.dp)
                                        ) {
                                            Icon(Icons.Rounded.DeleteOutline, contentDescription = "ブロック削除")
                                        }
                                    }
                                }

                                if (block.heading.isNotBlank()) {
                                    Text(block.heading, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                                }
                                if (block.body.isNotBlank()) {
                                    Text(block.body, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                }
                                if (block.items.isNotEmpty()) {
                                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                        block.items.forEach { item ->
                                            Text("• ${item.replace("|", "：")}", style = MaterialTheme.typography.bodySmall)
                                        }
                                    }
                                }
                                if (block.primaryLabel.isNotBlank()) {
                                    Text(
                                        text = "ボタン: [${block.primaryLabel}] -> ${block.primaryHref.ifBlank { "#" }}",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.secondary
                                    )
                                }

                                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                                    OutlinedButton(
                                        onClick = { editingBlock = block },
                                        modifier = Modifier.height(48.dp).testTag("site_block_edit_${block.id}")
                                    ) {
                                        Icon(Icons.Rounded.Edit, contentDescription = null, modifier = Modifier.size(16.dp))
                                        Spacer(modifier = Modifier.width(6.dp))
                                        Text("内容を編集")
                                    }
                                }
                            }
                        }
                    }
                }

                Text("ブロックを追加", style = MaterialTheme.typography.labelLarge)
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    SiteBlockType.entries.forEach { blockType ->
                        OutlinedButton(
                            onClick = { onAddBlock(blockType) },
                            modifier = Modifier.height(48.dp).testTag("site_add_block_${blockType.name.lowercase()}")
                        ) {
                            Icon(Icons.Rounded.Add, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(modifier = Modifier.width(4.dp))
                            Text(blockType.label)
                        }
                    }
                }
            }
        }

        // Metadata & Preview / Agent Prompt Card
        Card(
            modifier = Modifier.fillMaxWidth(),
            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
        ) {
            Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("ページ設定・公開・AI共有", style = MaterialTheme.typography.titleSmall)
                OutlinedTextField(
                    value = page.title,
                    onValueChange = { onUpdateMeta(it, page.theme, page.published) },
                    label = { Text("ページタイトル") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth().testTag("site_editor_title_input")
                )

                Text("デザインテーマ", style = MaterialTheme.typography.labelMedium)
                Row(
                    modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    SiteThemePreset.entries.forEach { preset ->
                        FilterChip(
                            selected = page.theme == preset,
                            onClick = { onUpdateMeta(page.title, preset, page.published) },
                            label = { Text(preset.label) },
                            modifier = Modifier.testTag("site_theme_chip_${preset.name.lowercase()}")
                        )
                    }
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text("本番ドメインに公開する", style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
                        val liveBase = if (page.host == "gc2223.com") gcEndpoint.trimEnd('/') else "https://${page.host}"
                        Text(
                            text = if (page.published) {
                                "$liveBase${page.path} で公開中"
                            } else {
                                "下書き (プレビューURLでのみ表示)"
                            },
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    Switch(
                        checked = page.published,
                        onCheckedChange = { onUpdateMeta(page.title, page.theme, it) },
                        modifier = Modifier.testTag("site_editor_published_switch")
                    )
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    OutlinedButton(
                        onClick = {
                            val hostQuery = if (page.host != "gc2223.com") "&host=${Uri.encode(page.host)}" else ""
                            val base = if (page.host == "gc2223.com") gcEndpoint.trimEnd('/') else "https://${page.host}"
                            val url = if (page.published) {
                                "$base${page.path}"
                            } else {
                                "${gcEndpoint.trimEnd('/')}/site${page.path}?preview=1$hostQuery"
                            }
                            openBrowserUrl(context, url, onShowMessage)
                        },
                        modifier = Modifier.weight(1f).height(48.dp)
                    ) {
                        Icon(Icons.Rounded.OpenInBrowser, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(modifier = Modifier.width(6.dp))
                        Text("ブラウザ確認")
                    }
                    OutlinedButton(
                        onClick = {
                            val prompt = "MCPの mcp_site_get_page (host=\"${page.host}\", path=\"${page.path}\") を読み取り、内容と埋込コードを最適化して mcp_site_upsert_page で更新してください。"
                            writeClipboardText(context, "MCP Site Prompt", prompt)
                            onShowMessage("AIエージェント共有プロンプトをコピーしました (${page.host}${page.path})")
                        },
                        modifier = Modifier.weight(1f).height(48.dp).testTag("site_copy_agent_prompt_button")
                    ) {
                        Icon(Icons.Rounded.SmartToy, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(modifier = Modifier.width(6.dp))
                        Text("AIへ依頼コピー")
                    }
                }
            }
        }
        Spacer(modifier = Modifier.height(24.dp))
    }

    val currentBlockEdit = editingBlock
    if (currentBlockEdit != null) {
        SiteBlockEditDialog(
            block = currentBlockEdit,
            onDismiss = { editingBlock = null },
            onSave = { updated ->
                onUpdateBlock(updated)
                editingBlock = null
            }
        )
    }
}

@Composable
private fun SiteGlobalsEditorScreen(
    globals: SiteGlobals,
    availableHosts: List<String>,
    isBusy: Boolean,
    onBack: () -> Unit,
    onSelectScope: (String) -> Unit,
    onUpdateGlobals: (SiteGlobals) -> Unit,
    onSave: () -> Unit,
    onShowMessage: (String) -> Unit
) {
    val context = LocalContext.current
    var headerLinksText by remember(globals.scope, globals.headerLinks) {
        mutableStateOf(globals.headerLinks.joinToString("\n") { "${it.label} | ${it.href}" })
    }

    fun parseLinks(raw: String): List<SiteGlobalLink> {
        return raw.lines()
            .map { it.trim() }
            .filter { it.isNotEmpty() }
            .map { line ->
                val parts = line.split("|", limit = 2)
                SiteGlobalLink(
                    label = parts[0].trim(),
                    href = parts.getOrNull(1)?.trim()?.ifBlank { "#" } ?: "#"
                )
            }
            .filter { it.label.isNotEmpty() }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            OutlinedButton(
                onClick = onBack,
                modifier = Modifier.height(48.dp).testTag("site_globals_back_button")
            ) {
                Icon(Icons.AutoMirrored.Rounded.ArrowBack, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(modifier = Modifier.width(4.dp))
                Text("ファイル一覧")
            }
            Button(
                onClick = onSave,
                enabled = !isBusy,
                modifier = Modifier.height(48.dp).testTag("site_globals_save_button")
            ) {
                Icon(Icons.Rounded.Save, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(modifier = Modifier.width(6.dp))
                Text("全ページへ保存", fontWeight = FontWeight.Bold)
            }
        }

        Card(
            modifier = Modifier.fillMaxWidth(),
            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.secondaryContainer)
        ) {
            Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text("全ページ共通要素ビルダー (MCP共有対応)", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                Text(
                    text = "ここで設定したロゴ名・お知らせバー・共通ナビ・ヘッダー/フッター・全ページ共通スクリプト (<head>/</body>) はすべての公開ページへ自動注入され、AIエージェントからも mcp_site_get_globals / mcp_site_upsert_globals で編集できます。",
                    style = MaterialTheme.typography.bodySmall
                )
            }
        }

        Text("適用スコープ (全ドメイン共通 または サブドメイン別上書き)", style = MaterialTheme.typography.labelLarge)
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            FilterChip(
                selected = globals.scope == "*",
                onClick = { onSelectScope("*") },
                label = { Text("全ドメイン共通 (*)") },
                modifier = Modifier.testTag("site_globals_scope_all")
            )
            availableHosts.forEach { host ->
                FilterChip(
                    selected = globals.scope == host,
                    onClick = { onSelectScope(host) },
                    label = { Text(host, fontFamily = FontFamily.Monospace) },
                    modifier = Modifier.testTag("site_globals_scope_${host.replace('.', '_')}")
                )
            }
        }

        Card(
            modifier = Modifier.fillMaxWidth(),
            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
        ) {
            Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("1. 共通ヘッダー・ナビゲーション", style = MaterialTheme.typography.titleSmall)
                OutlinedTextField(
                    value = globals.siteBrandName,
                    onValueChange = { onUpdateGlobals(globals.copy(siteBrandName = it)) },
                    label = { Text("共通ブランド / サイト名") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth().testTag("site_globals_brand_input")
                )
                OutlinedTextField(
                    value = globals.announcementBanner,
                    onValueChange = { onUpdateGlobals(globals.copy(announcementBanner = it)) },
                    label = { Text("上部お知らせバー (空欄なら非表示)") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth().testTag("site_globals_banner_input")
                )
                OutlinedTextField(
                    value = headerLinksText,
                    onValueChange = {
                        headerLinksText = it
                        onUpdateGlobals(globals.copy(headerLinks = parseLinks(it)))
                    },
                    label = { Text("共通ナビリンク (1行ごと: ラベル | /パス)") },
                    minLines = 3,
                    textStyle = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 12.sp),
                    modifier = Modifier.fillMaxWidth().testTag("site_globals_links_input")
                )
            }
        }

        Card(
            modifier = Modifier.fillMaxWidth(),
            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
        ) {
            Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("2. 共通ヘッダー / フッター HTML", style = MaterialTheme.typography.titleSmall)

                PasteCopyHeaderRow(
                    title = "ヘッダー直下 共通HTML",
                    onPaste = { clip ->
                        val next = if (globals.headerHtml.isBlank()) clip else "${globals.headerHtml}\n$clip"
                        onUpdateGlobals(globals.copy(headerHtml = next))
                        onShowMessage("共通ヘッダーHTMLを貼り付けました")
                    },
                    onCopy = {
                        writeClipboardText(context, "Global Header HTML", globals.headerHtml)
                        onShowMessage("共通ヘッダーHTMLをコピーしました")
                    },
                    onEmptyClipboard = { onShowMessage("クリップボードが空です") }
                )
                OutlinedTextField(
                    value = globals.headerHtml,
                    onValueChange = { onUpdateGlobals(globals.copy(headerHtml = it)) },
                    label = { Text("headerHtml (バナー・電話番号バー等)") },
                    minLines = 3,
                    textStyle = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 12.sp),
                    modifier = Modifier.fillMaxWidth().testTag("site_globals_header_html_input")
                )

                PasteCopyHeaderRow(
                    title = "全ページ共通フッター HTML",
                    onPaste = { clip ->
                        val next = if (globals.footerHtml.isBlank()) clip else "${globals.footerHtml}\n$clip"
                        onUpdateGlobals(globals.copy(footerHtml = next))
                        onShowMessage("共通フッターHTMLを貼り付けました")
                    },
                    onCopy = {
                        writeClipboardText(context, "Global Footer HTML", globals.footerHtml)
                        onShowMessage("共通フッターHTMLをコピーしました")
                    },
                    onEmptyClipboard = { onShowMessage("クリップボードが空です") }
                )
                OutlinedTextField(
                    value = globals.footerHtml,
                    onValueChange = { onUpdateGlobals(globals.copy(footerHtml = it)) },
                    label = { Text("footerHtml (コピーライト・住所・リンク等)") },
                    minLines = 4,
                    textStyle = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 12.sp),
                    modifier = Modifier.fillMaxWidth().testTag("site_globals_footer_html_input")
                )
            }
        }

        Card(
            modifier = Modifier.fillMaxWidth(),
            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
        ) {
            Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("3. 全ページ共通 埋込みスクリプト (<head> / </body>)", style = MaterialTheme.typography.titleSmall)

                PasteCopyHeaderRow(
                    title = "全ページ <head> タグ (GA4 / GTM / CSS)",
                    onPaste = { clip ->
                        val next = if (globals.globalHeadScript.isBlank()) clip else "${globals.globalHeadScript}\n$clip"
                        onUpdateGlobals(globals.copy(globalHeadScript = next))
                        onShowMessage("共通 head スクリプトを貼り付けました")
                    },
                    onCopy = {
                        writeClipboardText(context, "Global Head Script", globals.globalHeadScript)
                        onShowMessage("共通 head スクリプトをコピーしました")
                    },
                    onEmptyClipboard = { onShowMessage("クリップボードが空です") }
                )
                OutlinedTextField(
                    value = globals.globalHeadScript,
                    onValueChange = { onUpdateGlobals(globals.copy(globalHeadScript = it)) },
                    label = { Text("globalHeadScript") },
                    minLines = 4,
                    textStyle = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 12.sp),
                    modifier = Modifier.fillMaxWidth().testTag("site_globals_head_script_input")
                )

                PasteCopyHeaderRow(
                    title = "全ページ </body> ウィジェット (チャット等)",
                    onPaste = { clip ->
                        val next = if (globals.globalBodyScript.isBlank()) clip else "${globals.globalBodyScript}\n$clip"
                        onUpdateGlobals(globals.copy(globalBodyScript = next))
                        onShowMessage("共通 body スクリプトを貼り付けました")
                    },
                    onCopy = {
                        writeClipboardText(context, "Global Body Script", globals.globalBodyScript)
                        onShowMessage("共通 body スクリプトをコピーしました")
                    },
                    onEmptyClipboard = { onShowMessage("クリップボードが空です") }
                )
                OutlinedTextField(
                    value = globals.globalBodyScript,
                    onValueChange = { onUpdateGlobals(globals.copy(globalBodyScript = it)) },
                    label = { Text("globalBodyScript") },
                    minLines = 4,
                    textStyle = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 12.sp),
                    modifier = Modifier.fillMaxWidth().testTag("site_globals_body_script_input")
                )

                OutlinedButton(
                    onClick = {
                        val prompt = "MCPの mcp_site_get_globals (scope=\"${globals.scope}\") を読み取り、全ページ共通のヘッダー・フッター・お知らせ・計測スクリプトを改善して mcp_site_upsert_globals で更新してください。"
                        writeClipboardText(context, "MCP Globals Prompt", prompt)
                        onShowMessage("共通要素用のAIプロンプトをコピーしました")
                    },
                    modifier = Modifier.fillMaxWidth().height(48.dp).testTag("site_globals_copy_agent_prompt_button")
                ) {
                    Icon(Icons.Rounded.SmartToy, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(modifier = Modifier.width(6.dp))
                    Text("AIに共通要素の調整を依頼する (プロンプトコピー)")
                }
            }
        }
        Spacer(modifier = Modifier.height(24.dp))
    }
}

@Composable
private fun PasteCopyHeaderRow(
    title: String,
    onPaste: (String) -> Unit,
    onCopy: () -> Unit,
    onEmptyClipboard: () -> Unit
) {
    val context = LocalContext.current
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(
            text = title,
            style = MaterialTheme.typography.labelMedium,
            modifier = Modifier.weight(1f)
        )
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            OutlinedButton(
                onClick = {
                    val clip = readClipboardText(context)
                    if (clip.isNullOrBlank()) onEmptyClipboard() else onPaste(clip)
                },
                modifier = Modifier.height(38.dp)
            ) {
                Icon(Icons.Rounded.ContentPaste, contentDescription = null, modifier = Modifier.size(14.dp))
                Spacer(modifier = Modifier.width(4.dp))
                Text("貼付", fontSize = 12.sp)
            }
            OutlinedButton(
                onClick = onCopy,
                modifier = Modifier.height(38.dp)
            ) {
                Icon(Icons.Rounded.ContentCopy, contentDescription = null, modifier = Modifier.size(14.dp))
                Spacer(modifier = Modifier.width(4.dp))
                Text("コピー", fontSize = 12.sp)
            }
        }
    }
}

@Composable
private fun SiteBlockEditDialog(
    block: SiteBlock,
    onDismiss: () -> Unit,
    onSave: (SiteBlock) -> Unit
) {
    var heading by remember(block.id) { mutableStateOf(block.heading) }
    var body by remember(block.id) { mutableStateOf(block.body) }
    var primaryLabel by remember(block.id) { mutableStateOf(block.primaryLabel) }
    var primaryHref by remember(block.id) { mutableStateOf(block.primaryHref) }
    var itemsText by remember(block.id) { mutableStateOf(block.items.joinToString("\n")) }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("${block.type.label} を編集") },
        text = {
            Column(
                modifier = Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                OutlinedTextField(
                    value = heading,
                    onValueChange = { heading = it },
                    label = { Text("見出し") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                if (block.type != SiteBlockType.FEATURES) {
                    OutlinedTextField(
                        value = body,
                        onValueChange = { body = it },
                        label = { Text("説明文") },
                        minLines = 3,
                        modifier = Modifier.fillMaxWidth()
                    )
                }
                if (block.type == SiteBlockType.FEATURES) {
                    OutlinedTextField(
                        value = itemsText,
                        onValueChange = { itemsText = it },
                        label = { Text("項目 (1行ごと・タイトル|説明)") },
                        minLines = 4,
                        modifier = Modifier.fillMaxWidth()
                    )
                }
                if (block.type == SiteBlockType.HERO || block.type == SiteBlockType.CTA || block.type == SiteBlockType.CONTACT_FORM) {
                    OutlinedTextField(
                        value = primaryLabel,
                        onValueChange = { primaryLabel = it },
                        label = { Text("ボタンラベル") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    OutlinedTextField(
                        value = primaryHref,
                        onValueChange = { primaryHref = it },
                        label = { Text("遷移先パス / URL (例: /contact/quote)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                }
            }
        },
        confirmButton = {
            Button(
                onClick = {
                    val cleanItems = if (block.type == SiteBlockType.FEATURES) {
                        itemsText.lines().map { it.trim() }.filter { it.isNotEmpty() }
                    } else {
                        block.items
                    }
                    onSave(
                        block.copy(
                            heading = heading.trim(),
                            body = body.trim(),
                            primaryLabel = primaryLabel.trim(),
                            primaryHref = primaryHref.trim(),
                            items = cleanItems
                        )
                    )
                },
                modifier = Modifier.testTag("site_block_dialog_save")
            ) { Text("反映") }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("キャンセル") }
        }
    )
}

@Composable
fun CreateSitePageDialog(
    availableHosts: List<String>,
    defaultHost: String,
    defaultDirectory: String,
    onDismiss: () -> Unit,
    onCreate: (host: String, directory: String, slug: String, title: String, editorMode: SiteEditorMode) -> Unit
) {
    var selectedHost by remember(defaultHost) { mutableStateOf(normalizeSiteHost(defaultHost)) }
    var directoryInput by remember(defaultDirectory) { mutableStateOf(defaultDirectory.ifBlank { "/" }) }
    var slugInput by remember { mutableStateOf("") }
    var titleInput by remember { mutableStateOf("") }
    var selectedMode by remember { mutableStateOf(SiteEditorMode.TEXT) }

    val (_, previewPath) = remember(directoryInput, slugInput) {
        normalizeDirectoryAndSlug(directoryInput, slugInput.ifBlank { "page-name" })
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("新しいページファイルを作成") },
        text = {
            Column(
                modifier = Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Text("配置先サブドメイン", style = MaterialTheme.typography.labelMedium)
                Row(
                    modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    availableHosts.forEach { host ->
                        FilterChip(
                            selected = selectedHost == host,
                            onClick = { selectedHost = host },
                            label = { Text(host, fontFamily = FontFamily.Monospace) }
                        )
                    }
                }
                OutlinedTextField(
                    value = directoryInput,
                    onValueChange = { directoryInput = it },
                    label = { Text("ネストディレクトリ (例: /, /services, /campaign/2026)") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth().testTag("site_create_dir_input")
                )
                OutlinedTextField(
                    value = slugInput,
                    onValueChange = { slugInput = it },
                    label = { Text("ファイル名 / スラッグ (英数字・ハイフン, 例: winter)") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth().testTag("site_create_slug_input")
                )
                OutlinedTextField(
                    value = titleInput,
                    onValueChange = { titleInput = it },
                    label = { Text("ページタイトル (例: 冬季キャンペーン)") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth().testTag("site_create_title_input")
                )
                Text("初期エディタモード", style = MaterialTheme.typography.labelMedium)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    SiteEditorMode.entries.forEach { mode ->
                        FilterChip(
                            selected = selectedMode == mode,
                            onClick = { selectedMode = mode },
                            label = { Text(mode.label) }
                        )
                    }
                }
                Surface(
                    color = MaterialTheme.colorScheme.secondaryContainer,
                    shape = RoundedCornerShape(8.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(
                        text = "配置先: $selectedHost$previewPath",
                        style = MaterialTheme.typography.labelMedium,
                        fontFamily = FontFamily.Monospace,
                        modifier = Modifier.padding(10.dp)
                    )
                }
            }
        },
        confirmButton = {
            Button(
                onClick = { onCreate(selectedHost, directoryInput, slugInput, titleInput, selectedMode) },
                enabled = slugInput.trim().isNotEmpty(),
                modifier = Modifier.testTag("site_create_confirm_button")
            ) { Text("作成してエディタを開く") }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("キャンセル") }
        }
    )
}

private fun readClipboardText(context: Context): String? {
    val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return null
    val clip = cm.primaryClip ?: return null
    if (clip.itemCount == 0) return null
    return clip.getItemAt(0).coerceToText(context)?.toString()
}

private fun writeClipboardText(context: Context, label: String, text: String) {
    val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
    cm?.setPrimaryClip(ClipData.newPlainText(label, text))
}

private fun openBrowserUrl(context: Context, url: String, onError: (String) -> Unit) {
    runCatching {
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
    }.onFailure {
        onError("ブラウザを開けませんでした: $url")
    }
}
