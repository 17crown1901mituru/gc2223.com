package com.example.ui.screens

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.Send
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.AttachFile
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.BookmarkAdd
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Cloud
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.Description
import androidx.compose.material.icons.rounded.ExpandMore
import androidx.compose.material.icons.rounded.Image
import androidx.compose.material.icons.rounded.Language
import androidx.compose.material.icons.rounded.PermMedia
import androidx.compose.material.icons.rounded.PhoneAndroid
import androidx.compose.material.icons.rounded.PictureAsPdf
import androidx.compose.material.icons.rounded.Terminal
import androidx.compose.material.icons.rounded.VideoFile
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.connectors.WebLlmRuntimeHost
import com.example.connectors.WebLlmRuntimeState
import com.example.model.AiGenerationState
import com.example.model.AttachedSource
import com.example.model.CrawlMode
import com.example.model.DeviceViewportProfile
import com.example.model.InferenceTarget
import com.example.model.SourceAttachmentKind
import com.example.model.WebCrawlPreview
import com.example.ui.components.DeviceCaptureDialog
import java.util.Locale

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AgentChatScreen(
    aiState: AiGenerationState,
    inferenceTarget: InferenceTarget,
    gc2223Endpoint: String,
    localLlmModelLabel: String = "",
    webLlmState: WebLlmRuntimeState = WebLlmRuntimeState(),
    webLlmModelId: String = "Llama-3.2-1B-Instruct-q4f16_1-MLC",
    attachedSources: List<AttachedSource>,
    isCrawlingWeb: Boolean,
    lastCrawlPreview: WebCrawlPreview?,
    onCrawlUrlOrDomain: (String, CrawlMode, DeviceViewportProfile, Boolean, Int) -> Unit,
    onAttachDeviceScreenshot: (Bitmap, String, DeviceViewportProfile) -> Unit,
    onAddSourceUris: (List<Uri>) -> Unit,
    onRemoveSource: (String) -> Unit,
    onSelectTarget: (InferenceTarget) -> Unit,
    onLoadWebLlmEngine: (String) -> Unit = {},
    onAutoIntegrateAll: () -> Unit = {},
    onSendPrompt: (String, Boolean) -> Unit,
    onSavePlanAsBlueprint: (title: String, category: String, summary: String, content: String) -> Unit,
    onShowMessage: (String) -> Unit
) {
    val context = LocalContext.current
    val clipboard = LocalClipboardManager.current
    var promptText by rememberSaveable { mutableStateOf("") }
    var structuredMode by rememberSaveable { mutableStateOf(false) }

    var showEngineSheet by rememberSaveable { mutableStateOf(false) }
    var showAttachSheet by rememberSaveable { mutableStateOf(false) }
    var showDeviceCaptureDialog by rememberSaveable { mutableStateOf(false) }

    var urlInput by rememberSaveable { mutableStateOf("") }
    var crawlMode by rememberSaveable { mutableStateOf(CrawlMode.DOMAIN_CRAWL) }
    var deviceProfile by rememberSaveable { mutableStateOf(DeviceViewportProfile.PIXEL_9_PRO) }
    var preferEnglish by rememberSaveable { mutableStateOf(true) }
    var recursiveMaxPages by rememberSaveable { mutableStateOf(20) }

    val mediaPickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.PickMultipleVisualMedia(5)
    ) { uris ->
        if (uris.isNotEmpty()) {
            onAddSourceUris(uris)
        }
    }

    val documentPickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenMultipleDocuments()
    ) { uris ->
        if (uris.isNotEmpty()) {
            onAddSourceUris(uris)
        }
    }

    val starterCards = remember {
        listOf(
            Triple(
                "鍵レス自動化の相談",
                "gh CLI と Cloudflare SDK で APIキー不要の運用構成を提案",
                "APIキーやPATを使わず、Linux/Termux上で gh CLI (gh auth login / gh workflow run) と Cloudflare wrangler / Cloudflare SDK、gcloud CLI を直接使ってビルド・デプロイ・CI運用する手順とコマンドを作って"
            ),
            Triple(
                "公式ベストプラクティス診断",
                "今の構成がドキュメント準拠かチェック＆修正案を作成",
                "公式ドキュメント (Google Cloud Workforce/Workload IF, SA鍵管理, Cloudflare Workers Builds, GitHub OIDC, Terraform State) とコミュニティ基準 (OWASP Secrets Management) を参照し、現在の構成が適合しているか判定・修正パッチ提示・理由説明を行い、適宜必要なスキル・MCPツール・APIを選定して実行手順を示して"
            ),
            Triple(
                "添付資料から設計を組む",
                "PDF・画像・URL をもとにコストゼロの構成を提案",
                "添付した Markdown / PDF / 画像 / 動画の仕様や画面構成を統合理解し、運用コストゼロを目指した具体的なアーキテクチャと実装手順・CLI スクリプトを組み立てて"
            ),
            Triple(
                "GCP 予算ガード設定",
                "課金事故を防ぐ最小構成と予算アラートの設定方法",
                "クレジットカード登録後の GCP で課金事故をゼロにする予算アラート・Cloud Run 最小設定・Workload Identity 連携手順をまとめて"
            )
        )
    }

    val totalAttachedBytes = remember(attachedSources) {
        attachedSources.sumOf { it.sizeBytes }
    }

    Box(
        modifier = Modifier.fillMaxSize(),
        contentAlignment = Alignment.TopCenter
    ) {
        if (inferenceTarget == InferenceTarget.WEB_LLM || inferenceTarget == InferenceTarget.AUTO) {
            WebLlmRuntimeHost(modifier = Modifier.size(1.dp))
        }

        Column(
            modifier = Modifier
                .widthIn(max = 820.dp)
                .fillMaxSize()
                .padding(horizontal = 14.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            // Compact Top Row: Engine Picker & Output Style
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Surface(
                    color = MaterialTheme.colorScheme.surface,
                    shape = RoundedCornerShape(999.dp),
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                    modifier = Modifier
                        .clickable { showEngineSheet = true }
                        .testTag("inference_target_selector")
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.AutoAwesome,
                            contentDescription = null,
                            tint = MaterialTheme.colorScheme.primary,
                            modifier = Modifier.size(16.dp)
                        )
                        Text(
                            text = inferenceTarget.label,
                            style = MaterialTheme.typography.labelLarge,
                            maxLines = 1
                        )
                        Icon(
                            imageVector = Icons.Rounded.ExpandMore,
                            contentDescription = "AIエンジンを変更",
                            modifier = Modifier.size(16.dp)
                        )
                    }
                }

                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    FilterChip(
                        selected = !structuredMode,
                        onClick = { structuredMode = false },
                        label = { Text("会話") },
                        modifier = Modifier.testTag("mode_stream_chip")
                    )
                    FilterChip(
                        selected = structuredMode,
                        onClick = { structuredMode = true },
                        label = { Text("構成案") },
                        modifier = Modifier.testTag("mode_structured_chip")
                    )
                }
            }

            // Main Conversation / Output Area
            Column(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                when (aiState) {
                    is AiGenerationState.Idle -> {
                        Card(
                            colors = CardDefaults.cardColors(
                                containerColor = MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.22f)
                            ),
                            border = BorderStroke(1.dp, MaterialTheme.colorScheme.primary.copy(alpha = 0.35f)),
                            shape = RoundedCornerShape(20.dp),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Column(
                                modifier = Modifier.padding(16.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp)
                            ) {
                                Text(
                                    text = "何をお手伝いしましょうか？",
                                    style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold)
                                )
                                Text(
                                    text = "下のメッセージ欄にそのまま入力するか、よく使う相談から1タップで始められます。左下の「＋」から資料やWebページも添付できます。",
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                        }

                        starterCards.forEachIndexed { idx, (title, subtitle, fullPrompt) ->
                            Card(
                                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                                shape = RoundedCornerShape(16.dp),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clickable {
                                        promptText = fullPrompt
                                    }
                                    .testTag("quick_prompt_chip_$idx")
                            ) {
                                Row(
                                    modifier = Modifier.padding(14.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                                ) {
                                    Icon(
                                        imageVector = Icons.Rounded.AutoAwesome,
                                        contentDescription = null,
                                        tint = MaterialTheme.colorScheme.primary,
                                        modifier = Modifier.size(20.dp)
                                    )
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(
                                            text = title,
                                            style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.SemiBold)
                                        )
                                        Text(
                                            text = subtitle,
                                            style = MaterialTheme.typography.bodySmall,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant
                                        )
                                    }
                                }
                            }
                        }
                    }

                    is AiGenerationState.Loading -> {
                        Card(
                            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                            shape = RoundedCornerShape(18.dp),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Row(
                                modifier = Modifier.padding(18.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(12.dp)
                            ) {
                                CircularProgressIndicator(modifier = Modifier.size(22.dp), strokeWidth = 2.5.dp)
                                Text("考え中...", style = MaterialTheme.typography.bodyLarge)
                            }
                        }
                    }

                    is AiGenerationState.Streaming -> {
                        ResponseCard(
                            title = "応答中...",
                            body = aiState.text,
                            onCopy = {
                                clipboard.setText(AnnotatedString(aiState.text))
                                onShowMessage("コピーしました")
                            },
                            onSave = null
                        )
                    }

                    is AiGenerationState.Success -> {
                        val plan = aiState.structuredPlan
                        if (plan != null) {
                            Card(
                                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                                border = BorderStroke(1.dp, MaterialTheme.colorScheme.primary.copy(alpha = 0.5f)),
                                shape = RoundedCornerShape(18.dp),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Column(
                                    modifier = Modifier.padding(16.dp),
                                    verticalArrangement = Arrangement.spacedBy(10.dp)
                                ) {
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        Text(
                                            text = plan.planTitle,
                                            style = MaterialTheme.typography.titleLarge,
                                            modifier = Modifier.weight(1f)
                                        )
                                        Surface(
                                            color = MaterialTheme.colorScheme.secondaryContainer,
                                            shape = RoundedCornerShape(8.dp)
                                        ) {
                                            Text(
                                                text = "${plan.targetLayer} • ${plan.estimatedMonthlyCost}",
                                                style = MaterialTheme.typography.labelSmall,
                                                color = MaterialTheme.colorScheme.onSecondaryContainer,
                                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
                                            )
                                        }
                                    }

                                    plan.steps.forEachIndexed { idx, step ->
                                        Text(
                                            text = "${idx + 1}. $step",
                                            style = MaterialTheme.typography.bodyMedium
                                        )
                                    }

                                    Surface(
                                        color = MaterialTheme.colorScheme.background,
                                        shape = RoundedCornerShape(12.dp),
                                        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                                        modifier = Modifier.fillMaxWidth()
                                    ) {
                                        SelectionContainer {
                                            Text(
                                                text = plan.cliOrConfigSnippet,
                                                style = MaterialTheme.typography.labelMedium,
                                                color = MaterialTheme.colorScheme.primary,
                                                modifier = Modifier.padding(12.dp)
                                            )
                                        }
                                    }

                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                                    ) {
                                        OutlinedButton(
                                            onClick = {
                                                clipboard.setText(AnnotatedString(plan.cliOrConfigSnippet))
                                                onShowMessage("コピーしました")
                                            },
                                            modifier = Modifier
                                                .weight(1f)
                                                .testTag("copy_plan_snippet_button")
                                        ) {
                                            Icon(Icons.Rounded.ContentCopy, contentDescription = null, modifier = Modifier.size(16.dp))
                                            Spacer(modifier = Modifier.width(6.dp))
                                            Text("コピー")
                                        }
                                        Button(
                                            onClick = {
                                                onSavePlanAsBlueprint(
                                                    plan.planTitle,
                                                    plan.targetLayer,
                                                    "月額目安: ${plan.estimatedMonthlyCost} / ${plan.steps.firstOrNull().orEmpty()}",
                                                    aiState.text
                                                )
                                            },
                                            modifier = Modifier
                                                .weight(1f)
                                                .testTag("save_plan_blueprint_button")
                                        ) {
                                            Icon(Icons.Rounded.BookmarkAdd, contentDescription = null, modifier = Modifier.size(16.dp))
                                            Spacer(modifier = Modifier.width(6.dp))
                                            Text("保存")
                                        }
                                    }
                                }
                            }
                        } else {
                            ResponseCard(
                                title = "AI の回答",
                                body = aiState.text,
                                onCopy = {
                                    clipboard.setText(AnnotatedString(aiState.text))
                                    onShowMessage("コピーしました")
                                },
                                onSave = {
                                    onSavePlanAsBlueprint(
                                        "AI メモ",
                                        "CLI",
                                        promptText.take(120),
                                        aiState.text
                                    )
                                }
                            )
                        }
                    }

                    is AiGenerationState.Error -> {
                        Surface(
                            color = MaterialTheme.colorScheme.errorContainer,
                            shape = RoundedCornerShape(16.dp),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text(
                                text = aiState.message,
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onErrorContainer,
                                modifier = Modifier.padding(16.dp)
                            )
                        }
                    }
                }
            }

            // Compact Attached Sources Strip (only visible when files or crawls exist)
            if (attachedSources.isNotEmpty() || lastCrawlPreview != null) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    if (lastCrawlPreview != null) {
                        AssistChip(
                            onClick = { showAttachSheet = true },
                            leadingIcon = { Icon(Icons.Rounded.Language, contentDescription = null, modifier = Modifier.size(16.dp)) },
                            label = {
                                Text(
                                    text = "${lastCrawlPreview.pageCount}p 取込済",
                                    maxLines = 1
                                )
                            }
                        )
                    }
                    attachedSources.forEach { src ->
                        Surface(
                            color = MaterialTheme.colorScheme.surfaceVariant,
                            shape = RoundedCornerShape(12.dp),
                            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.5f))
                        ) {
                            Row(
                                modifier = Modifier.padding(start = 8.dp, end = 2.dp, top = 4.dp, bottom = 4.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                val icon = when (src.kind) {
                                    SourceAttachmentKind.MARKDOWN -> Icons.Rounded.Description
                                    SourceAttachmentKind.PDF -> Icons.Rounded.PictureAsPdf
                                    SourceAttachmentKind.IMAGE -> Icons.Rounded.Image
                                    SourceAttachmentKind.VIDEO -> Icons.Rounded.VideoFile
                                }
                                Icon(icon, contentDescription = null, modifier = Modifier.size(16.dp))
                                Spacer(modifier = Modifier.width(4.dp))
                                Text(
                                    text = src.displayName,
                                    style = MaterialTheme.typography.labelSmall,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.widthIn(max = 120.dp)
                                )
                                IconButton(
                                    onClick = { onRemoveSource(src.uriString) },
                                    modifier = Modifier
                                        .size(28.dp)
                                        .testTag("remove_source_${src.displayName}")
                                ) {
                                    Icon(Icons.Rounded.Close, contentDescription = "削除", modifier = Modifier.size(14.dp))
                                }
                            }
                        }
                    }
                }
            }

            // Clean Bottom Composer Bar
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.Bottom,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                FilledTonalIconButton(
                    onClick = { showAttachSheet = true },
                    modifier = Modifier
                        .size(52.dp)
                        .testTag("open_attach_sheet_button")
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Add,
                        contentDescription = "ファイル・URL を添付"
                    )
                }

                OutlinedTextField(
                    value = promptText,
                    onValueChange = { promptText = it },
                    placeholder = { Text("AI に相談・指示を入力...") },
                    minLines = 1,
                    maxLines = 4,
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                    keyboardActions = KeyboardActions(
                        onSend = {
                            if ((promptText.isNotBlank() || attachedSources.isNotEmpty()) && aiState !is AiGenerationState.Loading) {
                                onSendPrompt(promptText, structuredMode)
                            }
                        }
                    ),
                    modifier = Modifier
                        .weight(1f)
                        .testTag("agent_prompt_input"),
                    shape = RoundedCornerShape(18.dp)
                )

                FilledIconButton(
                    onClick = { onSendPrompt(promptText, structuredMode) },
                    enabled = (promptText.isNotBlank() || attachedSources.isNotEmpty()) && aiState !is AiGenerationState.Loading,
                    modifier = Modifier
                        .size(52.dp)
                        .testTag("send_prompt_button")
                ) {
                    if (aiState is AiGenerationState.Loading) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(20.dp),
                            color = MaterialTheme.colorScheme.onPrimary,
                            strokeWidth = 2.dp
                        )
                    } else {
                        Icon(
                            imageVector = Icons.AutoMirrored.Rounded.Send,
                            contentDescription = "送信"
                        )
                    }
                }
            }
        }
    }

    // Engine Picker Bottom Sheet
    if (showEngineSheet) {
        ModalBottomSheet(onDismissRequest = { showEngineSheet = false }) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 20.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Text(
                    text = "使う AI エンジンを選択",
                    style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold)
                )
                InferenceTarget.entries.forEach { target ->
                    val selected = inferenceTarget == target
                    val icon = when (target) {
                        InferenceTarget.AUTO,
                        InferenceTarget.FIREBASE_GEMINI -> Icons.Rounded.AutoAwesome
                        InferenceTarget.LOCAL_LLM -> Icons.Rounded.Terminal
                        InferenceTarget.WEB_LLM -> Icons.Rounded.Language
                        InferenceTarget.GC2223_GATEWAY -> Icons.Rounded.Cloud
                    }
                    Surface(
                        color = if (selected) MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.45f)
                        else MaterialTheme.colorScheme.surface,
                        shape = RoundedCornerShape(14.dp),
                        border = BorderStroke(
                            1.dp,
                            if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outline
                        ),
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable {
                                onSelectTarget(target)
                                showEngineSheet = false
                            }
                    ) {
                        Row(
                            modifier = Modifier.padding(14.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp)
                        ) {
                            Icon(icon, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                            Column(modifier = Modifier.weight(1f)) {
                                Text(target.label, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold)
                                val desc = when (target) {
                                    InferenceTarget.AUTO -> "状況に合わせて自動で最適なAIを選びます（おすすめ）"
                                    InferenceTarget.FIREBASE_GEMINI -> "Gemini クラウドAI（PDF・画像・動画解析対応）"
                                    InferenceTarget.LOCAL_LLM -> "ローカル環境 (${localLlmModelLabel.ifBlank { "Ollama / llama.cpp" }})"
                                    InferenceTarget.WEB_LLM -> "端末内ブラウザ LLM (${webLlmState.detail})"
                                    InferenceTarget.GC2223_GATEWAY -> "gc2223.com ゲートウェイ経由 ($gc2223Endpoint)"
                                }
                                Text(desc, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                            if (selected) {
                                Icon(Icons.Rounded.Check, contentDescription = "選択中", tint = MaterialTheme.colorScheme.primary)
                            }
                        }
                    }
                }
                if (inferenceTarget == InferenceTarget.WEB_LLM || inferenceTarget == InferenceTarget.AUTO) {
                    OutlinedButton(
                        onClick = { onLoadWebLlmEngine(webLlmModelId) },
                        modifier = Modifier.fillMaxWidth().height(48.dp)
                    ) {
                        Text("WebLLM エンジンを読み込む")
                    }
                }
                Spacer(modifier = Modifier.height(16.dp))
            }
        }
    }

    // Attachments & URL Crawl Bottom Sheet
    if (showAttachSheet) {
        ModalBottomSheet(onDismissRequest = { showAttachSheet = false }) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 20.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Text(
                    text = "資料・画像・Webページを添付",
                    style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold)
                )
                if (attachedSources.isNotEmpty()) {
                    Text(
                        text = "添付中: ${attachedSources.size}件 (${formatBytes(totalAttachedBytes)} / 20MB)",
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.primary
                    )
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    OutlinedButton(
                        onClick = {
                            showAttachSheet = false
                            documentPickerLauncher.launch(
                                arrayOf(
                                    "application/pdf",
                                    "text/markdown",
                                    "text/plain",
                                    "application/json",
                                    "text/*"
                                )
                            )
                        },
                        modifier = Modifier
                            .weight(1f)
                            .height(50.dp)
                            .testTag("attach_docs_button")
                    ) {
                        Icon(Icons.Rounded.AttachFile, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(modifier = Modifier.width(6.dp))
                        Text("PDF / MD", maxLines = 1)
                    }

                    OutlinedButton(
                        onClick = {
                            showAttachSheet = false
                            mediaPickerLauncher.launch(
                                PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo)
                            )
                        },
                        modifier = Modifier
                            .weight(1f)
                            .height(50.dp)
                            .testTag("attach_media_button")
                    ) {
                        Icon(Icons.Rounded.PermMedia, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(modifier = Modifier.width(6.dp))
                        Text("画像 / 動画", maxLines = 1)
                    }
                }

                HorizontalDivider()

                Text(
                    text = "Webページ / ドキュメントを取り込む",
                    style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold)
                )
                OutlinedTextField(
                    value = urlInput,
                    onValueChange = { urlInput = it },
                    label = { Text("URL または ドメイン (例: cloud.google.com/docs)") },
                    singleLine = true,
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("url_crawl_input")
                )

                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    CrawlMode.entries.forEach { mode ->
                        FilterChip(
                            selected = crawlMode == mode,
                            onClick = { crawlMode = mode },
                            label = { Text(mode.label) },
                            modifier = Modifier.testTag("crawl_mode_${mode.name}")
                        )
                    }
                    DeviceViewportProfile.entries.forEach { profile ->
                        FilterChip(
                            selected = deviceProfile == profile,
                            onClick = { deviceProfile = profile },
                            label = { Text(profile.label) },
                            modifier = Modifier.testTag("device_profile_${profile.name}")
                        )
                    }
                }

                if (crawlMode == CrawlMode.PATH_RECURSIVE) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        FilterChip(
                            selected = preferEnglish,
                            onClick = { preferEnglish = !preferEnglish },
                            label = { Text(if (preferEnglish) "英語基本" else "元言語") }
                        )
                        listOf(20, 35, 50).forEach { limit ->
                            FilterChip(
                                selected = recursiveMaxPages == limit,
                                onClick = { recursiveMaxPages = limit },
                                label = { Text("最大${limit}p") }
                            )
                        }
                    }
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Button(
                        onClick = {
                            val limit = if (crawlMode == CrawlMode.PATH_RECURSIVE) recursiveMaxPages else 4
                            onCrawlUrlOrDomain(urlInput, crawlMode, deviceProfile, preferEnglish, limit)
                            showAttachSheet = false
                        },
                        enabled = urlInput.isNotBlank() && !isCrawlingWeb,
                        modifier = Modifier
                            .weight(1f)
                            .height(48.dp)
                            .testTag("crawl_url_button")
                    ) {
                        if (isCrawlingWeb) {
                            CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
                            Spacer(modifier = Modifier.width(6.dp))
                            Text("取込中...")
                        } else {
                            Icon(Icons.Rounded.Language, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(modifier = Modifier.width(6.dp))
                            Text("クロール添付")
                        }
                    }

                    OutlinedButton(
                        onClick = {
                            showAttachSheet = false
                            showDeviceCaptureDialog = true
                        },
                        enabled = urlInput.isNotBlank(),
                        modifier = Modifier
                            .weight(1f)
                            .height(48.dp)
                            .testTag("capture_device_screen_button")
                    ) {
                        Icon(Icons.Rounded.PhoneAndroid, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(modifier = Modifier.width(6.dp))
                        Text("画面キャプチャ")
                    }
                }
                Spacer(modifier = Modifier.height(16.dp))
            }
        }
    }

    if (showDeviceCaptureDialog) {
        DeviceCaptureDialog(
            initialUrlOrDomain = urlInput,
            profile = deviceProfile,
            onDismiss = { showDeviceCaptureDialog = false },
            onCaptureBitmap = { bmp ->
                onAttachDeviceScreenshot(bmp, urlInput, deviceProfile)
            }
        )
    }
}

@Composable
private fun ResponseCard(
    title: String,
    body: String,
    onCopy: () -> Unit,
    onSave: (() -> Unit)?
) {
    Card(
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
        shape = RoundedCornerShape(18.dp),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(text = title, style = MaterialTheme.typography.titleMedium)
                Row {
                    IconButton(
                        onClick = onCopy,
                        modifier = Modifier.testTag("copy_response_button")
                    ) {
                        Icon(Icons.Rounded.ContentCopy, contentDescription = "コピー")
                    }
                    if (onSave != null) {
                        IconButton(
                            onClick = onSave,
                            modifier = Modifier.testTag("save_response_button")
                        ) {
                            Icon(Icons.Rounded.BookmarkAdd, contentDescription = "メモに保存")
                        }
                    }
                }
            }
            SelectionContainer {
                Text(
                    text = body,
                    style = MaterialTheme.typography.bodyLarge,
                    color = MaterialTheme.colorScheme.onSurface
                )
            }
        }
    }
}

private fun formatBytes(bytes: Long): String {
    if (bytes <= 0L) return "0 KB"
    val kb = bytes / 1024.0
    if (kb < 1024.0) {
        return String.format(Locale.US, "%.1f KB", kb)
    }
    val mb = kb / 1024.0
    return String.format(Locale.US, "%.1f MB", mb)
}
