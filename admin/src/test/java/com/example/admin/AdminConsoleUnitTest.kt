package com.example.admin

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.example.admin.data.AdminNetworkClient
import com.example.admin.data.AdminSecurityVault
import com.example.admin.model.AdminCredentials
import com.example.admin.model.AdminDefaults
import kotlinx.coroutines.test.runTest
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class AdminConsoleUnitTest {

    @Test
    fun vault_enforcesPasscodeHashing_manualInboxes_andCredentialStorageWithoutTunnelSecrets() {
        val context: Context = ApplicationProvider.getApplicationContext()
        val vault = AdminSecurityVault(context)

        vault.clearPasscode()
        assertFalse(vault.hasPasscodeConfigured())
        assertTrue(vault.setPasscode("123").isFailure)
        assertTrue(vault.setPasscode("admin-2223-lock").isSuccess)
        assertTrue(vault.hasPasscodeConfigured())
        assertTrue(vault.verifyPasscode("admin-2223-lock"))
        assertFalse(vault.verifyPasscode("wrong-pass"))

        val defaultInboxes = vault.loadManualInboxes()
        assertEquals(listOf("MITSURU-DENKI@gc2223.com", "dev@gc2223.com"), defaultInboxes)
        vault.saveManualInboxes(defaultInboxes + "ops@gc2223.com")
        assertEquals(
            listOf("MITSURU-DENKI@gc2223.com", "dev@gc2223.com", "ops@gc2223.com"),
            vault.loadManualInboxes()
        )

        val saved = AdminCredentials(
            gc2223Endpoint = "https://gc2223.com",
            devEndpoint = "https://dev.gc2223.com",
            adminBearerToken = "adm-secret-token-xyz",
            cloudflareAccountId = AdminDefaults.DEFAULT_CLOUDFLARE_ACCOUNT_ID,
            cloudflareApiToken = "cf-secret-token-abc",
            githubPat = "ghp_secret_ops",
            githubRepo = "mitsuru/gc2223"
        )
        vault.saveCredentials(saved)
        val loaded = vault.loadCredentials()
        assertEquals("adm-secret-token-xyz", loaded.adminBearerToken)
        assertEquals("cf-secret-token-abc", loaded.cloudflareApiToken)
        assertEquals("3e877e6b21aadb5d208212e13e63b7bb", loaded.cloudflareAccountId)

        assertEquals(3, AdminDefaults.KNOWN_PUBLIC_TUNNELS.size)
        assertTrue(AdminDefaults.KNOWN_PUBLIC_TUNNELS.any { it.tunnelId == "afef7905-9fc5-4836-9e95-f7075a228180" })
        assertTrue(AdminDefaults.KNOWN_PUBLIC_TUNNELS.any { it.tunnelId == "bd8292e4-fc3a-4167-a9aa-c17e73eee717" })
        assertTrue(AdminDefaults.KNOWN_PUBLIC_TUNNELS.any { it.tunnelId == "ce554cfb-58ca-4c2d-9241-76f858c9a0fc" })
    }

    @Test
    fun networkClient_parsesOverview_registrations_andManualMailApi() = runTest {
        val capturedPaths = mutableListOf<String>()
        val capturedAuth = mutableListOf<String?>()

        val fakeClient = OkHttpClient.Builder()
            .addInterceptor(Interceptor { chain ->
                val req = chain.request()
                capturedPaths.add(req.url.encodedPath)
                capturedAuth.add(req.header("Authorization"))
                val body = when (req.url.encodedPath) {
                    "/v1/admin/overview" -> """
                        {
                          "ok": true,
                          "edge": { "ok": true, "mode": "stateless-mcp-zero-pii", "host": "dev.gc2223.com", "zeroPii": true },
                          "bindings": { "adminConfigured": true, "cloudflareTokenConfigured": false, "sendEmailBound": true, "mailKvBound": true },
                          "mailboxes": [
                            { "address": "MITSURU-DENKI@gc2223.com", "count": 2, "unreadCount": 1 },
                            { "address": "dev@gc2223.com", "count": 1, "unreadCount": 0 }
                          ],
                          "registrations": [
                            {
                              "id": "reg-1",
                              "email": "taro@example.com",
                              "candidateAccount": "taro@gc2223.com",
                              "provider": "github",
                              "status": "PENDING",
                              "createdAt": "2026-11-26T00:00:00Z"
                            }
                          ],
                          "tunnels": [
                            { "tunnelId": "afef7905-9fc5-4836-9e95-f7075a228180", "label": "Termux WebSocket Tunnel", "hostnameHint": "termux.gc2223.com", "status": "HEALTHY", "activeConnections": 2 }
                          ]
                        }
                    """.trimIndent()
                    "/v1/admin/registrations/decide" -> """
                        {
                          "ok": true,
                          "registration": {
                            "id": "reg-1",
                            "email": "taro@example.com",
                            "candidateAccount": "taro@gc2223.com",
                            "provider": "github",
                            "status": "APPROVED",
                            "createdAt": "2026-11-26T00:00:00Z"
                          }
                        }
                    """.trimIndent()
                    else -> """{"ok": true}"""
                }
                Response.Builder()
                    .request(req)
                    .protocol(Protocol.HTTP_1_1)
                    .code(200)
                    .message("OK")
                    .body(body.toResponseBody("application/json; charset=utf-8".toMediaType()))
                    .build()
            })
            .build()

        val client = AdminNetworkClient(fakeClient)
        val baseUrl = "https://dev.gc2223.com"

        val overview = client.fetchOverview(baseUrl, "adm-key").getOrThrow()
        assertTrue(overview.edgeOk)
        assertTrue(overview.sendEmailBound)
        assertEquals(2, overview.mailboxes.size)
        assertEquals("taro@gc2223.com", overview.registrations.first().candidateAccount)
        assertEquals("HEALTHY", overview.tunnels.first().status)

        val decided = client.decideRegistration(baseUrl, "adm-key", "taro@gc2223.com", "approve").getOrThrow()
        assertEquals("APPROVED", decided.status)

        assertEquals(listOf("/v1/admin/overview", "/v1/admin/registrations/decide"), capturedPaths)
        assertEquals(listOf("Bearer adm-key", "Bearer adm-key"), capturedAuth)
    }

    @Test
    fun siteBuilder_vaultAndNetworkClient_syncSubdomainsNestedPathsScriptsAndGlobals() = runTest {
        val context: Context = ApplicationProvider.getApplicationContext()
        val vault = AdminSecurityVault(context)

        val initialPages = vault.loadSitePages()
        assertTrue(initialPages.any { it.path == "/services/ev-charger" && it.published })

        val customPage = com.example.admin.model.SitePage(
            host = "lp.gc2223.com",
            path = "/campaign/2026/winter",
            directory = "/campaign/2026",
            slug = "winter",
            title = "冬季蓄電池キャンペーン",
            theme = com.example.admin.model.SiteThemePreset.DARK_TECH,
            published = true,
            editorMode = com.example.admin.model.SiteEditorMode.TEXT,
            rawSource = "<h1>冬のキャンペーン</h1>",
            headScript = "<meta name=\"campaign\" content=\"winter\" />",
            embedHtml = "<div id=\"widget\">相談ボタン</div>",
            updatedBy = "admin-apk",
            blocks = emptyList()
        )
        vault.saveSitePages(initialPages + customPage)
        val reloadedPage = vault.loadSitePages().first { it.host == "lp.gc2223.com" && it.path == "/campaign/2026/winter" }
        assertEquals(com.example.admin.model.SiteEditorMode.TEXT, reloadedPage.editorMode)
        assertEquals("<meta name=\"campaign\" content=\"winter\" />", reloadedPage.headScript)
        assertEquals("<div id=\"widget\">相談ボタン</div>", reloadedPage.embedHtml)

        val rootChildren = com.example.admin.model.listSiteDirectoryChildren(vault.loadSitePages(), "lp.gc2223.com", "/")
        assertEquals(listOf("/campaign"), rootChildren.childDirectories)
        val nestedChildren = com.example.admin.model.listSiteDirectoryChildren(vault.loadSitePages(), "lp.gc2223.com", "/campaign/2026")
        assertEquals(listOf("winter"), nestedChildren.files.map { it.slug })

        val globalConfig = com.example.admin.model.SiteGlobals(
            scope = "*",
            siteBrandName = "満電気工事 Portal",
            announcementBanner = "補助金サポート受付中",
            headerLinks = listOf(com.example.admin.model.SiteGlobalLink("EV充電", "/services/ev-charger")),
            footerHtml = "<footer>© 満電気工事</footer>",
            globalHeadScript = "<script>window.__G__=1;</script>",
            globalBodyScript = "<script>window.__B__=1;</script>"
        )
        vault.saveSiteGlobals(listOf(globalConfig))
        val loadedGlobals = vault.loadSiteGlobals().first { it.scope == "*" }
        assertEquals("満電気工事 Portal", loadedGlobals.siteBrandName)
        assertEquals("<script>window.__G__=1;</script>", loadedGlobals.globalHeadScript)

        val fakeClient = OkHttpClient.Builder()
            .addInterceptor(Interceptor { chain ->
                val req = chain.request()
                val body = when {
                    req.method == "GET" && req.url.encodedPath == "/v1/admin/pages" -> """
                        {
                          "ok": true,
                          "hosts": ["gc2223.com", "dev.gc2223.com", "lp.gc2223.com"],
                          "pages": [
                            {
                              "host": "lp.gc2223.com",
                              "path": "/campaign/2026/winter",
                              "directory": "/campaign/2026",
                              "slug": "winter",
                              "title": "冬季蓄電池キャンペーン (AI改善済み)",
                              "theme": "dark-tech",
                              "published": true,
                              "editorMode": "text",
                              "rawSource": "<h1>冬の特別プラン</h1>",
                              "headScript": "<script>console.log('h');</script>",
                              "embedHtml": "<div>widget</div>",
                              "updatedBy": "agent-mcp",
                              "blocks": []
                            }
                          ],
                          "globalsList": [
                            {
                              "scope": "*",
                              "siteBrandName": "満電気工事 Portal",
                              "announcementBanner": "補助金受付中",
                              "headerLinks": [{ "label": "EV", "href": "/services/ev-charger" }],
                              "footerHtml": "<div>© gc2223.com</div>"
                            }
                          ]
                        }
                    """.trimIndent()
                    req.method == "POST" && req.url.encodedPath == "/v1/admin/pages" -> """
                        {
                          "ok": true,
                          "page": {
                            "host": "lp.gc2223.com",
                            "path": "/campaign/2026/winter",
                            "directory": "/campaign/2026",
                            "slug": "winter",
                            "title": "冬季蓄電池キャンペーン",
                            "theme": "dark-tech",
                            "published": true,
                            "editorMode": "text",
                            "rawSource": "<h1>冬のキャンペーン</h1>",
                            "headScript": "<meta name=\"campaign\" content=\"winter\" />",
                            "embedHtml": "<div id=\"widget\">相談ボタン</div>",
                            "updatedBy": "admin-apk",
                            "blocks": []
                          },
                          "pages": []
                        }
                    """.trimIndent()
                    req.method == "POST" && req.url.encodedPath == "/v1/admin/site-globals" -> """
                        {
                          "ok": true,
                          "globals": {
                            "scope": "*",
                            "siteBrandName": "満電気工事 Portal",
                            "announcementBanner": "補助金サポート受付中",
                            "headerLinks": [{ "label": "EV充電", "href": "/services/ev-charger" }],
                            "footerHtml": "<footer>© 満電気工事</footer>",
                            "globalHeadScript": "<script>window.__G__=1;</script>",
                            "globalBodyScript": "<script>window.__B__=1;</script>",
                            "updatedBy": "admin-apk"
                          },
                          "globalsList": []
                        }
                    """.trimIndent()
                    req.method == "DELETE" && req.url.encodedPath == "/v1/admin/pages" -> """
                        { "ok": true, "deletedHost": "lp.gc2223.com", "deletedPath": "/campaign/2026/winter", "pages": [] }
                    """.trimIndent()
                    else -> """{"ok": false}"""
                }
                Response.Builder()
                    .request(req)
                    .protocol(Protocol.HTTP_1_1)
                    .code(200)
                    .message("OK")
                    .body(body.toResponseBody("application/json; charset=utf-8".toMediaType()))
                    .build()
            })
            .build()

        val client = AdminNetworkClient(fakeClient)
        val syncRes = client.fetchSiteTree("https://dev.gc2223.com", "adm-key").getOrThrow()
        assertTrue(syncRes.hosts.contains("lp.gc2223.com"))
        assertEquals("/campaign/2026", syncRes.folders.first().directory)
        assertEquals("agent-mcp", syncRes.pages.first().updatedBy)
        assertEquals("満電気工事 Portal", syncRes.globalsList.first().siteBrandName)

        val (saved, _) = client.upsertSitePage("https://dev.gc2223.com", "adm-key", customPage).getOrThrow()
        assertEquals("lp.gc2223.com", saved.host)
        assertEquals(com.example.admin.model.SiteEditorMode.TEXT, saved.editorMode)

        val (savedGlobals, _) = client.upsertSiteGlobals("https://dev.gc2223.com", "adm-key", globalConfig).getOrThrow()
        assertEquals("*", savedGlobals.scope)
        assertEquals("満電気工事 Portal", savedGlobals.siteBrandName)

        val remaining = client.deleteSitePage("https://dev.gc2223.com", "adm-key", "/campaign/2026/winter", "lp.gc2223.com").getOrThrow()
        assertTrue(remaining.isEmpty())
    }

    @Test
    fun whitelist_defaultsToTwoSeededOwners_andSyncsWithAdminApi() = runTest {
        val defaultEmails = AdminDefaults.DEFAULT_WHITELIST_ENTRIES.map { it.email }
        assertEquals(listOf("gc2223.com@gmail.com", "17crown2223@gmail.com"), defaultEmails)
        assertTrue(AdminDefaults.DEFAULT_WHITELIST_ENTRIES.all { it.enabled && it.role == "admin" })

        val fakeClient = OkHttpClient.Builder()
            .addInterceptor(Interceptor { chain ->
                val req = chain.request()
                val body = when {
                    req.method == "GET" && req.url.encodedPath == "/v1/admin/overview" -> """
                        {
                          "ok": true,
                          "edge": { "ok": true, "mode": "stateless-mcp-zero-pii", "host": "dev.gc2223.com", "zeroPii": true },
                          "bindings": { "adminConfigured": true },
                          "whitelist": [
                            { "email": "gc2223.com@gmail.com", "role": "admin", "enabled": true, "linkedAccounts": ["gc2223-com@gc2223.com"] },
                            { "email": "17crown2223@gmail.com", "role": "admin", "enabled": true, "linkedAccounts": ["17crown2223@gc2223.com"] }
                          ]
                        }
                    """.trimIndent()
                    req.method == "POST" && req.url.encodedPath == "/v1/admin/whitelist" -> """
                        {
                          "ok": true,
                          "whitelist": [
                            { "email": "gc2223.com@gmail.com", "role": "admin", "enabled": true, "linkedAccounts": ["gc2223-com@gc2223.com"] },
                            { "email": "17crown2223@gmail.com", "role": "admin", "enabled": true, "linkedAccounts": ["17crown2223@gc2223.com"] },
                            { "email": "partner@example.com", "role": "dev", "enabled": true, "linkedAccounts": ["partner@gc2223.com"], "note": "協力枠" }
                          ]
                        }
                    """.trimIndent()
                    req.method == "DELETE" && req.url.encodedPath == "/v1/admin/whitelist" -> """
                        {
                          "ok": true,
                          "whitelist": [
                            { "email": "gc2223.com@gmail.com", "role": "admin", "enabled": true, "linkedAccounts": ["gc2223-com@gc2223.com"] },
                            { "email": "17crown2223@gmail.com", "role": "admin", "enabled": true, "linkedAccounts": ["17crown2223@gc2223.com"] }
                          ]
                        }
                    """.trimIndent()
                    else -> """{"ok": false}"""
                }
                Response.Builder()
                    .request(req)
                    .protocol(Protocol.HTTP_1_1)
                    .code(200)
                    .message("OK")
                    .body(body.toResponseBody("application/json; charset=utf-8".toMediaType()))
                    .build()
            })
            .build()

        val client = AdminNetworkClient(fakeClient)
        val ov = client.fetchOverview("https://dev.gc2223.com", "adm-key").getOrThrow()
        assertEquals(listOf("gc2223.com@gmail.com", "17crown2223@gmail.com"), ov.whitelist.map { it.email })

        val added = client.upsertWhitelistEntry(
            "https://dev.gc2223.com",
            "adm-key",
            com.example.admin.model.WhitelistEntry(
                email = "partner@example.com",
                role = "dev",
                enabled = true,
                linkedAccounts = listOf("partner@gc2223.com"),
                note = "協力枠"
            )
        ).getOrThrow()
        assertEquals(3, added.size)
        assertTrue(added.any { it.email == "partner@example.com" && it.linkedAccounts.contains("partner@gc2223.com") })

        val afterDelete = client.deleteWhitelistEntry("https://dev.gc2223.com", "adm-key", "partner@example.com").getOrThrow()
        assertEquals(2, afterDelete.size)
    }
}

