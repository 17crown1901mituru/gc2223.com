package com.example.admin.model

enum class AdminTab(val label: String) {
    MAIL("自ドメインメール"),
    OPS_CONSOLE("運用コンソール"),
    SETTINGS("運用設定")
}

object AdminDefaults {
    const val DEFAULT_GC2223_ENDPOINT = "https://gc2223.com"
    const val DEFAULT_DEV_ENDPOINT = "https://dev.gc2223.com"
    const val DEFAULT_CLOUDFLARE_ACCOUNT_ID = "3e877e6b21aadb5d208212e13e63b7bb"
    val DEFAULT_MANUAL_INBOXES = listOf(
        "MITSURU-DENKI@gc2223.com",
        "dev@gc2223.com"
    )
    // Public tunnel identifiers & host hints ONLY (never embed TunnelSecret anywhere)
    val KNOWN_PUBLIC_TUNNELS = listOf(
        TunnelInfo(
            tunnelId = "afef7905-9fc5-4836-9e95-f7075a228180",
            label = "Termux WebSocket Tunnel",
            hostnameHint = "termux.gc2223.com -> ws://127.0.0.1:8787/ws",
            status = "CONFIGURED"
        ),
        TunnelInfo(
            tunnelId = "bd8292e4-fc3a-4167-a9aa-c17e73eee717",
            label = "Developer Edge Tunnel",
            hostnameHint = "edge-dev.gc2223.com -> http://127.0.0.1:8080",
            status = "CONFIGURED"
        ),
        TunnelInfo(
            tunnelId = "ce554cfb-58ca-4c2d-9241-76f858c9a0fc",
            label = "Ops & Local LLM Tunnel",
            hostnameHint = "llm.gc2223.com -> http://127.0.0.1:11434",
            status = "CONFIGURED"
        )
    )
}

data class AdminCredentials(
    val gc2223Endpoint: String = AdminDefaults.DEFAULT_GC2223_ENDPOINT,
    val devEndpoint: String = AdminDefaults.DEFAULT_DEV_ENDPOINT,
    val adminBearerToken: String = "",
    val cloudflareAccountId: String = AdminDefaults.DEFAULT_CLOUDFLARE_ACCOUNT_ID,
    val cloudflareApiToken: String = "",
    val githubPat: String = "",
    val githubRepo: String = ""
)

data class AdminMailboxSummary(
    val address: String,
    val count: Int = 0,
    val unreadCount: Int = 0
)

data class AdminMailboxMessage(
    val id: String,
    val mailbox: String,
    val from: String,
    val fromName: String = "",
    val to: String,
    val subject: String,
    val body: String,
    val receivedAt: String,
    val direction: String,
    val replied: Boolean = false
)

data class TunnelInfo(
    val tunnelId: String,
    val label: String,
    val hostnameHint: String,
    val status: String = "UNKNOWN",
    val activeConnections: Int = 0,
    val remoteName: String = ""
)

data class RegistrationRecord(
    val id: String,
    val email: String,
    val candidateAccount: String,
    val provider: String,
    val status: String,
    val createdAt: String,
    val updatedAt: String = ""
)

data class AdminOverview(
    val edgeOk: Boolean = false,
    val edgeMode: String = "",
    val edgeHost: String = "",
    val zeroPii: Boolean = true,
    val adminConfigured: Boolean = false,
    val cloudflareTokenConfigured: Boolean = false,
    val sendEmailBound: Boolean = false,
    val mailKvBound: Boolean = false,
    val mailboxes: List<AdminMailboxSummary> = emptyList(),
    val registrations: List<RegistrationRecord> = emptyList(),
    val tunnels: List<TunnelInfo> = AdminDefaults.KNOWN_PUBLIC_TUNNELS
)

data class AdminUiState(
    val isLocked: Boolean = true,
    val hasPasscodeConfigured: Boolean = false,
    val activeTab: AdminTab = AdminTab.MAIL,
    val credentials: AdminCredentials = AdminCredentials(),
    val manualInboxes: List<String> = AdminDefaults.DEFAULT_MANUAL_INBOXES,
    val selectedInbox: String = AdminDefaults.DEFAULT_MANUAL_INBOXES.first(),
    val inboxSummaries: List<AdminMailboxSummary> = emptyList(),
    val messages: List<AdminMailboxMessage> = emptyList(),
    val overview: AdminOverview = AdminOverview(),
    val isBusy: Boolean = false,
    val statusBanner: String? = null,
    val errorBanner: String? = null
)
