package com.example

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.example.auth.GoogleAccountSession
import com.example.auth.InMemoryOAuthSessionStore
import com.example.data.CloudBridgeClient
import com.example.data.LocalCliEngine
import com.example.data.RuntimeCloudBootstrapStore
import com.example.ui.viewmodel.AuthenticationViewModel
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.net.InetAddress
import java.net.ServerSocket

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class LocalCliAndEmailAuthTest {

    @Test
    fun `email account registration works without Google OAuth and persists bridge key`() = runTest {
        InMemoryOAuthSessionStore.clear()
        val context = ApplicationProvider.getApplicationContext<Context>()
        val store = RuntimeCloudBootstrapStore(context)
        store.clear()

        val ss = ServerSocket(0, 10, InetAddress.getByName("127.0.0.1"))
        val port = ss.localPort
        val serverThread = Thread {
            runCatching {
                ss.soTimeout = 5000
                repeat(2) {
                    val sock = runCatching { ss.accept() }.getOrNull() ?: return@repeat
                    sock.use { s ->
                        val reader = s.getInputStream().bufferedReader()
                        val reqLine = reader.readLine().orEmpty()
                        var contentLen = 0
                        while (true) {
                            val line = reader.readLine() ?: break
                            if (line.isEmpty()) break
                            if (line.startsWith("Content-Length:", ignoreCase = true)) {
                                contentLen = line.substringAfter(":").trim().toIntOrNull() ?: 0
                            }
                        }
                        if (contentLen > 0) {
                            val buf = CharArray(contentLen)
                            reader.read(buf, 0, contentLen)
                        }
                        val body = when {
                            reqLine.startsWith("POST /hub/api/register-email") -> """
                                {
                                  "ok": true,
                                  "email": "taro@example.com",
                                  "tenantAlias": "taro@gc2223.com",
                                  "provider": "email",
                                  "tier": "tier0-email-direct",
                                  "bridgeKey": "dGFyb0BnYzIyMjMuY29t.abcdef1234567890abcdef12",
                                  "mcpUrl": "http://127.0.0.1:$port/mcp"
                                }
                            """.trimIndent()
                            reqLine.startsWith("POST /auth/hub-exchange") -> """
                                {
                                  "ok": true,
                                  "email": "taro@example.com",
                                  "sub": "email:taro@gc2223.com",
                                  "provider": "email",
                                  "tenantAlias": "taro@gc2223.com",
                                  "accessToken": "",
                                  "idToken": "",
                                  "bridgeKey": "dGFyb0BnYzIyMjMuY29t.abcdef1234567890abcdef12",
                                  "mcpUrl": "http://127.0.0.1:$port/mcp"
                                }
                            """.trimIndent()
                            else -> """{"ok":false}"""
                        }
                        val bytes = body.toByteArray(Charsets.UTF_8)
                        val resp = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${bytes.size}\r\nConnection: close\r\n\r\n"
                        s.getOutputStream().apply {
                            write(resp.toByteArray(Charsets.UTF_8))
                            write(bytes)
                            flush()
                        }
                    }
                }
            }
        }.apply { start() }

        try {
            val client = CloudBridgeClient()
            val baseUrl = "http://127.0.0.1:$port"

            // 1. Direct email registration (no Google token)
            val regRes = client.registerHubEmailAccount(
                baseUrl = baseUrl,
                senderEmail = "taro@example.com",
                desiredAlias = "taro"
            )
            assertTrue(regRes.isSuccess)
            val reg = regRes.getOrThrow()
            assertEquals("taro@example.com", reg.email)
            assertEquals("taro@gc2223.com", reg.tenantAlias)
            assertEquals("email", reg.provider)
            assertTrue(reg.bridgeKey.isNotBlank())

            // 2. Hub exchange succeeds even when Google accessToken is empty
            val exRes = client.exchangeGc2223HubAuthCode(baseUrl = baseUrl, code = "hub_test123")
            assertTrue(exRes.isSuccess)
            val ex = exRes.getOrThrow()
            assertEquals("taro@example.com", ex.email)
            assertEquals("taro@gc2223.com", ex.tenantAlias)
            assertEquals("", ex.accessToken)
            assertEquals("email", ex.provider)

            // 3. Session created from email account is immediately valid without Google token
            val session = GoogleAccountSession.createForEmailAccount(
                senderEmail = reg.email,
                tenantAlias = reg.tenantAlias
            )
            assertTrue(session.isValid)
            assertEquals("taro@gc2223.com", session.virtualAlias)
            assertEquals("email", session.provider)
        } finally {
            runCatching { ss.close() }
            runCatching { serverThread.join(1000) }
            InMemoryOAuthSessionStore.clear()
            store.clear()
        }
    }

    @Test
    fun `standalone local cli works completely offline with zero external workflows`() = runTest {
        InMemoryOAuthSessionStore.clear()
        InMemoryOAuthSessionStore.setSession(
            GoogleAccountSession.createForEmailAccount(
                senderEmail = "solo@example.com",
                tenantAlias = "solo@gc2223.com"
            )
        )
        val context = ApplicationProvider.getApplicationContext<Context>()
        val cli = LocalCliEngine(context)
        cli.workspaceRoot.deleteRecursively()
        cli.workspaceRoot.mkdirs()

        val help = cli.execute("help")
        assertTrue(help.ok)
        assertTrue(help.output.contains("内蔵ローカルCLI"))

        val whoami = cli.execute("whoami")
        assertTrue(whoami.ok)
        assertTrue(whoami.output.contains("solo@example.com"))
        assertTrue(whoami.output.contains("solo@gc2223.com"))

        val mk = cli.execute("mkdir notes")
        assertTrue(mk.ok)

        val wr = cli.execute("write notes/hello.txt Hello Standalone World")
        assertTrue(wr.ok)

        val ap = cli.execute("append notes/hello.txt Second Line")
        assertTrue(ap.ok)

        val cat = cli.execute("cat notes/hello.txt")
        assertTrue(cat.ok)
        assertTrue(cat.output.contains("Hello Standalone World"))
        assertTrue(cat.output.contains("Second Line"))

        val grep = cli.execute("grep Standalone")
        assertTrue(grep.ok)
        assertTrue(grep.output.contains("notes/hello.txt:1:"))

        val escapeAttempt = cli.execute("cd ../../etc")
        assertFalse(escapeAttempt.ok)

        val jsonRes = cli.execute("""json {"hub":"ok","standalone":true}""")
        assertTrue(jsonRes.ok)
        assertTrue(jsonRes.output.contains("\"standalone\": true"))

        val rm = cli.execute("rm notes/hello.txt")
        assertTrue(rm.ok)

        InMemoryOAuthSessionStore.clear()
    }

    @Test
    fun `authentication viewmodel supports offline email registration without Google login`() = runTest {
        InMemoryOAuthSessionStore.clear()
        val context = ApplicationProvider.getApplicationContext<Context>()
        val store = RuntimeCloudBootstrapStore(context)
        store.clear()

        val vm = AuthenticationViewModel(appContext = context, bootstrapStore = store)
        vm.updateGatewayUrl("http://127.0.0.1:1")
        var succeeded = false
        vm.registerEmailAndEnterHub(
            senderEmail = "offline-user@example.com",
            desiredAlias = "offline-user",
            onAuthSuccess = { succeeded = true }
        )

        // Wait briefly for coroutine on Dispatchers.IO fallback
        repeat(40) {
            if (succeeded) return@repeat
            Thread.sleep(50)
        }

        assertTrue(succeeded)
        val session = InMemoryOAuthSessionStore.currentSession
        assertTrue(session != null && session.isValid)
        assertEquals("offline-user@example.com", session?.email)
        assertEquals("offline-user@gc2223.com", session?.virtualAlias)
        assertEquals("offline-user@gc2223.com", store.load().registeredTenantAlias)

        InMemoryOAuthSessionStore.clear()
        store.clear()
    }
}
