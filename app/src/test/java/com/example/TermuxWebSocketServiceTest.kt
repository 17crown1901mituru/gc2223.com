package com.example

import android.content.Context
import android.content.Intent
import androidx.test.core.app.ApplicationProvider
import com.example.terminal.AndroidTermuxWsBridge
import com.example.terminal.TermuxWebSocketBus
import com.example.terminal.TermuxWebSocketProtocol
import com.example.terminal.TermuxWebSocketService
import com.example.terminal.TermuxWsConnectionState
import com.example.terminal.TermuxWsStreamKind
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.util.Base64
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicBoolean

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class TermuxWebSocketServiceTest {

    private var activeServerCloseable: AutoCloseable? = null

    @After
    fun tearDown() {
        runCatching { activeServerCloseable?.close() }
        TermuxWebSocketBus.clearHistory()
    }

    private data class RecordedWsSession(
        val headers: Map<String, String>,
        val receivedFrames: CopyOnWriteArrayList<String>
    )

    private fun startMockRfc6455Server(): Pair<String, Pair<RecordedWsSession, AutoCloseable>> {
        val server = ServerSocket(0, 8, InetAddress.getByName("127.0.0.1"))
        val running = AtomicBoolean(true)
        val headersMap = linkedMapOf<String, String>()
        val frames = CopyOnWriteArrayList<String>()
        val session = RecordedWsSession(headersMap, frames)

        val thread = Thread {
            while (running.get() && !server.isClosed) {
                val socket = try {
                    server.accept()
                } catch (_: Exception) {
                    break
                }
                try {
                    socket.soTimeout = 5000
                    val input = socket.getInputStream()
                    val output = socket.getOutputStream()

                    val reqHeaderBlock = readHttpHeaderBlock(input) ?: continue
                    val lines = reqHeaderBlock.split("\r\n")
                    for (line in lines.drop(1)) {
                        val idx = line.indexOf(':')
                        if (idx > 0) {
                            headersMap[line.substring(0, idx).trim().lowercase()] =
                                line.substring(idx + 1).trim()
                        }
                    }

                    val wsKey = headersMap["sec-websocket-key"].orEmpty()
                    val acceptRaw = MessageDigest.getInstance("SHA-1").digest(
                        (wsKey + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").toByteArray(StandardCharsets.UTF_8)
                    )
                    val wsAccept = Base64.getEncoder().encodeToString(acceptRaw)
                    val upgradeResp = "HTTP/1.1 101 Switching Protocols\r\n" +
                        "Upgrade: websocket\r\n" +
                        "Connection: Upgrade\r\n" +
                        "Sec-WebSocket-Accept: $wsAccept\r\n\r\n"
                    output.write(upgradeResp.toByteArray(StandardCharsets.UTF_8))
                    output.flush()

                    writeServerTextFrame(
                        output,
                        """{"type":"welcome","agentName":"AntiGravityAgent","version":"2.4.0","state":"READY"}"""
                    )

                    while (running.get() && !socket.isClosed) {
                        val frame = readClientFrame(input) ?: break
                        val (opcode, text) = frame
                        if (opcode == 0x8) {
                            // Close frame
                            writeServerCloseFrame(output)
                            break
                        } else if (opcode == 0x9) {
                            // Ping -> Pong
                            writeServerPongFrame(output, text.toByteArray(StandardCharsets.UTF_8))
                        } else if (opcode == 0x1) {
                            frames.add(text)
                            val reqJson = runCatching { JSONObject(text) }.getOrNull()
                            when (reqJson?.optString("type")) {
                                "stdin" -> {
                                    val cmd = reqJson.optString("command", "")
                                    writeServerTextFrame(
                                        output,
                                        JSONObject().apply {
                                            put("type", "stdout")
                                            put("data", "termux-echo: $cmd")
                                        }.toString()
                                    )
                                    writeServerTextFrame(
                                        output,
                                        """{"type":"exit","exitCode":0,"message":"done"}"""
                                    )
                                }
                                "ping" -> {
                                    writeServerTextFrame(
                                        output,
                                        JSONObject().apply {
                                            put("type", "pong")
                                            put("sentAtMs", reqJson.optLong("sentAtMs", 0L))
                                        }.toString()
                                    )
                                }
                            }
                        }
                    }
                } catch (_: Exception) {
                    // socket closed during teardown
                } finally {
                    runCatching { socket.close() }
                }
            }
        }
        thread.isDaemon = true
        thread.start()

        val closer = AutoCloseable {
            running.set(false)
            runCatching { server.close() }
        }
        activeServerCloseable = closer
        return "http://127.0.0.1:${server.localPort}" to (session to closer)
    }

    private fun readHttpHeaderBlock(input: InputStream): String? {
        val buf = ByteArrayOutputStream()
        var matched = 0
        while (true) {
            val b = input.read()
            if (b == -1) return null
            buf.write(b)
            matched = when {
                (matched == 0 || matched == 2) && b == '\r'.code -> matched + 1
                (matched == 1 || matched == 3) && b == '\n'.code -> matched + 1
                b == '\r'.code -> 1
                else -> 0
            }
            if (matched == 4) {
                return buf.toString(StandardCharsets.UTF_8.name())
            }
        }
    }

    private fun readClientFrame(input: InputStream): Pair<Int, String>? {
        val b0 = input.read()
        if (b0 == -1) return null
        val b1 = input.read()
        if (b1 == -1) return null
        val opcode = b0 and 0x0F
        val masked = (b1 and 0x80) != 0
        var len = (b1 and 0x7F).toLong()
        if (len == 126L) {
            val hi = input.read()
            val lo = input.read()
            len = (((hi and 0xFF) shl 8) or (lo and 0xFF)).toLong()
        } else if (len == 127L) {
            len = 0L
            repeat(8) { len = (len shl 8) or (input.read().toLong() and 0xFFL) }
        }
        val maskKey = ByteArray(4)
        if (masked) {
            var r = 0
            while (r < 4) {
                val n = input.read(maskKey, r, 4 - r)
                if (n <= 0) return null
                r += n
            }
        }
        val payload = ByteArray(len.toInt())
        var read = 0
        while (read < payload.size) {
            val n = input.read(payload, read, payload.size - read)
            if (n <= 0) return null
            read += n
        }
        if (masked) {
            for (i in payload.indices) {
                payload[i] = (payload[i].toInt() xor maskKey[i % 4].toInt()).toByte()
            }
        }
        return opcode to String(payload, StandardCharsets.UTF_8)
    }

    private fun writeServerTextFrame(output: OutputStream, text: String) {
        writeServerFrame(output, 0x81, text.toByteArray(StandardCharsets.UTF_8))
    }

    private fun writeServerCloseFrame(output: OutputStream) {
        writeServerFrame(output, 0x88, ByteArray(0))
    }

    private fun writeServerPongFrame(output: OutputStream, payload: ByteArray) {
        writeServerFrame(output, 0x8A, payload)
    }

    private fun writeServerFrame(output: OutputStream, firstByte: Int, payload: ByteArray) {
        val out = ByteArrayOutputStream()
        out.write(firstByte)
        when {
            payload.size <= 125 -> out.write(payload.size)
            payload.size <= 65535 -> {
                out.write(126)
                out.write((payload.size ushr 8) and 0xFF)
                out.write(payload.size and 0xFF)
            }
            else -> throw IllegalArgumentException("Payload too large for test frame")
        }
        out.write(payload)
        output.write(out.toByteArray())
        output.flush()
    }

    @Test
    fun protocol_resolvesLoopbackAndEnforcesTlsForRemote() {
        assertEquals("ws://127.0.0.1:8787/ws", TermuxWebSocketProtocol.resolveWebSocketUrl("http://127.0.0.1:8787"))
        assertEquals("ws://localhost:8787/stream", TermuxWebSocketProtocol.resolveWebSocketUrl("ws://localhost:8787/stream"))
        assertEquals("wss://termux.example.com/ws", TermuxWebSocketProtocol.resolveWebSocketUrl("https://termux.example.com"))

        val badRemote = runCatching {
            TermuxWebSocketProtocol.resolveWebSocketUrl("ws://remote.example.com:8787/ws")
        }
        assertTrue(badRemote.isFailure)
    }

    @Test
    fun protocol_encodesAndParsesTermuxFrames() {
        val stdinJson = JSONObject(
            TermuxWebSocketProtocol.encodeStdinFrame(
                command = "ag status",
                googleSub = "sub-123",
                virtualAlias = "u-112233445566@gc2223.com",
                gcpProjectId = "proj-01"
            )
        )
        assertEquals("stdin", stdinJson.getString("type"))
        assertEquals("ag status", stdinJson.getString("command"))
        assertEquals("u-112233445566@gc2223.com", stdinJson.getString("virtualAlias"))

        val parsedErr = TermuxWebSocketProtocol.parseIncomingFrame("""{"type":"stderr","data":"permission denied","exitCode":1}""")
        assertEquals(TermuxWsStreamKind.STDERR, parsedErr.stream)
        assertEquals("permission denied", parsedErr.text)
        assertEquals(1, parsedErr.exitCode)

        val parsedPong = TermuxWebSocketProtocol.parseIncomingFrame("""{"type":"pong","sentAtMs":1000}""", nowMs = 1042)
        assertEquals(TermuxWsStreamKind.HEARTBEAT, parsedPong.stream)
        assertEquals(42L, parsedPong.pongLatencyMs)
    }

    @Test
    fun service_connectsStreamsRealTimeAndDisconnectsCleanly() {
        val (baseUrl, serverBundle) = startMockRfc6455Server()
        val (recordedSession, closeable) = serverBundle
        closeable.use {
            val context = ApplicationProvider.getApplicationContext<Context>()
            val controller = Robolectric.buildService(TermuxWebSocketService::class.java).create()
            val service = controller.get()

            val connectIntent = Intent(context, TermuxWebSocketService::class.java).apply {
                action = TermuxWebSocketService.ACTION_CONNECT
                putExtra(TermuxWebSocketService.EXTRA_AGENT_URL, baseUrl)
                putExtra(TermuxWebSocketService.EXTRA_BEARER_TOKEN, "termux-secret-token")
                putExtra(TermuxWebSocketService.EXTRA_GOOGLE_SUB, "google-sub-999")
                putExtra(TermuxWebSocketService.EXTRA_VIRTUAL_ALIAS, "u-aabbccddeeff@gc2223.com")
                putExtra(TermuxWebSocketService.EXTRA_GCP_PROJECT_ID, "gcp-prod-01")
            }
            service.onStartCommand(connectIntent, 0, 1)

            val connectedDeadline = System.currentTimeMillis() + 5000L
            while (System.currentTimeMillis() < connectedDeadline) {
                val st = TermuxWebSocketBus.status.value
                if (st.connectionState == TermuxWsConnectionState.CONNECTED && st.agentVersion == "2.4.0") {
                    break
                }
                Thread.sleep(25)
            }

            val connectedSnap = TermuxWebSocketBus.status.value
            assertEquals(TermuxWsConnectionState.CONNECTED, connectedSnap.connectionState)
            assertEquals("2.4.0", connectedSnap.agentVersion)
            assertEquals("Bearer termux-secret-token", recordedSession.headers["authorization"])
            assertEquals("google-sub-999", recordedSession.headers["x-google-sub"])
            assertEquals("u-aabbccddeeff@gc2223.com", recordedSession.headers["x-virtual-alias"])
            assertEquals("gcp-prod-01", recordedSession.headers["x-gcp-project"])

            val frame = TermuxWebSocketProtocol.encodeStdinFrame(
                command = "ls -la ~/workspace",
                googleSub = "google-sub-999",
                virtualAlias = "u-aabbccddeeff@gc2223.com"
            )
            val sendIntent = Intent(context, TermuxWebSocketService::class.java).apply {
                action = TermuxWebSocketService.ACTION_SEND_FRAME
                putExtra(TermuxWebSocketService.EXTRA_PAYLOAD, frame)
                putExtra(TermuxWebSocketService.EXTRA_ECHO_TEXT, "ls -la ~/workspace")
            }
            service.onStartCommand(sendIntent, 0, 2)

            val outputDeadline = System.currentTimeMillis() + 5000L
            while (System.currentTimeMillis() < outputDeadline) {
                if (TermuxWebSocketBus.messages.value.any { it.text == "termux-echo: ls -la ~/workspace" }) {
                    break
                }
                Thread.sleep(25)
            }

            assertTrue(
                "Expected receivedFrames to contain command; got frames=${recordedSession.receivedFrames}, status=${TermuxWebSocketBus.status.value}",
                recordedSession.receivedFrames.any { frameText ->
                    runCatching { JSONObject(frameText).optString("command") }.getOrNull() == "ls -la ~/workspace"
                }
            )
            assertTrue(
                "Expected STDOUT echo in messages=${TermuxWebSocketBus.messages.value.map { it.stream to it.text }}",
                TermuxWebSocketBus.messages.value.any {
                    it.stream == TermuxWsStreamKind.STDOUT && it.text == "termux-echo: ls -la ~/workspace"
                }
            )

            val disconnectIntent = Intent(context, TermuxWebSocketService::class.java).apply {
                action = TermuxWebSocketService.ACTION_DISCONNECT
            }
            service.onStartCommand(disconnectIntent, 0, 3)

            assertEquals(TermuxWsConnectionState.DISCONNECTED, TermuxWebSocketBus.status.value.connectionState)
            assertFalse(TermuxWebSocketBus.status.value.isForegroundActive)
            controller.destroy()
        }
    }

    @Test
    fun androidTermuxWsBridge_exposesStatusJson() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val bridge = AndroidTermuxWsBridge(
            context = context,
            defaultAgentUrlProvider = { "http://127.0.0.1:8787" },
            defaultBearerTokenProvider = { "" },
            googleSubProvider = { "sub-abc" },
            virtualAliasProvider = { "u-001122334455@gc2223.com" },
            gcpProjectIdProvider = { "proj-1" }
        )
        val statusJson = JSONObject(bridge.getStatusJson())
        assertNotNull(statusJson.optString("connectionState"))
        assertTrue(statusJson.has("wsUrl"))
        assertTrue(statusJson.has("isForegroundActive"))
    }
}
