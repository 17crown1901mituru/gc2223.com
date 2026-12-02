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
}
