package com.example.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.Reply
import androidx.compose.material.icons.automirrored.rounded.Send
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.Inbox
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.data.MailInbox
import com.example.data.MailMessage

@Composable
fun MailInboxScreen(
    inboxes: List<MailInbox>,
    selectedMailbox: String,
    messages: List<MailMessage>,
    isBusy: Boolean,
    onSelectMailbox: (String) -> Unit,
    onAddManualInbox: (String, String) -> Unit,
    onRemoveManualInbox: (String) -> Unit,
    onSyncMailbox: () -> Unit,
    onSendManualReply: (from: String, to: String, subject: String, body: String, replyToId: String?) -> Unit
) {
    var showAddInboxDialog by rememberSaveable { mutableStateOf(false) }
    var newInboxAddress by rememberSaveable { mutableStateOf("") }
    var newInboxLabel by rememberSaveable { mutableStateOf("") }

    var showComposeDialog by rememberSaveable { mutableStateOf(false) }
    var composeTo by rememberSaveable { mutableStateOf("") }
    var composeSubject by rememberSaveable { mutableStateOf("") }
    var composeBody by rememberSaveable { mutableStateOf("") }
    var replyToId by rememberSaveable { mutableStateOf<String?>(null) }

    LaunchedEffect(Unit) {
        onSyncMailbox()
    }

    Column(
        modifier = Modifier
            .widthIn(max = 880.dp)
            .fillMaxSize()
            .padding(horizontal = 14.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        Surface(
            color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.55f),
            shape = RoundedCornerShape(16.dp),
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
            modifier = Modifier.fillMaxWidth()
        ) {
            Column(
                modifier = Modifier.padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Inbox,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.primary
                    )
                    Spacer(modifier = Modifier.width(8.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = "受信箱管理（手動追加・手動返信）",
                            style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold)
                        )
                        Text(
                            text = "選択中: $selectedMailbox • 見積依頼は自動返信せずここから手動対応",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    if (isBusy) {
                        CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
                        Spacer(modifier = Modifier.width(6.dp))
                    }
                    IconButton(
                        onClick = onSyncMailbox,
                        modifier = Modifier.testTag("mail_sync_button")
                    ) {
                        Icon(Icons.Rounded.Refresh, contentDescription = "受信箱を同期")
                    }
                }

                // Manual inbox switcher chips — never creates new navigation tabs!
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    inboxes.forEach { box ->
                        val isSelected = box.address.equals(selectedMailbox, ignoreCase = true)
                        FilterChip(
                            selected = isSelected,
                            onClick = { onSelectMailbox(box.address) },
                            label = {
                                val badge = if (box.unreadCount > 0) " (${box.unreadCount})" else ""
                                Text("${box.address}$badge", maxLines = 1)
                            },
                            trailingIcon = if (!box.isPinned) {
                                {
                                    Icon(
                                        imageVector = Icons.Rounded.Close,
                                        contentDescription = "受信箱を削除",
                                        modifier = Modifier
                                            .size(16.dp)
                                            .clickable { onRemoveManualInbox(box.address) }
                                    )
                                }
                            } else null,
                            modifier = Modifier.testTag("inbox_chip_${box.address}")
                        )
                    }

                    OutlinedButton(
                        onClick = { showAddInboxDialog = true },
                        modifier = Modifier.testTag("add_manual_inbox_button")
                    ) {
                        Icon(Icons.Rounded.Add, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(modifier = Modifier.width(4.dp))
                        Text("受信箱を手動追加")
                    }

                    Button(
                        onClick = {
                            replyToId = null
                            composeTo = ""
                            composeSubject = ""
                            composeBody = ""
                            showComposeDialog = true
                        },
                        modifier = Modifier.testTag("compose_new_mail_button")
                    ) {
                        Icon(Icons.Rounded.Edit, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(modifier = Modifier.width(4.dp))
                        Text("新規作成")
                    }
                }
            }
        }

        if (messages.isEmpty()) {
            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                shape = RoundedCornerShape(16.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(24.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Text(
                        text = "$selectedMailbox に受信メールはありません",
                        style = MaterialTheme.typography.titleSmall
                    )
                    Text(
                        text = "gc2223.com の見積フォーム送信や dev@gc2223.com の承認メールが届くとここに表示されます。",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        } else {
            LazyColumn(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                items(messages, key = { it.id.ifBlank { it.receivedAt + it.subject } }) { msg ->
                    val isOutbound = msg.direction.equals("OUTBOUND", ignoreCase = true)
                    Card(
                        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                        shape = RoundedCornerShape(16.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(
                            modifier = Modifier.padding(14.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Surface(
                                    color = if (isOutbound) MaterialTheme.colorScheme.secondaryContainer
                                    else MaterialTheme.colorScheme.primaryContainer,
                                    shape = RoundedCornerShape(6.dp)
                                ) {
                                    Text(
                                        text = when {
                                            isOutbound -> "送信済み"
                                            msg.replied -> "返信済み"
                                            else -> "未返信"
                                        },
                                        style = MaterialTheme.typography.labelSmall,
                                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
                                    )
                                }
                                Spacer(modifier = Modifier.width(8.dp))
                                Text(
                                    text = msg.subject,
                                    style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
                                    modifier = Modifier.weight(1f),
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }

                            Text(
                                text = if (isOutbound) "宛先: ${msg.to} • ${msg.receivedAt}" else "送信元: ${msg.fromName.ifBlank { msg.from }} <${msg.from}>",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )

                            if (msg.customerPhone.isNotBlank() || msg.workLocation.isNotBlank()) {
                                Text(
                                    text = "場所: ${msg.workLocation.ifBlank { "-" }} / TEL: ${msg.customerPhone.ifBlank { "-" }}",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.primary
                                )
                            }

                            Text(
                                text = msg.body,
                                style = MaterialTheme.typography.bodyMedium
                            )

                            if (!isOutbound) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.End
                                ) {
                                    Button(
                                        onClick = {
                                            replyToId = msg.id
                                            composeTo = msg.from
                                            composeSubject = if (msg.subject.startsWith("Re:", ignoreCase = true)) {
                                                msg.subject
                                            } else {
                                                "Re: ${msg.subject}"
                                            }
                                            composeBody = ""
                                            showComposeDialog = true
                                        },
                                        modifier = Modifier.testTag("reply_mail_${msg.id}")
                                    ) {
                                        Icon(Icons.AutoMirrored.Rounded.Reply, contentDescription = null, modifier = Modifier.size(16.dp))
                                        Spacer(modifier = Modifier.width(6.dp))
                                        Text("手動で返信する")
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    if (showAddInboxDialog) {
        AlertDialog(
            onDismissRequest = { showAddInboxDialog = false },
            title = { Text("受信箱を手動で追加") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(
                        text = "タブを増やさず、このメール画面の切り替えリストに受信箱を追加します。",
                        style = MaterialTheme.typography.bodySmall
                    )
                    OutlinedTextField(
                        value = newInboxAddress,
                        onValueChange = { newInboxAddress = it },
                        label = { Text("メールアドレス (例: support@gc2223.com)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth().testTag("manual_inbox_address_input")
                    )
                    OutlinedTextField(
                        value = newInboxLabel,
                        onValueChange = { newInboxLabel = it },
                        label = { Text("表示名 (任意)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        onAddManualInbox(newInboxAddress, newInboxLabel)
                        newInboxAddress = ""
                        newInboxLabel = ""
                        showAddInboxDialog = false
                    },
                    enabled = newInboxAddress.contains("@")
                ) {
                    Text("追加")
                }
            },
            dismissButton = {
                TextButton(onClick = { showAddInboxDialog = false }) { Text("キャンセル") }
            }
        )
    }

    if (showComposeDialog) {
        AlertDialog(
            onDismissRequest = { showComposeDialog = false },
            title = { Text(if (replyToId != null) "手動返信 ($selectedMailbox)" else "新規メール送信 ($selectedMailbox)") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        text = "送信元: $selectedMailbox",
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.primary
                    )
                    OutlinedTextField(
                        value = composeTo,
                        onValueChange = { composeTo = it },
                        label = { Text("宛先") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    OutlinedTextField(
                        value = composeSubject,
                        onValueChange = { composeSubject = it },
                        label = { Text("件名") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    OutlinedTextField(
                        value = composeBody,
                        onValueChange = { composeBody = it },
                        label = { Text("本文") },
                        minLines = 4,
                        maxLines = 8,
                        modifier = Modifier.fillMaxWidth().height(150.dp)
                    )
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        onSendManualReply(selectedMailbox, composeTo, composeSubject, composeBody, replyToId)
                        showComposeDialog = false
                    },
                    enabled = composeTo.contains("@") && composeBody.isNotBlank()
                ) {
                    Icon(Icons.AutoMirrored.Rounded.Send, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(modifier = Modifier.width(6.dp))
                    Text("送信")
                }
            },
            dismissButton = {
                TextButton(onClick = { showComposeDialog = false }) { Text("キャンセル") }
            }
        )
    }
}
