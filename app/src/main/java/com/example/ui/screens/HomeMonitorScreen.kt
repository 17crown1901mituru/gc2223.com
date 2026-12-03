package com.example.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.Cloud
import androidx.compose.material.icons.rounded.Code
import androidx.compose.material.icons.rounded.ErrorOutline
import androidx.compose.material.icons.rounded.Hub
import androidx.compose.material.icons.rounded.Link
import androidx.compose.material.icons.rounded.LinkOff
import androidx.compose.material.icons.rounded.NotificationsActive
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Terminal
import androidx.compose.material.icons.rounded.Tv
import androidx.compose.material.icons.rounded.WarningAmber
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.model.OrchestrationHardeningState
import com.example.model.SyncHealthState
import com.example.model.SyncStatusSnapshot
import com.example.sync.SyncWorkUiState
import com.example.terminal.TerminalLine
import com.example.terminal.TermuxWsConnectionState
import com.example.terminal.TermuxWsStatusSnapshot
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@Composable
fun HomeMonitorScreen(
    termuxWsStatus: TermuxWsStatusSnapshot,
    terminalLines: List<TerminalLine>,
    snapshot: SyncStatusSnapshot,
    syncWorkState: SyncWorkUiState,
    hardeningState: OrchestrationHardeningState,
    onConnectTermuxWs: () -> Unit,
    onDisconnectTermuxWs: () -> Unit,
    onSyncNow: () -> Unit,
    onOpenTerminal: () -> Unit,
    onOpenAgent: () -> Unit,
    onOpenConnectors: () -> Unit,
    onOpenApprovals: () -> Unit,
    onOpenSettings: () -> Unit
) {
    val isConnected = termuxWsStatus.connectionState == TermuxWsConnectionState.CONNECTED
    val isConnecting = termuxWsStatus.connectionState == TermuxWsConnectionState.CONNECTING ||
        termuxWsStatus.connectionState == TermuxWsConnectionState.RECONNECTING
    val statusDotColor = when (termuxWsStatus.connectionState) {
        TermuxWsConnectionState.CONNECTED -> MaterialTheme.colorScheme.secondary
        TermuxWsConnectionState.CONNECTING,
        TermuxWsConnectionState.RECONNECTING -> Color(0xFFF59E0B)
        TermuxWsConnectionState.ERROR -> MaterialTheme.colorScheme.error
        TermuxWsConnectionState.DISCONNECTED -> MaterialTheme.colorScheme.onSurfaceVariant
    }
    val statusHeadline = when (termuxWsStatus.connectionState) {
        TermuxWsConnectionState.CONNECTED -> "接続中（ライブ表示OK）"
        TermuxWsConnectionState.CONNECTING -> "接続しています..."
        TermuxWsConnectionState.RECONNECTING -> "再接続しています..."
        TermuxWsConnectionState.ERROR -> "接続エラー（再試行できます）"
        TermuxWsConnectionState.DISCONNECTED -> "待機中（未接続）"
    }

    val previewLines = remember(terminalLines) {
        terminalLines.takeLast(4)
    }

    val lastSyncText = remember(snapshot.syncedAtEpochMs) {
        if (snapshot.syncedAtEpochMs <= 0L) {
            "まだ更新していません"
        } else {
            SimpleDateFormat("MM/dd HH:mm", Locale.getDefault())
                .format(Date(snapshot.syncedAtEpochMs))
        }
    }

    Box(
        modifier = Modifier.fillMaxSize(),
        contentAlignment = Alignment.TopCenter
    ) {
        Column(
            modifier = Modifier
                .widthIn(max = 760.dp)
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 16.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            if (syncWorkState.isSyncingNow) {
                LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
            }

            // Pending Approval Banner (shown only when action is needed)
            if (hardeningState.approvalsCount > 0 || hardeningState.safeMode) {
                Surface(
                    color = MaterialTheme.colorScheme.errorContainer.copy(alpha = 0.85f),
                    shape = RoundedCornerShape(18.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable(onClick = onOpenApprovals)
                        .testTag("home_pending_alert_banner")
                ) {
                    Row(
                        modifier = Modifier.padding(14.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.NotificationsActive,
                            contentDescription = null,
                            tint = MaterialTheme.colorScheme.onErrorContainer,
                            modifier = Modifier.size(24.dp)
                        )
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = if (hardeningState.safeMode) {
                                    "安全停止モード（Safe Mode）中"
                                } else {
                                    "承認待ちが ${hardeningState.approvalsCount} 件あります"
                                },
                                style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
                                color = MaterialTheme.colorScheme.onErrorContainer
                            )
                            Text(
                                text = "タップして確認・許可できます",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onErrorContainer.copy(alpha = 0.85f)
                            )
                        }
                    }
                }
            }

            // Live Agent Monitor ("TV") Card
            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                border = BorderStroke(
                    1.dp,
                    if (isConnected) MaterialTheme.colorScheme.secondary.copy(alpha = 0.6f)
                    else MaterialTheme.colorScheme.outline
                ),
                shape = RoundedCornerShape(22.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("home_tv_monitor_card")
            ) {
                Column(
                    modifier = Modifier.padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier.weight(1f)
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.Tv,
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.primary,
                                modifier = Modifier.size(22.dp)
                            )
                            Spacer(modifier = Modifier.width(8.dp))
                            Column {
                                Text(
                                    text = "エージェント画面（モニター）",
                                    style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold)
                                )
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                                ) {
                                    Box(
                                        modifier = Modifier
                                            .size(8.dp)
                                            .clip(CircleShape)
                                            .background(statusDotColor)
                                    )
                                    Text(
                                        text = buildString {
                                            append(statusHeadline)
                                            termuxWsStatus.lastLatencyMs?.let { append(" • ${it}ms") }
                                        },
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                }
                            }
                        }
                    }

                    // Mini live terminal preview window
                    Surface(
                        color = Color(0xFF050A14),
                        shape = RoundedCornerShape(14.dp),
                        border = BorderStroke(1.dp, Color(0xFF1E293B)),
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable(onClick = onOpenTerminal)
                            .testTag("home_terminal_preview_box")
                    ) {
                        Column(
                            modifier = Modifier.padding(12.dp),
                            verticalArrangement = Arrangement.spacedBy(4.dp)
                        ) {
                            if (previewLines.isEmpty()) {
                                Text(
                                    text = "> ターミナル出力はまだありません（タップして開く）",
                                    color = Color(0xFF94A3B8),
                                    fontFamily = FontFamily.Monospace,
                                    fontSize = 12.sp
                                )
                            } else {
                                previewLines.forEach { line ->
                                    Text(
                                        text = line.text,
                                        color = Color(0xFFE2E8F0),
                                        fontFamily = FontFamily.Monospace,
                                        fontSize = 12.sp,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                }
                            }
                            Spacer(modifier = Modifier.height(2.dp))
                            Text(
                                text = "タップして全画面で操作 →",
                                style = MaterialTheme.typography.labelSmall,
                                color = Color(0xFF22D3EE)
                            )
                        }
                    }

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        if (!isConnected && !isConnecting) {
                            Button(
                                onClick = onConnectTermuxWs,
                                modifier = Modifier
                                    .weight(1f)
                                    .height(48.dp)
                                    .testTag("home_connect_ws_button"),
                                shape = RoundedCornerShape(14.dp)
                            ) {
                                Icon(Icons.Rounded.Link, contentDescription = null, modifier = Modifier.size(18.dp))
                                Spacer(modifier = Modifier.width(6.dp))
                                Text("接続する", fontWeight = FontWeight.Bold)
                            }
                        } else {
                            OutlinedButton(
                                onClick = onDisconnectTermuxWs,
                                modifier = Modifier
                                    .weight(1f)
                                    .height(48.dp)
                                    .testTag("home_disconnect_ws_button"),
                                shape = RoundedCornerShape(14.dp)
                            ) {
                                Icon(Icons.Rounded.LinkOff, contentDescription = null, modifier = Modifier.size(18.dp))
                                Spacer(modifier = Modifier.width(6.dp))
                                Text("切断")
                            }
                        }

                        Button(
                            onClick = onOpenTerminal,
                            colors = ButtonDefaults.filledTonalButtonColors(),
                            modifier = Modifier
                                .weight(1f)
                                .height(48.dp)
                                .testTag("home_open_terminal_button"),
                            shape = RoundedCornerShape(14.dp)
                        ) {
                            Icon(Icons.Rounded.Terminal, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(modifier = Modifier.width(6.dp))
                            Text("画面を開く")
                        }
                    }
                }
            }

            // 2x2 Big Touch Quick Action Grid
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                QuickTile(
                    title = "AI に相談・指示",
                    subtitle = "会話・調査・プラン",
                    icon = Icons.Rounded.AutoAwesome,
                    accent = MaterialTheme.colorScheme.primary,
                    onClick = onOpenAgent,
                    modifier = Modifier.weight(1f).testTag("home_tile_ai")
                )
                QuickTile(
                    title = "状態を再チェック",
                    subtitle = "最終: $lastSyncText",
                    icon = Icons.Rounded.Refresh,
                    accent = MaterialTheme.colorScheme.secondary,
                    onClick = onSyncNow,
                    modifier = Modifier.weight(1f).testTag("home_tile_sync")
                )
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                QuickTile(
                    title = "連携・承認管理",
                    subtitle = "GitHub・GCP・安全停止",
                    icon = Icons.Rounded.Hub,
                    accent = MaterialTheme.colorScheme.tertiary,
                    onClick = onOpenConnectors,
                    modifier = Modifier.weight(1f).testTag("home_tile_connectors")
                )
                QuickTile(
                    title = "接続先・設定",
                    subtitle = "URL・キー保管庫",
                    icon = Icons.Rounded.Terminal,
                    accent = MaterialTheme.colorScheme.onSurfaceVariant,
                    onClick = onOpenSettings,
                    modifier = Modifier.weight(1f).testTag("home_tile_settings")
                )
            }

            // Simple 3-row Service Health Summary
            Card(
                colors = CardDefaults.cardColors(
                    containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f)
                ),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                shape = RoundedCornerShape(20.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(
                    modifier = Modifier.padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Text(
                        text = "つながっている環境",
                        style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold)
                    )
                    ServiceHealthRow(
                        name = "Termux / ローカル CLI",
                        health = snapshot.termux.health,
                        icon = Icons.Rounded.Terminal,
                        detail = if (isConnected) "WebSocket 接続済み" else snapshot.termux.summaryMessage,
                        onClick = onOpenTerminal
                    )
                    ServiceHealthRow(
                        name = "GitHub (gh CLI / Actions)",
                        health = snapshot.github.health,
                        icon = Icons.Rounded.Code,
                        detail = snapshot.github.targetRepo.ifBlank { snapshot.github.summaryMessage },
                        onClick = onOpenConnectors
                    )
                    ServiceHealthRow(
                        name = "Cloudflare Gateway",
                        health = snapshot.cloudflare.health,
                        icon = Icons.Rounded.Cloud,
                        detail = snapshot.cloudflare.gatewayUrl.ifBlank { "https://gc2223.com" },
                        onClick = onOpenConnectors
                    )
                }
            }

            Spacer(modifier = Modifier.height(12.dp))
        }
    }
}

@Composable
private fun QuickTile(
    title: String,
    subtitle: String,
    icon: ImageVector,
    accent: Color,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    Card(
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
        shape = RoundedCornerShape(18.dp),
        modifier = modifier.clickable(onClick = onClick)
    ) {
        Column(
            modifier = Modifier.padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Surface(
                color = accent.copy(alpha = 0.14f),
                shape = RoundedCornerShape(12.dp)
            ) {
                Icon(
                    imageVector = icon,
                    contentDescription = null,
                    tint = accent,
                    modifier = Modifier
                        .padding(8.dp)
                        .size(22.dp)
                )
            }
            Text(
                text = title,
                style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
            Text(
                text = subtitle,
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
    }
}

@Composable
private fun ServiceHealthRow(
    name: String,
    health: SyncHealthState,
    icon: ImageVector,
    detail: String,
    onClick: () -> Unit
) {
    val (statusLabel, statusColor, badgeIcon) = when (health) {
        SyncHealthState.CONNECTED -> Triple("正常", MaterialTheme.colorScheme.secondary, Icons.Rounded.CheckCircle)
        SyncHealthState.PARTIAL -> Triple("一部接続", Color(0xFFF59E0B), Icons.Rounded.WarningAmber)
        SyncHealthState.ERROR -> Triple("エラー", MaterialTheme.colorScheme.error, Icons.Rounded.ErrorOutline)
        SyncHealthState.MISSING_CREDENTIALS,
        SyncHealthState.NEVER_SYNCED -> Triple("未確認", MaterialTheme.colorScheme.onSurfaceVariant, Icons.Rounded.WarningAmber)
        SyncHealthState.OFFLINE -> Triple("停止中", Color(0xFFF59E0B), Icons.Rounded.WarningAmber)
    }

    Surface(
        color = MaterialTheme.colorScheme.surface,
        shape = RoundedCornerShape(14.dp),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.6f)),
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Icon(
                imageVector = icon,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.primary,
                modifier = Modifier.size(20.dp)
            )
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = name,
                    style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Text(
                    text = detail,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(
                    imageVector = badgeIcon,
                    contentDescription = null,
                    tint = statusColor,
                    modifier = Modifier.size(16.dp)
                )
                Spacer(modifier = Modifier.width(4.dp))
                Text(
                    text = statusLabel,
                    style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                    color = statusColor
                )
            }
        }
    }
}
