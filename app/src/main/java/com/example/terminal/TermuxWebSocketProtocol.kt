package com.example.terminal

import org.json.JSONObject
import java.net.URI

enum class TermuxWsConnectionState(val label: String) {
    DISCONNECTED("未接続"),
    CONNECTING("接続中"),
    CONNECTED("リアルタイム接続中"),
    RECONNECTING("再接続待機中"),
    ERROR("接続エラー")
}

enum class TermuxWsStreamKind {
    SYSTEM,
    STDIN,
    STDOUT,
    STDERR,
    AGENT_EVENT,
    HEARTBEAT
}

data class TermuxWsMessage(
    val id: Long,
    val timestampMs: Long,
    val stream: TermuxWsStreamKind,
    val text: String,
    val exitCode: Int? = null,
    val rawJson: String? = null
)

data class TermuxWsStatusSnapshot(
    val connectionState: TermuxWsConnectionState = TermuxWsConnectionState.DISCONNECTED,
    val wsUrl: String = "ws://127.0.0.1:8787/ws",
    val virtualAlias: String = "",
    val reconnectAttempt: Int = 0,
    val lastLatencyMs: Long? = null,
    val lastError: String? = null,
    val agentVersion: String = "",
    val isForegroundActive: Boolean = false
)

data class ParsedTermuxWsFrame(
    val stream: TermuxWsStreamKind,
    val text: String,
    val exitCode: Int? = null,
    val pongLatencyMs: Long? = null,
    val agentVersion: String? = null,
    val eventType: String = "message"
)

object TermuxWebSocketProtocol {

    private val loopbackHosts = setOf("127.0.0.1", "localhost", "::1", "[::1]")

    fun resolveWebSocketUrl(rawUrl: String): String {
        val trimmed = rawUrl.trim().ifBlank { "http://127.0.0.1:8787" }
        val normalizedInput = when {
            trimmed.startsWith("ws://", ignoreCase = true) -> trimmed
            trimmed.startsWith("wss://", ignoreCase = true) -> trimmed
            trimmed.startsWith("http://", ignoreCase = true) -> "ws://" + trimmed.removeRange(0, 7)
            trimmed.startsWith("https://", ignoreCase = true) -> "wss://" + trimmed.removeRange(0, 8)
            else -> {
                val lower = trimmed.lowercase()
                val isLoopback = lower.startsWith("127.0.0.1") ||
                    lower.startsWith("localhost") ||
                    lower.startsWith("[::1]")
                if (isLoopback) "ws://$trimmed" else "wss://$trimmed"
            }
        }

        val uri = runCatching { URI(normalizedInput) }.getOrElse {
            throw IllegalArgumentException("不正な Termux WebSocket URL です: $rawUrl")
        }
        val scheme = uri.scheme?.lowercase().orEmpty()
        val host = uri.host?.lowercase().orEmpty()
        require(scheme == "ws" || scheme == "wss") {
            "WebSocket スキームは ws:// または wss:// である必要があります"
        }
        require(host.isNotBlank()) { "WebSocket ホスト名が空です" }
        if (scheme == "ws" && host !in loopbackHosts) {
            throw IllegalArgumentException("非ローカル接続 ($host) には暗号化 wss:// が必須です")
        }

        val path = uri.rawPath.orEmpty()
        val finalPath = when {
            path.isBlank() || path == "/" -> "/ws"
            else -> path
        }
        val portPart = if (uri.port > 0) ":${uri.port}" else ""
        val queryPart = if (!uri.rawQuery.isNullOrBlank()) "?${uri.rawQuery}" else ""
        return "$scheme://$host$portPart$finalPath$queryPart"
    }

    fun encodeStdinFrame(
        command: String,
        googleSub: String,
        virtualAlias: String,
        gcpProjectId: String = "",
        timestampMs: Long = System.currentTimeMillis()
    ): String = JSONObject().apply {
        put("type", "stdin")
        put("command", command)
        put("googleSub", googleSub)
        put("virtualAlias", virtualAlias)
        if (gcpProjectId.isNotBlank()) put("gcpProjectId", gcpProjectId)
        put("timestamp", timestampMs)
    }.toString()

    fun encodePresetFrame(
        presetId: String,
        workdir: String = "",
        googleSub: String,
        virtualAlias: String,
        timestampMs: Long = System.currentTimeMillis()
    ): String = JSONObject().apply {
        put("type", "preset")
        put("preset", presetId)
        if (workdir.isNotBlank()) put("workdir", workdir.trim())
        put("googleSub", googleSub)
        put("virtualAlias", virtualAlias)
        put("timestamp", timestampMs)
    }.toString()

    fun encodePingFrame(sentAtMs: Long = System.currentTimeMillis()): String = JSONObject().apply {
        put("type", "ping")
        put("sentAtMs", sentAtMs)
    }.toString()

    fun encodeInterruptFrame(timestampMs: Long = System.currentTimeMillis()): String = JSONObject().apply {
        put("type", "signal")
        put("signal", "SIGINT")
        put("timestamp", timestampMs)
    }.toString()

    fun parseIncomingFrame(
        rawText: String,
        nowMs: Long = System.currentTimeMillis()
    ): ParsedTermuxWsFrame {
        val trimmed = rawText.trim()
        val json = runCatching { JSONObject(trimmed) }.getOrNull()
        if (json == null) {
            return ParsedTermuxWsFrame(
                stream = TermuxWsStreamKind.STDOUT,
                text = rawText,
                eventType = "stdout"
            )
        }

        val type = json.optString("type", "").trim().lowercase()
        val version = json.optString("version", "").trim().takeIf { it.isNotBlank() }

        return when (type) {
            "pong", "heartbeat" -> {
                val sentAt = json.optLong("sentAtMs", 0L)
                val latency = if (sentAt > 0L && nowMs >= sentAt) (nowMs - sentAt) else null
                ParsedTermuxWsFrame(
                    stream = TermuxWsStreamKind.HEARTBEAT,
                    text = if (latency != null) "pong (${latency}ms)" else "pong",
                    pongLatencyMs = latency,
                    agentVersion = version,
                    eventType = "pong"
                )
            }
            "stderr", "error" -> {
                val msg = json.optString("data").ifBlank {
                    json.optString("stderr").ifBlank {
                        json.optString("error").ifBlank {
                            json.optString("message").ifBlank { trimmed }
                        }
                    }
                }
                ParsedTermuxWsFrame(
                    stream = TermuxWsStreamKind.STDERR,
                    text = msg,
                    exitCode = if (json.has("exitCode") && !json.isNull("exitCode")) json.optInt("exitCode") else null,
                    agentVersion = version,
                    eventType = "stderr"
                )
            }
            "exit" -> {
                val code = json.optInt("exitCode", 0)
                val summary = json.optString("message").ifBlank {
                    "[Termux process exited with code $code]"
                }
                ParsedTermuxWsFrame(
                    stream = if (code == 0) TermuxWsStreamKind.AGENT_EVENT else TermuxWsStreamKind.STDERR,
                    text = summary,
                    exitCode = code,
                    agentVersion = version,
                    eventType = "exit"
                )
            }
            "welcome", "status", "agent_event" -> {
                val msg = json.optString("message").ifBlank {
                    json.optString("summary").ifBlank {
                        val agent = json.optString("agentName", "AntiGravityAgent")
                        val state = json.optString("state", "READY")
                        "$agent ($state${if (version != null) " v$version" else ""})"
                    }
                }
                ParsedTermuxWsFrame(
                    stream = TermuxWsStreamKind.AGENT_EVENT,
                    text = msg,
                    agentVersion = version,
                    eventType = type
                )
            }
            else -> {
                val out = json.optString("data").ifBlank {
                    json.optString("stdout").ifBlank {
                        json.optString("text").ifBlank { trimmed }
                    }
                }
                val code = if (json.has("exitCode") && !json.isNull("exitCode")) json.optInt("exitCode") else null
                ParsedTermuxWsFrame(
                    stream = TermuxWsStreamKind.STDOUT,
                    text = out,
                    exitCode = code,
                    agentVersion = version,
                    eventType = if (type.isNotBlank()) type else "stdout"
                )
            }
        }
    }
}
