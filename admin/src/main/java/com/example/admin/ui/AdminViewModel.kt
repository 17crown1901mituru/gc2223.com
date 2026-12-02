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
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

class AdminViewModel(
    private val vault: AdminSecurityVault,
    private val networkClient: AdminNetworkClient = AdminNetworkClient()
) : ViewModel() {

    private val _uiState = MutableStateFlow(
        run {
            val manualInboxes = vault.loadManualInboxes()
            val creds = vault.loadCredentials()
            AdminUiState(
                isLocked = true,
                hasPasscodeConfigured = vault.hasPasscodeConfigured(),
                credentials = creds,
                manualInboxes = manualInboxes,
                selectedInbox = manualInboxes.firstOrNull() ?: AdminDefaults.DEFAULT_MANUAL_INBOXES.first(),
                overview = AdminOverview(tunnels = AdminDefaults.KNOWN_PUBLIC_TUNNELS)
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
        if (tab == AdminTab.OPS_CONSOLE && _uiState.value.credentials.adminBearerToken.isNotBlank()) {
            refreshOverview()
        } else if (tab == AdminTab.MAIL && _uiState.value.credentials.adminBearerToken.isNotBlank()) {
            refreshMailbox(_uiState.value.selectedInbox)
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

    fun showBannerMessage(msg: String) {
        _uiState.update { it.copy(statusBanner = msg) }
    }
}
