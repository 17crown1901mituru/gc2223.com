package com.example.ui.screens

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.Send
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.DeleteSweep
import androidx.compose.material.icons.rounded.Language
import androidx.compose.material.icons.rounded.Link
import androidx.compose.material.icons.rounded.LinkOff
import androidx.compose.material.icons.rounded.Terminal
import androidx.compose.material3.AssistChip
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import com.example.terminal.AndroidTermuxWsBridge
import com.example.terminal.AndroidWebTerminalView
import com.example.terminal.ShellEnvironmentMode
import com.example.terminal.TerminalLine
import com.example.terminal.TerminalLineKind
import com.example.terminal.TermuxWsConnectionState
import com.example.terminal.TermuxWsStatusSnapshot

@Composable
fun TerminalScreen(
    environmentMode: ShellEnvironmentMode,
    promptPath: String,
    lines: List<TerminalLine>,
    isBusy: Boolean,
    onRunCommand: (String) -> Unit,
    onClearOutput: () -> Unit,
    termuxWsStatus: TermuxWsStatusSnapshot = TermuxWsStatusSnapshot(),
    streamToTermuxWs: Boolean = false,
    webTerminalUrl: String = "https://dev.gc2223.com/terminal",
    androidTermuxWsBridge: AndroidTermuxWsBridge? = null,
    onConnectTermuxWs: () -> Unit = {},
    onDisconnectTermuxWs: () -> Unit = {},
    onInterruptTermuxWs: () -> Unit = {},
    onToggleStreamToTermuxWs: (Boolean) -> Unit = {}
) {
    val context = LocalContext.current
    var commandInput by rememberSaveable { mutableStateOf("") }
    var useWebTerminalMode by rememberSaveable { mutableStateOf(false) }
    val listState = rememberLazyListState()

    val notificationPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { _ ->
        // Foreground WebSocket service connects cleanly regardless of notification permission
        onConnectTermuxWs()
    }

    val connectWithPermissionCheck: () -> Unit = {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        } else {
            onConnectTermuxWs()
        }
    }

    LaunchedEffect(lines.size) {
        if (!useWebTerminalMode && lines.isNotEmpty()) {
            listState.animateScrollToItem(lines.size - 1)
        }
    }

    val quickCommands = listOf(
        "help",
        "ag status",
        "ag audit",
        "ag ws connect",
        "ag ws status",
        "ag llm",
        "ag mcp",
        "ls -la",
        "uname -a"
    )

    val hasQuota429Error = lines.takeLast(8).any {
        it.text.contains("RESOURCE_EXHAUSTED", ignoreCase = true) ||
            it.text.contains("429", ignoreCase = true) ||
            it.text.contains("quota reached", ignoreCase = true)
    }

    val wsColor = when (termuxWsStatus.connectionState) {
        TermuxWsConnectionState.CONNECTED -> Color(0xFF10B981)
        TermuxWsConnectionState.CONNECTING,
        TermuxWsConnectionState.RECONNECTING -> Color(0xFFF59E0B)
        TermuxWsConnectionState.ERROR -> Color(0xFFFB7185)
        TermuxWsConnectionState.DISCONNECTED -> Color(0xFF64748B)
    }

    val isWsActive = termuxWsStatus.connectionState == TermuxWsConnectionState.CONNECTED ||
        termuxWsStatus.connectionState == TermuxWsConnectionState.CONNECTING ||
        termuxWsStatus.connectionState == TermuxWsConnectionState.RECONNECTING

    Column(
        modifier = Modifier
            .widthIn(max = 880.dp)
            .fillMaxSize()
            .padding(horizontal = 12.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Surface(
            color = Color(0xFF0A1220),
            border = BorderStroke(1.dp, Color(0xFF1E293B)),
            shape = RoundedCornerShape(14.dp),
            modifier = Modifier.fillMaxWidth()
        ) {
            Column(
                modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(
                        imageVector = if (useWebTerminalMode) Icons.Rounded.Language else Icons.Rounded.Terminal,
                        contentDescription = null,
                        tint = Color(0xFF22D3EE),
                        modifier = Modifier.size(20.dp)
                    )
                    Spacer(modifier = Modifier.width(8.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = if (useWebTerminalMode) "WebTerminal (dev.gc2223.com)" else environmentMode.label,
                            style = MaterialTheme.typography.labelLarge.copy(
                                color = Color(0xFFE2E8F0),
                                fontWeight = FontWeight.Bold
                            ),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            text = if (useWebTerminalMode) {
                                "Termux WS Bridge: ${termuxWsStatus.connectionState.label}"
                            } else {
                                "cwd: $promptPath"
                            },
                            style = MaterialTheme.typography.labelSmall.copy(
                                color = Color(0xFF94A3B8),
                                fontFamily = FontFamily.Monospace
                            ),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    if (isBusy) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(16.dp),
                            strokeWidth = 2.dp,
                            color = Color(0xFF22D3EE)
                        )
                        Spacer(modifier = Modifier.width(8.dp))
                    }
                    if (!useWebTerminalMode) {
                        IconButton(
                            onClick = onClearOutput,
                            modifier = Modifier.testTag("terminal_clear_button")
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.DeleteSweep,
                                contentDescription = "クリア",
                                tint = Color(0xFF94A3B8)
                            )
                        }
                    }
                }

                // Termux WebSocket real-time service control bar
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState()),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Surface(
                        color = Color(0xFF050A14),
                        shape = RoundedCornerShape(999.dp),
                        border = BorderStroke(1.dp, wsColor.copy(alpha = 0.55f))
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(8.dp)
                                    .clip(CircleShape)
                                    .background(wsColor)
                            )
                            Text(
                                text = buildString {
                                    append("Termux WS: ${termuxWsStatus.connectionState.label}")
                                    termuxWsStatus.lastLatencyMs?.let { append(" (${it}ms)") }
                                },
                                style = MaterialTheme.typography.labelSmall.copy(
                                    color = Color(0xFFE2E8F0),
                                    fontFamily = FontFamily.Monospace
                                )
                            )
                        }
                    }

                    if (!isWsActive) {
                        FilledTonalButton(
                            onClick = connectWithPermissionCheck,
                            colors = ButtonDefaults.filledTonalButtonColors(
                                containerColor = Color(0xFF083344),
                                contentColor = Color(0xFFA5F3FC)
                            ),
                            modifier = Modifier.testTag("terminal_ws_connect_button")
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.Link,
                                contentDescription = null,
                                modifier = Modifier.size(16.dp)
                            )
                            Spacer(modifier = Modifier.width(4.dp))
                            Text("WS接続")
                        }
                    } else {
                        OutlinedButton(
                            onClick = onDisconnectTermuxWs,
                            border = BorderStroke(1.dp, Color(0xFFFB7185)),
                            colors = ButtonDefaults.outlinedButtonColors(contentColor = Color(0xFFFDA4AF)),
                            modifier = Modifier.testTag("terminal_ws_disconnect_button")
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.LinkOff,
                                contentDescription = null,
                                modifier = Modifier.size(16.dp)
                            )
                            Spacer(modifier = Modifier.width(4.dp))
                            Text("切断")
                        }
                    }

                    if (termuxWsStatus.connectionState == TermuxWsConnectionState.CONNECTED) {
                        OutlinedButton(
                            onClick = onInterruptTermuxWs,
                            border = BorderStroke(1.dp, Color(0xFFF59E0B)),
                            colors = ButtonDefaults.outlinedButtonColors(contentColor = Color(0xFFFCD34D)),
                            modifier = Modifier.testTag("terminal_ws_interrupt_button")
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.Close,
                                contentDescription = "Ctrl+C",
                                modifier = Modifier.size(16.dp)
                            )
                            Spacer(modifier = Modifier.width(4.dp))
                            Text("Ctrl+C")
                        }
                    }

                    if (!useWebTerminalMode) {
                        FilterChip(
                            selected = streamToTermuxWs,
                            onClick = {
                                val next = !streamToTermuxWs
                                if (next && !isWsActive) {
                                    connectWithPermissionCheck()
                                }
                                onToggleStreamToTermuxWs(next)
                            },
                            label = { Text("Termux直結") },
                            modifier = Modifier.testTag("terminal_ws_stream_toggle")
                        )
                    }

                    if (androidTermuxWsBridge != null) {
                        FilterChip(
                            selected = !useWebTerminalMode,
                            onClick = { useWebTerminalMode = false },
                            label = { Text("内蔵シェル") },
                            modifier = Modifier.testTag("terminal_mode_native")
                        )
                        FilterChip(
                            selected = useWebTerminalMode,
                            onClick = { useWebTerminalMode = true },
                            label = { Text("WebTerminal") },
                            modifier = Modifier.testTag("terminal_mode_web")
                        )
                    }
                }
            }
        }

        if (hasQuota429Error && !useWebTerminalMode) {
            Surface(
                color = Color(0xFF451A03),
                border = BorderStroke(1.dp, Color(0xFFF59E0B).copy(alpha = 0.7f)),
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 12.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text(
                        text = "API クォータ上限 (429 RESOURCE_EXHAUSTED) 検知 — LocalLLM / WebLLM へ切替可能",
                        color = Color(0xFFFDE68A),
                        style = MaterialTheme.typography.labelSmall,
                        modifier = Modifier.weight(1f)
                    )
                    Spacer(modifier = Modifier.width(8.dp))
                    FilledTonalButton(
                        onClick = { onRunCommand("ag llm --fallback ping") },
                        colors = ButtonDefaults.filledTonalButtonColors(
                            containerColor = Color(0xFF78350F),
                            contentColor = Color(0xFFFEF3C7)
                        )
                    ) {
                        Text("ローカルAIへ切替", maxLines = 1)
                    }
                }
            }
        }

        if (useWebTerminalMode && androidTermuxWsBridge != null) {
            Surface(
                color = Color(0xFF050A14),
                border = BorderStroke(1.dp, Color(0xFF1E293B)),
                shape = RoundedCornerShape(16.dp),
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
            ) {
                AndroidWebTerminalView(
                    portalUrl = webTerminalUrl,
                    bridge = androidTermuxWsBridge,
                    modifier = Modifier.fillMaxSize()
                )
            }
        } else {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                quickCommands.forEach { cmd ->
                    AssistChip(
                        onClick = { onRunCommand(cmd) },
                        label = {
                            Text(
                                text = cmd,
                                fontFamily = FontFamily.Monospace,
                                fontSize = 12.sp
                            )
                        },
                        modifier = Modifier.testTag("quick_cmd_${cmd.replace(" ", "_")}")
                    )
                }
            }

            Surface(
                color = Color(0xFF050A14),
                border = BorderStroke(1.dp, Color(0xFF1E293B)),
                shape = RoundedCornerShape(16.dp),
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
            ) {
                SelectionContainer {
                    LazyColumn(
                        state = listState,
                        modifier = Modifier
                            .fillMaxSize()
                            .padding(12.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        items(lines, key = { it.id }) { line ->
                            val color = when (line.kind) {
                                TerminalLineKind.SYSTEM -> Color(0xFF38BDF8)
                                TerminalLineKind.INPUT -> Color(0xFF34D399)
                                TerminalLineKind.STDOUT -> Color(0xFFE2E8F0)
                                TerminalLineKind.STDERR -> Color(0xFFF87171)
                            }
                            Text(
                                text = line.text,
                                color = color,
                                fontFamily = FontFamily.Monospace,
                                fontSize = 13.sp,
                                lineHeight = 18.sp
                            )
                        }
                    }
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                OutlinedTextField(
                    value = commandInput,
                    onValueChange = { commandInput = it },
                    placeholder = {
                        val prefix = if (streamToTermuxWs) "termux-ws" else promptPath
                        Text(
                            text = "$prefix \$ コマンドを入力 (例: ag ws status, ls -la)",
                            fontFamily = FontFamily.Monospace,
                            fontSize = 13.sp
                        )
                    },
                    singleLine = true,
                    textStyle = MaterialTheme.typography.bodyMedium.copy(
                        fontFamily = FontFamily.Monospace
                    ),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                    keyboardActions = KeyboardActions(
                        onSend = {
                            val cmd = commandInput
                            if (cmd.isNotBlank()) {
                                commandInput = ""
                                onRunCommand(cmd)
                            }
                        }
                    ),
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedContainerColor = Color(0xFF0A1220),
                        unfocusedContainerColor = Color(0xFF0A1220),
                        focusedTextColor = Color(0xFFF8FAFC),
                        unfocusedTextColor = Color(0xFFE2E8F0)
                    ),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier
                        .weight(1f)
                        .testTag("terminal_command_input")
                )

                FilledIconButton(
                    onClick = {
                        val cmd = commandInput
                        if (cmd.isNotBlank()) {
                            commandInput = ""
                            onRunCommand(cmd)
                        }
                    },
                    enabled = commandInput.isNotBlank() && !isBusy,
                    modifier = Modifier
                        .size(52.dp)
                        .testTag("terminal_run_button")
                ) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Rounded.Send,
                        contentDescription = "実行"
                    )
                }
            }
        }
        Box(modifier = Modifier.height(2.dp))
    }
}

