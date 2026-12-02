package com.example.terminal

import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import java.util.concurrent.atomic.AtomicLong

/**
 * Process-wide reactive bus connecting TermuxWebSocketService, Jetpack Compose UI (HubViewModel),
 * and the Android WebView WebTerminal (@JavascriptInterface bridge).
 */
object TermuxWebSocketBus {
    private val nextMsgId = AtomicLong(1L)

    private val _status = MutableStateFlow(TermuxWsStatusSnapshot())
    val status: StateFlow<TermuxWsStatusSnapshot> = _status.asStateFlow()

    private val _messages = MutableStateFlow<List<TermuxWsMessage>>(emptyList())
    val messages: StateFlow<List<TermuxWsMessage>> = _messages.asStateFlow()

    private val _events = MutableSharedFlow<TermuxWsMessage>(
        replay = 0,
        extraBufferCapacity = 128
    )
    val events: SharedFlow<TermuxWsMessage> = _events.asSharedFlow()

    internal fun updateStatus(transform: (TermuxWsStatusSnapshot) -> TermuxWsStatusSnapshot) {
        _status.update(transform)
    }

    internal fun publishMessage(
        stream: TermuxWsStreamKind,
        text: String,
        exitCode: Int? = null,
        rawJson: String? = null,
        timestampMs: Long = System.currentTimeMillis()
    ): TermuxWsMessage {
        val msg = TermuxWsMessage(
            id = nextMsgId.getAndIncrement(),
            timestampMs = timestampMs,
            stream = stream,
            text = text,
            exitCode = exitCode,
            rawJson = rawJson
        )
        _messages.update { existing -> (existing + msg).takeLast(250) }
        _events.tryEmit(msg)
        return msg
    }

    fun clearHistory() {
        _messages.value = emptyList()
    }

    fun startConnect(
        context: Context,
        agentUrl: String,
        bearerToken: String = "",
        googleSub: String = "",
        virtualAlias: String = "",
        gcpProjectId: String = ""
    ) {
        val intent = Intent(context, TermuxWebSocketService::class.java).apply {
            action = TermuxWebSocketService.ACTION_CONNECT
            putExtra(TermuxWebSocketService.EXTRA_AGENT_URL, agentUrl)
            putExtra(TermuxWebSocketService.EXTRA_BEARER_TOKEN, bearerToken)
            putExtra(TermuxWebSocketService.EXTRA_GOOGLE_SUB, googleSub)
            putExtra(TermuxWebSocketService.EXTRA_VIRTUAL_ALIAS, virtualAlias)
            putExtra(TermuxWebSocketService.EXTRA_GCP_PROJECT_ID, gcpProjectId)
        }
        ContextCompat.startForegroundService(context, intent)
    }

    fun sendFrame(context: Context, payload: String, echoText: String? = null) {
        val intent = Intent(context, TermuxWebSocketService::class.java).apply {
            action = TermuxWebSocketService.ACTION_SEND_FRAME
            putExtra(TermuxWebSocketService.EXTRA_PAYLOAD, payload)
            if (!echoText.isNullOrBlank()) {
                putExtra(TermuxWebSocketService.EXTRA_ECHO_TEXT, echoText)
            }
        }
        context.startService(intent)
    }

    fun sendCommand(
        context: Context,
        command: String,
        googleSub: String = "",
        virtualAlias: String = "",
        gcpProjectId: String = ""
    ) {
        val frame = TermuxWebSocketProtocol.encodeStdinFrame(
            command = command,
            googleSub = googleSub,
            virtualAlias = virtualAlias,
            gcpProjectId = gcpProjectId
        )
        sendFrame(context, frame, echoText = command)
    }

    fun sendInterrupt(context: Context) {
        val frame = TermuxWebSocketProtocol.encodeInterruptFrame()
        sendFrame(context, frame, echoText = "^C (SIGINT)")
    }

    fun disconnect(context: Context) {
        val intent = Intent(context, TermuxWebSocketService::class.java).apply {
            action = TermuxWebSocketService.ACTION_DISCONNECT
        }
        context.startService(intent)
    }
}
