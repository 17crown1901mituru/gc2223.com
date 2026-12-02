package com.example.terminal

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Binder
import android.os.Build
import android.os.IBinder
import android.util.Log
import androidx.core.app.NotificationCompat
import com.example.MainActivity
import com.example.R
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.TimeUnit

private const val TAG = "TermuxWebSocketService"

/**
 * Foreground Android Service maintaining a real-time bidirectional WebSocket connection
 * between the Android WebTerminal / TerminalScreen and the external Termux AntiGravityAgent CLI.
 */
class TermuxWebSocketService : Service() {

    fun interface WebSocketConnector {
        fun open(request: Request, listener: WebSocketListener): WebSocket
    }

    inner class LocalBinder : Binder() {
        fun getService(): TermuxWebSocketService = this@TermuxWebSocketService
    }

    private val binder = LocalBinder()
    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    private val defaultHttpClient: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .connectTimeout(6, TimeUnit.SECONDS)
            .readTimeout(0, TimeUnit.SECONDS)
            .writeTimeout(15, TimeUnit.SECONDS)
            .pingInterval(20, TimeUnit.SECONDS)
            .build()
    }

    internal var webSocketConnector: WebSocketConnector = WebSocketConnector { req, listener ->
        defaultHttpClient.newWebSocket(req, listener)
    }

    @Volatile
    private var activeWebSocket: WebSocket? = null

    @Volatile
    private var manualDisconnectRequested: Boolean = false

    @Volatile
    private var activeConfig: ConnectionConfig? = null

    private val pendingOutboundQueue = ConcurrentLinkedQueue<String>()
    private var reconnectJob: Job? = null
    private var heartbeatJob: Job? = null
    private var foregroundStarted: Boolean = false

    private data class ConnectionConfig(
        val wsUrl: String,
        val bearerToken: String,
        val googleSub: String,
        val virtualAlias: String,
        val gcpProjectId: String
    )

    override fun onBind(intent: Intent?): IBinder = binder

    override fun onCreate() {
        super.onCreate()
        ensureNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_CONNECT -> {
                val rawUrl = intent.getStringExtra(EXTRA_AGENT_URL).orEmpty()
                val token = intent.getStringExtra(EXTRA_BEARER_TOKEN).orEmpty().trim()
                val sub = intent.getStringExtra(EXTRA_GOOGLE_SUB).orEmpty().trim()
                val alias = intent.getStringExtra(EXTRA_VIRTUAL_ALIAS).orEmpty().trim()
                val gcpProjectId = intent.getStringExtra(EXTRA_GCP_PROJECT_ID).orEmpty().trim()
                connect(rawUrl, token, sub, alias, gcpProjectId)
            }
            ACTION_SEND_FRAME -> {
                val payload = intent.getStringExtra(EXTRA_PAYLOAD).orEmpty()
                val echo = intent.getStringExtra(EXTRA_ECHO_TEXT).orEmpty()
                if (payload.isNotBlank()) {
                    sendFrame(payload, echo.ifBlank { null })
                }
            }
            ACTION_PING -> {
                sendFrame(TermuxWebSocketProtocol.encodePingFrame())
            }
            ACTION_DISCONNECT -> {
                disconnectAndStop()
            }
        }
        return START_NOT_STICKY
    }

    fun connect(
        rawAgentUrl: String,
        bearerToken: String = "",
        googleSub: String = "",
        virtualAlias: String = "",
        gcpProjectId: String = ""
    ) {
        val resolvedUrl = try {
            TermuxWebSocketProtocol.resolveWebSocketUrl(rawAgentUrl)
        } catch (e: Exception) {
            val errMsg = e.localizedMessage ?: "Invalid WebSocket URL"
            TermuxWebSocketBus.updateStatus {
                it.copy(
                    connectionState = TermuxWsConnectionState.ERROR,
                    lastError = errMsg,
                    isForegroundActive = foregroundStarted
                )
            }
            TermuxWebSocketBus.publishMessage(TermuxWsStreamKind.STDERR, errMsg)
            return
        }

        manualDisconnectRequested = false
        reconnectJob?.cancel()
        activeConfig = ConnectionConfig(
            wsUrl = resolvedUrl,
            bearerToken = bearerToken,
            googleSub = googleSub,
            virtualAlias = virtualAlias,
            gcpProjectId = gcpProjectId
        )

        promoteToForeground("Termux CLI 接続準備中 ($resolvedUrl)")
        openWebSocketInternal(activeConfig!!, attempt = 0)
    }

    fun sendFrame(payload: String, echoText: String? = null): Boolean {
        if (!echoText.isNullOrBlank()) {
            TermuxWebSocketBus.publishMessage(TermuxWsStreamKind.STDIN, echoText)
        }
        val socket = activeWebSocket
        if (socket != null && TermuxWebSocketBus.status.value.connectionState == TermuxWsConnectionState.CONNECTED) {
            val accepted = socket.send(payload)
            if (accepted) return true
        }
        if (pendingOutboundQueue.size < MAX_PENDING_QUEUE) {
            pendingOutboundQueue.add(payload)
        }
        return false
    }

    fun disconnectAndStop() {
        manualDisconnectRequested = true
        reconnectJob?.cancel()
        heartbeatJob?.cancel()
        pendingOutboundQueue.clear()
        runCatching { activeWebSocket?.close(1000, "Client disconnected") }
        activeWebSocket = null

        TermuxWebSocketBus.updateStatus {
            it.copy(
                connectionState = TermuxWsConnectionState.DISCONNECTED,
                reconnectAttempt = 0,
                isForegroundActive = false
            )
        }
        TermuxWebSocketBus.publishMessage(
            TermuxWsStreamKind.SYSTEM,
            "Termux AntiGravityAgent WebSocket を切断しました。"
        )
        demoteForeground()
        stopSelf()
    }

    private fun openWebSocketInternal(config: ConnectionConfig, attempt: Int) {
        runCatching { activeWebSocket?.cancel() }
        activeWebSocket = null

        TermuxWebSocketBus.updateStatus {
            it.copy(
                connectionState = if (attempt == 0) TermuxWsConnectionState.CONNECTING else TermuxWsConnectionState.RECONNECTING,
                wsUrl = config.wsUrl,
                virtualAlias = config.virtualAlias,
                reconnectAttempt = attempt,
                lastError = null,
                isForegroundActive = foregroundStarted
            )
        }

        val reqBuilder = Request.Builder()
            .url(config.wsUrl)
            .apply {
                if (config.googleSub.isNotBlank()) header("X-Google-Sub", config.googleSub)
                if (config.virtualAlias.isNotBlank()) header("X-Virtual-Alias", config.virtualAlias)
                if (config.gcpProjectId.isNotBlank()) header("X-GCP-Project", config.gcpProjectId)
                if (config.bearerToken.isNotBlank()) header("Authorization", "Bearer ${config.bearerToken}")
            }

        val listener = object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                if (manualDisconnectRequested) {
                    webSocket.close(1000, "Disconnected")
                    return
                }
                activeWebSocket = webSocket
                TermuxWebSocketBus.updateStatus {
                    it.copy(
                        connectionState = TermuxWsConnectionState.CONNECTED,
                        wsUrl = config.wsUrl,
                        virtualAlias = config.virtualAlias,
                        reconnectAttempt = 0,
                        lastError = null,
                        isForegroundActive = foregroundStarted
                    )
                }
                TermuxWebSocketBus.publishMessage(
                    TermuxWsStreamKind.SYSTEM,
                    "Termux AntiGravityAgent WebSocket 接続完了 (${config.wsUrl})"
                )
                updateNotification("接続中: ${config.wsUrl}")
                flushOutboundQueue(webSocket)
                startHeartbeatLoop()
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                val parsed = TermuxWebSocketProtocol.parseIncomingFrame(text)
                if (parsed.pongLatencyMs != null || parsed.agentVersion != null) {
                    TermuxWebSocketBus.updateStatus { current ->
                        current.copy(
                            lastLatencyMs = parsed.pongLatencyMs ?: current.lastLatencyMs,
                            agentVersion = parsed.agentVersion ?: current.agentVersion
                        )
                    }
                }
                if (parsed.stream != TermuxWsStreamKind.HEARTBEAT) {
                    TermuxWebSocketBus.publishMessage(
                        stream = parsed.stream,
                        text = parsed.text,
                        exitCode = parsed.exitCode,
                        rawJson = text
                    )
                }
            }

            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                webSocket.close(code, reason)
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                if (activeWebSocket === webSocket) activeWebSocket = null
                heartbeatJob?.cancel()
                if (!manualDisconnectRequested) {
                    scheduleReconnect(config, "WebSocket closed ($code: ${reason.ifBlank { "no reason" }})")
                }
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                if (activeWebSocket === webSocket) activeWebSocket = null
                heartbeatJob?.cancel()
                if (!manualDisconnectRequested) {
                    val detail = t.localizedMessage ?: response?.message ?: "WebSocket connection failed"
                    scheduleReconnect(config, detail)
                }
            }
        }

        activeWebSocket = webSocketConnector.open(reqBuilder.build(), listener)
    }

    private fun flushOutboundQueue(webSocket: WebSocket) {
        while (true) {
            val next = pendingOutboundQueue.poll() ?: break
            if (!webSocket.send(next)) {
                pendingOutboundQueue.add(next)
                break
            }
        }
    }

    private fun startHeartbeatLoop() {
        heartbeatJob?.cancel()
        heartbeatJob = serviceScope.launch {
            while (isActive && !manualDisconnectRequested) {
                delay(HEARTBEAT_INTERVAL_MS)
                val sock = activeWebSocket ?: break
                sock.send(TermuxWebSocketProtocol.encodePingFrame())
            }
        }
    }

    private fun scheduleReconnect(config: ConnectionConfig, errorDetail: String) {
        val nextAttempt = (TermuxWebSocketBus.status.value.reconnectAttempt + 1).coerceAtMost(10)
        val backoffSec = (1L shl (nextAttempt - 1).coerceAtMost(4)).coerceIn(2L, 30L)

        TermuxWebSocketBus.updateStatus {
            it.copy(
                connectionState = TermuxWsConnectionState.RECONNECTING,
                reconnectAttempt = nextAttempt,
                lastError = errorDetail,
                isForegroundActive = foregroundStarted
            )
        }
        TermuxWebSocketBus.publishMessage(
            TermuxWsStreamKind.STDERR,
            "Termux WebSocket 切断: $errorDetail (${backoffSec}秒後に再接続 #$nextAttempt)"
        )
        updateNotification("再接続待機中 (#$nextAttempt): ${config.wsUrl}")

        reconnectJob?.cancel()
        reconnectJob = serviceScope.launch {
            delay(backoffSec * 1000L)
            if (!manualDisconnectRequested && activeConfig == config) {
                openWebSocketInternal(config, nextAttempt)
            }
        }
    }

    private fun promoteToForeground(statusText: String) {
        val notification = buildNotification(statusText)
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
                )
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
            foregroundStarted = true
            TermuxWebSocketBus.updateStatus { it.copy(isForegroundActive = true) }
        }.onFailure { err ->
            Log.w(TAG, "Foreground promotion skipped or restricted", err)
        }
    }

    private fun demoteForeground() {
        if (!foregroundStarted) return
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE)
            } else {
                @Suppress("DEPRECATION")
                stopForeground(true)
            }
        }
        foregroundStarted = false
    }

    private fun updateNotification(statusText: String) {
        if (!foregroundStarted) return
        val nm = getSystemService(NotificationManager::class.java) ?: return
        nm.notify(NOTIFICATION_ID, buildNotification(statusText))
    }

    private fun ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(NotificationManager::class.java) ?: return
            val channel = NotificationChannel(
                CHANNEL_ID,
                getString(R.string.termux_ws_channel_name),
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = getString(R.string.termux_ws_channel_description)
                setShowBadge(false)
            }
            nm.createNotificationChannel(channel)
        }
    }

    private fun buildNotification(statusText: String): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val openPending = PendingIntent.getActivity(
            this,
            101,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val disconnectIntent = Intent(this, TermuxWebSocketService::class.java).apply {
            action = ACTION_DISCONNECT
        }
        val disconnectPending = PendingIntent.getService(
            this,
            102,
            disconnectIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_launcher_foreground)
            .setContentTitle(getString(R.string.termux_ws_notification_title))
            .setContentText(statusText)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(openPending)
            .addAction(0, getString(R.string.termux_ws_action_disconnect), disconnectPending)
            .build()
    }

    override fun onDestroy() {
        manualDisconnectRequested = true
        reconnectJob?.cancel()
        heartbeatJob?.cancel()
        runCatching { activeWebSocket?.cancel() }
        activeWebSocket = null
        serviceScope.cancel()
        foregroundStarted = false
        super.onDestroy()
    }

    companion object {
        const val ACTION_CONNECT = "com.example.terminal.action.WS_CONNECT"
        const val ACTION_SEND_FRAME = "com.example.terminal.action.WS_SEND_FRAME"
        const val ACTION_PING = "com.example.terminal.action.WS_PING"
        const val ACTION_DISCONNECT = "com.example.terminal.action.WS_DISCONNECT"

        const val EXTRA_AGENT_URL = "extra_agent_url"
        const val EXTRA_BEARER_TOKEN = "extra_bearer_token"
        const val EXTRA_GOOGLE_SUB = "extra_google_sub"
        const val EXTRA_VIRTUAL_ALIAS = "extra_virtual_alias"
        const val EXTRA_GCP_PROJECT_ID = "extra_gcp_project_id"
        const val EXTRA_PAYLOAD = "extra_payload"
        const val EXTRA_ECHO_TEXT = "extra_echo_text"

        private const val CHANNEL_ID = "antigravity_termux_ws"
        private const val NOTIFICATION_ID = 48787
        private const val HEARTBEAT_INTERVAL_MS = 20_000L
        private const val MAX_PENDING_QUEUE = 32
    }
}
