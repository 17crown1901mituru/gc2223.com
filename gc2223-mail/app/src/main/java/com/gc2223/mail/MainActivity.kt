package com.gc2223.mail

import android.Manifest
import android.accounts.Account
import android.accounts.AccountManager
import android.app.Activity
import android.app.job.JobInfo
import android.app.job.JobScheduler
import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.view.WindowInsets
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.LinearLayout
import android.widget.Toast
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

class MainActivity : Activity() {
    companion object {
        private const val CLIENT_ID = "579045096888-chm3hpsi88dm1upnr9iruckcae4jbnng.apps.googleusercontent.com"
        private const val REQ_CHOOSE_ACCOUNT = 1002
    }

    private var mailReceiver: BroadcastReceiver? = null
    private var webViewRef: WebView? = null

    inner class NativeBridge {
        @JavascriptInterface
        fun openTermuxWithCopy(text: String) {
            runOnUiThread {
                val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                cm.setPrimaryClip(ClipData.newPlainText("GC2223", text))
                Toast.makeText(this@MainActivity, "📋 コピーしました。ZeroTermuxに貼り付けて実行してください", Toast.LENGTH_LONG).show()
                packageManager.getLaunchIntentForPackage("com.termux")?.let { startActivity(it) }
            }
        }

        @JavascriptInterface
        fun copyText(text: String) {
            runOnUiThread {
                val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                cm.setPrimaryClip(ClipData.newPlainText("GC2223", text))
                Toast.makeText(this@MainActivity, "コピーしました: $text", Toast.LENGTH_SHORT).show()
            }
        }

        @JavascriptInterface
        fun switchGoogleAccount() {
            runOnUiThread {
                val intent = AccountManager.newChooseAccountIntent(
                    null, null, arrayOf("com.google"), null, null, null, null
                )
                startActivityForResult(intent, REQ_CHOOSE_ACCOUNT)
            }
        }

        @JavascriptInterface
        fun runTermux(cmd: String) {
            runOnUiThread {
                try {
                    val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                    cm.setPrimaryClip(ClipData.newPlainText("gc2223_cmd", cmd))

                    val intent = Intent().apply {
                        setClassName("com.termux", "com.termux.app.RunCommandService")
                        action = "com.termux.RUN_COMMAND"
                        putExtra("com.termux.RUN_COMMAND_PATH", "/data/data/com.termux/files/usr/bin/bash")
                        putExtra("com.termux.RUN_COMMAND_ARGUMENTS", arrayOf("-lc", cmd))
                        putExtra("com.termux.RUN_COMMAND_WORKDIR", "/data/data/com.termux/files/home")
                        putExtra("com.termux.RUN_COMMAND_BACKGROUND", false)
                    }
                    startService(intent)
                    Toast.makeText(this@MainActivity, "⚡ ZeroTermux へ送信しました", Toast.LENGTH_SHORT).show()
                } catch (e: Exception) {
                    Toast.makeText(this@MainActivity, "クリップボードにコピーしました（ZeroTermuxに貼り付けてください）", Toast.LENGTH_LONG).show()
                    packageManager.getLaunchIntentForPackage("com.termux")?.let { startActivity(it) }
                }
            }
        }

        @JavascriptInterface
        fun saveAttachment(filename: String, mimeType: String, base64Data: String, openAfterSave: Boolean) {
            runOnUiThread {
                try {
                    val bytes = Base64.decode(base64Data, Base64.DEFAULT)
                    val safeMime = if (mimeType.isNotBlank()) mimeType else "application/octet-stream"

                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        val values = ContentValues().apply {
                            put(MediaStore.Downloads.DISPLAY_NAME, filename)
                            put(MediaStore.Downloads.MIME_TYPE, safeMime)
                            put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                        }
                        val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                        if (uri != null) {
                            contentResolver.openOutputStream(uri)?.use { it.write(bytes) }
                            Toast.makeText(this@MainActivity, "保存完了: Download/$filename", Toast.LENGTH_SHORT).show()
                            if (openAfterSave) {
                                val intent = Intent(Intent.ACTION_VIEW).apply {
                                    setDataAndType(uri, safeMime)
                                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                                }
                                startActivity(Intent.createChooser(intent, filename))
                            }
                        }
                    } else {
                        @Suppress("DEPRECATION")
                        val dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
                        val file = File(dir, filename)
                        FileOutputStream(file).use { it.write(bytes) }
                        Toast.makeText(this@MainActivity, "保存完了: ${file.absolutePath}", Toast.LENGTH_SHORT).show()
                    }
                } catch (e: Exception) {
                    Toast.makeText(this@MainActivity, "保存/起動エラー: ${e.message}", Toast.LENGTH_LONG).show()
                }
            }
        }
    }

    override fun onResume() {
        super.onResume()
        webViewRef?.evaluateJavascript("if(typeof refreshAll==='function'){refreshAll(false);}", null)
    }

    override fun onDestroy() {
        mailReceiver?.let { unregisterReceiver(it) }
        super.onDestroy()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1001)
            }
        }
        scheduleBackgroundCheck()

        val rootLayout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#0f172a"))
        }

        val resId = resources.getIdentifier("status_bar_height", "dimen", "android")
        val fallbackTop = if (resId > 0) resources.getDimensionPixelSize(resId) else 96
        rootLayout.setPadding(0, fallbackTop, 0, 0)

        rootLayout.setOnApplyWindowInsetsListener { v, insets ->
            val top = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                insets.getInsets(WindowInsets.Type.systemBars()).top
            } else {
                @Suppress("DEPRECATION")
                insets.systemWindowInsetTop
            }
            val bottom = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                insets.getInsets(WindowInsets.Type.systemBars()).bottom
            } else {
                @Suppress("DEPRECATION")
                insets.systemWindowInsetBottom
            }
            v.setPadding(0, if (top > 0) top else fallbackTop, 0, bottom)
            insets
        }

        val cm = CookieManager.getInstance()
        cm.setAcceptCookie(true)

        val webView = WebView(this)
        webViewRef = webView
        cm.setAcceptThirdPartyCookies(webView, true)
        webView.layoutParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.MATCH_PARENT
        )
        webView.settings.javaScriptEnabled = true
        webView.settings.domStorageEnabled = true
        webView.webViewClient = WebViewClient()
        webView.addJavascriptInterface(NativeBridge(), "AndroidBridge")
        webView.setBackgroundColor(Color.parseColor("#0f172a"))

        val html = """
        <!DOCTYPE html>
        <html>
        <head>
          <meta name="viewport" content="width=device-width, initial-scale=1">
          <style>
            * { box-sizing: border-box; }
            body { background:#0f172a; color:#f8fafc; font-family:sans-serif; margin:0; padding:10px 14px 24px 14px; }
            .header { display:flex; justify-content:space-between; align-items:center; margin-bottom:8px; gap:6px; }
            h1 { font-size:17px; color:#38bdf8; margin:0; letter-spacing:0.3px; }
            .hdr-btns { display:flex; gap:6px; }
            button { background:#0284c7; color:#fff; border:none; padding:6px 11px; border-radius:8px; font-weight:bold; font-size:11px; }
            .node-bar { background:#1e293b; border:1px solid #334155; border-radius:10px; padding:9px 11px; margin-bottom:10px; display:flex; flex-direction:column; gap:7px; }
            .node-top { display:flex; justify-content:space-between; align-items:center; font-size:11px; color:#94a3b8; }
            .node-roles { display:flex; gap:6px; }
            .role-btn { flex:1; background:#0f172a; color:#cbd5e1; border:1px solid #334155; padding:7px 8px; border-radius:8px; font-size:11px; text-align:center; }
            .role-btn.active { background:#065f46; color:#6ee7b7; border-color:#10b981; }
            .btn-exec { width:100%; background:#10b981; color:#022c22; padding:8px 12px; border-radius:8px; font-size:12px; font-weight:bold; }
            .search-box { width:100%; background:#1e293b; color:#f8fafc; border:1px solid #334155; border-radius:8px; padding:8px 12px; font-size:13px; margin-bottom:10px; outline:none; }
            .search-box:focus { border-color:#38bdf8; }
            .tabs { display:flex; gap:8px; overflow-x:auto; padding-bottom:10px; margin-bottom:12px; border-bottom:1px solid #1e293b; }
            .tab { background:#1e293b; color:#cbd5e1; border:1px solid #334155; padding:6px 12px; border-radius:999px; font-size:12px; white-space:nowrap; }
            .tab.active { background:#0284c7; color:#fff; border-color:#38bdf8; font-weight:bold; }
            .badge { background:rgba(0,0,0,0.35); padding:1px 6px; border-radius:999px; font-size:11px; margin-left:4px; }
            .card { background:#1e293b; border-radius:12px; padding:13px; margin-bottom:12px; border-left:4px solid #38bdf8; box-shadow:0 2px 6px rgba(0,0,0,0.25); }
            .meta { font-size:11px; color:#94a3b8; margin-bottom:5px; line-height:1.45; }
            .to-tag { color:#38bdf8; font-weight:bold; }
            .subj { font-size:15px; font-weight:bold; margin-bottom:8px; color:#f8fafc; line-height:1.35; }
            .otp-bar { display:flex; align-items:center; justify-content:space-between; background:linear-gradient(90deg, #064e3b, #065f46); border:1px solid #10b981; border-radius:8px; padding:8px 12px; margin-bottom:8px; }
            .otp-code { font-family:monospace; font-size:18px; font-weight:bold; color:#6ee7b7; letter-spacing:2px; }
            .btn-copy { background:#10b981; color:#022c22; font-size:12px; padding:5px 10px; border-radius:6px; }
            .body { font-size:13px; color:#e2e8f0; white-space:pre-wrap; word-break:break-word; max-height:240px; overflow:auto; background:#0f172a; padding:10px; border-radius:8px; line-height:1.5; border:1px solid #334155; }
            .html-frame { width:100%; height:280px; border:1px solid #334155; border-radius:8px; background:#ffffff; }
            .att-list { margin-top:8px; display:flex; flex-direction:column; gap:6px; }
            .att-item { background:#0f172a; border:1px solid #334155; border-radius:8px; padding:8px 10px; }
            .att-row { display:flex; align-items:center; justify-content:space-between; gap:6px; }
            .att-name { font-size:12px; color:#f8fafc; font-weight:bold; word-break:break-all; }
            .att-size { font-size:10px; color:#94a3b8; }
            .att-btns { display:flex; gap:5px; flex-shrink:0; }
            .att-preview { margin-top:8px; border-top:1px solid #1e293b; padding-top:8px; }
            .att-preview img { max-width:100%; border-radius:6px; display:block; }
            .att-preview pre { margin:0; font-size:11px; color:#cbd5e1; white-space:pre-wrap; word-break:break-all; max-height:200px; overflow:auto; background:#090d16; padding:8px; border-radius:6px; }
            .card-tools { display:flex; gap:6px; margin-top:8px; }
            .btn-sub { background:#334155; color:#e2e8f0; font-size:11px; padding:5px 9px; border-radius:6px; }
            .btn-save { background:#0369a1; color:#e0f2fe; font-size:11px; padding:5px 9px; border-radius:6px; }
            .btn-del { background:#7f1d1d; color:#fecaca; font-size:11px; padding:5px 9px; border-radius:6px; margin-left:auto; }
          </style>
        </head>
        <body>
          <div class="header">
            <h1>📬 *@gc2223.com</h1>
            <div class="hdr-btns">
              <button style="background:#334155;" onclick="switchAccount()">👤 アカウント</button>
              <button style="background:#4f46e5;" onclick="location.href='https://gc2223.com/node'">🌐 Web版</button>
              <button onclick="refreshAll(true)">更新</button>
            </div>
          </div>

          <div class="node-bar">
            <div class="node-top">
              <span id="authLabel">🔑 GMS SSO 待機中</span>
              <span id="roleLabel">役割未選択</span>
            </div>
            <div style="background:#0f172a;border:1px dashed #475569;border-radius:8px;padding:7px 9px;">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;gap:4px;">
                <span style="font-size:10px;color:#fbbf24;font-weight:bold;">① 初回のみ（ZeroTermux外部実行許可）</span>
                <div style="display:flex;gap:4px;shrink:0;">
                  <button style="background:#334155;padding:3px 8px;font-size:10px;" onclick="copyInitCmd(false)">📋 コピー</button>
                  <button style="background:#0369a1;padding:3px 8px;font-size:10px;" onclick="copyInitCmd(true)">📋 コピー＆起動</button>
                </div>
              </div>
              <code id="initTermuxCmd" style="display:block;font-size:10px;color:#cbd5e1;word-break:break-all;line-height:1.35;user-select:all;">mkdir -p ~/.termux &amp;&amp; grep -q "allow-external-apps" ~/.termux/termux.properties 2&gt;/dev/null || echo "allow-external-apps = true" &gt;&gt; ~/.termux/termux.properties &amp;&amp; termux-reload-settings</code>
            </div>
            <div class="node-roles">
              <button id="btnRoleOllama" class="role-btn" onclick="setNodeRole('ollama')">🧠 ollama@gc2223.com</button>
              <button id="btnRoleMcp" class="role-btn" onclick="setNodeRole('scp-mcp')">🔌 scp-mcp@gc2223.com</button>
            </div>
            <button id="btnRunBootstrap" class="btn-exec" style="display:none;" onclick="runNodeBootstrap()">⚡ ZeroTermux で選択ノードを起動・構築</button>
          </div>

          <input id="searchInput" class="search-box" placeholder="🔍 宛先・送信元・件名・本文・ファイル名で検索..." oninput="renderEmails()">
          <div id="tabs" class="tabs"></div>
          <div id="list">読み込み中...</div>

          <script>
            var currentBox = 'ALL';
            var cachedBoxes = [];
            var cachedEmails = [];
            var filteredEmails = [];
            var htmlModeMap = {};

            function onGmsAuthenticated(email) {
              document.getElementById('authLabel').textContent = '✅ ' + email;
            }

            function copyInitCmd(openApp) {
              var cmd = document.getElementById('initTermuxCmd').textContent;
              if (openApp && window.AndroidBridge && window.AndroidBridge.openTermuxWithCopy) {
                window.AndroidBridge.openTermuxWithCopy(cmd);
              } else if (window.AndroidBridge && window.AndroidBridge.copyText) {
                window.AndroidBridge.copyText(cmd);
              } else if (navigator.clipboard) {
                navigator.clipboard.writeText(cmd);
              }
            }

            function switchAccount() {
              if (window.AndroidBridge && window.AndroidBridge.switchGoogleAccount) {
                window.AndroidBridge.switchGoogleAccount();
              }
            }

            function setNodeRole(role) {
              localStorage.setItem('gc_node_role', role);
              currentBox = role + '@gc2223.com';
              renderNodeBar();
              refreshAll(true);
            }

            function renderNodeBar() {
              var role = localStorage.getItem('gc_node_role') || '';
              document.getElementById('btnRoleOllama').className = 'role-btn' + (role === 'ollama' ? ' active' : '');
              document.getElementById('btnRoleMcp').className = 'role-btn' + (role === 'scp-mcp' ? ' active' : '');
              document.getElementById('roleLabel').textContent = role ? ('担当: ' + role + '@gc2223.com') : '役割未選択';
              document.getElementById('btnRunBootstrap').style.display = role ? 'block' : 'none';
            }

            async function runNodeBootstrap() {
              var role = localStorage.getItem('gc_node_role');
              if (!role) return;
              try {
                const res = await fetch('https://gc2223.com/api/node-bootstrap?role=' + encodeURIComponent(role));
                const data = await res.json();
                if (!data.command) {
                  alert('起動コマンドが未登録です');
                  return;
                }
                if (window.AndroidBridge && window.AndroidBridge.runTermux) {
                  window.AndroidBridge.runTermux(data.command);
                }
              } catch (e) {
                alert('取得エラー: ' + e);
              }
            }

            function esc(s) {
              return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
            }

            function fmtBytes(n) {
              if (!n) return '0 B';
              if (n < 1024) return n + ' B';
              if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
              return (n / (1024 * 1024)).toFixed(2) + ' MB';
            }

            function copyOtpByIdx(idx) {
              var e = filteredEmails[idx];
              if (!e || !e.otp_code) return;
              if (window.AndroidBridge && window.AndroidBridge.copyText) {
                window.AndroidBridge.copyText(e.otp_code);
              }
            }

            function runMailBodyInTermux(idx) {
              var e = filteredEmails[idx];
              if (!e || !e.body_text) return;
              if (window.AndroidBridge && window.AndroidBridge.runTermux) {
                window.AndroidBridge.runTermux(e.body_text.trim());
              }
            }

            function getFileCategory(filename, mime) {
              var ext = (filename.split('.').pop() || '').toLowerCase();
              if (/^(png|jpg|jpeg|gif|webp|svg|bmp)$/.test(ext) || (mime || '').startsWith('image/')) return 'image';
              if (/^(txt|csv|json|xml|md|log|html|htm|yml|yaml|ts|js|py|sh)$/.test(ext) || (mime || '').startsWith('text/')) return 'text';
              return 'external';
            }

            async function previewAtt(eIdx, aIdx) {
              var e = filteredEmails[eIdx];
              if (!e || !e.attachments) return;
              var a = e.attachments[aIdx];
              if (!a) return;

              var box = document.getElementById('prev-' + a.id);
              if (!box) return;
              if (box.style.display === 'block') {
                box.style.display = 'none';
                return;
              }
              var cat = getFileCategory(a.filename, a.mime_type);
              if (cat === 'external') {
                downloadAtt(eIdx, aIdx, true);
                return;
              }
              box.style.display = 'block';
              box.innerHTML = '<span style="font-size:11px;color:#94a3b8">プレビュー読み込み中...</span>';
              if (cat === 'image') {
                box.innerHTML = '<img src="https://gc2223.com/api/attachments/' + encodeURIComponent(a.id) + '" alt="preview">';
              } else if (cat === 'text') {
                try {
                  const res = await fetch('https://gc2223.com/api/attachments/' + encodeURIComponent(a.id));
                  const txt = await res.text();
                  box.innerHTML = '<pre>' + esc(txt.slice(0, 15000)) + '</pre>';
                } catch (err) {
                  box.innerHTML = '<span style="color:#f87171;font-size:11px;">読込失敗: ' + esc(err) + '</span>';
                }
              }
            }

            async function downloadAtt(eIdx, aIdx, openAfter) {
              var e = filteredEmails[eIdx];
              if (!e || !e.attachments) return;
              var a = e.attachments[aIdx];
              if (!a) return;
              try {
                const res = await fetch('https://gc2223.com/api/attachments/' + encodeURIComponent(a.id) + '?format=json');
                const data = await res.json();
                if (window.AndroidBridge && window.AndroidBridge.saveAttachment) {
                  window.AndroidBridge.saveAttachment(data.filename || a.filename, data.mime_type || a.mime_type, data.data_base64, !!openAfter);
                }
              } catch (err) {}
            }

            async function deleteEmailByIdx(idx) {
              var e = filteredEmails[idx];
              if (!e) return;
              try {
                await fetch('https://gc2223.com/api/emails/' + encodeURIComponent(e.id), { method: 'DELETE' });
                refreshAll(true);
              } catch (err) {}
            }

            function toggleHtmlByIdx(idx) {
              var e = filteredEmails[idx];
              if (!e) return;
              htmlModeMap[e.id] = !htmlModeMap[e.id];
              renderEmails();
            }

            function selectAllBox() {
              currentBox = 'ALL';
              refreshAll(true);
            }

            function selectBoxByIdx(idx) {
              if (!cachedBoxes[idx]) return;
              currentBox = cachedBoxes[idx].address;
              refreshAll(true);
            }

            async function loadMailboxes() {
              try {
                const res = await fetch('https://gc2223.com/api/mailboxes');
                const data = await res.json();
                cachedBoxes = data.mailboxes || [];
                const total = cachedBoxes.reduce(function(acc, b) { return acc + (b.count || 0); }, 0);
                var html = '<div class="tab ' + (currentBox === 'ALL' ? 'active' : '') + '" onclick="selectAllBox()">すべて<span class="badge">' + total + '</span></div>';
                cachedBoxes.forEach(function(b, idx) {
                  var addr = b.address;
                  var shortName = addr.split('@')[0];
                  var active = (currentBox === addr) ? 'active' : '';
                  html += '<div class="tab ' + active + '" onclick="selectBoxByIdx(' + idx + ')">' + esc(shortName) + '@<span class="badge">' + b.count + '</span></div>';
                });
                document.getElementById('tabs').innerHTML = html;
              } catch (e) {}
            }

            async function loadEmails(showSpinner) {
              const list = document.getElementById('list');
              if (showSpinner) {
                list.innerHTML = '<p style="color:#94a3b8">読み込み中...</p>';
              }
              try {
                const url = 'https://gc2223.com/api/emails?to=' + encodeURIComponent(currentBox);
                const res = await fetch(url);
                if (!res.ok) {
                  list.innerHTML = '<p style="color:#f87171">サーバーエラー (HTTP ' + res.status + ')</p>';
                  return;
                }
                const data = await res.json();
                cachedEmails = data.emails || [];
                renderEmails();
              } catch (err) {
                list.innerHTML = '<p style="color:#f87171">通信エラー: ' + esc(err) + '</p>';
              }
            }

            function renderEmails() {
              const list = document.getElementById('list');
              const q = (document.getElementById('searchInput').value || '').toLowerCase().trim();
              filteredEmails = cachedEmails.filter(function(e) {
                if (!q) return true;
                var attHit = (e.attachments || []).some(function(a) { return (a.filename || '').toLowerCase().includes(q); });
                return attHit ||
                       (e.recipient || '').toLowerCase().includes(q) ||
                       (e.sender || '').toLowerCase().includes(q) ||
                       (e.subject || '').toLowerCase().includes(q) ||
                       (e.body_text || '').toLowerCase().includes(q);
              });

              if (!filteredEmails.length) {
                list.innerHTML = '<p style="color:#94a3b8">該当するメールはありません</p>';
                return;
              }

              list.innerHTML = filteredEmails.map(function(e, idx) {
                var otp = e.otp_code || '';
                var otpHtml = otp
                  ? '<div class="otp-bar"><span>🔑 認証コード: <span class="otp-code">' + esc(otp) + '</span></span><button class="btn-copy" onclick="copyOtpByIdx(' + idx + ')">📋 コピー</button></div>'
                  : '';

                var hasHtml = !!(e.body_html && e.body_html.trim());
                var isHtmlMode = !!htmlModeMap[e.id];
                var contentHtml = (hasHtml && isHtmlMode)
                  ? '<iframe class="html-frame" sandbox="" srcdoc="' + esc(e.body_html).replace(/"/g, '&quot;') + '"></iframe>'
                  : '<div class="body">' + esc(e.body_text) + '</div>';

                var toggleBtn = hasHtml
                  ? '<button class="btn-sub" onclick="toggleHtmlByIdx(' + idx + ')">' + (isHtmlMode ? '📄 テキスト表示' : '🌐 HTML表示') + '</button>'
                  : '';

                var atts = e.attachments || [];
                var attHtml = '';
                if (atts.length) {
                  attHtml = '<div class="att-list">' + atts.map(function(a, aIdx) {
                    return '<div class="att-item">' +
                      '<div class="att-row">' +
                        '<div><div class="att-name">📎 ' + esc(a.filename) + '</div><div class="att-size">' + esc(a.mime_type) + ' · ' + fmtBytes(a.size_bytes) + '</div></div>' +
                        '<div class="att-btns">' +
                          '<button class="btn-sub" onclick="previewAtt(' + idx + ',' + aIdx + ')">👁️ プレビュー</button>' +
                          '<button class="btn-save" onclick="downloadAtt(' + idx + ',' + aIdx + ',false)">💾 保存</button>' +
                        '</div>' +
                      '</div>' +
                      '<div id="prev-' + esc(a.id) + '" class="att-preview" style="display:none;"></div>' +
                    '</div>';
                  }).join('') + '</div>';
                }

                return '<div class="card">' +
                  '<div class="meta">To: <span class="to-tag">' + esc(e.recipient) + '</span><br>From: ' + esc(e.sender) + ' (' + esc(e.received_at) + ')</div>' +
                  '<div class="subj">' + esc(e.subject) + '</div>' +
                  otpHtml +
                  contentHtml +
                  attHtml +
                  '<div class="card-tools">' +
                    toggleBtn +
                    '<button class="btn-save" onclick="runMailBodyInTermux(' + idx + ')">⚡ Termux実行</button>' +
                    '<button class="btn-del" onclick="deleteEmailByIdx(' + idx + ')">🗑️ 削除</button>' +
                  '</div>' +
                '</div>';
              }).join('');
            }

            function refreshAll(showSpinner) {
              loadMailboxes();
              loadEmails(showSpinner);
            }

            var savedRole = localStorage.getItem('gc_node_role');
            if (savedRole) currentBox = savedRole + '@gc2223.com';
            renderNodeBar();
            refreshAll(true);
          </script>
        </body>
        </html>
        """.trimIndent()

        webView.loadDataWithBaseURL("https://gc2223.com", html, "text/html", "UTF-8", null)
        rootLayout.addView(webView)
        setContentView(rootLayout)

        startGmsSilently()

        val svcIntent = Intent(this, MailPushService::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            startForegroundService(svcIntent)
        } else {
            startService(svcIntent)
        }

        mailReceiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context?, intent: Intent?) {
                webView.evaluateJavascript("refreshAll(false);", null)
            }
        }
        val filter = IntentFilter("com.gc2223.mail.NEW_MAIL")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(mailReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
        } else {
            registerReceiver(mailReceiver, filter)
        }
    }

    private fun startGmsSilently() {
        val am = AccountManager.get(this)
        val accounts = am.getAccountsByType("com.google")
        if (accounts.size == 1) {
            requestTokenForAccount(accounts[0])
        } else if (accounts.size > 1) {
            val intent = AccountManager.newChooseAccountIntent(
                null, null, arrayOf("com.google"), null, null, null, null
            )
            startActivityForResult(intent, REQ_CHOOSE_ACCOUNT)
        }
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQ_CHOOSE_ACCOUNT && resultCode == RESULT_OK && data != null) {
            val name = data.getStringExtra(AccountManager.KEY_ACCOUNT_NAME)
            val type = data.getStringExtra(AccountManager.KEY_ACCOUNT_TYPE)
            if (name != null && type != null) {
                requestTokenForAccount(Account(name, type))
            }
        }
    }

    private fun requestTokenForAccount(account: Account) {
        val am = AccountManager.get(this)
        val scope = "audience:server:client_id:$CLIENT_ID"
        am.getAuthToken(account, scope, null, this, { future ->
            Thread {
                try {
                    val b = future.result
                    val idToken = b.getString(AccountManager.KEY_AUTHTOKEN) ?: return@Thread
                    val conn = (URL("https://gc2223.com/auth/onetap").openConnection() as HttpURLConnection).apply {
                        requestMethod = "POST"
                        instanceFollowRedirects = false
                        doOutput = true
                        setRequestProperty("Content-Type", "application/x-www-form-urlencoded")
                    }
                    val body = "credential=" + URLEncoder.encode(idToken, "UTF-8")
                    conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
                    conn.responseCode
                    val setCookies = conn.headerFields["Set-Cookie"] ?: emptyList()
                    runOnUiThread {
                        val cm = CookieManager.getInstance()
                        for (c in setCookies) cm.setCookie("https://gc2223.com", c)
                        cm.flush()
                        webViewRef?.evaluateJavascript("if(typeof onGmsAuthenticated==='function'){onGmsAuthenticated('${account.name}');}", null)
                    }
                } catch (_: Exception) {}
            }.start()
        }, null)
    }

    private fun scheduleBackgroundCheck() {
        try {
            val js = getSystemService(Context.JOB_SCHEDULER_SERVICE) as JobScheduler
            val component = ComponentName(this, MailCheckJobService::class.java)
            val info = JobInfo.Builder(2223, component)
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPeriodic(15 * 60 * 1000L)
                .setPersisted(true)
                .build()
            js.schedule(info)
        } catch (_: Exception) {}
    }
}
