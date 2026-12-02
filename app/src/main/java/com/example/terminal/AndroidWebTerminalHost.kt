package com.example.terminal

import android.annotation.SuppressLint
import android.content.Context
import android.net.Uri
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import kotlinx.coroutines.flow.collectLatest
import org.json.JSONObject

/**
 * Exposes TermuxWebSocketService real-time streams to the WebTerminal running inside Android WebView,
 * allowing dev.gc2223.com/terminal to communicate seamlessly with local Termux AntiGravityAgent CLI
 * without browser mixed-content or CORS blocks.
 */
class AndroidTermuxWsBridge(
    private val context: Context,
    private val defaultAgentUrlProvider: () -> String,
    private val defaultBearerTokenProvider: () -> String,
    private val googleSubProvider: () -> String,
    private val virtualAliasProvider: () -> String,
    private val gcpProjectIdProvider: () -> String
) {
    private val appContext = context.applicationContext

    @JavascriptInterface
    fun connect(wsUrl: String?, token: String?) {
        val targetUrl = wsUrl?.trim().orEmpty().ifBlank { defaultAgentUrlProvider() }
        val targetToken = token?.trim().orEmpty().ifBlank { defaultBearerTokenProvider() }
        TermuxWebSocketBus.startConnect(
            context = appContext,
            agentUrl = targetUrl,
            bearerToken = targetToken,
            googleSub = googleSubProvider(),
            virtualAlias = virtualAliasProvider(),
            gcpProjectId = gcpProjectIdProvider()
        )
    }

    @JavascriptInterface
    fun disconnect() {
        TermuxWebSocketBus.disconnect(appContext)
    }

    @JavascriptInterface
    fun sendCommand(command: String?) {
        val clean = command.orEmpty().trim()
        if (clean.isBlank()) return
        TermuxWebSocketBus.sendCommand(
            context = appContext,
            command = clean,
            googleSub = googleSubProvider(),
            virtualAlias = virtualAliasProvider(),
            gcpProjectId = gcpProjectIdProvider()
        )
    }

    @JavascriptInterface
    fun sendRawJson(jsonPayload: String?) {
        val clean = jsonPayload.orEmpty().trim()
        if (clean.isBlank()) return
        TermuxWebSocketBus.sendFrame(appContext, clean)
    }

    @JavascriptInterface
    fun sendInterrupt() {
        TermuxWebSocketBus.sendInterrupt(appContext)
    }

    @JavascriptInterface
    fun getStatusJson(): String {
        val snap = TermuxWebSocketBus.status.value
        return JSONObject().apply {
            put("connectionState", snap.connectionState.name)
            put("label", snap.connectionState.label)
            put("wsUrl", snap.wsUrl)
            put("virtualAlias", snap.virtualAlias)
            put("reconnectAttempt", snap.reconnectAttempt)
            put("lastLatencyMs", snap.lastLatencyMs ?: JSONObject.NULL)
            put("lastError", snap.lastError ?: "")
            put("agentVersion", snap.agentVersion)
            put("isForegroundActive", snap.isForegroundActive)
        }.toString()
    }
}

@SuppressLint("SetJavaScriptEnabled")
@Composable
fun AndroidWebTerminalView(
    portalUrl: String,
    bridge: AndroidTermuxWsBridge,
    modifier: Modifier = Modifier
) {
    var attachedWebView by remember { mutableStateOf<WebView?>(null) }

    LaunchedEffect(attachedWebView) {
        val view = attachedWebView ?: return@LaunchedEffect
        TermuxWebSocketBus.events.collect { msg ->
            val payload = JSONObject().apply {
                put("type", "message")
                put("id", msg.id)
                put("stream", msg.stream.name)
                put("text", msg.text)
                put("exitCode", msg.exitCode ?: JSONObject.NULL)
                put("timestampMs", msg.timestampMs)
            }.toString()
            val quoted = JSONObject.quote(payload)
            view.evaluateJavascript(
                "window.onAndroidTermuxWsEvent && window.onAndroidTermuxWsEvent(JSON.parse($quoted));",
                null
            )
        }
    }

    LaunchedEffect(attachedWebView) {
        val view = attachedWebView ?: return@LaunchedEffect
        TermuxWebSocketBus.status.collectLatest { snap ->
            val payload = JSONObject().apply {
                put("type", "status")
                put("connectionState", snap.connectionState.name)
                put("label", snap.connectionState.label)
                put("wsUrl", snap.wsUrl)
                put("lastLatencyMs", snap.lastLatencyMs ?: JSONObject.NULL)
                put("lastError", snap.lastError ?: "")
                put("agentVersion", snap.agentVersion)
            }.toString()
            val quoted = JSONObject.quote(payload)
            view.evaluateJavascript(
                "window.onAndroidTermuxWsEvent && window.onAndroidTermuxWsEvent(JSON.parse($quoted));",
                null
            )
        }
    }

    AndroidView(
        modifier = modifier,
        factory = { ctx ->
            WebView(ctx).apply {
                settings.javaScriptEnabled = true
                settings.domStorageEnabled = true
                settings.allowFileAccess = false
                settings.allowContentAccess = false
                settings.cacheMode = WebSettings.LOAD_DEFAULT
                webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(
                        view: WebView?,
                        request: WebResourceRequest?
                    ): Boolean {
                        val host = request?.url?.host?.lowercase().orEmpty()
                        return host != "dev.gc2223.com" && host != "gc2223.com"
                    }
                }
                addJavascriptInterface(bridge, "AndroidTermuxWsBridge")
                val parsed = Uri.parse(portalUrl)
                val safeHost = parsed.host?.lowercase().orEmpty()
                val target = if (safeHost == "dev.gc2223.com" || safeHost == "gc2223.com") {
                    portalUrl
                } else {
                    "https://dev.gc2223.com/terminal"
                }
                loadUrl(target)
                attachedWebView = this
            }
        },
        onRelease = { view ->
            if (attachedWebView === view) attachedWebView = null
            view.removeJavascriptInterface("AndroidTermuxWsBridge")
            view.destroy()
        }
    )
}
