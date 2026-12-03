package com.example.admin.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.example.admin.data.AdminNetworkClient
import com.example.admin.data.AdminSecurityVault
import com.example.admin.model.AdminCredentials
import com.example.admin.model.AdminDefaults
import com.example.admin.model.AdminOverview
import com.example.admin.model.AdminTab
import com.example.admin.model.AdminUiState
import com.example.admin.model.SiteBlock
import com.example.admin.model.SiteBlockType
import com.example.admin.model.SiteEditorMode
import com.example.admin.model.SiteGlobals
import com.example.admin.model.SitePage
import com.example.admin.model.SiteThemePreset
import com.example.admin.model.WhitelistEntry
import com.example.admin.model.buildSiteFoldersFromPages
import com.example.admin.model.buildSiteHostsFromPages
import com.example.admin.model.normalizeDirectoryAndSlug
import com.example.admin.model.normalizeSiteHost
import com.example.admin.model.normalizeSiteHostOrNull
import com.example.admin.model.normalizeSiteScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.UUID

class AdminViewModel(
    private val vault: AdminSecurityVault,
    private val networkClient: AdminNetworkClient = AdminNetworkClient()
) : ViewModel() {

    private val _uiState = MutableStateFlow(
        run {
            val manualInboxes = vault.loadManualInboxes()
            val creds = vault.loadCredentials()
            val savedPages = vault.loadSitePages()
            val savedGlobals = vault.loadSiteGlobals()
            AdminUiState(
                isLocked = true,
                hasPasscodeConfigured = vault.hasPasscodeConfigured(),
                credentials = creds,
                manualInboxes = manualInboxes,
                selectedInbox = manualInboxes.firstOrNull() ?: AdminDefaults.DEFAULT_MANUAL_INBOXES.first(),
                overview = AdminOverview(tunnels = AdminDefaults.KNOWN_PUBLIC_TUNNELS),
                sitePages = savedPages,
                siteHosts = buildSiteHostsFromPages(savedPages),
                selectedSiteHost = "gc2223.com",
                currentSiteDirectory = "/",
                siteFolders = buildSiteFoldersFromPages(savedPages),
                siteGlobalsList = savedGlobals
            )
        }
    )
    val uiState: StateFlow<AdminUiState> = _uiState.asStateFlow()

    fun setupPasscodeAndUnlock(passcode: String, confirm: String) {
        if (passcode != confirm) {
            _uiState.update { it.copy(errorBanner = "確認用パスコードが一致しません") }
            return
        }
        vault.setPasscode(passcode)
            .onSuccess {
                _uiState.update {
                    it.copy(
                        isLocked = false,
                        hasPasscodeConfigured = true,
                        errorBanner = null,
                        statusBanner = "管理者ロックを設定し、コンソールを解除しました"
                    )
                }
                refreshActiveTabData()
            }
            .onFailure { err ->
                _uiState.update { it.copy(errorBanner = err.localizedMessage ?: "パスコード設定に失敗しました") }
            }
    }

    fun unlockWithPasscode(passcode: String) {
        if (vault.verifyPasscode(passcode)) {
            _uiState.update {
                it.copy(
                    isLocked = false,
                    errorBanner = null,
                    statusBanner = "管理者コンソールにサインインしました"
                )
            }
            refreshActiveTabData()
        } else {
            _uiState.update { it.copy(errorBanner = "パスコードが正しくありません") }
        }
    }

    fun unlockViaBiometric() {
        _uiState.update {
            it.copy(
                isLocked = false,
                errorBanner = null,
                statusBanner = "生体 / 端末 PIN でロックを解除しました"
            )
        }
        refreshActiveTabData()
    }

    fun lockConsole() {
        _uiState.update {
            it.copy(
                isLocked = true,
                statusBanner = null,
                errorBanner = null
            )
        }
    }

    fun resetPasscodeLock() {
        vault.clearPasscode()
        _uiState.update {
            it.copy(
                isLocked = true,
                hasPasscodeConfigured = false,
                statusBanner = "パスコードを初期化しました。新しいパスコードを設定してください",
                errorBanner = null
            )
        }
    }

    fun selectTab(tab: AdminTab) {
        _uiState.update { it.copy(activeTab = tab, errorBanner = null) }
        val hasToken = _uiState.value.credentials.adminBearerToken.isNotBlank()
        when (tab) {
            AdminTab.MAIL -> if (hasToken) refreshMailbox(_uiState.value.selectedInbox)
            AdminTab.SITE_BUILDER -> if (hasToken) refreshSiteTree()
            AdminTab.OPS_CONSOLE -> if (hasToken) refreshOverview()
            AdminTab.SETTINGS -> Unit
        }
    }

    fun selectManualInbox(address: String) {
        val clean = address.trim()
        if (clean.isBlank()) return
        _uiState.update { it.copy(selectedInbox = clean, errorBanner = null) }
        if (_uiState.value.credentials.adminBearerToken.isNotBlank()) {
            refreshMailbox(clean)
        }
    }

    fun addManualInbox(rawAddress: String) {
        val clean = rawAddress.trim()
        if (!clean.contains("@") || !clean.contains(".")) {
            _uiState.update { it.copy(errorBanner = "有効なメールアドレス形式で入力してください (例: support@gc2223.com)") }
            return
        }
        val current = _uiState.value.manualInboxes
        val updated = if (current.any { it.equals(clean, ignoreCase = true) }) current else current + clean
        vault.saveManualInboxes(updated)
        _uiState.update {
            it.copy(
                manualInboxes = updated,
                selectedInbox = clean,
                errorBanner = null,
                statusBanner = "受信箱を手動追加しました: $clean"
            )
        }
        val creds = _uiState.value.credentials
        if (creds.adminBearerToken.isNotBlank()) {
            viewModelScope.launch {
                networkClient.registerManualInbox(creds.devEndpoint, creds.adminBearerToken, clean)
                refreshMailbox(clean)
            }
        }
    }

    fun removeManualInbox(address: String) {
        val current = _uiState.value.manualInboxes
        if (current.size <= 1) {
            _uiState.update { it.copy(errorBanner = "最低 1 つの受信箱が必要です") }
            return
        }
        val updated = current.filterNot { it.equals(address, ignoreCase = true) }
        vault.saveManualInboxes(updated)
        val nextSelected = if (_uiState.value.selectedInbox.equals(address, ignoreCase = true)) {
            updated.first()
        } else {
            _uiState.value.selectedInbox
        }
        _uiState.update {
            it.copy(
                manualInboxes = updated,
                selectedInbox = nextSelected,
                statusBanner = "受信箱タブから削除しました: $address"
            )
        }
    }

    fun saveCredentials(creds: AdminCredentials) {
        val normalized = creds.copy(
            gc2223Endpoint = creds.gc2223Endpoint.trim().ifBlank { AdminDefaults.DEFAULT_GC2223_ENDPOINT },
            devEndpoint = creds.devEndpoint.trim().ifBlank { AdminDefaults.DEFAULT_DEV_ENDPOINT },
            cloudflareAccountId = creds.cloudflareAccountId.trim().ifBlank { AdminDefaults.DEFAULT_CLOUDFLARE_ACCOUNT_ID }
        )
        vault.saveCredentials(normalized)
        _uiState.update {
            it.copy(
                credentials = normalized,
                errorBanner = null,
                statusBanner = "Keystore 暗号化 Vault に運用設定を保存しました"
            )
        }
    }

    fun refreshActiveTabData() {
        val token = _uiState.value.credentials.adminBearerToken
        if (token.isBlank()) return
        when (_uiState.value.activeTab) {
            AdminTab.MAIL -> refreshMailbox(_uiState.value.selectedInbox)
            AdminTab.SITE_BUILDER -> refreshSiteTree()
            AdminTab.OPS_CONSOLE -> refreshOverview()
            AdminTab.SETTINGS -> Unit
        }
    }

    fun refreshMailbox(targetMailbox: String = _uiState.value.selectedInbox) {
        val creds = _uiState.value.credentials
        if (creds.adminBearerToken.isBlank()) {
            _uiState.update { it.copy(errorBanner = "運用設定タブで Worker ADMIN_API_KEY を設定してください") }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(isBusy = true, errorBanner = null) }
            val inboxesRes = networkClient.fetchInboxes(creds.devEndpoint, creds.adminBearerToken)
            val messagesRes = networkClient.fetchMailboxMessages(creds.devEndpoint, creds.adminBearerToken, targetMailbox)
            messagesRes.onSuccess { msgs ->
                _uiState.update {
                    it.copy(
                        isBusy = false,
                        inboxSummaries = inboxesRes.getOrDefault(it.inboxSummaries),
                        messages = msgs,
                        statusBanner = "$targetMailbox を同期しました (${msgs.size}件)"
                    )
                }
            }.onFailure { err ->
                _uiState.update {
                    it.copy(
                        isBusy = false,
                        errorBanner = err.localizedMessage ?: "メール同期エラー"
                    )
                }
            }
        }
    }

    fun sendManualMail(from: String, to: String, subject: String, body: String, replyToId: String = "") {
        val creds = _uiState.value.credentials
        viewModelScope.launch {
            _uiState.update { it.copy(isBusy = true, errorBanner = null) }
            networkClient.sendManualMail(creds.devEndpoint, creds.adminBearerToken, from, to, subject, body, replyToId)
                .onSuccess { transport ->
                    _uiState.update {
                        it.copy(
                            isBusy = false,
                            statusBanner = "手動メールを送信しました ($transport)"
                        )
                    }
                    refreshMailbox(from)
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(
                            isBusy = false,
                            errorBanner = err.localizedMessage ?: "メール送信に失敗しました"
                        )
                    }
                }
        }
    }

    fun refreshOverview() {
        val creds = _uiState.value.credentials
        if (creds.adminBearerToken.isBlank()) {
            _uiState.update { it.copy(errorBanner = "運用設定タブで Worker ADMIN_API_KEY を設定してください") }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(isBusy = true, errorBanner = null) }
            networkClient.fetchOverview(creds.devEndpoint, creds.adminBearerToken)
                .onSuccess { overview ->
                    _uiState.update {
                        it.copy(
                            isBusy = false,
                            overview = overview,
                            inboxSummaries = overview.mailboxes,
                            statusBanner = "運用コンソールを最新化しました (${overview.edgeHost})"
                        )
                    }
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(
                            isBusy = false,
                            errorBanner = err.localizedMessage ?: "運用コンソール取得失敗"
                        )
                    }
                }
        }
    }

    fun checkCloudflareTunnelsLive() {
        val creds = _uiState.value.credentials
        if (creds.cloudflareApiToken.isBlank()) {
            _uiState.update { it.copy(errorBanner = "運用設定タブで Cloudflare API Token を入力してください") }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(isBusy = true, errorBanner = null) }
            networkClient.fetchCloudflareTunnelsLive(creds.cloudflareAccountId, creds.cloudflareApiToken)
                .onSuccess { liveTunnels ->
                    _uiState.update {
                        it.copy(
                            isBusy = false,
                            overview = it.overview.copy(tunnels = liveTunnels),
                            statusBanner = "Cloudflare Tunnel 状態を取得しました (${liveTunnels.size}件)"
                        )
                    }
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(
                            isBusy = false,
                            errorBanner = err.localizedMessage ?: "Cloudflare API 取得エラー"
                        )
                    }
                }
        }
    }

    fun decideRegistration(candidateAccount: String, action: String) {
        val creds = _uiState.value.credentials
        viewModelScope.launch {
            _uiState.update { it.copy(isBusy = true, errorBanner = null) }
            networkClient.decideRegistration(creds.devEndpoint, creds.adminBearerToken, candidateAccount, action)
                .onSuccess { updatedRec ->
                    _uiState.update { state ->
                        val nextRegs = state.overview.registrations.map {
                            if (it.candidateAccount.equals(updatedRec.candidateAccount, ignoreCase = true)) updatedRec else it
                        }
                        state.copy(
                            isBusy = false,
                            overview = state.overview.copy(registrations = nextRegs),
                            statusBanner = "${updatedRec.candidateAccount} を ${updatedRec.status} に更新しました"
                        )
                    }
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(
                            isBusy = false,
                            errorBanner = err.localizedMessage ?: "承認状態更新エラー"
                        )
                    }
                }
        }
    }

    fun upsertWhitelistEntry(
        email: String,
        linkedAccountsCsv: String,
        role: String,
        enabled: Boolean = true,
        note: String = ""
    ) {
        val creds = _uiState.value.credentials
        val cleanEmail = email.trim().lowercase()
        if (cleanEmail.isBlank() || !cleanEmail.contains("@")) {
            _uiState.update { it.copy(errorBanner = "有効なメールアドレスを入力してください") }
            return
        }
        val linkedList = linkedAccountsCsv.split(",")
            .map { it.trim().lowercase() }
            .filter { it.isNotEmpty() && it.endsWith("@gc2223.com") }
        val entry = WhitelistEntry(
            email = cleanEmail,
            role = if (role.equals("admin", ignoreCase = true)) "admin" else "dev",
            enabled = enabled,
            linkedAccounts = linkedList,
            note = note.trim()
        )
        viewModelScope.launch {
            _uiState.update { it.copy(isBusy = true, errorBanner = null) }
            networkClient.upsertWhitelistEntry(creds.devEndpoint, creds.adminBearerToken, entry)
                .onSuccess { updatedList ->
                    _uiState.update { state ->
                        state.copy(
                            isBusy = false,
                            overview = state.overview.copy(whitelist = updatedList),
                            statusBanner = "$cleanEmail をホワイトリストに保存しました"
                        )
                    }
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(
                            isBusy = false,
                            errorBanner = err.localizedMessage ?: "ホワイトリスト保存エラー"
                        )
                    }
                }
        }
    }

    fun toggleWhitelistEntry(entry: WhitelistEntry) {
        val creds = _uiState.value.credentials
        val next = entry.copy(enabled = !entry.enabled)
        viewModelScope.launch {
            _uiState.update { it.copy(isBusy = true, errorBanner = null) }
            networkClient.upsertWhitelistEntry(creds.devEndpoint, creds.adminBearerToken, next)
                .onSuccess { updatedList ->
                    _uiState.update { state ->
                        state.copy(
                            isBusy = false,
                            overview = state.overview.copy(whitelist = updatedList),
                            statusBanner = "${entry.email} を ${if (next.enabled) "有効" else "停止"} に更新しました"
                        )
                    }
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(
                            isBusy = false,
                            errorBanner = err.localizedMessage ?: "ホワイトリスト更新エラー"
                        )
                    }
                }
        }
    }

    fun deleteWhitelistEntry(email: String) {
        val creds = _uiState.value.credentials
        viewModelScope.launch {
            _uiState.update { it.copy(isBusy = true, errorBanner = null) }
            networkClient.deleteWhitelistEntry(creds.devEndpoint, creds.adminBearerToken, email)
                .onSuccess { updatedList ->
                    _uiState.update { state ->
                        state.copy(
                            isBusy = false,
                            overview = state.overview.copy(whitelist = updatedList),
                            statusBanner = "$email をホワイトリストから削除しました"
                        )
                    }
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(
                            isBusy = false,
                            errorBanner = err.localizedMessage ?: "ホワイトリスト削除エラー"
                        )
                    }
                }
        }
    }

    fun refreshSiteTree() {
        val creds = _uiState.value.credentials
        if (creds.adminBearerToken.isBlank()) {
            _uiState.update {
                it.copy(statusBanner = "オフライン下書きモード（共有同期するには運用設定で Bearer Token を設定）")
            }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(isBusy = true, errorBanner = null) }
            networkClient.fetchSiteTree(creds.devEndpoint, creds.adminBearerToken)
                .onSuccess { res ->
                    vault.saveSitePages(res.pages)
                    val mergedGlobals = if (res.globalsList.isNotEmpty()) {
                        vault.saveSiteGlobals(res.globalsList)
                        res.globalsList
                    } else {
                        _uiState.value.siteGlobalsList
                    }
                    _uiState.update { state ->
                        val hosts = buildSiteHostsFromPages(res.pages, state.siteHosts + res.hosts)
                        state.copy(
                            isBusy = false,
                            siteHosts = hosts,
                            siteFolders = res.folders,
                            sitePages = res.pages,
                            siteGlobalsList = mergedGlobals,
                            statusBanner = "ファイルツリーと共通要素を同期しました (${res.pages.size}ページ)"
                        )
                    }
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(
                            isBusy = false,
                            errorBanner = err.localizedMessage ?: "ページツリー同期エラー"
                        )
                    }
                }
        }
    }

    fun selectSiteHost(host: String) {
        val norm = normalizeSiteHost(host)
        _uiState.update { state ->
            val hosts = if (state.siteHosts.contains(norm)) state.siteHosts else buildSiteHostsFromPages(state.sitePages, state.siteHosts + norm)
            state.copy(
                siteHosts = hosts,
                selectedSiteHost = norm,
                currentSiteDirectory = "/",
                editingSitePage = null,
                editingSiteGlobals = null,
                errorBanner = null
            )
        }
    }

    fun addCustomSiteHost(rawHost: String) {
        val norm = normalizeSiteHostOrNull(rawHost)
        if (norm == null) {
            _uiState.update { it.copy(errorBanner = "サブドメインは英数字・ハイフン (例: shop または shop.gc2223.com) で入力してください") }
            return
        }
        _uiState.update { state ->
            val hosts = buildSiteHostsFromPages(state.sitePages, state.siteHosts + norm)
            state.copy(
                siteHosts = hosts,
                selectedSiteHost = norm,
                currentSiteDirectory = "/",
                errorBanner = null,
                statusBanner = "サブドメインを追加しました: $norm/"
            )
        }
    }

    fun navigateToSiteDirectory(directory: String) {
        val clean = directory.trim().replace("\\", "/").let {
            if (it.isEmpty() || it == "/") "/" else "/${it.trim('/')}"
        }
        _uiState.update {
            it.copy(
                currentSiteDirectory = clean,
                selectedDirectoryFilter = if (clean == "/") "" else clean,
                errorBanner = null
            )
        }
    }

    fun navigateUpSiteDirectory() {
        val current = _uiState.value.currentSiteDirectory.trim('/')
        if (current.isEmpty()) return
        val idx = current.lastIndexOf('/')
        val parent = if (idx < 0) "/" else "/${current.substring(0, idx)}"
        navigateToSiteDirectory(parent)
    }

    fun selectSiteDirectory(directory: String) {
        navigateToSiteDirectory(directory)
    }

    fun openSitePageForEdit(page: SitePage) {
        _uiState.update {
            it.copy(
                selectedSiteHost = normalizeSiteHost(page.host),
                currentSiteDirectory = page.directory.ifBlank { "/" },
                editingSitePage = page,
                editingSiteGlobals = null,
                errorBanner = null
            )
        }
    }

    fun closeSitePageEditor() {
        _uiState.update { it.copy(editingSitePage = null, errorBanner = null) }
    }

    fun createNewSitePage(
        rawHost: String,
        rawDirectory: String,
        rawSlug: String,
        rawTitle: String,
        editorMode: SiteEditorMode = SiteEditorMode.TEXT
    ) {
        val host = normalizeSiteHost(rawHost)
        val (directory, fullPath) = normalizeDirectoryAndSlug(rawDirectory, rawSlug)
        val slug = fullPath.substringAfterLast('/')
        if (slug.isBlank()) {
            _uiState.update { it.copy(errorBanner = "ファイル名 (半角英数・ハイフン) を入力してください") }
            return
        }
        val title = rawTitle.trim().ifBlank { slug }
        val existing = _uiState.value.sitePages.firstOrNull {
            normalizeSiteHost(it.host) == host && it.path == fullPath
        }
        if (existing != null) {
            _uiState.update {
                it.copy(
                    selectedSiteHost = host,
                    currentSiteDirectory = directory,
                    editingSitePage = existing,
                    editingSiteGlobals = null,
                    statusBanner = "既存ファイルを開きました: $host$fullPath"
                )
            }
            return
        }
        val starterText = buildString {
            appendLine("<section>")
            appendLine("  <h1>$title</h1>")
            appendLine("  <p>ここに本文やHTMLを直接記述できます。右の「埋込スクリプト」タブからタグのコピペも可能です。</p>")
            appendLine("</section>")
        }.trimEnd()
        val draft = SitePage(
            host = host,
            path = fullPath,
            directory = directory,
            slug = slug,
            title = title,
            theme = SiteThemePreset.CLEAN_LIGHT,
            published = false,
            editorMode = editorMode,
            rawSource = starterText,
            headScript = "",
            embedHtml = "",
            updatedBy = "admin-apk",
            blocks = if (editorMode == SiteEditorMode.BLOCKS) {
                listOf(
                    SiteBlock(
                        id = "blk-${UUID.randomUUID().toString().take(6)}",
                        type = SiteBlockType.HERO,
                        heading = title,
                        body = "ここにサービスや案内文を入力してください。右上の「保存・共有」で AI エージェントとも即時に共有されます。",
                        primaryLabel = "お見積りを相談する",
                        primaryHref = "/contact/quote"
                    )
                )
            } else emptyList()
        )
        _uiState.update { state ->
            val hosts = buildSiteHostsFromPages(state.sitePages, state.siteHosts + host)
            state.copy(
                siteHosts = hosts,
                selectedSiteHost = host,
                currentSiteDirectory = directory,
                editingSitePage = draft,
                editingSiteGlobals = null,
                errorBanner = null,
                statusBanner = "新規ファイルを作成中: $host$fullPath"
            )
        }
    }

    fun updateEditingSitePageMeta(title: String, theme: SiteThemePreset, published: Boolean) {
        _uiState.update { state ->
            val current = state.editingSitePage ?: return@update state
            state.copy(
                editingSitePage = current.copy(
                    title = title,
                    theme = theme,
                    published = published
                )
            )
        }
    }

    fun updateEditingSitePageSource(
        rawSource: String? = null,
        headScript: String? = null,
        embedHtml: String? = null,
        editorMode: SiteEditorMode? = null
    ) {
        _uiState.update { state ->
            val current = state.editingSitePage ?: return@update state
            state.copy(
                editingSitePage = current.copy(
                    rawSource = rawSource ?: current.rawSource,
                    headScript = headScript ?: current.headScript,
                    embedHtml = embedHtml ?: current.embedHtml,
                    editorMode = editorMode ?: current.editorMode
                )
            )
        }
    }

    fun addBlockToEditingPage(type: SiteBlockType) {
        _uiState.update { state ->
            val current = state.editingSitePage ?: return@update state
            val newBlock = when (type) {
                SiteBlockType.HERO -> SiteBlock(
                    id = "blk-${UUID.randomUUID().toString().take(6)}",
                    type = type,
                    heading = "キャッチコピー",
                    body = "サービスの要点をわかりやすく伝えます。",
                    primaryLabel = "詳しく相談する",
                    primaryHref = "/contact/quote"
                )
                SiteBlockType.TEXT -> SiteBlock(
                    id = "blk-${UUID.randomUUID().toString().take(6)}",
                    type = type,
                    heading = "見出しテキスト",
                    body = "説明文を入力してください。"
                )
                SiteBlockType.FEATURES -> SiteBlock(
                    id = "blk-${UUID.randomUUID().toString().take(6)}",
                    type = type,
                    heading = "ポイント一覧",
                    items = listOf(
                        "スピード対応|最短即日で現地確認",
                        "有資格者施工|安全基準に沿って確実施工"
                    )
                )
                SiteBlockType.CTA -> SiteBlock(
                    id = "blk-${UUID.randomUUID().toString().take(6)}",
                    type = type,
                    heading = "まずはお気軽にご相談ください",
                    body = "現地調査・お見積りは無料です。",
                    primaryLabel = "見積フォームへ",
                    primaryHref = "/contact/quote"
                )
                SiteBlockType.CONTACT_FORM -> SiteBlock(
                    id = "blk-${UUID.randomUUID().toString().take(6)}",
                    type = type,
                    heading = "お見積り・お問い合わせ",
                    body = "内容確認のうえ担当者よりご連絡いたします。",
                    primaryLabel = "送信する",
                    primaryHref = "/api/quote"
                )
            }
            state.copy(editingSitePage = current.copy(blocks = current.blocks + newBlock))
        }
    }

    fun moveBlockInEditingPage(blockId: String, delta: Int) {
        _uiState.update { state ->
            val current = state.editingSitePage ?: return@update state
            val list = current.blocks.toMutableList()
            val idx = list.indexOfFirst { it.id == blockId }
            val target = idx + delta
            if (idx < 0 || target !in list.indices) return@update state
            val item = list.removeAt(idx)
            list.add(target, item)
            state.copy(editingSitePage = current.copy(blocks = list))
        }
    }

    fun updateBlockInEditingPage(updated: SiteBlock) {
        _uiState.update { state ->
            val current = state.editingSitePage ?: return@update state
            val nextBlocks = current.blocks.map { if (it.id == updated.id) updated else it }
            state.copy(editingSitePage = current.copy(blocks = nextBlocks))
        }
    }

    fun removeBlockFromEditingPage(blockId: String) {
        _uiState.update { state ->
            val current = state.editingSitePage ?: return@update state
            state.copy(editingSitePage = current.copy(blocks = current.blocks.filterNot { it.id == blockId }))
        }
    }

    fun saveEditingSitePage() {
        val draft = _uiState.value.editingSitePage ?: return
        if (draft.title.isBlank()) {
            _uiState.update { it.copy(errorBanner = "ページタイトルを入力してください") }
            return
        }
        val normHost = normalizeSiteHost(draft.host)
        val localUpdated = draft.copy(host = normHost, updatedBy = "admin-apk")
        val mergedLocal = (_uiState.value.sitePages.filterNot {
            normalizeSiteHost(it.host) == normHost && it.path == localUpdated.path
        } + localUpdated).sortedBy { "${it.host}${it.path}" }
        vault.saveSitePages(mergedLocal)
        _uiState.update { state ->
            state.copy(
                sitePages = mergedLocal,
                siteHosts = buildSiteHostsFromPages(mergedLocal, state.siteHosts),
                siteFolders = buildSiteFoldersFromPages(mergedLocal),
                editingSitePage = localUpdated,
                errorBanner = null
            )
        }

        val creds = _uiState.value.credentials
        if (creds.adminBearerToken.isBlank()) {
            _uiState.update {
                it.copy(statusBanner = "端末 Vault に保存しました ($normHost${localUpdated.path})。Edge 共有には運用設定で Bearer Token を入力してください")
            }
            return
        }

        viewModelScope.launch {
            _uiState.update { it.copy(isBusy = true, errorBanner = null) }
            networkClient.upsertSitePage(creds.devEndpoint, creds.adminBearerToken, localUpdated)
                .onSuccess { (saved, allPages) ->
                    vault.saveSitePages(allPages)
                    _uiState.update { state ->
                        state.copy(
                            isBusy = false,
                            sitePages = allPages,
                            siteHosts = buildSiteHostsFromPages(allPages, state.siteHosts),
                            siteFolders = buildSiteFoldersFromPages(allPages),
                            editingSitePage = saved,
                            statusBanner = "Edge へ保存し AI エージェントと共有しました (${saved.host}${saved.path})"
                        )
                    }
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(
                            isBusy = false,
                            errorBanner = err.localizedMessage ?: "Edge ページ保存に失敗しました（端末には保存済み）"
                        )
                    }
                }
        }
    }

    fun deleteSitePage(host: String, path: String) {
        val normHost = normalizeSiteHost(host)
        val remainingLocal = _uiState.value.sitePages.filterNot {
            normalizeSiteHost(it.host) == normHost && it.path == path
        }
        vault.saveSitePages(remainingLocal)
        _uiState.update { state ->
            state.copy(
                sitePages = remainingLocal,
                siteFolders = buildSiteFoldersFromPages(remainingLocal),
                editingSitePage = if (state.editingSitePage?.let {
                        normalizeSiteHost(it.host) == normHost && it.path == path
                    } == true) null else state.editingSitePage,
                statusBanner = "ページを削除しました: $normHost$path"
            )
        }

        val creds = _uiState.value.credentials
        if (creds.adminBearerToken.isNotBlank()) {
            viewModelScope.launch {
                networkClient.deleteSitePage(creds.devEndpoint, creds.adminBearerToken, path, normHost)
                    .onSuccess { allPages ->
                        vault.saveSitePages(allPages)
                        _uiState.update { state ->
                            state.copy(
                                sitePages = allPages,
                                siteHosts = buildSiteHostsFromPages(allPages, state.siteHosts),
                                siteFolders = buildSiteFoldersFromPages(allPages)
                            )
                        }
                    }
            }
        }
    }

    fun openSiteGlobalsEditor(scope: String = "*") {
        val normScope = normalizeSiteScope(scope)
        val existing = _uiState.value.siteGlobalsList.firstOrNull { normalizeSiteScope(it.scope) == normScope }
            ?: SiteGlobals(scope = normScope)
        _uiState.update {
            it.copy(
                editingSitePage = null,
                editingSiteGlobals = existing,
                errorBanner = null
            )
        }
    }

    fun closeSiteGlobalsEditor() {
        _uiState.update { it.copy(editingSiteGlobals = null, errorBanner = null) }
    }

    fun selectSiteGlobalsScope(scope: String) {
        val normScope = normalizeSiteScope(scope)
        val existing = _uiState.value.siteGlobalsList.firstOrNull { normalizeSiteScope(it.scope) == normScope }
            ?: SiteGlobals(scope = normScope)
        _uiState.update { it.copy(editingSiteGlobals = existing, errorBanner = null) }
    }

    fun updateEditingSiteGlobals(updated: SiteGlobals) {
        _uiState.update { it.copy(editingSiteGlobals = updated) }
    }

    fun saveEditingSiteGlobals() {
        val draft = _uiState.value.editingSiteGlobals ?: return
        val scope = normalizeSiteScope(draft.scope)
        val localUpdated = draft.copy(scope = scope, updatedBy = "admin-apk")
        val mergedLocal = (_uiState.value.siteGlobalsList.filterNot {
            normalizeSiteScope(it.scope) == scope
        } + localUpdated).sortedBy { it.scope }
        vault.saveSiteGlobals(mergedLocal)
        _uiState.update {
            it.copy(
                siteGlobalsList = mergedLocal,
                editingSiteGlobals = localUpdated,
                errorBanner = null
            )
        }

        val creds = _uiState.value.credentials
        if (creds.adminBearerToken.isBlank()) {
            _uiState.update {
                it.copy(statusBanner = "全ページ共通要素を端末 Vault に保存しました ($scope)")
            }
            return
        }

        viewModelScope.launch {
            _uiState.update { it.copy(isBusy = true, errorBanner = null) }
            networkClient.upsertSiteGlobals(creds.devEndpoint, creds.adminBearerToken, localUpdated)
                .onSuccess { (saved, allGlobals) ->
                    vault.saveSiteGlobals(allGlobals)
                    _uiState.update {
                        it.copy(
                            isBusy = false,
                            siteGlobalsList = allGlobals,
                            editingSiteGlobals = saved,
                            statusBanner = "全ページ共通要素を Edge へ反映し AI エージェントと共有しました (${saved.scope})"
                        )
                    }
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(
                            isBusy = false,
                            errorBanner = err.localizedMessage ?: "共通要素の Edge 保存に失敗しました（端末には保存済み）"
                        )
                    }
                }
        }
    }

    fun showBannerMessage(msg: String) {
        _uiState.update { it.copy(statusBanner = msg) }
    }
}
