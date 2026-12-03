package com.example.admin.model

enum class AdminTab(val label: String) {
    MAIL("自ドメインメール"),
    SITE_BUILDER("ページ作成"),
    OPS_CONSOLE("運用コンソール"),
    SETTINGS("運用設定")
}

enum class SiteThemePreset(val id: String, val label: String) {
    CLEAN_LIGHT("clean-light", "ライト"),
    DARK_TECH("dark-tech", "ダーク"),
    WARM_CRAFT("warm-craft", "ウォーム");

    companion object {
        fun fromId(raw: String): SiteThemePreset {
            return entries.firstOrNull { it.id.equals(raw.trim(), ignoreCase = true) } ?: CLEAN_LIGHT
        }
    }
}

enum class SiteEditorMode(val id: String, val label: String) {
    TEXT("text", "テキスト/HTML"),
    BLOCKS("blocks", "ブロックGUI");

    companion object {
        fun fromId(raw: String): SiteEditorMode {
            return entries.firstOrNull { it.id.equals(raw.trim(), ignoreCase = true) } ?: TEXT
        }
    }
}

enum class SiteBlockType(val id: String, val label: String) {
    HERO("HERO", "ヒーロー"),
    TEXT("TEXT", "テキスト"),
    FEATURES("FEATURES", "特徴リスト"),
    CTA("CTA", "CTAボタン"),
    CONTACT_FORM("CONTACT_FORM", "見積フォーム");

    companion object {
        fun fromId(raw: String): SiteBlockType {
            return entries.firstOrNull { it.id.equals(raw.trim(), ignoreCase = true) } ?: TEXT
        }
    }
}

data class SiteBlock(
    val id: String,
    val type: SiteBlockType,
    val heading: String = "",
    val body: String = "",
    val primaryLabel: String = "",
    val primaryHref: String = "",
    val items: List<String> = emptyList()
)

data class SitePage(
    val host: String = "gc2223.com",
    val path: String,
    val directory: String,
    val slug: String,
    val title: String,
    val theme: SiteThemePreset = SiteThemePreset.CLEAN_LIGHT,
    val published: Boolean = false,
    val editorMode: SiteEditorMode = SiteEditorMode.TEXT,
    val rawSource: String = "",
    val headScript: String = "",
    val embedHtml: String = "",
    val updatedBy: String = "admin-apk",
    val updatedAt: String = "",
    val blocks: List<SiteBlock> = emptyList()
)

data class SiteDirectoryFolder(
    val directory: String,
    val pages: List<SitePage>
)

data class SiteDirectoryChildren(
    val currentDirectory: String,
    val childDirectories: List<String>,
    val files: List<SitePage>
)

data class SiteGlobalLink(
    val label: String,
    val href: String
)

data class SiteGlobals(
    val scope: String = "*",
    val siteBrandName: String = "",
    val announcementBanner: String = "",
    val headerLinks: List<SiteGlobalLink> = emptyList(),
    val headerHtml: String = "",
    val footerHtml: String = "",
    val globalHeadScript: String = "",
    val globalBodyScript: String = "",
    val updatedBy: String = "admin-apk",
    val updatedAt: String = ""
)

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

    val DEFAULT_SITE_HOSTS = listOf("gc2223.com", "dev.gc2223.com", "lp.gc2223.com")
    val DEFAULT_SITE_FOLDERS = listOf("/services", "/about", "/contact", "/lp")
    val DEFAULT_WHITELIST_ENTRIES = listOf(
        WhitelistEntry(
            email = "gc2223.com@gmail.com",
            role = "admin",
            enabled = true,
            linkedAccounts = listOf("gc2223-com@gc2223.com"),
            note = "初期設定オーナー (gc2223.com)"
        ),
        WhitelistEntry(
            email = "17crown2223@gmail.com",
            role = "admin",
            enabled = true,
            linkedAccounts = listOf("17crown2223@gc2223.com"),
            note = "初期設定オーナー (17crown2223)"
        )
    )

    fun defaultSeedSiteGlobals(): List<SiteGlobals> = listOf(
        SiteGlobals(
            scope = "*",
            siteBrandName = "満電気工事 (gc2223.com)",
            announcementBanner = "",
            headerLinks = listOf(
                SiteGlobalLink("EV充電工事", "/services/ev-charger"),
                SiteGlobalLink("会社案内", "/about/company"),
                SiteGlobalLink("無料見積り", "/contact/quote")
            ),
            headerHtml = "",
            footerHtml = "<div style=\"text-align:center;font-size:13px;opacity:0.8;\">© 2026 満電気工事 / gc2223.com</div>",
            globalHeadScript = "",
            globalBodyScript = "",
            updatedBy = "admin-apk",
            updatedAt = "2026-12-01T00:00:00.000Z"
        )
    )

    fun defaultSeedSitePages(): List<SitePage> = listOf(
        SitePage(
            host = "gc2223.com",
            path = "/services/ev-charger",
            directory = "/services",
            slug = "ev-charger",
            title = "EV充電器 設置工事",
            theme = SiteThemePreset.CLEAN_LIGHT,
            published = true,
            editorMode = SiteEditorMode.BLOCKS,
            rawSource = "<section>\n  <h1>ご自宅・店舗の EV 充電設備を安心施工</h1>\n  <p>現地調査から分電盤の増設・専用回路工事まで、第一種電気工事士が一貫対応します。</p>\n</section>",
            updatedBy = "admin-apk",
            updatedAt = "2026-12-01T00:00:00.000Z",
            blocks = listOf(
                SiteBlock(
                    id = "b-hero-1",
                    type = SiteBlockType.HERO,
                    heading = "ご自宅・店舗の EV 充電設備を安心施工",
                    body = "現地調査から分電盤の増設・専用回路工事まで、第一種電気工事士が一貫対応します。",
                    primaryLabel = "無料見積りを相談する",
                    primaryHref = "/contact/quote"
                ),
                SiteBlock(
                    id = "b-feat-1",
                    type = SiteBlockType.FEATURES,
                    heading = "選ばれる理由",
                    items = listOf(
                        "最短1日で施工完了|200V専用コンセント・ウォールボックス各種に対応",
                        "補助金申請サポート|国の充電インフラ補助金向けの書類作成もお手伝い",
                        "明朗会計|事前調査後に確定お見積りをご提示します"
                    )
                )
            )
        ),
        SitePage(
            host = "gc2223.com",
            path = "/about/company",
            directory = "/about",
            slug = "company",
            title = "会社案内・対応エリア",
            theme = SiteThemePreset.WARM_CRAFT,
            published = false,
            editorMode = SiteEditorMode.BLOCKS,
            rawSource = "<h2>満電気工事について</h2>\n<p>地域の住宅・店舗・工場向けに、安全第一で確実な電気設備工事をご提供しています。</p>",
            updatedBy = "admin-apk",
            updatedAt = "2026-12-01T00:00:00.000Z",
            blocks = listOf(
                SiteBlock(
                    id = "b-text-1",
                    type = SiteBlockType.TEXT,
                    heading = "満電気工事について",
                    body = "地域の住宅・店舗・工場向けに、安全第一で確実な電気設備工事をご提供しています。"
                )
            )
        ),
        SitePage(
            host = "gc2223.com",
            path = "/contact/quote",
            directory = "/contact",
            slug = "quote",
            title = "お問い合わせ・お見積り",
            theme = SiteThemePreset.CLEAN_LIGHT,
            published = false,
            editorMode = SiteEditorMode.BLOCKS,
            rawSource = "<h2>Web からお見積り依頼</h2>\n<p>送信内容はメール窓口 (MITSURU-DENKI@gc2223.com) へ直接届きます。</p>",
            updatedBy = "admin-apk",
            updatedAt = "2026-12-01T00:00:00.000Z",
            blocks = listOf(
                SiteBlock(
                    id = "b-form-1",
                    type = SiteBlockType.CONTACT_FORM,
                    heading = "Web からお見積り依頼",
                    body = "送信内容はメール窓口 (MITSURU-DENKI@gc2223.com) へ直接届きます。",
                    primaryLabel = "お見積りを送信する",
                    primaryHref = "/api/quote"
                )
            )
        )
    )
}

fun normalizeSiteHostOrNull(rawHost: String): String? {
    val clean = rawHost.trim()
        .lowercase()
        .removePrefix("https://")
        .removePrefix("http://")
        .substringBefore('/')
        .substringBefore(':')
    if (clean.isEmpty() || clean == "gc2223.com") return "gc2223.com"
    val subHostRegex = Regex("^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?(?:\\.[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?)*\\.gc2223\\.com$")
    if (subHostRegex.matches(clean)) return clean
    val shortLabelRegex = Regex("^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$")
    if (shortLabelRegex.matches(clean)) return "$clean.gc2223.com"
    return null
}

fun normalizeSiteHost(rawHost: String): String {
    return normalizeSiteHostOrNull(rawHost) ?: "gc2223.com"
}

fun normalizeSiteScope(rawScope: String): String {
    val clean = rawScope.trim().lowercase()
    if (clean.isEmpty() || clean == "*" || clean == "all") return "*"
    return normalizeSiteHost(clean)
}

fun buildSiteHostsFromPages(pages: List<SitePage>, extraHosts: List<String> = emptyList()): List<String> {
    val set = linkedSetOf<String>()
    set.addAll(AdminDefaults.DEFAULT_SITE_HOSTS)
    extraHosts.mapNotNull { normalizeSiteHostOrNull(it) }.forEach { set.add(it) }
    pages.map { normalizeSiteHost(it.host) }.forEach { set.add(it) }
    return set.sortedWith(Comparator { a, b ->
        when {
            a == "gc2223.com" -> -1
            b == "gc2223.com" -> 1
            else -> a.compareTo(b)
        }
    })
}

fun buildSiteFoldersFromPages(pages: List<SitePage>): List<SiteDirectoryFolder> {
    return pages
        .groupBy { it.directory.ifBlank { "/" } }
        .toSortedMap()
        .map { (dir, dirPages) ->
            SiteDirectoryFolder(
                directory = dir,
                pages = dirPages.sortedBy { "${it.host}${it.path}" }
            )
        }
}

fun listSiteDirectoryChildren(
    pages: List<SitePage>,
    selectedHost: String,
    rawCurrentDirectory: String
): SiteDirectoryChildren {
    val host = normalizeSiteHost(selectedHost)
    val currentDir = rawCurrentDirectory.trim()
        .replace("\\", "/")
        .let { if (it.isEmpty() || it == "/") "/" else "/${it.trim('/')}" }
    val hostPages = pages.filter { normalizeSiteHost(it.host) == host }
    val prefix = if (currentDir == "/") "/" else "$currentDir/"
    val childDirSet = sortedSetOf<String>()
    val files = mutableListOf<SitePage>()

    for (p in hostPages) {
        val normPath = if (p.path.startsWith("/")) p.path else "/${p.path}"
        if (normPath == "/" && currentDir == "/") {
            files.add(p)
            continue
        }
        if (!normPath.startsWith(prefix)) continue
        val rel = normPath.removePrefix(prefix).trim('/')
        if (rel.isEmpty()) continue
        if (!rel.contains('/')) {
            files.add(p)
        } else {
            val childSeg = rel.substringBefore('/')
            val childFull = if (currentDir == "/") "/$childSeg" else "$currentDir/$childSeg"
            childDirSet.add(childFull)
        }
    }
    return SiteDirectoryChildren(
        currentDirectory = currentDir,
        childDirectories = childDirSet.toList(),
        files = files.sortedBy { it.slug }
    )
}

fun normalizeDirectoryAndSlug(rawDirectory: String, rawSlug: String): Pair<String, String> {
    val cleanDir = rawDirectory.trim()
        .lowercase()
        .replace("\\", "/")
        .let { if (it.isEmpty() || it == "/") "" else "/${it.trim('/')}" }
        .replace(Regex("[^a-z0-9/_-]"), "")
    val cleanSlug = rawSlug.trim()
        .lowercase()
        .trim('/')
        .replace(Regex("[^a-z0-9_-]"), "-")
        .replace(Regex("-+"), "-")
        .trim('-')
    val fullPath = if (cleanDir.isEmpty()) "/$cleanSlug" else "$cleanDir/$cleanSlug"
    val finalDir = if (cleanDir.isEmpty()) "/" else cleanDir
    return finalDir to fullPath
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

data class WhitelistEntry(
    val email: String,
    val role: String = "dev",
    val enabled: Boolean = true,
    val linkedAccounts: List<String> = emptyList(),
    val note: String = "",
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
    val whitelist: List<WhitelistEntry> = AdminDefaults.DEFAULT_WHITELIST_ENTRIES,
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
    val sitePages: List<SitePage> = AdminDefaults.defaultSeedSitePages(),
    val siteHosts: List<String> = AdminDefaults.DEFAULT_SITE_HOSTS,
    val selectedSiteHost: String = "gc2223.com",
    val currentSiteDirectory: String = "/",
    val siteFolders: List<SiteDirectoryFolder> = buildSiteFoldersFromPages(AdminDefaults.defaultSeedSitePages()),
    val selectedDirectoryFilter: String = "",
    val editingSitePage: SitePage? = null,
    val siteGlobalsList: List<SiteGlobals> = AdminDefaults.defaultSeedSiteGlobals(),
    val editingSiteGlobals: SiteGlobals? = null,
    val isBusy: Boolean = false,
    val statusBanner: String? = null,
    val errorBanner: String? = null
)
