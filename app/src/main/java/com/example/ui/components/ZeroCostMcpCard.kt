package com.example.ui.components

import android.content.Context
import android.content.ContextWrapper
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AutoDelete
import androidx.compose.material.icons.rounded.Badge
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.Fingerprint
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.ReportProblem
import androidx.compose.material.icons.rounded.Security
import androidx.compose.material.icons.rounded.VerifiedUser
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.fragment.app.FragmentActivity
import com.example.data.SubagentSpawnResult
import com.example.model.OrchestrationHardeningState

tailrec fun Context.findFragmentActivity(): FragmentActivity? = when (this) {
    is FragmentActivity -> this
    is ContextWrapper -> baseContext.findFragmentActivity()
    else -> null
}

@Composable
fun ZeroCostMcpCard(
    state: OrchestrationHardeningState,
    isBusy: Boolean,
    lastSubagentSpawn: SubagentSpawnResult?,
    onBindOrcidAnchor: (orcid: String, displayName: String) -> Unit,
    onSpawnSandboxSubagent: (task: String, blueprintHash: String) -> Unit,
    onReportLastSubagent: (ok: Boolean, summary: String, rawError: String) -> Unit,
    onSpawnProductionSubagentWithOtp: (activity: FragmentActivity?, task: String, blueprintHash: String) -> Unit,
    onCompleteSolutionPurge: (blueprintHash: String, solutionTitle: String) -> Unit
) {
    val context = LocalContext.current
    val activity = remember(context) { context.findFragmentActivity() }
    val zc = state.zeroCostMcp

    var orcidInput by remember { mutableStateOf(zc.orcidAnchor) }
    var displayNameInput by remember { mutableStateOf(zc.orcidDisplayName.ifBlank { "gc2223-com Maintainer" }) }
    var blueprintInput by remember { mutableStateOf("main.tf") }
    var taskInput by remember { mutableStateOf("terraform plan & sandbox verify") }
    var errorInput by remember { mutableStateOf("Terraform provider timeout during verification") }

    LaunchedEffect(zc.orcidAnchor, zc.orcidDisplayName) {
        if (orcidInput.isBlank() && zc.orcidAnchor.isNotBlank()) {
            orcidInput = zc.orcidAnchor
        }
        if (zc.orcidDisplayName.isNotBlank() && displayNameInput == "gc2223-com Maintainer") {
            displayNameInput = zc.orcidDisplayName
        }
    }

    val containerColor = if (zc.stopRequired) {
        MaterialTheme.colorScheme.errorContainer.copy(alpha = 0.24f)
    } else {
        MaterialTheme.colorScheme.secondaryContainer.copy(alpha = 0.28f)
    }
    val borderColor = if (zc.stopRequired) {
        MaterialTheme.colorScheme.error.copy(alpha = 0.7f)
    } else {
        MaterialTheme.colorScheme.primary.copy(alpha = 0.35f)
    }

    Surface(
        color = containerColor,
        shape = RoundedCornerShape(14.dp),
        border = BorderStroke(1.dp, borderColor),
        modifier = Modifier
            .fillMaxWidth()
            .testTag("zero_cost_mcp_card")
    ) {
        Column(
            modifier = Modifier.padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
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
                        imageVector = if (zc.stopRequired) Icons.Rounded.ReportProblem else Icons.Rounded.VerifiedUser,
                        contentDescription = "Zero-Cost MCP Sub-Agent状態",
                        tint = if (zc.stopRequired) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary,
                        modifier = Modifier.size(18.dp)
                    )
                    Spacer(modifier = Modifier.width(6.dp))
                    Text(
                        text = "Zero-Cost MCP & ORCID+FIDO",
                        style = MaterialTheme.typography.titleSmall,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
                Surface(
                    color = if (zc.orcidVerified) {
                        MaterialTheme.colorScheme.primaryContainer
                    } else {
                        MaterialTheme.colorScheme.surfaceVariant
                    },
                    shape = RoundedCornerShape(8.dp)
                ) {
                    Text(
                        text = if (zc.orcidVerified) "ORCID連携済" else "ORCID未設定",
                        style = MaterialTheme.typography.labelSmall,
                        color = if (zc.orcidVerified) {
                            MaterialTheme.colorScheme.onPrimaryContainer
                        } else {
                            MaterialTheme.colorScheme.onSurfaceVariant
                        },
                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
                    )
                }
            }

            // Telemetry summary
            Text(
                text = "Sandbox合格 ${zc.sandboxPassedCount}件 • 稼働Sub-Agent ${zc.activeSubagentsCount} / 破棄済 ${zc.destroyedSubagentsCount} • 失敗Bundle ${zc.failureBundlesCount}件",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )

            if (zc.orcidVerified) {
                Text(
                    text = "アンカー: ${zc.orcidUrl.ifBlank { "https://orcid.org/${zc.orcidAnchor}" }} (Zero-Secret検証済)",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.primary
                )
            }

            if (zc.stopRequired) {
                Surface(
                    color = MaterialTheme.colorScheme.errorContainer.copy(alpha = 0.78f),
                    shape = RoundedCornerShape(10.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("zero_cost_stop_banner")
                ) {
                    Column(
                        modifier = Modifier.padding(10.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        Text(
                            text = "STOP_AND_INVESTIGATE_EXTERNAL 作動中 (${zc.incidentsCount}件)",
                            style = MaterialTheme.typography.labelLarge,
                            color = MaterialTheme.colorScheme.onErrorContainer
                        )
                        if (zc.lastStopReason.isNotBlank()) {
                            Text(
                                text = zc.lastStopReason,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onErrorContainer
                            )
                        }
                        Text(
                            text = "外部知見調査 (find-skills / skill-creator / community) または完了・ログ消去で復旧してください。",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onErrorContainer
                        )
                    }
                }
            }

            // 1. 16-Digit ORCID Anchor Binding (Zero-Secret)
            OutlinedTextField(
                value = orcidInput,
                onValueChange = { orcidInput = it },
                label = { Text("16桁 ORCID ID (例: 0000-0001-5109-3700)") },
                singleLine = true,
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("orcid_anchor_input")
            )
            OutlinedTextField(
                value = displayNameInput,
                onValueChange = { displayNameInput = it },
                label = { Text("ORCID 表示名 (Zero-Secret: APIキー等保存禁止)") },
                singleLine = true,
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("orcid_display_name_input")
            )
            OutlinedButton(
                onClick = { onBindOrcidAnchor(orcidInput, displayNameInput) },
                enabled = !isBusy && orcidInput.isNotBlank(),
                modifier = Modifier
                    .fillMaxWidth()
                    .height(48.dp)
                    .testTag("bind_orcid_anchor_button")
            ) {
                Icon(Icons.Rounded.Badge, contentDescription = null, modifier = Modifier.size(16.dp))
                Spacer(modifier = Modifier.width(6.dp))
                Text("16桁 ORCID アンカーを紐付け", maxLines = 1, overflow = TextOverflow.Ellipsis)
            }

            // 2. Single-Use Sub-Agent Sandbox & Biometric Production Controls
            OutlinedTextField(
                value = blueprintInput,
                onValueChange = { blueprintInput = it },
                label = { Text("Blueprint / 対象ファイル (例: main.tf)") },
                singleLine = true,
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("subagent_blueprint_input")
            )
            OutlinedTextField(
                value = taskInput,
                onValueChange = { taskInput = it },
                label = { Text("Sub-Agent 使い捨てタスク内容") },
                singleLine = true,
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("subagent_task_input")
            )

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Button(
                    onClick = { onSpawnSandboxSubagent(taskInput, blueprintInput) },
                    enabled = !isBusy,
                    modifier = Modifier
                        .weight(1f)
                        .height(48.dp)
                        .testTag("spawn_sandbox_subagent_button")
                ) {
                    Icon(Icons.Rounded.PlayArrow, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(modifier = Modifier.width(4.dp))
                    Text("Sandbox起動", maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                Button(
                    onClick = { onSpawnProductionSubagentWithOtp(activity, taskInput, blueprintInput) },
                    enabled = !isBusy && zc.orcidVerified,
                    colors = ButtonDefaults.buttonColors(
                        containerColor = MaterialTheme.colorScheme.tertiary,
                        contentColor = MaterialTheme.colorScheme.onTertiary
                    ),
                    modifier = Modifier
                        .weight(1f)
                        .height(48.dp)
                        .testTag("spawn_prod_otp_subagent_button")
                ) {
                    Icon(Icons.Rounded.Fingerprint, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(modifier = Modifier.width(4.dp))
                    Text("本番OTP起動", maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }

            val activeRunId = lastSubagentSpawn?.takeIf { it.success }?.runId
                ?: zc.recentSubagentRuns.firstOrNull { !it.destroyed }?.runId

            if (!activeRunId.isNullOrBlank()) {
                Surface(
                    color = MaterialTheme.colorScheme.surface,
                    shape = RoundedCornerShape(10.dp),
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("active_subagent_panel")
                ) {
                    Column(
                        modifier = Modifier.padding(10.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Icon(
                                imageVector = Icons.Rounded.Security,
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.primary,
                                modifier = Modifier.size(16.dp)
                            )
                            Spacer(modifier = Modifier.width(6.dp))
                            Text(
                                text = "稼働中: $activeRunId (変数編集ロック / 単一トークン)",
                                style = MaterialTheme.typography.labelMedium,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                        OutlinedTextField(
                            value = errorInput,
                            onValueChange = { errorInput = it },
                            label = { Text("失敗テスト用エラーログ (DLP自動マスク)") },
                            singleLine = true,
                            modifier = Modifier
                                .fillMaxWidth()
                                .testTag("subagent_error_input")
                        )
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Button(
                                onClick = {
                                    onReportLastSubagent(
                                        true,
                                        "Verified $blueprintInput in sub-agent and destroyed immediately",
                                        ""
                                    )
                                },
                                enabled = !isBusy,
                                modifier = Modifier
                                    .weight(1f)
                                    .height(48.dp)
                                    .testTag("report_subagent_pass_button")
                            ) {
                                Icon(Icons.Rounded.CheckCircle, contentDescription = null, modifier = Modifier.size(16.dp))
                                Spacer(modifier = Modifier.width(4.dp))
                                Text("成功・即破棄", maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                            OutlinedButton(
                                onClick = {
                                    onReportLastSubagent(
                                        false,
                                        "",
                                        errorInput
                                    )
                                },
                                enabled = !isBusy,
                                colors = ButtonDefaults.outlinedButtonColors(
                                    contentColor = MaterialTheme.colorScheme.error
                                ),
                                modifier = Modifier
                                    .weight(1f)
                                    .height(48.dp)
                                    .testTag("report_subagent_fail_button")
                            ) {
                                Text("失敗・Bundle化", maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                        }
                    }
                }
            }

            // 3. Solution Complete Purge
            OutlinedButton(
                onClick = {
                    onCompleteSolutionPurge(
                        blueprintInput.ifBlank { "main.tf" },
                        "gc2223_workspace Infra Solution"
                    )
                },
                enabled = !isBusy,
                modifier = Modifier
                    .fillMaxWidth()
                    .height(48.dp)
                    .testTag("complete_solution_purge_button")
            ) {
                Icon(Icons.Rounded.AutoDelete, contentDescription = null, modifier = Modifier.size(16.dp))
                Spacer(modifier = Modifier.width(6.dp))
                Text("完了・失敗ログ削除 (main.tfメタ保持)", maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}
