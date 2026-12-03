package com.example.admin

import android.os.Bundle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.compose.runtime.getValue
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.example.admin.data.AdminNetworkClient
import com.example.admin.data.AdminSecurityVault
import com.example.admin.ui.AdminHubScreen
import com.example.admin.ui.AdminLockScreen
import com.example.admin.ui.AdminViewModel
import com.example.admin.ui.theme.Gc2223AdminTheme

class AdminMainActivity : FragmentActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()

        val vault = AdminSecurityVault(applicationContext)
        val networkClient = AdminNetworkClient()

        setContent {
            val adminViewModel: AdminViewModel = viewModel(
                factory = object : ViewModelProvider.Factory {
                    @Suppress("UNCHECKED_CAST")
                    override fun <T : ViewModel> create(modelClass: Class<T>): T {
                        return AdminViewModel(vault, networkClient) as T
                    }
                }
            )
            val uiState by adminViewModel.uiState.collectAsStateWithLifecycle()

            Gc2223AdminTheme {
                if (uiState.isLocked) {
                    AdminLockScreen(
                        hasPasscodeConfigured = uiState.hasPasscodeConfigured,
                        errorBanner = uiState.errorBanner,
                        biometricAvailable = canUseBiometricOrDeviceCredential(),
                        onSetupPasscode = { p, c -> adminViewModel.setupPasscodeAndUnlock(p, c) },
                        onUnlockPasscode = { p -> adminViewModel.unlockWithPasscode(p) },
                        onRequestBiometricUnlock = {
                            launchBiometricPrompt(
                                onSuccess = { adminViewModel.unlockViaBiometric() },
                                onError = { msg -> adminViewModel.showBannerMessage(msg) }
                            )
                        }
                    )
                } else {
                    AdminHubScreen(
                        state = uiState,
                        onSelectTab = adminViewModel::selectTab,
                        onLock = adminViewModel::lockConsole,
                        onSelectInbox = adminViewModel::selectManualInbox,
                        onAddManualInbox = adminViewModel::addManualInbox,
                        onRemoveManualInbox = adminViewModel::removeManualInbox,
                        onRefreshMailbox = { adminViewModel.refreshMailbox() },
                        onSendManualMail = { from, to, subject, body, replyToId ->
                            adminViewModel.sendManualMail(from, to, subject, body, replyToId)
                        },
                        onRefreshOverview = adminViewModel::refreshOverview,
                        onCheckCloudflareTunnelsLive = adminViewModel::checkCloudflareTunnelsLive,
                        onDecideRegistration = adminViewModel::decideRegistration,
                        onUpsertWhitelistEntry = adminViewModel::upsertWhitelistEntry,
                        onToggleWhitelistEntry = adminViewModel::toggleWhitelistEntry,
                        onDeleteWhitelistEntry = adminViewModel::deleteWhitelistEntry,
                        onSaveCredentials = adminViewModel::saveCredentials,
                        onResetPasscodeLock = adminViewModel::resetPasscodeLock,
                        onSelectSiteHost = adminViewModel::selectSiteHost,
                        onAddCustomSiteHost = adminViewModel::addCustomSiteHost,
                        onNavigateSiteDirectory = adminViewModel::navigateToSiteDirectory,
                        onNavigateUpSiteDirectory = adminViewModel::navigateUpSiteDirectory,
                        onRefreshSiteTree = adminViewModel::refreshSiteTree,
                        onCreateSitePage = adminViewModel::createNewSitePage,
                        onOpenSitePageForEdit = adminViewModel::openSitePageForEdit,
                        onCloseSitePageEditor = adminViewModel::closeSitePageEditor,
                        onUpdateSitePageMeta = adminViewModel::updateEditingSitePageMeta,
                        onUpdateSitePageSource = adminViewModel::updateEditingSitePageSource,
                        onAddSiteBlock = adminViewModel::addBlockToEditingPage,
                        onMoveSiteBlock = adminViewModel::moveBlockInEditingPage,
                        onUpdateSiteBlock = adminViewModel::updateBlockInEditingPage,
                        onRemoveSiteBlock = adminViewModel::removeBlockFromEditingPage,
                        onSaveEditingSitePage = adminViewModel::saveEditingSitePage,
                        onDeleteSitePage = adminViewModel::deleteSitePage,
                        onOpenSiteGlobalsEditor = adminViewModel::openSiteGlobalsEditor,
                        onCloseSiteGlobalsEditor = adminViewModel::closeSiteGlobalsEditor,
                        onSelectSiteGlobalsScope = adminViewModel::selectSiteGlobalsScope,
                        onUpdateSiteGlobals = adminViewModel::updateEditingSiteGlobals,
                        onSaveSiteGlobals = adminViewModel::saveEditingSiteGlobals,
                        onShowMessage = adminViewModel::showBannerMessage
                    )
                }
            }
        }
    }

    private fun canUseBiometricOrDeviceCredential(): Boolean {
        val manager = BiometricManager.from(this)
        val authenticators =
            BiometricManager.Authenticators.BIOMETRIC_STRONG or BiometricManager.Authenticators.DEVICE_CREDENTIAL
        return manager.canAuthenticate(authenticators) == BiometricManager.BIOMETRIC_SUCCESS
    }

    private fun launchBiometricPrompt(
        onSuccess: () -> Unit,
        onError: (String) -> Unit
    ) {
        val executor = ContextCompat.getMainExecutor(this)
        val prompt = BiometricPrompt(
            this,
            executor,
            object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    onSuccess()
                }

                override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                    onError(errString.toString())
                }
            }
        )
        val info = BiometricPrompt.PromptInfo.Builder()
            .setTitle(getString(R.string.admin_biometric_title))
            .setSubtitle(getString(R.string.admin_biometric_subtitle))
            .setAllowedAuthenticators(
                BiometricManager.Authenticators.BIOMETRIC_STRONG or BiometricManager.Authenticators.DEVICE_CREDENTIAL
            )
            .build()
        prompt.authenticate(info)
    }
}
