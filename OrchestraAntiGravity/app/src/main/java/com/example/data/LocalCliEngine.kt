package com.example.data

import android.content.Context
import android.os.Build
import com.example.auth.InMemoryOAuthSessionStore
import com.example.model.TermuxPresetCommand
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.TimeUnit

data class LocalCliTranscriptEntry(
    val id: Long,
    val command: String,
    val output: String,
    val exitCode: Int,
    val engineTag: String,
    val timestampLabel: String
)

data class LocalCliResult(
    val ok: Boolean,
    val exitCode: Int,
    val output: String,
    val engineTag: String,
    val cwdRelative: String,
    val clearRequested: Boolean = false
)

/**
 * 他ワークフロー連携（GCP / GitHub / Firebase / Termux）が一切ない環境でも
 * AntiGravity Hub APK 単体で稼働する端末内蔵ローカルCLIエンジン。
 */
class LocalCliEngine(
    context: Context,
    private val bridgeClient: CloudBridgeClient = CloudBridgeClient(),
    private val httpClient: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .build()
) {
    private val appContext = context.applicationContext
    val workspaceRoot: File = File(appContext.filesDir, "antigravity_workspace").apply { mkdirs() }
    private var currentDir: File = workspaceRoot
    private val envVars = linkedMapOf<String, String>()
    private val commandHistory = mutableListOf<String>()

    fun currentRelativeCwd(): String {
        val rootPath = workspaceRoot.canonicalPath
        val curPath = currentDir.canonicalPath
        if (curPath == rootPath) return "/"
        return curPath.removePrefix(rootPath).ifBlank { "/" }
    }

    fun listWorkspaceFiles(): List<Pair<String, Long>> {
        if (!workspaceRoot.exists()) return emptyList()
        val rootPath = workspaceRoot.canonicalPath
        return workspaceRoot.walkTopDown()
            .filter { it.isFile }
            .map { file ->
                val rel = file.canonicalPath.removePrefix(rootPath).trimStart(File.separatorChar)
                rel to file.length()
            }
            .sortedBy { it.first }
            .toList()
    }

    private fun resolveSafeFile(rawPath: String): File? {
        val trimmed = rawPath.trim()
        if (trimmed.isBlank()) return currentDir
        val target = if (trimmed.startsWith("/")) {
            File(workspaceRoot, trimmed.trimStart('/'))
        } else {
            File(currentDir, trimmed)
        }
        val rootCanonical = workspaceRoot.canonicalPath
        val targetCanonical = target.canonicalPath
        if (targetCanonical != rootCanonical && !targetCanonical.startsWith("$rootCanonical${File.separator}")) {
            return null
        }
        return File(targetCanonical)
    }

    suspend fun execute(
        rawCommand: String,
        gatewayUrl: String = "https://gc2223.com",
        termuxUrl: String = "http://127.0.0.1:8787",
        termuxToken: String = ""
    ): LocalCliResult = withContext(Dispatchers.IO) {
        val cmd = rawCommand.trim()
        if (cmd.isBlank()) {
            return@withContext LocalCliResult(
                ok = false,
                exitCode = 1,
                output = "コマンドを入力してください (`help` で一覧表示)",
                engineTag = "local-apk",
                cwdRelative = currentRelativeCwd()
            )
        }
        commandHistory.add(cmd)
        if (commandHistory.size > 200) commandHistory.removeAt(0)

        val parts = cmd.split(Regex("\\s+"))
        val base = parts[0].lowercase(Locale.ROOT)
        val session = InMemoryOAuthSessionStore.currentSession
        val senderEmail = session?.email.orEmpty().ifBlank { "unregistered@local" }
        val tenantAlias = session?.virtualAlias.orEmpty().ifBlank { "local@gc2223.com" }
        val bridgeKey = InMemoryOAuthSessionStore.gc2223BridgeKey

        fun ok(out: String, tag: String = "local-apk", clear: Boolean = false) = LocalCliResult(
            ok = true,
            exitCode = 0,
            output = out,
            engineTag = tag,
            cwdRelative = currentRelativeCwd(),
            clearRequested = clear
        )

        fun err(out: String, code: Int = 1, tag: String = "local-apk") = LocalCliResult(
            ok = false,
            exitCode = code,
            output = out,
            engineTag = tag,
            cwdRelative = currentRelativeCwd()
        )

        when (base) {
            "clear" -> return@withContext ok("画面をクリアしました。", clear = true)
            "history" -> return@withContext ok(
                commandHistory.mapIndexed { idx, line -> "${idx + 1}  $line" }.joinToString("\n")
            )
            "help", "?" -> return@withContext ok(
                buildString {
                    appendLine("=== AntiGravity Hub APK 内蔵ローカルCLI (外部連携不要・単体稼働) ===")
                    appendLine("Account : $tenantAlias (送信元: $senderEmail)")
                    appendLine("Root    : ${workspaceRoot.absolutePath}")
                    appendLine()
                    appendLine("[ファイル / ディレクトリ (100% オフライン単体動作)]")
                    appendLine("  pwd / cd <dir> / ls [dir] / mkdir <dir> / touch <file>")
                    appendLine("  write <file> <text> / append <file> <text> / cat <file>")
                    appendLine("  cp <src> <dst> / mv <src> <dst> / rm <file>")
                    appendLine("  grep <pattern> [file] / find [pattern] / head|tail|wc <file>")
                    appendLine()
                    appendLine("[システム / ユーティリティ]")
                    appendLine("  whoami / id / info / env / export K=V / echo <text>")
                    appendLine("  date / uname / sha256 <text> / json <raw> / curl <url>")
                    appendLine("  sh <cmd>        : Android ネイティブ /system/bin/sh 実行")
                    appendLine("  history / clear : 履歴表示・画面クリア")
                    appendLine()
                    appendLine("[任意クラウド / MCP / Termux 連携 (未設定でも上記は全動作)]")
                    appendLine("  mcp status | mcp tools | mcp call <tool> [json]")
                    appendLine("  cloud ls | cloud sync | cloud exec <cmd>")
                    appendLine("  termux status | termux run <preset>")
                }.trimEnd()
            )
            "whoami", "id", "info" -> {
                val files = listWorkspaceFiles()
                val totalBytes = files.sumOf { it.second }
                return@withContext ok(
                    buildString {
                        appendLine("Sender Email   : $senderEmail")
                        appendLine("Tenant Account : $tenantAlias")
                        appendLine("Auth Provider  : ${session?.provider ?: "local-email"}")
                        appendLine("Device         : ${Build.MANUFACTURER} ${Build.MODEL} (Android ${Build.VERSION.RELEASE})")
                        appendLine("Workspace Dir  : ${workspaceRoot.absolutePath}")
                        appendLine("Local Files    : ${files.size} files (${totalBytes} bytes)")
                        appendLine("External Deps  : 不要 (スタンドアロン内蔵CLI)")
                        appendLine("Bridge Key     : ${if (bridgeKey.isNotBlank()) "${bridgeKey.take(18)}..." else "(ローカルモード)"}")
                    }.trimEnd()
                )
            }
            "pwd" -> return@withContext ok(currentRelativeCwd())
            "date" -> {
                val fmt = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US).apply {
                    timeZone = TimeZone.getTimeZone("UTC")
                }
                return@withContext ok(fmt.format(Date()))
            }
            "uname" -> return@withContext ok(
                "AntiGravityHub-APK 3.6 Android/${Build.VERSION.RELEASE} (SDK ${Build.VERSION.SDK_INT}) ${Build.SUPPORTED_ABIS.firstOrNull() ?: "arm64"}"
            )
            "echo" -> return@withContext ok(cmd.substring(base.length).trim())
            "env" -> return@withContext ok(
                buildString {
                    appendLine("TENANT_ALIAS=$tenantAlias")
                    appendLine("SENDER_EMAIL=$senderEmail")
                    appendLine("WORKSPACE=${workspaceRoot.absolutePath}")
                    appendLine("PWD=${currentRelativeCwd()}")
                    appendLine("GATEWAY_URL=$gatewayUrl")
                    envVars.forEach { (k, v) -> appendLine("$k=$v") }
                }.trimEnd()
            )
            "export" -> {
                val assign = cmd.substring(base.length).trim()
                val idx = assign.indexOf('=')
                if (idx <= 0) return@withContext err("Usage: export KEY=VALUE")
                val k = assign.substring(0, idx).trim()
                val v = assign.substring(idx + 1).trim()
                envVars[k] = v
                return@withContext ok("$k=$v")
            }
            "cd" -> {
                val destArg = parts.getOrNull(1).orEmpty().ifBlank { "/" }
                val dest = resolveSafeFile(destArg)
                    ?: return@withContext err("cd: ワークスペース外への移動は禁止されています: $destArg")
                if (!dest.exists() || !dest.isDirectory) {
                    return@withContext err("cd: ディレクトリが存在しません: $destArg")
                }
                currentDir = dest
                return@withContext ok(currentRelativeCwd())
            }
            "mkdir" -> {
                val arg = parts.getOrNull(1) ?: return@withContext err("Usage: mkdir <dir>")
                val target = resolveSafeFile(arg) ?: return@withContext err("mkdir: 不正なパスです")
                return@withContext if (target.exists() || target.mkdirs()) {
                    ok("✅ mkdir: ${target.name}")
                } else {
                    err("mkdir: 作成失敗: $arg")
                }
            }
            "touch" -> {
                val arg = parts.getOrNull(1) ?: return@withContext err("Usage: touch <file>")
                val target = resolveSafeFile(arg) ?: return@withContext err("touch: 不正なパスです")
                target.parentFile?.mkdirs()
                if (!target.exists()) target.writeText("", Charsets.UTF_8)
                else target.setLastModified(System.currentTimeMillis())
                return@withContext ok("✅ touched ${target.name}")
            }
            "ls" -> {
                val arg = parts.getOrNull(1).orEmpty()
                val target = resolveSafeFile(arg) ?: return@withContext err("ls: 不正なパスです")
                if (!target.exists()) return@withContext err("ls: $arg: No such file or directory")
                if (target.isFile) return@withContext ok("${target.length()}B  ${target.name}")
                val children = target.listFiles().orEmpty().sortedWith(compareBy({ !it.isDirectory }, { it.name }))
                if (children.isEmpty()) {
                    return@withContext ok("(空です。`write memo.txt Hello AntiGravity` でファイルを作成できます)")
                }
                return@withContext ok(
                    children.joinToString("\n") { f ->
                        val type = if (f.isDirectory) "DIR " else "FILE"
                        val size = if (f.isDirectory) "-" else "${f.length()}B"
                        "$type  ${size.padStart(8)}  ${f.name}${if (f.isDirectory) "/" else ""}"
                    }
                )
            }
            "write", "append" -> {
                val arg = parts.getOrNull(1) ?: return@withContext err("Usage: $base <file> <content>")
                val target = resolveSafeFile(arg) ?: return@withContext err("$base: 不正なパスです")
                val content = cmd.replaceFirst(Regex("^$base\\s+\\S+\\s*", RegexOption.IGNORE_CASE), "")
                target.parentFile?.mkdirs()
                if (base == "append" && target.exists()) {
                    target.appendText("\n$content", Charsets.UTF_8)
                } else {
                    target.writeText(content, Charsets.UTF_8)
                }
                return@withContext ok("✅ Saved ${target.name} (${target.length()} bytes)")
            }
            "cat", "head", "tail", "wc" -> {
                val arg = parts.getOrNull(1) ?: return@withContext err("Usage: $base <file>")
                val target = resolveSafeFile(arg) ?: return@withContext err("$base: 不正なパスです")
                if (!target.exists() || !target.isFile) return@withContext err("$base: $arg: No such file")
                val text = target.readText(Charsets.UTF_8)
                return@withContext when (base) {
                    "cat" -> ok(text.ifEmpty { "(empty file)" })
                    "wc" -> {
                        val lines = if (text.isEmpty()) 0 else text.lines().size
                        val words = text.trim().takeIf { it.isNotEmpty() }?.split(Regex("\\s+"))?.size ?: 0
                        ok("$lines lines, $words words, ${text.toByteArray(Charsets.UTF_8).size} bytes  ${target.name}")
                    }
                    else -> {
                        val n = (parts.getOrNull(2)?.toIntOrNull() ?: 10).coerceIn(1, 200)
                        val all = text.lines()
                        val slice = if (base == "head") all.take(n) else all.takeLast(n)
                        ok(slice.joinToString("\n"))
                    }
                }
            }
            "rm" -> {
                val arg = parts.getOrNull(1) ?: return@withContext err("Usage: rm <file>")
                val target = resolveSafeFile(arg) ?: return@withContext err("rm: 不正なパスです")
                if (target.canonicalPath == workspaceRoot.canonicalPath) {
                    return@withContext err("rm: ワークスペースルートは削除できません")
                }
                if (!target.exists()) return@withContext err("rm: $arg: No such file")
                val deleted = target.deleteRecursively()
                return@withContext if (deleted) ok("🗑️ Removed $arg") else err("rm: 削除できませんでした: $arg")
            }
            "cp", "mv" -> {
                val srcArg = parts.getOrNull(1)
                val dstArg = parts.getOrNull(2)
                if (srcArg.isNullOrBlank() || dstArg.isNullOrBlank()) return@withContext err("Usage: $base <src> <dst>")
                val src = resolveSafeFile(srcArg) ?: return@withContext err("$base: 不正なソースパス")
                val dst = resolveSafeFile(dstArg) ?: return@withContext err("$base: 不正な宛先パス")
                if (!src.exists() || !src.isFile) return@withContext err("$base: $srcArg: No such file")
                dst.parentFile?.mkdirs()
                src.copyTo(dst, overwrite = true)
                if (base == "mv" && src.canonicalPath != dst.canonicalPath) src.delete()
                return@withContext ok("✅ $base: $srcArg -> $dstArg")
            }
            "find" -> {
                val pattern = parts.getOrNull(1).orEmpty().lowercase(Locale.ROOT)
                val matched = listWorkspaceFiles().filter { (rel, _) ->
                    pattern.isBlank() || rel.lowercase(Locale.ROOT).contains(pattern)
                }
                return@withContext ok(
                    if (matched.isEmpty()) "(一致するファイルはありません)"
                    else matched.joinToString("\n") { (rel, sz) -> "./$rel (${sz}B)" }
                )
            }
            "grep" -> {
                val pattern = parts.getOrNull(1).orEmpty()
                if (pattern.isBlank()) return@withContext err("Usage: grep <pattern> [file]")
                val fileArg = parts.getOrNull(2)
                val targets = if (!fileArg.isNullOrBlank()) {
                    val f = resolveSafeFile(fileArg) ?: return@withContext err("grep: 不正なパス")
                    if (f.isFile) listOf(f) else emptyList()
                } else {
                    workspaceRoot.walkTopDown().filter { it.isFile && it.length() <= 200_000 }.toList()
                }
                val rootPath = workspaceRoot.canonicalPath
                val hits = mutableListOf<String>()
                targets.forEach { file ->
                    val rel = file.canonicalPath.removePrefix(rootPath).trimStart(File.separatorChar)
                    runCatching { file.readLines(Charsets.UTF_8) }.getOrDefault(emptyList()).forEachIndexed { idx, line ->
                        if (line.contains(pattern, ignoreCase = true)) {
                            hits.add("$rel:${idx + 1}: $line")
                        }
                    }
                }
                return@withContext ok(if (hits.isEmpty()) "(一致なし)" else hits.take(100).joinToString("\n"))
            }
            "sha256" -> {
                val text = cmd.substring(base.length).trim()
                if (text.isBlank()) return@withContext err("Usage: sha256 <text>")
                val digest = MessageDigest.getInstance("SHA-256").digest(text.toByteArray(Charsets.UTF_8))
                return@withContext ok(digest.joinToString("") { "%02x".format(it) })
            }
            "json" -> {
                val raw = cmd.substring(base.length).trim()
                if (raw.isBlank()) return@withContext err("Usage: json {\"key\":\"value\"}")
                return@withContext runCatching {
                    ok(JSONObject(raw).toString(2))
                }.getOrElse { e ->
                    err("JSON Syntax Error: ${e.localizedMessage}")
                }
            }
            "curl" -> {
                val url = parts.getOrNull(1).orEmpty().trim()
                if (!url.startsWith("http://") && !url.startsWith("https://")) {
                    return@withContext err("Usage: curl https://...")
                }
                return@withContext runCatching {
                    val req = Request.Builder()
                        .url(url)
                        .header("User-Agent", "AntiGravity-Hub-APK-CLI/3.6")
                        .get()
                        .build()
                    httpClient.newCall(req).execute().use { resp ->
                        val body = resp.body?.string().orEmpty().take(4000)
                        LocalCliResult(
                            ok = resp.isSuccessful,
                            exitCode = if (resp.isSuccessful) 0 else 1,
                            output = "HTTP ${resp.code} ${resp.message}\n$body",
                            engineTag = "local-http",
                            cwdRelative = currentRelativeCwd()
                        )
                    }
                }.getOrElse { e ->
                    err("curl error: ${e.localizedMessage}", tag = "local-http")
                }
            }
            "mcp" -> {
                val sub = parts.getOrNull(1)?.lowercase(Locale.ROOT) ?: "status"
                return@withContext when (sub) {
                    "status" -> {
                        val res = bridgeClient.callMcpTool(
                            baseUrl = gatewayUrl,
                            bearerToken = bridgeKey,
                            toolName = "mcp_inspect_session_context"
                        )
                        LocalCliResult(res.success, if (res.success) 0 else 1, res.message, "mcp", currentRelativeCwd())
                    }
                    "tools" -> {
                        val res = bridgeClient.callMcpTool(
                            baseUrl = gatewayUrl,
                            bearerToken = bridgeKey,
                            toolName = "auto_connect_ecosystem"
                        )
                        LocalCliResult(res.success, if (res.success) 0 else 1, res.message, "mcp", currentRelativeCwd())
                    }
                    "call" -> {
                        val toolName = parts.getOrNull(2) ?: return@withContext err("Usage: mcp call <tool> [json]", tag = "mcp")
                        val rawArgs = cmd.replaceFirst(Regex("^mcp\\s+call\\s+\\S+\\s*", RegexOption.IGNORE_CASE), "").trim()
                        val jsonArgs = if (rawArgs.isBlank()) JSONObject() else {
                            runCatching { JSONObject(rawArgs) }.getOrElse {
                                return@withContext err("Invalid JSON: ${it.localizedMessage}", tag = "mcp")
                            }
                        }
                        val res = bridgeClient.callMcpTool(
                            baseUrl = gatewayUrl,
                            bearerToken = bridgeKey,
                            toolName = toolName,
                            arguments = jsonArgs
                        )
                        LocalCliResult(res.success, if (res.success) 0 else 1, res.message, "mcp", currentRelativeCwd())
                    }
                    else -> err("Usage: mcp [status | tools | call <tool> [json]]", tag = "mcp")
                }
            }
            "cloud" -> {
                val sub = parts.getOrNull(1)?.lowercase(Locale.ROOT) ?: "ls"
                return@withContext when (sub) {
                    "ls" -> {
                        val res = bridgeClient.execHubCloudCli(gatewayUrl, bridgeKey, "ls")
                        LocalCliResult(res.success, if (res.success) 0 else 1, res.message, "cloud-cli", currentRelativeCwd())
                    }
                    "exec" -> {
                        val subCmd = cmd.replaceFirst(Regex("^cloud\\s+exec\\s*", RegexOption.IGNORE_CASE), "").trim()
                        if (subCmd.isBlank()) return@withContext err("Usage: cloud exec <command>", tag = "cloud-cli")
                        val res = bridgeClient.execHubCloudCli(gatewayUrl, bridgeKey, subCmd)
                        LocalCliResult(res.success, if (res.success) 0 else 1, res.message, "cloud-cli", currentRelativeCwd())
                    }
                    "sync" -> {
                        val localFiles = listWorkspaceFiles()
                            .filter { it.second <= 100_000L }
                            .take(30)
                            .mapNotNull { (rel, _) ->
                                val f = File(workspaceRoot, rel)
                                runCatching { rel to f.readText(Charsets.UTF_8) }.getOrNull()
                            }
                        bridgeClient.syncHubCloudCliFiles(gatewayUrl, bridgeKey, localFiles).fold(
                            onSuccess = { remoteFiles ->
                                remoteFiles.forEach { (rel, content) ->
                                    resolveSafeFile(rel)?.let { target ->
                                        target.parentFile?.mkdirs()
                                        target.writeText(content, Charsets.UTF_8)
                                    }
                                }
                                ok("✅ クラウドVFSと同期完了 (local ${localFiles.size}件 / remote ${remoteFiles.size}件)", tag = "cloud-sync")
                            },
                            onFailure = { e ->
                                err("クラウド同期失敗 (オフラインでもローカルCLIは利用可能): ${e.localizedMessage}", tag = "cloud-sync")
                            }
                        )
                    }
                    else -> err("Usage: cloud [ls | sync | exec <cmd>]", tag = "cloud-cli")
                }
            }
            "termux" -> {
                val sub = parts.getOrNull(1)?.lowercase(Locale.ROOT) ?: "status"
                return@withContext if (sub == "status") {
                    val st = bridgeClient.fetchTermuxAgentStatus(termuxUrl, termuxToken)
                    LocalCliResult(
                        ok = st.health == com.example.model.SyncHealthState.CONNECTED,
                        exitCode = if (st.health == com.example.model.SyncHealthState.CONNECTED) 0 else 1,
                        output = "${st.health}: ${st.summaryMessage}",
                        engineTag = "termux",
                        cwdRelative = currentRelativeCwd()
                    )
                } else {
                    val presetName = parts.getOrNull(2).orEmpty().ifBlank { parts.getOrNull(1).orEmpty() }
                    val preset = TermuxPresetCommand.entries.firstOrNull {
                        it.presetId.equals(presetName, ignoreCase = true)
                    } ?: TermuxPresetCommand.HEALTH_CHECK
                    val res = bridgeClient.executeTermuxSafeCommand(termuxUrl, termuxToken, preset)
                    LocalCliResult(
                        ok = res.success,
                        exitCode = res.exitCode,
                        output = buildString {
                            appendLine(res.summaryMessage)
                            if (res.stdout.isNotBlank()) appendLine(res.stdout.take(2000))
                            if (res.stderr.isNotBlank()) appendLine(res.stderr.take(1000))
                        }.trim(),
                        engineTag = "termux",
                        cwdRelative = currentRelativeCwd()
                    )
                }
            }
            "sh" -> {
                val shellCmd = cmd.substring(base.length).trim()
                if (shellCmd.isBlank()) return@withContext err("Usage: sh <android-shell-command>")
                return@withContext runAndroidShell(shellCmd, tenantAlias, senderEmail)
            }
            else -> {
                // 内蔵コマンド以外は Android ネイティブ /system/bin/sh でローカル実行を試みる
                return@withContext runAndroidShell(cmd, tenantAlias, senderEmail)
            }
        }
    }

    private fun runAndroidShell(
        shellCommand: String,
        tenantAlias: String,
        senderEmail: String
    ): LocalCliResult {
        return runCatching {
            val pb = ProcessBuilder("/system/bin/sh", "-c", shellCommand)
                .directory(currentDir)
                .redirectErrorStream(true)
            pb.environment().apply {
                put("HOME", workspaceRoot.absolutePath)
                put("PWD", currentDir.absolutePath)
                put("TENANT_ALIAS", tenantAlias)
                put("SENDER_EMAIL", senderEmail)
                envVars.forEach { (k, v) -> put(k, v) }
            }
            val proc = pb.start()
            val finished = proc.waitFor(10, TimeUnit.SECONDS)
            if (!finished) {
                proc.destroyForcibly()
                return LocalCliResult(
                    ok = false,
                    exitCode = 124,
                    output = "コマンドがタイムアウトしました (10秒制限)",
                    engineTag = "android-sh",
                    cwdRelative = currentRelativeCwd()
                )
            }
            val out = proc.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }.take(8000).trimEnd()
            val code = proc.exitValue()
            LocalCliResult(
                ok = code == 0,
                exitCode = code,
                output = out.ifBlank { if (code == 0) "(完了 / exit 0)" else "(exit $code)" },
                engineTag = "android-sh",
                cwdRelative = currentRelativeCwd()
            )
        }.getOrElse { e ->
            LocalCliResult(
                ok = false,
                exitCode = 127,
                output = "ローカルシェル実行エラー: ${e.localizedMessage}\n(`help` で端末内蔵コマンドを確認してください)",
                engineTag = "android-sh",
                cwdRelative = currentRelativeCwd()
            )
        }
    }
}
