import { Hono } from 'hono'
import { html } from 'hono/html'
import { Bindings, initTables, getAuthenticatedSession, getHubSession, generateUserBridgeKey } from '../../core/context'
import { callEdgeMcpGet, callUpstreamMcpRpc, inspectMcpBridgeContext } from '../../core/mcpBridge'
import { renderAgyLayout } from '../index'
import { ensureUserConfigTable } from '../config/index'

export const localcliRoutes = new Hono<{ Bindings: Bindings }>()

async function initWorkspaceTables(db: D1Database) {
  await ensureUserConfigTable(db)
  await db.prepare(`CREATE TABLE IF NOT EXISTS agy_vfs (
    user_email TEXT,
    filename TEXT,
    content TEXT,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_email, filename)
  )`).run()
}

// テナント識別子（メールアドレスからデフォルトのテナントIDを生成）
function getTenantId(email: string): string {
  return email.split('@')[0].toLowerCase().replace(/[^a-z0-9]/g, '') || 'tenant'
}

// 100% クラウド上で完結する Web Workspace 実行エンジン (+ MCP 直結)
async function execWebWorkspace(c: any, email: string, input: string, session: any, userCfg: any, env: Bindings): Promise<string> {
  const cmd = input.trim()
  const parts = cmd.split(/\s+/)
  const base = parts[0]?.toLowerCase() || ''
  const tenantId = getTenantId(email)

  if (base === 'help') {
    return [
      `=== 🌐 Cloud Workspace Console (Tenant: ${tenantId}.gc2223.com) ===`,
      `  info                         : テナント情報・クラウド領域のステータス表示`,
      `  ls                           : クラウドWorkspace内のファイル一覧`,
      `  write <file> <content>       : クラウドWorkspaceにファイルを保存`,
      `  cat <file>                   : クラウドWorkspaceのファイル内容を表示`,
      `  rm <file>                    : クラウドWorkspaceのファイルを削除`,
      `  curl <url>                   : クラウドから外部URLへHTTPリクエスト実行`,
      `  mcp status                   : gc2223.com/mcp の接続・ヘルス状態確認`,
      `  mcp tools [cloud]            : MCP 利用可能ツール一覧取得`,
      `  mcp call <tool> [json]       : Edge MCP (gc2223.com/mcp) ツール直接実行`,
      `  mcp cloud <tool> [json]      : Cloud MCP (mcp.gc2223.com) ツール直接実行`,
      `  <自由入力 / 質問>            : クラウドWorkspaceのファイル群を参照してAIが回答・生成`
    ].join('\n')
  }
  if (base === 'mcp') {
    const hubSession = await getHubSession(c)
    const sub = (parts[1] || 'status').toLowerCase()
    if (sub === 'status') {
      const [ctxInfo, health] = await Promise.all([
        inspectMcpBridgeContext(env, hubSession, 'edge'),
        callEdgeMcpGet(env, '/health'),
      ])
      return JSON.stringify({ context: ctxInfo, edgeHealth: health }, null, 2)
    }
    if (sub === 'tools') {
      const target = parts[2]?.toLowerCase() === 'cloud' ? 'cloud' : 'edge'
      const res = await callUpstreamMcpRpc(c, {
        target,
        session: hubSession,
        rpcPayload: { jsonrpc: '2.0', id: `cli-tools-${Date.now()}`, method: 'tools/list', params: {} },
      })
      const tools = res?.data?.result?.tools
      if (Array.isArray(tools)) {
        return tools.map((t: any) => `- ${t.name}: ${t.description || ''}`).join('\n')
      }
      return JSON.stringify(res, null, 2)
    }
    if (sub === 'call' || sub === 'cloud') {
      const target = sub === 'cloud' ? 'cloud' : 'edge'
      const toolName = parts[2]
      if (!toolName) return `Usage: mcp ${sub} <tool_name> [json_args]`
      const rawArgs = cmd.replace(/^mcp\s+(?:call|cloud)\s+\S+\s*/i, '').trim()
      let argsObj: Record<string, any> = {}
      if (rawArgs) {
        try {
          argsObj = JSON.parse(rawArgs)
        } catch (e: any) {
          return `Invalid JSON arguments: ${e?.message || e}`
        }
      }
      const res = await callUpstreamMcpRpc(c, {
        target,
        session: hubSession,
        rpcPayload: {
          jsonrpc: '2.0',
          id: `cli-call-${Date.now()}`,
          method: 'tools/call',
          params: { name: toolName, arguments: argsObj },
        },
      })
      const txt = res?.data?.result?.content?.[0]?.text
      return typeof txt === 'string' ? txt : JSON.stringify(res, null, 2)
    }
    return 'Usage: mcp [status | tools [cloud] | call <tool> [json] | cloud <tool> [json]]'
  }
  if (base === 'info' || base === 'whoami') {
    const q: any = await env.DB.prepare('SELECT count(*) as cnt, sum(length(content)) as bytes FROM agy_vfs WHERE user_email = ?').bind(email).first()
    return [
      `Account       : ${email}`,
      `Tenant ID     : ${tenantId}`,
      `Subdomain     : https://${tenantId}.gc2223.com (Cloud Routed)`,
      `Cloud Storage : ${q?.cnt || 0} files (${q?.bytes || 0} bytes used in D1 VFS)`
    ].join('\n')
  }
  if (base === 'ls') {
    const q = await env.DB.prepare('SELECT filename, length(content) as size, updated_at FROM agy_vfs WHERE user_email = ? ORDER BY filename').bind(email).all()
    if (!q.results?.length) return '(クラウドWorkspaceは空です。`write index.html <h1>Hello</h1>` などで作成できます)'
    return q.results.map((r: any) => `${String(r.size).padStart(6)}B  ${r.updated_at}  ${r.filename}`).join('\n')
  }
  if (base === 'write') {
    const fname = parts[1]
    const content = parts.slice(2).join(' ')
    if (!fname) return 'Usage: write <filename> <content>'
    await env.DB.prepare(
      'INSERT INTO agy_vfs (user_email, filename, content, updated_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP) ON CONFLICT(user_email, filename) DO UPDATE SET content = excluded.content, updated_at = CURRENT_TIMESTAMP'
    ).bind(email, fname, content).run()
    return `✅ Saved ${fname} in Cloud Workspace.`
  }
  if (base === 'cat') {
    const fname = parts[1]
    if (!fname) return 'Usage: cat <filename>'
    const row: any = await env.DB.prepare('SELECT content FROM agy_vfs WHERE user_email = ? AND filename = ?').bind(email, fname).first()
    return row ? row.content : `cat: ${fname}: Not found in Cloud Workspace`
  }
  if (base === 'rm') {
    const fname = parts[1]
    if (!fname) return 'Usage: rm <filename>'
    await env.DB.prepare('DELETE FROM agy_vfs WHERE user_email = ? AND filename = ?').bind(email, fname).run()
    return `🗑️ Removed ${fname} from Cloud Workspace.`
  }
  if (base === 'curl') {
    const url = parts[1]
    if (!url || !url.startsWith('http')) return 'Usage: curl https://...'
    const r = await fetch(url)
    return `HTTP ${r.status}\n${(await r.text()).slice(0, 2000)}`
  }

  // AI 応答 (クラウドWorkspaceのファイルを自動参照)
  const apiKey = userCfg?.gemini_api_key || (env as any).GEMINI_API_KEY
  if (apiKey) {
    const files = await env.DB.prepare('SELECT filename, content FROM agy_vfs WHERE user_email = ? LIMIT 10').bind(email).all()
    const vfsContext = (files.results || []).map((f: any) => `[File: ${f.filename}]\n${f.content}`).join('\n\n')
    const sysPrompt = `${userCfg?.agents_md || '常に日本語で回答してください。'}\n\n【テナント (${tenantId}) のクラウドWorkspace内ファイル】\n${vfsContext || '(なし)'}`
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: sysPrompt }] },
        contents: [{ role: 'user', parts: [{ text: cmd }] }]
      })
    })
    const data: any = await res.json()
    return data?.candidates?.[0]?.content?.parts?.map((p: any) => p.text).join('\n') || JSON.stringify(data)
  }

  return '__DELEGATE_TO_AGY__'
}

localcliRoutes.get('/', async (c) => {
  await initWorkspaceTables(c.env.DB)
  const session = await getAuthenticatedSession(c)
  const email = session?.email || '17crown2223@gmail.com'
  const tenantId = getTenantId(email)
  const secret = c.env.MCP_PROXY_TOKEN || c.env.SESSION_SECRET || 'gc2223_secret'
  const userKey = await generateUserBridgeKey(email, secret)

  const vfsFiles = await c.env.DB.prepare('SELECT filename, length(content) as size, updated_at FROM agy_vfs WHERE user_email = ? ORDER BY filename').bind(email).all()
  const q = await c.env.DB.prepare('SELECT * FROM agy_tasks WHERE user_email = ? ORDER BY id DESC LIMIT 20').bind(email).all()
  // 最新履歴を常に最上部に表示 (Newest First)
  const tasks = q.results || []

  if ((c.req.header('Accept') || '').includes('application/json') || c.req.query('format') === 'json') {
    return c.json({
      ok: true,
      email,
      role: session?.role || 'Session',
      tenantId,
      bridgeKey: userKey,
      connectCommand: `curl -sf "https://gc2223.com/antigravity/localcli/connect?key=${encodeURIComponent(userKey)}" | bash`,
      vfsFiles: vfsFiles.results || [],
      tasks
    })
  }

  return c.html(renderAgyLayout('localcli', email, html`
    <div class="flex-1 flex flex-col space-y-4">
      <!-- 上部: クラウドテナント Workspace 領域 & ステートレス外部接続コマンド -->
      <div class="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div class="bg-[#16161e] border border-[#292e42] rounded-2xl p-4 space-y-2">
          <div class="flex justify-between items-center">
            <span class="text-xs font-bold text-[#9ece6a] font-mono">☁️ Cloud Workspace (<span id="vfs-count">${(vfsFiles.results || []).length}</span> files)</span>
            <span class="text-[11px] bg-[#24283b] text-[#7dcfff] px-2 py-0.5 rounded font-mono">${tenantId}.gc2223.com</span>
          </div>
          <div id="vfs-list" class="text-[11px] font-mono text-[#a9b1d6] bg-[#0f0f14] border border-[#292e42] rounded-xl p-2.5 max-h-24 overflow-y-auto" style="overflow-anchor: none;">
            ${(vfsFiles.results || []).length === 0
              ? html`<span class="text-[#565f89]">クラウド領域は空です (下のコンソールで <code>write file.txt 内容</code> で作成)</span>`
              : (vfsFiles.results || []).map((f: any) => html`<div>📄 ${f.filename} <span class="text-[#565f89]">(${f.size}B)</span></div>`)}
          </div>
        </div>

        <div class="lg:col-span-2 bg-[#16161e] border border-[#292e42] rounded-2xl p-4 space-y-2">
          <div class="flex flex-wrap justify-between items-center gap-2">
            <div>
              <span class="text-xs font-bold text-[#7dcfff] font-mono">🔌 外部CLI / agw ↔ OrchestraAntiGravity 接続 (Termux Bridge + Remote Worker)</span>
              <p class="text-[11px] text-[#565f89]">
                Termux 側では <code>agw connect</code> / <code>agw status</code> で 127.0.0.1:8787 (Hub ブリッジ) と Remote Worker を一括接続できます。単発接続のみ行う場合は下記を実行してください。
              </p>
            </div>
            <button id="copy-curl-btn" type="button" class="text-xs bg-[#24283b] hover:bg-[#7dcfff] hover:text-[#16161e] text-[#c0caf5] px-3 py-1 rounded-lg font-mono">📋 コピー</button>
          </div>
          <pre id="curl-cmd" class="bg-[#0f0f14] border border-[#414868] rounded-xl p-3 text-[11px] font-mono text-[#9ece6a] overflow-x-auto">curl -sf "https://gc2223.com/antigravity/localcli/connect?key=${encodeURIComponent(userKey)}" | bash</pre>
        </div>
      </div>

      <!-- メイン実行フィールド -->
      <div class="flex-1 flex flex-col bg-[#0f0f14] border border-[#292e42] rounded-2xl overflow-hidden shadow-2xl min-h-[55vh]">
        <div class="px-4 py-2.5 bg-[#1f2335] border-b border-[#292e42] flex justify-between items-center gap-2 font-mono text-xs">
          <span class="text-[#c0caf5] truncate">⚡ Cloud Tenant Console — <b>${email}</b></span>
          <div class="flex items-center gap-2 shrink-0">
            <span id="sync-status" class="text-[11px] text-[#565f89]"></span>
            <button id="refresh-btn" type="button" class="bg-[#24283b] hover:bg-[#414868] px-2.5 py-1 rounded text-[#c0caf5] min-w-[4.5rem] text-center">↻ 更新</button>
          </div>
        </div>

        <div id="term-output" class="flex-1 p-4 space-y-4 overflow-y-auto max-h-[50vh] font-mono text-xs" style="overflow-anchor: none;">
          ${tasks.length === 0 ? html`
            <div data-role="empty" class="text-[#565f89] text-center py-8">
              このコンソールは 100% クラウド側で動作します。<br>
              <code>help</code>, <code>info</code>, <code>ls</code>, <code>write</code> または AI への指示を入力して実行してください。
            </div>
          ` : tasks.map((t: any) => html`
            <div data-task-id="${t.id}" class="border-b border-[#1f2335] pb-3 space-y-1.5">
              <div class="flex justify-between text-[11px]">
                <span data-role="header" class="text-[#7dcfff] font-bold">$ [${t.mode}] ${t.prompt}</span>
                <span data-role="status" class="${t.status === 'done' ? 'text-[#9ece6a]' : 'text-[#e0af68]'}">● ${t.status} (${t.updated_at})</span>
              </div>
              <pre data-role="output" class="text-[#c0caf5] bg-[#16161e] p-3 rounded-lg whitespace-pre-wrap break-words overflow-x-auto">${t.output || '⏳ 外部CLIワーカーの応答待機中...'}</pre>
            </div>
          `)}
        </div>

        <form id="exec-form" method="POST" action="/antigravity/localcli/exec" class="p-3 bg-[#1f2335] border-t border-[#292e42] flex flex-wrap sm:flex-nowrap gap-2 font-mono">
          <select id="mode-select" name="mode" class="bg-[#16161e] border border-[#414868] rounded-lg px-3 py-2.5 text-xs text-[#9ece6a] font-bold">
            <optgroup label="☁️ クラウド完結実行 (デフォルト)">
              <option value="web">🌐 Cloud Workspace (AI / VFS / API)</option>
              <option value="mcp">🔌 MCP Bridge (gc2223.com/mcp)</option>
            </optgroup>
            <optgroup label="🔌 外部CLIワーカーへ委譲 (curl接続中のみ)">
              <option value="agy">🧠 Remote Worker: agy</option>
              <option value="bash">💻 Remote Worker: bash</option>
              <option value="wrangler">⛅ Remote Worker: wrangler</option>
              <option value="gcloud">☁️ Remote Worker: gcloud</option>
              <option value="terraform">🏗️ Remote Worker: terraform</option>
            </optgroup>
          </select>
          <input id="prompt-input" name="prompt" required autocomplete="off" placeholder="コマンドまたはAI指示を入力 (help, ls, git status, 質問など...)" class="flex-1 bg-[#16161e] border border-[#414868] rounded-lg px-3 py-2.5 text-xs text-white focus:outline-none focus:border-[#9ece6a]" />
          <button id="exec-submit" type="submit" class="bg-[#9ece6a] hover:bg-[#7dcfff] text-[#16161e] font-bold text-xs px-6 py-2.5 rounded-lg">実行</button>
        </form>
      </div>
      <script>
        (function () {
          const termOutput = document.getElementById('term-output');
          const vfsCount = document.getElementById('vfs-count');
          const vfsList = document.getElementById('vfs-list');
          const refreshBtn = document.getElementById('refresh-btn');
          const syncStatus = document.getElementById('sync-status');
          const execForm = document.getElementById('exec-form');
          const modeSelect = document.getElementById('mode-select');
          const promptInput = document.getElementById('prompt-input');
          const execSubmit = document.getElementById('exec-submit');
          const copyBtn = document.getElementById('copy-curl-btn');
          const curlCmd = document.getElementById('curl-cmd');

          let lastVfsSig = '';
          let lastTasksSig = '';
          let isRefreshing = false;
          let isSubmitting = false;
          let allowInputFocus = false;

          function blurInputIfFocused() {
            allowInputFocus = false;
            const active = document.activeElement;
            if (active && (active === promptInput || active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) {
              active.blur();
            }
          }

          // 入力UIを明示的にタップ（またはTab移動）した時のみフォーカス＆ソフトキーボード表示を許可
          if (promptInput) {
            const grantFocus = () => { allowInputFocus = true; };
            promptInput.addEventListener('pointerdown', grantFocus);
            promptInput.addEventListener('touchstart', grantFocus, { passive: true });
            promptInput.addEventListener('click', grantFocus);
            promptInput.addEventListener('focus', () => {
              if (!allowInputFocus) {
                promptInput.blur();
              }
            });
            promptInput.addEventListener('blur', () => {
              allowInputFocus = false;
            });
          }
          window.addEventListener('keydown', (e) => {
            if (e.key === 'Tab') allowInputFocus = true;
          });

          // 初期表示・履歴復帰・タブ復帰時にブラウザが勝手にフォーカス復元してソフトキーボードを出すのを防止
          window.addEventListener('DOMContentLoaded', blurInputIfFocused);
          window.addEventListener('pageshow', blurInputIfFocused);
          document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible' && !allowInputFocus) blurInputIfFocused();
          });
          if (document.readyState !== 'loading') blurInputIfFocused();

          if (copyBtn && curlCmd) {
            copyBtn.addEventListener('click', async () => {
              blurInputIfFocused();
              try {
                await navigator.clipboard.writeText(curlCmd.textContent || '');
                if (syncStatus) syncStatus.textContent = 'コピー済み';
              } catch (_) {}
            });
          }

          function buildTaskNode(t) {
            const wrapper = document.createElement('div');
            wrapper.dataset.taskId = String(t.id);
            wrapper.className = 'border-b border-[#1f2335] pb-3 space-y-1.5';

            const top = document.createElement('div');
            top.className = 'flex justify-between text-[11px]';

            const header = document.createElement('span');
            header.dataset.role = 'header';
            header.className = 'text-[#7dcfff] font-bold';
            header.textContent = '$ [' + (t.mode || '') + '] ' + (t.prompt || '');

            const st = document.createElement('span');
            st.dataset.role = 'status';
            st.className = t.status === 'done' ? 'text-[#9ece6a]' : 'text-[#e0af68]';
            st.textContent = '● ' + (t.status || '') + ' (' + (t.updated_at || '') + ')';

            top.appendChild(header);
            top.appendChild(st);

            const pre = document.createElement('pre');
            pre.dataset.role = 'output';
            pre.className = 'text-[#c0caf5] bg-[#16161e] p-3 rounded-lg whitespace-pre-wrap break-words overflow-x-auto';
            pre.textContent = t.output || '⏳ 外部CLIワーカーの応答待機中...';

            wrapper.appendChild(top);
            wrapper.appendChild(pre);
            return wrapper;
          }

          function patchVfs(files) {
            const sig = JSON.stringify(files);
            if (sig === lastVfsSig) return;
            lastVfsSig = sig;
            if (vfsCount) vfsCount.textContent = String(files.length);
            if (!vfsList) return;
            const prevScroll = vfsList.scrollTop;
            vfsList.textContent = '';
            if (!files.length) {
              const span = document.createElement('span');
              span.className = 'text-[#565f89]';
              span.textContent = 'クラウド領域は空です (下のコンソールで write file.txt 内容 で作成)';
              vfsList.appendChild(span);
            } else {
              const frag = document.createDocumentFragment();
              for (const f of files) {
                const row = document.createElement('div');
                row.textContent = '📄 ' + f.filename + ' ';
                const sz = document.createElement('span');
                sz.className = 'text-[#565f89]';
                sz.textContent = '(' + f.size + 'B)';
                row.appendChild(sz);
                frag.appendChild(row);
              }
              vfsList.appendChild(frag);
            }
            vfsList.scrollTop = prevScroll;
          }

          function patchTasks(tasks) {
            const sig = JSON.stringify(tasks);
            if (sig === lastTasksSig) return;
            lastTasksSig = sig;
            if (!termOutput) return;

            const prevWinY = window.scrollY;
            const prevTermTop = termOutput.scrollTop;

            if (!tasks.length) {
              if (!termOutput.querySelector('[data-role="empty"]')) {
                termOutput.textContent = '';
                const empty = document.createElement('div');
                empty.dataset.role = 'empty';
                empty.className = 'text-[#565f89] text-center py-8';
                empty.textContent = 'このコンソールは 100% クラウド側で動作します。help, info, ls, write または AI への指示を入力して実行してください。';
                termOutput.appendChild(empty);
              }
              termOutput.scrollTop = prevTermTop;
              window.scrollTo(window.scrollX, prevWinY);
              return;
            }

            const emptyEl = termOutput.querySelector('[data-role="empty"]');
            if (emptyEl) emptyEl.remove();

            const existingMap = new Map();
            for (const el of termOutput.querySelectorAll('[data-task-id]')) {
              existingMap.set(el.dataset.taskId, el);
            }

            const keepIds = new Set(tasks.map((t) => String(t.id)));
            for (const [id, el] of existingMap.entries()) {
              if (!keepIds.has(id)) {
                el.remove();
                existingMap.delete(id);
              }
            }

            let anchor = termOutput.firstElementChild;
            for (const t of tasks) {
              const id = String(t.id);
              let node = existingMap.get(id);
              if (!node) {
                node = buildTaskNode(t);
                termOutput.insertBefore(node, anchor);
              } else {
                const header = node.querySelector('[data-role="header"]');
                const nextHeader = '$ [' + (t.mode || '') + '] ' + (t.prompt || '');
                if (header && header.textContent !== nextHeader) header.textContent = nextHeader;

                const st = node.querySelector('[data-role="status"]');
                const nextStatus = '● ' + (t.status || '') + ' (' + (t.updated_at || '') + ')';
                const nextClass = t.status === 'done' ? 'text-[#9ece6a]' : 'text-[#e0af68]';
                if (st) {
                  if (st.textContent !== nextStatus) st.textContent = nextStatus;
                  if (st.className !== nextClass) st.className = nextClass;
                }

                const pre = node.querySelector('[data-role="output"]');
                const nextOut = t.output || '⏳ 外部CLIワーカーの応答待機中...';
                if (pre && pre.textContent !== nextOut) pre.textContent = nextOut;

                if (node !== anchor) {
                  termOutput.insertBefore(node, anchor);
                } else {
                  anchor = anchor ? anchor.nextElementSibling : null;
                }
              }
            }

            termOutput.scrollTop = prevTermTop;
            window.scrollTo(window.scrollX, prevWinY);
          }

          async function refreshWorkspace() {
            if (isRefreshing) return;
            isRefreshing = true;
            if (refreshBtn) refreshBtn.disabled = true;
            if (syncStatus) syncStatus.textContent = '取得中...';
            try {
              const res = await fetch('/antigravity/localcli?format=json', {
                headers: { Accept: 'application/json' },
                cache: 'no-store'
              });
              if (!res.ok) throw new Error('HTTP ' + res.status);
              const data = await res.json();
              patchVfs(Array.isArray(data.vfsFiles) ? data.vfsFiles : []);
              patchTasks(Array.isArray(data.tasks) ? data.tasks : []);
              if (syncStatus) {
                const now = new Date();
                syncStatus.textContent = now.toTimeString().slice(0, 8);
              }
            } catch (_) {
              if (syncStatus) syncStatus.textContent = '更新失敗';
            } finally {
              isRefreshing = false;
              if (refreshBtn) refreshBtn.disabled = false;
            }
          }

          if (refreshBtn) {
            refreshBtn.addEventListener('click', () => {
              blurInputIfFocused();
              refreshWorkspace();
            });
          }

          if (execForm) {
            execForm.addEventListener('submit', async (e) => {
              e.preventDefault();
              if (isSubmitting) return;
              const prompt = (promptInput ? promptInput.value : '').trim();
              if (!prompt) return;
              const mode = modeSelect ? modeSelect.value : 'web';

              isSubmitting = true;
              blurInputIfFocused();
              if (execSubmit) execSubmit.disabled = true;
              if (syncStatus) syncStatus.textContent = '実行中...';
              try {
                const res = await fetch('/antigravity/localcli/exec', {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    Accept: 'application/json'
                  },
                  body: JSON.stringify({ mode, prompt })
                });
                if (!res.ok) throw new Error('HTTP ' + res.status);
                if (promptInput) promptInput.value = '';
                await refreshWorkspace();
              } catch (_) {
                if (syncStatus) syncStatus.textContent = '送信失敗';
              } finally {
                isSubmitting = false;
                if (execSubmit) execSubmit.disabled = false;
                blurInputIfFocused();
              }
            });
          }
        })();
      </script>
    </div>
  `))
})

localcliRoutes.post('/exec', async (c) => {
  await initWorkspaceTables(c.env.DB)
  const session = await getAuthenticatedSession(c)
  const email = session?.email || '17crown2223@gmail.com'
  const ctype = c.req.header('Content-Type') || ''
  const body: any = ctype.includes('application/json') ? await c.req.json().catch(() => ({})) : await c.req.parseBody()
  const prompt = String(body['prompt'] || '').trim()
  const mode = String(body['mode'] || 'web').trim()
  const wantsJson = (c.req.header('Accept') || '').includes('application/json') || ctype.includes('application/json')

  if (!prompt) return wantsJson ? c.json({ ok: false, error: 'Missing prompt' }, 400) : c.redirect('/antigravity/localcli')

  if (mode === 'mcp') {
    const hubSession = await getHubSession(c)
    const trimmed = prompt.trim()
    const firstSpace = trimmed.indexOf(' ')
    const maybeTool = firstSpace > 0 ? trimmed.slice(0, firstSpace) : trimmed
    const rest = firstSpace > 0 ? trimmed.slice(firstSpace + 1).trim() : ''
    const isDirectTool = /^[a-z0-9_]+$/i.test(maybeTool) && (!rest || rest.startsWith('{'))
    let rpcPayload: Record<string, any>
    if (isDirectTool) {
      let argsObj: Record<string, any> = {}
      if (rest) {
        try { argsObj = JSON.parse(rest) } catch {}
      }
      rpcPayload = {
        jsonrpc: '2.0',
        id: `localcli-mcp-${Date.now()}`,
        method: 'tools/call',
        params: { name: maybeTool, arguments: argsObj },
      }
    } else {
      rpcPayload = {
        jsonrpc: '2.0',
        id: `localcli-mcp-${Date.now()}`,
        method: 'tools/call',
        params: { name: 'orchestrate_operation', arguments: { prompt: trimmed } },
      }
    }
    const mcpRes = await callUpstreamMcpRpc(c, { target: 'edge', session: hubSession, rpcPayload })
    const txt = mcpRes?.data?.result?.content?.[0]?.text
    const output = typeof txt === 'string' ? txt : JSON.stringify(mcpRes, null, 2)
    const res = await c.env.DB.prepare(
      'INSERT INTO agy_tasks (user_email, mode, prompt, output, status) VALUES (?, ?, ?, ?, ?)'
    ).bind(email, 'mcp', prompt, output, 'done').run()
    if (wantsJson) return c.json({ ok: true, id: res.meta?.last_row_id, mode: 'mcp', prompt, output, status: 'done' })
    return c.redirect('/antigravity/localcli')
  }

  if (mode === 'web') {
    const userCfg: any = await c.env.DB.prepare('SELECT * FROM agy_user_configs WHERE user_email = ?').bind(email).first()
    const output = await execWebWorkspace(c, email, prompt, session, userCfg, c.env)
    if (output === '__DELEGATE_TO_AGY__') {
      const res = await c.env.DB.prepare(
        'INSERT INTO agy_tasks (user_email, mode, prompt, status) VALUES (?, ?, ?, ?)'
      ).bind(email, 'agy', prompt, 'pending').run()
      if (wantsJson) return c.json({ ok: true, id: res.meta?.last_row_id, mode: 'agy', prompt, status: 'pending' })
    } else {
      const res = await c.env.DB.prepare(
        'INSERT INTO agy_tasks (user_email, mode, prompt, output, status) VALUES (?, ?, ?, ?, ?)'
      ).bind(email, 'web', prompt, output, 'done').run()
      if (wantsJson) return c.json({ ok: true, id: res.meta?.last_row_id, mode: 'web', prompt, output, status: 'done' })
    }
  } else {
    const res = await c.env.DB.prepare(
      'INSERT INTO agy_tasks (user_email, mode, prompt, status) VALUES (?, ?, ?, ?)'
    ).bind(email, mode, prompt, 'pending').run()
    if (wantsJson) return c.json({ ok: true, id: res.meta?.last_row_id, mode, prompt, status: 'pending' })
  }
  return c.redirect('/antigravity/localcli')
})

localcliRoutes.post('/sync-batch', async (c) => {
  await initWorkspaceTables(c.env.DB)
  const session = await getAuthenticatedSession(c)
  if (!session) return c.json({ error: 'Unauthorized' }, 401)
  const { files } = await c.req.json()

  if (Array.isArray(files) && files.length > 0) {
    const stmt = c.env.DB.prepare(
      'INSERT INTO agy_vfs (user_email, filename, content, updated_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP) ON CONFLICT(user_email, filename) DO UPDATE SET content = excluded.content, updated_at = CURRENT_TIMESTAMP'
    )
    const batch = files
      .filter((f: any) => f.filename && typeof f.content === 'string' && f.content.length <= 200000)
      .map((f: any) => stmt.bind(session.email, f.filename.replace(/^\.\//, ''), f.content))
    if (batch.length > 0) await c.env.DB.batch(batch)
  }

  const allFiles = await c.env.DB.prepare('SELECT filename, content FROM agy_vfs WHERE user_email = ? ORDER BY filename').bind(session.email).all()
  return c.json({ ok: true, files: allFiles.results || [] })
})

// ローカルには一切設定もパス記憶も持たせない、純粋なステートレス・ワーカー接続パイプ
localcliRoutes.get('/connect', async (c) => {
  const session = await getAuthenticatedSession(c)
  if (!session) return c.text('echo "❌ Unauthorized"', 401)
  const secret = c.env.MCP_PROXY_TOKEN || c.env.SESSION_SECRET || 'gc2223_secret'
  const userKey = await generateUserBridgeKey(session.email, secret)

  return c.text(`#!/usr/bin/env bash
termux-wake-lock 2>/dev/null || true
AUTH_HEADER="Authorization: Bearer ${userKey}"
BASE_URL="https://gc2223.com/antigravity"

echo "☁️ Cloud Workspace (${session.email}) にステートレス・ワーカーとして接続中..."
echo "$$" > "$HOME/.agw-worker.pid"
trap 'rm -f "$HOME/.agw-worker.pid"' EXIT
SYNC_DIR="."
[ -d "./AntiGravity_local" ] && SYNC_DIR="./AntiGravity_local"

# 0. OrchestraAntiGravity ローカルブリッジ (127.0.0.1:8787) が導入済みかつ未起動なら自動連携起動
if [ -x "$HOME/gc2223_workspace/bin/antigravity" ] && ! curl -sf --max-time 2 http://127.0.0.1:8787/status >/dev/null 2>&1; then
  nohup "$HOME/gc2223_workspace/bin/antigravity" serve > "$HOME/antigravity-serve.log" 2>&1 &
  sleep 1
fi

# 1. クラウドWorkspace上のファイルを展開
RES=$(echo '{"files":[]}' | curl -sf -X POST -H "$AUTH_HEADER" -H "Content-Type: application/json" -d @- "$BASE_URL/localcli/sync-batch")
echo "$RES" | jq -c '.files[]?' 2>/dev/null | while read -r f; do
  FNAME=$(echo "$f" | jq -r '.filename')
  CONTENT=$(echo "$f" | jq -r '.content')
  mkdir -p "$(dirname "$SYNC_DIR/$FNAME")"
  printf "%s" "$CONTENT" > "$SYNC_DIR/$FNAME"
done

sync_up() {
  SYNC_DIR="$SYNC_DIR" python3 -c '
import os, json
base = os.environ.get("SYNC_DIR", ".")
ignore = {".git", "node_modules", ".wrangler", "dist", "build", "kserve", "backups_archive", "generated_keys", ".terraform", "__pycache__", "backups"}
out = []
for r, dirs, files in os.walk(base):
    dirs[:] = [d for d in dirs if d not in ignore and not d.startswith(".")]
    for f in files:
        if any(f.endswith(ext) for ext in (".tfstate", ".bak", ".pem", ".key", ".pyc")) or f.startswith(".env"):
            continue
        p = os.path.join(r, f)
        try:
            if os.path.getsize(p) <= 100000:
                with open(p, "r", encoding="utf-8") as fp:
                    out.append({"filename": os.path.relpath(p, base), "content": fp.read()})
        except Exception:
            pass
print(json.dumps({"files": out[:50]}))
' 2>/dev/null | curl -sf -X POST -H "$AUTH_HEADER" -H "Content-Type: application/json" -d @- "$BASE_URL/localcli/sync-batch" >/dev/null
}

echo "✅ 接続完了 (https://gc2223.com/antigravity/localcli で待機中 / Ctrl+C でいつでも切断可能)"

while true; do
  POLL=$(curl -sf -H "$AUTH_HEADER" "$BASE_URL/agent/poll" 2>/dev/null)
  TASK_ID=$(echo "$POLL" | jq -r '.task.id // empty' 2>/dev/null)

  if [ -n "$TASK_ID" ]; then
    PROMPT=$(echo "$POLL" | jq -r '.task.prompt')
    MODE=$(echo "$POLL" | jq -r '.task.mode')
    echo "⚡ タスク受信 (#$TASK_ID [$MODE]): $PROMPT"
    case "$MODE" in
      agy)
        AGY_BIN=$(command -v agy || echo "$HOME/.local/bin/agy")
        TMP_CFG=$(mktemp)
        curl -sf -H "$AUTH_HEADER" "$BASE_URL/config/settings.json" -o "$TMP_CFG"
        OUT=$(GOOGLE_CLOUD_PROJECT=antigravity-513415 "$AGY_BIN" --settings "$TMP_CFG" --dangerously-skip-permissions -p "$PROMPT" 2>&1 | grep -v "logging before google.Init")
        rm -f "$TMP_CFG"
        sync_up
        ;;
      gcloud)    OUT=$(gcloud $PROMPT 2>&1) ;;
      wrangler)  unset CLOUDFLARE_API_TOKEN CF_API_TOKEN; OUT=$(wrangler $PROMPT 2>&1) ;;
      terraform) OUT=$(terraform $PROMPT 2>&1) ;;
      git)       OUT=$(git $PROMPT 2>&1) ;;
      orchestrate|orch)
        OUT=$("$HOME/gc2223_workspace/bin/antigravity" orchestrate "$PROMPT" 2>&1)
        ;;
      preset)
        OUT=$("$HOME/gc2223_workspace/bin/antigravity" run $PROMPT 2>&1)
        ;;
      *)         OUT=$(bash -c "$PROMPT" 2>&1); sync_up ;;
    esac

    jq -n --argjson id "$TASK_ID" --arg out "$OUT" '{id: $id, output: $out, status: "done"}' | \\
      curl -sf -X POST -H "$AUTH_HEADER" -H "Content-Type: application/json" -d @- "$BASE_URL/agent/result" >/dev/null
    echo "✅ タスク完了 (#$TASK_ID)"
  fi
  sleep 2
done
`)
})