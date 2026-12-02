package com.example.terminal

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.util.concurrent.TimeUnit

enum class ShellEnvironmentMode(val label: String) {
    EMBEDDED_LINUX_PROOT("Linux PRoot (APK内蔵)"),
    ANDROID_SH_WITH_AG_CLI("Android SH + AG CLI (APK内蔵)")
}

enum class TerminalLineKind {
    SYSTEM,
    INPUT,
    STDOUT,
    STDERR
}

data class TerminalLine(
    val id: Long,
    val text: String,
    val kind: TerminalLineKind
)

object TerminalCommandParser {
    fun tokenize(commandLine: String): List<String> {
        val out = mutableListOf<String>()
        val current = StringBuilder()
        var quoteChar: Char? = null
        var escaped = false

        for (ch in commandLine.trim()) {
            when {
                escaped -> {
                    current.append(ch)
                    escaped = false
                }
                ch == '\\' && quoteChar != '\'' -> escaped = true
                quoteChar != null -> {
                    if (ch == quoteChar) quoteChar = null else current.append(ch)
                }
                ch == '\'' || ch == '"' -> quoteChar = ch
                ch.isWhitespace() -> {
                    if (current.isNotEmpty()) {
                        out.add(current.toString())
                        current.setLength(0)
                    }
                }
                else -> current.append(ch)
            }
        }
        if (current.isNotEmpty()) out.add(current.toString())
        return out
    }
}

class TerminalShellEngine(context: Context) {
    private val appContext = context.applicationContext
    private val homeDir: File = File(appContext.filesDir, "ag_home").apply { mkdirs() }
    private val rootfsDir: File = File(appContext.filesDir, "linux_rootfs")

    var currentDirectory: File = homeDir
        private set

    fun detectEnvironmentMode(): ShellEnvironmentMode {
        val nativeDirPath = appContext.applicationInfo?.nativeLibraryDir
        val hasProot = !nativeDirPath.isNullOrBlank() && File(nativeDirPath, "libproot.so").exists()
        val hasRootfs = File(rootfsDir, "bin/sh").exists()
        return if (hasProot && hasRootfs) {
            ShellEnvironmentMode.EMBEDDED_LINUX_PROOT
        } else {
            ShellEnvironmentMode.ANDROID_SH_WITH_AG_CLI
        }
    }

    fun currentPromptPath(): String {
        val abs = currentDirectory.absolutePath
        val homeAbs = homeDir.absolutePath
        return when {
            abs == homeAbs -> "~"
            abs.startsWith("$homeAbs/") -> "~/" + abs.removePrefix("$homeAbs/")
            else -> abs
        }
    }

    data class BuiltinShellResult(
        val handled: Boolean,
        val stdout: String = "",
        val stderr: String = "",
        val clearScreen: Boolean = false
    )

    fun handleLocalShellBuiltin(rawCommand: String, accountLabel: String): BuiltinShellResult {
        val tokens = TerminalCommandParser.tokenize(rawCommand)
        if (tokens.isEmpty()) return BuiltinShellResult(handled = true)
        val cmd = tokens.first()
        val args = tokens.drop(1)

        return when (cmd) {
            "clear", "cls" -> BuiltinShellResult(handled = true, clearScreen = true)
            "pwd" -> BuiltinShellResult(handled = true, stdout = currentDirectory.absolutePath)
            "whoami" -> BuiltinShellResult(handled = true, stdout = accountLabel.ifBlank { "antigravity@gc2223.com" })
            "cd" -> {
                val targetArg = args.firstOrNull().orEmpty()
                val target = when {
                    targetArg.isBlank() || targetArg == "~" -> homeDir
                    targetArg.startsWith("~/") -> File(homeDir, targetArg.removePrefix("~/"))
                    targetArg.startsWith("/") -> File(targetArg)
                    else -> File(currentDirectory, targetArg)
                }.canonicalFile
                if (target.exists() && target.isDirectory) {
                    currentDirectory = target
                    BuiltinShellResult(handled = true, stdout = target.absolutePath)
                } else {
                    BuiltinShellResult(handled = true, stderr = "cd: no such directory: ${target.path}")
                }
            }
            "help" -> BuiltinShellResult(
                handled = true,
                stdout = """
                    AntiGravity APK Linux/Shell Workspace (${detectEnvironmentMode().label})
                    [Built-in Workflow CLI (CLI/SDK-First ・ APIキー不要)]
                      ag status              現在アカウント・GCP/GitHub/LLM/メール状態を表示
                      ag mail [address]      指定受信箱の最新メールを表示 (既定: MITSURU-DENKI@gc2223.com)
                      ag mcp <toolName>      gc2223.com/mcp へステートレスツール実行
                      ag audit [topic]       公式Docs/コミュニティ準拠監査・スキル/MCP/API選定を実行
                      ag gcp                 GCP 組織・プロジェクト自動スキャン
                      ag gh [status|runs|run] gh CLI を Termux/WS 経由で実行 (PAT不要)
                      ag cf [whoami|deploy]  Cloudflare wrangler / SDK を実行 (APIキー不要)
                      ag llm <prompt>        統合 LLM (Local / WebLLM / Gemini) へプロンプト送信
                      ag termux <preset>     ローカル Termux デーモン (127.0.0.1:8787) 連携
                    [Shell Commands]
                      cd / pwd / ls / cat / env / uname -a / id / df -h / clear
                """.trimIndent()
            )
            else -> BuiltinShellResult(handled = false)
        }
    }

    suspend fun executePosixShell(rawCommand: String): Pair<Int, Pair<String, String>> =
        withContext(Dispatchers.IO) {
            val mode = detectEnvironmentMode()
            val nativeDir = File(appContext.applicationInfo.nativeLibraryDir)
            val prootBin = File(nativeDir, "libproot.so")
            val commandToRun = rawCommand.trim()
            if (commandToRun.isBlank()) return@withContext 0 to ("" to "")

            try {
                val pb = if (mode == ShellEnvironmentMode.EMBEDDED_LINUX_PROOT) {
                    ProcessBuilder(
                        prootBin.absolutePath,
                        "-r", rootfsDir.absolutePath,
                        "-b", "/dev",
                        "-b", "/proc",
                        "-b", "${homeDir.absolutePath}:/root",
                        "-w", "/root",
                        "/bin/sh", "-lc", commandToRun
                    )
                } else {
                    ProcessBuilder("/system/bin/sh", "-c", commandToRun)
                }
                pb.directory(currentDirectory)
                pb.environment().apply {
                    put("HOME", homeDir.absolutePath)
                    put("TMPDIR", appContext.cacheDir.absolutePath)
                    put("TERM", "xterm-256color")
                    put("PATH", "${nativeDir.absolutePath}:/system/bin:/system/xbin:/vendor/bin")
                }

                val proc = pb.start()
                val finished = proc.waitFor(10, TimeUnit.SECONDS)
                if (!finished) {
                    proc.destroyForcibly()
                    return@withContext 124 to ("" to "Command timed out after 10s")
                }
                val stdout = proc.inputStream.bufferedReader().readText().trimEnd().take(16_000)
                val stderr = proc.errorStream.bufferedReader().readText().trimEnd().take(8_000)
                proc.exitValue() to (stdout to stderr)
            } catch (e: Exception) {
                1 to ("" to (e.localizedMessage ?: "Shell execution error"))
            }
        }
}
