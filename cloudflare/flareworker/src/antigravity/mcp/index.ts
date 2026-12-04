import { Hono } from 'hono'
import { html, raw } from 'hono/html'
import { Bindings, getHubSession, generateUserBridgeKey } from '../../core/context'
import { callEdgeMcpGet, callUpstreamMcpRpc, inspectMcpBridgeContext, McpTarget } from '../../core/mcpBridge'
import { renderAgyLayout } from '../index'

export const agyMcpRoutes = new Hono<{ Bindings: Bindings }>()

agyMcpRoutes.get('/context', async (c) => {
  const session = await getHubSession(c)
  const target: McpTarget = c.req.query('target') === 'cloud' ? 'cloud' : 'edge'
  const [ctxInfo, health] = await Promise.all([
    inspectMcpBridgeContext(c.env, session, target),
    callEdgeMcpGet(c.env, '/health'),
  ])
  return c.json({ ok: true, context: ctxInfo, edgeHealth: health })
})

agyMcpRoutes.post('/rpc', async (c) => {
  const session = await getHubSession(c)
  if (!session) return c.json({ ok: false, error: 'Unauthorized' }, 401)
  const body = (await c.req.json().catch(() => ({}))) as any
  const target: McpTarget = body?.target === 'cloud' ? 'cloud' : 'edge'
  const rpcPayload = body?.rpc || {
    jsonrpc: '2.0',
    id: body?.id || `webui-${Date.now()}`,
    method: body?.method || 'tools/list',
    params: body?.params || {},
  }
  const overrides = body?.overrides || {}
  const result = await callUpstreamMcpRpc(c, {
    target,
    session,
    rpcPayload,
    overrides,
  })
  return c.json(result, result.ok ? 200 : (result.status as any) || 500)
})

agyMcpRoutes.get('/', async (c) => {
  const session = await getHubSession(c)
  const email = session?.email || '17crown2223@gmail.com'
  const [ctxInfo, health] = await Promise.all([
    inspectMcpBridgeContext(c.env, session, 'edge'),
    callEdgeMcpGet(c.env, '/health'),
  ])
  const secret = c.env.MCP_PROXY_TOKEN || c.env.SESSION_SECRET || 'gc2223_secret'
  const userKey = await generateUserBridgeKey(email, secret)

  const mcpClientConfig = JSON.stringify(
    {
      mcpServers: {
        'antigravity-edge': {
          url: 'https://gc2223.com/mcp',
          headers: {
            'X-Virtual-Alias': ctxInfo.tenantAlias,
          },
        },
        'gc2223-cloud': {
          url: 'https://mcp.gc2223.com',
        },
      },
    },
    null,
    2
  )

  return c.html(
    renderAgyLayout(
      'mcp',
      email,
      html`
        <div class="space-y-5">
          <!-- 上部ステータスバー -->
          <div class="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div class="bg-[#16161e] border border-[#292e42] rounded-2xl p-4 space-y-2 font-mono text-xs">
              <div class="flex items-center justify-between">
                <span class="font-bold text-[#7dcfff]">🔌 MCP 接続ステータス</span>
                <span class="px-2 py-0.5 rounded text-[10px] ${health.ok ? 'bg-[#9ece6a]/20 text-[#9ece6a]' : 'bg-[#f7768e]/20 text-[#f7768e]'}">
                  ${health.ok ? 'EDGE ONLINE' : 'CHECK EDGE'}
                </span>
              </div>
              <div class="text-[11px] text-[#a9b1d6] space-y-1">
                <div>Tenant: <span class="text-[#9ece6a]">${ctxInfo.tenantAlias}</span></div>
                <div>Google OAuth: <span class="${ctxInfo.hasGoogleToken ? 'text-[#9ece6a]' : 'text-[#e0af68]'}">${ctxInfo.hasGoogleToken ? 'Active (自動注入)' : '未連携'}</span></div>
                <div>GitHub Token: <span class="${ctxInfo.hasGithubToken ? 'text-[#9ece6a]' : 'text-[#565f89]'}">${ctxInfo.hasGithubToken ? 'Active (自動注入)' : '未設定'}</span></div>
              </div>
              ${!ctxInfo.hasGoogleToken
                ? html`<a href="/auth/login?next=hub_web" class="inline-block mt-1 px-3 py-1.5 rounded-lg bg-[#7aa2f7] text-[#16161e] font-bold text-[11px]">🔗 Google OAuth トークンを連携</a>`
                : ''}
            </div>

            <div class="lg:col-span-2 bg-[#16161e] border border-[#292e42] rounded-2xl p-4 space-y-2.5">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="text-xs font-bold text-[#bb9af7] font-mono">⚡ 接続先 MCP サーバー選択 &amp; クイック実行</span>
                <div class="flex gap-1.5 text-xs font-mono">
                  <button type="button" id="target-edge-btn" onclick="switchTarget('edge')" class="px-3 py-1 rounded-lg bg-[#7dcfff] text-[#16161e] font-bold">
                    Edge MCP (gc2223.com/mcp)
                  </button>
                  <button type="button" id="target-cloud-btn" onclick="switchTarget('cloud')" class="px-3 py-1 rounded-lg bg-[#24283b] text-[#a9b1d6] hover:text-white">
                    Cloud MCP (mcp.gc2223.com)
                  </button>
                </div>
              </div>
              <div class="flex flex-wrap gap-2 text-[11px] font-mono">
                <button type="button" onclick="quickCall('edge', 'mcp_inspect_session_context', {})" class="px-2.5 py-1.5 rounded-lg bg-[#24283b] hover:bg-[#414868] text-[#7dcfff]">🩺 Session診断</button>
                <button type="button" onclick="quickCall('edge', 'auto_connect_ecosystem', {})" class="px-2.5 py-1.5 rounded-lg bg-[#24283b] hover:bg-[#414868] text-[#9ece6a]">🔍 auto_connect</button>
                <button type="button" onclick="quickCall('edge', 'cloud_list_workflow_runs', {limit: 5})" class="px-2.5 py-1.5 rounded-lg bg-[#24283b] hover:bg-[#414868] text-[#7aa2f7]">⚙️ CI履歴</button>
                <button type="button" onclick="quickCall('edge', 'orchestrate_operation', {playbook: 'system_health_check'})" class="px-2.5 py-1.5 rounded-lg bg-[#24283b] hover:bg-[#414868] text-[#bb9af7]">🚀 Health Playbook</button>
                <button type="button" onclick="quickCall('cloud', 'fetch_agy_tasks', {status: 'pending'})" class="px-2.5 py-1.5 rounded-lg bg-[#24283b] hover:bg-[#414868] text-[#e0af68]">📬 未処理タスク(Cloud)</button>
                <button type="button" onclick="quickCall('cloud', 'get_latest_otp', {})" class="px-2.5 py-1.5 rounded-lg bg-[#24283b] hover:bg-[#414868] text-[#f7768e]">🔐 最新OTP(Cloud)</button>
                <button type="button" onclick="quickCall('cloud', 'system_status', {})" class="px-2.5 py-1.5 rounded-lg bg-[#24283b] hover:bg-[#414868] text-[#c0caf5]">📊 D1 Status</button>
              </div>
            </div>
          </div>

          <!-- メイン 2カラム: ツール一覧 + 実行コンソール -->
          <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div class="lg:col-span-5 bg-[#16161e] border border-[#292e42] rounded-2xl p-4 space-y-3">
              <div class="flex items-center justify-between">
                <h2 class="text-xs font-bold text-white font-mono">🧰 利用可能 MCP ツール (<span id="tool-count">0</span>)</h2>
                <button type="button" onclick="loadTools()" class="text-[11px] px-2.5 py-1 rounded bg-[#24283b] hover:bg-[#414868] text-[#7dcfff] font-mono">↻ 再取得</button>
              </div>
              <div id="tool-list" class="space-y-2 max-h-[420px] overflow-y-auto pr-1 text-xs">
                <div class="text-[#565f89] font-mono p-3">ツール一覧を読み込み中...</div>
              </div>
            </div>

            <div class="lg:col-span-7 bg-[#16161e] border border-[#292e42] rounded-2xl p-4 flex flex-col space-y-3">
              <div class="flex items-center justify-between">
                <h2 class="text-xs font-bold text-[#9ece6a] font-mono">▶ MCP Tool Call (JSON-RPC 2.0)</h2>
                <span id="rpc-status" class="text-[11px] font-mono text-[#565f89]">Ready</span>
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-mono">
                <div>
                  <label class="block text-[11px] text-[#a9b1d6] mb-1">ツール名 (tools/call)</label>
                  <input id="mcp-tool-name" type="text" value="auto_connect_ecosystem" class="w-full bg-[#0f0f14] border border-[#414868] rounded-lg px-3 py-2 text-white focus:outline-none focus:border-[#7dcfff]" />
                </div>
                <div>
                  <label class="block text-[11px] text-[#a9b1d6] mb-1">GCP Project Override (任意)</label>
                  <input id="mcp-gcp-project" type="text" placeholder="antigravity-513415" class="w-full bg-[#0f0f14] border border-[#414868] rounded-lg px-3 py-2 text-white focus:outline-none focus:border-[#7dcfff]" />
                </div>
              </div>

              <div class="text-xs font-mono">
                <label class="block text-[11px] text-[#a9b1d6] mb-1">Arguments (JSON)</label>
                <textarea id="mcp-tool-args" rows="4" class="w-full bg-[#0f0f14] border border-[#414868] rounded-xl p-3 text-[#9ece6a] focus:outline-none focus:border-[#7dcfff]">{}</textarea>
              </div>

              <div class="flex flex-wrap gap-2 text-xs font-mono">
                <button type="button" onclick="executeSelectedTool()" class="px-5 py-2 rounded-xl bg-[#9ece6a] hover:bg-[#7dcfff] text-[#16161e] font-bold">⚡ ツール実行</button>
                <button type="button" onclick="sendRawMethod('initialize')" class="px-3 py-2 rounded-xl bg-[#24283b] hover:bg-[#414868] text-[#c0caf5]">initialize</button>
                <button type="button" onclick="sendRawMethod('resources/list')" class="px-3 py-2 rounded-xl bg-[#24283b] hover:bg-[#414868] text-[#c0caf5]">resources/list</button>
                <a href="/hub" class="ml-auto px-3 py-2 rounded-xl bg-[#1f2335] border border-[#414868] text-[#7dcfff] hover:underline">🚀 最新 Hub WebUI で開く →</a>
              </div>

              <pre id="mcp-output" class="flex-1 min-h-[220px] max-h-[380px] overflow-auto bg-[#0f0f14] border border-[#292e42] rounded-xl p-3 text-[11px] font-mono text-[#c0caf5] whitespace-pre-wrap break-words">MCP サーバーからの応答がここに表示されます。</pre>
            </div>
          </div>

          <!-- 外部クライアント用 MCP 設定 -->
          <div class="bg-[#16161e] border border-[#292e42] rounded-2xl p-4 space-y-2">
            <div class="flex items-center justify-between">
              <span class="text-xs font-bold text-[#7aa2f7] font-mono">📋 外部 MCP クライアント接続設定 (Antigravity CLI / IDE 用)</span>
              <button type="button" onclick="copyMcpConfig()" class="text-xs bg-[#24283b] hover:bg-[#7dcfff] hover:text-[#16161e] px-3 py-1 rounded-lg font-mono">📋 JSONコピー</button>
            </div>
            <pre id="mcp-config-json" class="bg-[#0f0f14] border border-[#292e42] rounded-xl p-3 text-[11px] font-mono text-[#9ece6a] overflow-x-auto">${mcpClientConfig}</pre>
            <div class="text-[11px] text-[#565f89] font-mono">Bridge Key (localcli 用): <span class="text-[#a9b1d6] select-all">${userKey.slice(0, 16)}...</span> | 最新 Hub WebUI: <a href="/hub" class="text-[#7dcfff] underline">/hub</a></div>
          </div>
        </div>

        <script>
          (function () {
            let currentTarget = 'edge';
            let cachedTools = [];

            function setStatus(msg) {
              const el = document.getElementById('rpc-status');
              if (el) el.textContent = msg;
            }

            function renderOutput(data) {
              const out = document.getElementById('mcp-output');
              if (!out) return;
              const textBlock = data?.data?.result?.content?.[0]?.text;
              if (typeof textBlock === 'string') {
                try {
                  out.textContent = JSON.stringify(JSON.parse(textBlock), null, 2);
                  return;
                } catch (_) {
                  out.textContent = textBlock;
                  return;
                }
              }
              out.textContent = JSON.stringify(data, null, 2);
            }

            async function callRpc(target, rpc) {
              setStatus('実行中 (' + target + ')...');
              const gcpProject = (document.getElementById('mcp-gcp-project')?.value || '').trim();
              const res = await fetch('/antigravity/mcp/rpc', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  target,
                  rpc,
                  overrides: gcpProject ? { gcpProject } : {}
                })
              });
              const data = await res.json();
              setStatus(data.ok ? 'OK (' + target + ')' : 'ERROR (' + res.status + ')');
              return data;
            }

            function sampleArgsFromSchema(schema) {
              const props = schema?.properties || {};
              const sample = {};
              for (const [k, v] of Object.entries(props)) {
                if (Array.isArray(schema?.required) && schema.required.includes(k)) {
                  if (v.type === 'number' || v.type === 'integer') sample[k] = 1;
                  else if (v.type === 'boolean') sample[k] = false;
                  else if (v.type === 'array') sample[k] = [];
                  else if (v.type === 'object') sample[k] = {};
                  else sample[k] = Array.isArray(v.enum) && v.enum.length ? v.enum[0] : '';
                }
              }
              return JSON.stringify(sample, null, 2);
            }

            window.selectTool = function (idx) {
              const t = cachedTools[idx];
              if (!t) return;
              document.getElementById('mcp-tool-name').value = t.name;
              document.getElementById('mcp-tool-args').value = sampleArgsFromSchema(t.inputSchema);
            };

            window.loadTools = async function () {
              const listEl = document.getElementById('tool-list');
              const countEl = document.getElementById('tool-count');
              if (listEl) listEl.textContent = '取得中...';
              try {
                const res = await callRpc(currentTarget, {
                  jsonrpc: '2.0',
                  id: 'list-' + Date.now(),
                  method: 'tools/list',
                  params: {}
                });
                const tools = res?.data?.result?.tools || [];
                cachedTools = tools;
                if (countEl) countEl.textContent = String(tools.length);
                if (!listEl) return;
                listEl.textContent = '';
                if (!tools.length) {
                  listEl.textContent = 'ツールが取得できませんでした: ' + JSON.stringify(res);
                  return;
                }
                tools.forEach((t, idx) => {
                  const btn = document.createElement('button');
                  btn.type = 'button';
                  btn.className = 'w-full text-left bg-[#0f0f14] hover:bg-[#1f2335] border border-[#292e42] rounded-xl p-2.5 transition';
                  btn.onclick = () => window.selectTool(idx);
                  const title = document.createElement('div');
                  title.className = 'font-bold text-[#7dcfff] font-mono';
                  title.textContent = t.name;
                  const desc = document.createElement('div');
                  desc.className = 'text-[11px] text-[#a9b1d6] mt-0.5 line-clamp-2';
                  desc.textContent = t.description || '';
                  btn.appendChild(title);
                  btn.appendChild(desc);
                  listEl.appendChild(btn);
                });
              } catch (e) {
                if (listEl) listEl.textContent = 'Error: ' + e.message;
              }
            };

            window.switchTarget = function (nextTarget) {
              currentTarget = nextTarget;
              const edgeBtn = document.getElementById('target-edge-btn');
              const cloudBtn = document.getElementById('target-cloud-btn');
              if (edgeBtn && cloudBtn) {
                edgeBtn.className = nextTarget === 'edge'
                  ? 'px-3 py-1 rounded-lg bg-[#7dcfff] text-[#16161e] font-bold'
                  : 'px-3 py-1 rounded-lg bg-[#24283b] text-[#a9b1d6] hover:text-white';
                cloudBtn.className = nextTarget === 'cloud'
                  ? 'px-3 py-1 rounded-lg bg-[#bb9af7] text-[#16161e] font-bold'
                  : 'px-3 py-1 rounded-lg bg-[#24283b] text-[#a9b1d6] hover:text-white';
              }
              window.loadTools();
            };

            window.executeSelectedTool = async function () {
              const name = (document.getElementById('mcp-tool-name')?.value || '').trim();
              const rawArgs = (document.getElementById('mcp-tool-args')?.value || '{}').trim();
              if (!name) return;
              let parsedArgs = {};
              try {
                parsedArgs = rawArgs ? JSON.parse(rawArgs) : {};
              } catch (e) {
                renderOutput({ error: 'Arguments JSON パースエラー: ' + e.message });
                return;
              }
              const data = await callRpc(currentTarget, {
                jsonrpc: '2.0',
                id: 'call-' + Date.now(),
                method: 'tools/call',
                params: { name, arguments: parsedArgs }
              });
              renderOutput(data);
            };

            window.quickCall = async function (target, toolName, args) {
              if (target !== currentTarget) window.switchTarget(target);
              document.getElementById('mcp-tool-name').value = toolName;
              document.getElementById('mcp-tool-args').value = JSON.stringify(args || {}, null, 2);
              const data = await callRpc(target, {
                jsonrpc: '2.0',
                id: 'quick-' + Date.now(),
                method: 'tools/call',
                params: { name: toolName, arguments: args || {} }
              });
              renderOutput(data);
            };

            window.sendRawMethod = async function (method) {
              const data = await callRpc(currentTarget, {
                jsonrpc: '2.0',
                id: 'raw-' + Date.now(),
                method,
                params: {}
              });
              renderOutput(data);
            };

            window.copyMcpConfig = async function () {
              const text = document.getElementById('mcp-config-json')?.textContent || '';
              try {
                await navigator.clipboard.writeText(text);
                setStatus('MCP設定をコピーしました');
              } catch (_) {}
            };

            window.loadTools();
          })();
        </script>
      `
    )
  )
})
