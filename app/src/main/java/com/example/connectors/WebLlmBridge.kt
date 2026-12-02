package com.example.connectors

import android.annotation.SuppressLint
import android.webkit.JavascriptInterface
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap

data class WebLlmRuntimeState(
    val webViewAttached: Boolean = false,
    val webGpuSupported: Boolean? = null,
    val engineReady: Boolean = false,
    val isLoadingModel: Boolean = false,
    val loadedModelId: String = "",
    val detail: String = "WebView 未起動（WebLLM タブまたは生成実行時に自動検出）"
)

/**
 * Coordinates real WebGPU/WASM WebLLM probes and chat inference via an in-app Android WebView.
 * Never returns simulated responses when WebGPU or a model engine is unavailable.
 */
object WebLlmBridgeController {
    private val _state = MutableStateFlow(WebLlmRuntimeState())
    val state: StateFlow<WebLlmRuntimeState> = _state.asStateFlow()

    @Volatile
    private var activeWebView: WebView? = null
    private val pendingCompletions = ConcurrentHashMap<String, CompletableDeferred<Result<String>>>()

    internal fun attachWebView(webView: WebView) {
        activeWebView = webView
        _state.value = _state.value.copy(
            webViewAttached = true,
            detail = "Android WebView 接続済み・WebGPU 確認中..."
        )
    }

    internal fun detachWebView(webView: WebView) {
        if (activeWebView === webView) {
            activeWebView = null
            _state.value = _state.value.copy(
                webViewAttached = false,
                engineReady = false,
                detail = "WebView デタッチ済み"
            )
        }
    }

    @JavascriptInterface
    fun onCapabilities(webGpuSupported: Boolean, adapterInfo: String) {
        _state.value = _state.value.copy(
            webGpuSupported = webGpuSupported,
            detail = if (webGpuSupported) {
                "WebGPU 利用可能 ($adapterInfo)"
            } else {
                "この端末の WebView は WebGPU 非対応です (外部 WebLLM Bridge URL を指定可能)"
            }
        )
    }

    @JavascriptInterface
    fun onModelProgress(modelId: String, progressText: String, ready: Boolean) {
        _state.value = _state.value.copy(
            isLoadingModel = !ready,
            engineReady = ready,
            loadedModelId = if (ready) modelId else _state.value.loadedModelId,
            detail = if (ready) "WebLLM Ready: $modelId" else progressText
        )
    }

    @JavascriptInterface
    fun onCompletionResult(requestId: String, ok: Boolean, textOrError: String) {
        val deferred = pendingCompletions.remove(requestId) ?: return
        if (ok) {
            deferred.complete(Result.success(textOrError))
        } else {
            deferred.complete(Result.failure(IllegalStateException(textOrError)))
        }
    }

    suspend fun loadModel(modelId: String): Result<String> = withContext(Dispatchers.Main) {
        val view = activeWebView
            ?: return@withContext Result.failure(IllegalStateException("WebLLM WebView がマウントされていません"))
        val cleanModel = modelId.trim().ifBlank { "Llama-3.2-1B-Instruct-q4f16_1-MLC" }
        _state.value = _state.value.copy(isLoadingModel = true, detail = "WebLLM モデル読込中: $cleanModel")
        val quoted = JSONObject.quote(cleanModel)
        view.evaluateJavascript("window.antigravityLoadWebLlm && window.antigravityLoadWebLlm($quoted);", null)
        Result.success("WebLLM 初期化開始 ($cleanModel)")
    }

    suspend fun generateChat(prompt: String, modelId: String): Result<String> {
        val view = withContext(Dispatchers.Main) { activeWebView }
            ?: return Result.failure(IllegalStateException("WebLLM WebView が未起動です。下の「WebLLM エンジン起動」を押すか Bridge URL を設定してください。"))
        val current = _state.value
        if (current.webGpuSupported == false) {
            return Result.failure(IllegalStateException("この端末の WebView は WebGPU 非対応です。Local LLM または外部 WebLLM Bridge URL を利用してください。"))
        }
        val reqId = "wllm_${System.currentTimeMillis()}"
        val deferred = CompletableDeferred<Result<String>>()
        pendingCompletions[reqId] = deferred
        val escapedReq = JSONObject.quote(reqId)
        val escapedPrompt = JSONObject.quote(prompt)
        val escapedModel = JSONObject.quote(modelId.ifBlank { current.loadedModelId.ifBlank { "Llama-3.2-1B-Instruct-q4f16_1-MLC" } })

        withContext(Dispatchers.Main) {
            view.evaluateJavascript(
                "window.antigravityRunWebLlm && window.antigravityRunWebLlm($escapedReq, $escapedPrompt, $escapedModel);",
                null
            )
        }
        return try {
            withTimeout(90_000L) { deferred.await() }
        } catch (e: Exception) {
            pendingCompletions.remove(reqId)
            Result.failure(e)
        }
    }
}

private const val WEBLLM_BRIDGE_HTML = """<!doctype html>
<html>
<head><meta charset="utf-8" /></head>
<body>
<script type="module">
let engine = null;
let loadedModel = "";
(async () => {
  try {
    if (!navigator.gpu) {
      AndroidWebLlm.onCapabilities(false, "navigator.gpu unavailable");
      return;
    }
    const adapter = await navigator.gpu.requestAdapter();
    AndroidWebLlm.onCapabilities(Boolean(adapter), adapter ? "WebGPU Adapter OK" : "No GPU adapter");
  } catch (e) {
    AndroidWebLlm.onCapabilities(false, String(e));
  }
})();

window.antigravityLoadWebLlm = async (modelId) => {
  try {
    if (!navigator.gpu) {
      AndroidWebLlm.onCapabilities(false, "navigator.gpu unavailable");
      return;
    }
    const webllm = await import("https://esm.run/@mlc-ai/web-llm");
    engine = await webllm.CreateMLCEngine(modelId, {
      initProgressCallback: (report) => {
        AndroidWebLlm.onModelProgress(modelId, report?.text || "Loading WebLLM...", false);
      }
    });
    loadedModel = modelId;
    AndroidWebLlm.onModelProgress(modelId, "WebLLM Ready", true);
  } catch (e) {
    AndroidWebLlm.onModelProgress(modelId, "WebLLM load error: " + String(e), false);
  }
};

window.antigravityRunWebLlm = async (reqId, prompt, modelId) => {
  try {
    if (!engine || loadedModel !== modelId) {
      await window.antigravityLoadWebLlm(modelId);
    }
    if (!engine) {
      AndroidWebLlm.onCompletionResult(reqId, false, "WebLLM engine failed to initialize");
      return;
    }
    const reply = await engine.chat.completions.create({
      messages: [{ role: "user", content: prompt }]
    });
    const text = reply?.choices?.[0]?.message?.content || "";
    AndroidWebLlm.onCompletionResult(reqId, true, text);
  } catch (e) {
    AndroidWebLlm.onCompletionResult(reqId, false, String(e));
  }
};
</script>
</body>
</html>
"""

@SuppressLint("SetJavaScriptEnabled")
@Composable
fun WebLlmRuntimeHost(
    modifier: Modifier = Modifier
) {
    val controller = remember { WebLlmBridgeController }
    AndroidView(
        modifier = modifier,
        factory = { ctx ->
            WebView(ctx).apply {
                settings.javaScriptEnabled = true
                settings.domStorageEnabled = true
                settings.cacheMode = WebSettings.LOAD_DEFAULT
                webViewClient = WebViewClient()
                addJavascriptInterface(controller, "AndroidWebLlm")
                loadDataWithBaseURL("https://gc2223.com/", WEBLLM_BRIDGE_HTML, "text/html", "UTF-8", null)
                controller.attachWebView(this)
            }
        },
        onRelease = { view ->
            controller.detachWebView(view)
            view.destroy()
        }
    )
}
