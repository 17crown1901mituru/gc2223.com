import { Hono } from 'hono'
import { html, raw } from 'hono/html'
import {
  Bindings,
  generateUserBridgeKey,
  getHubSession,
  getUsEasternTimestamp,
  initTables,
  isCloudflareMember,
  registerEmailHubAccount,
  setHubSessionCookie,
} from '../../core/context'
import { callEdgeMcpGet, callUpstreamMcpRpc, inspectMcpBridgeContext, McpTarget } from '../../core/mcpBridge'
import { detectAccountProfile } from '../../core/identityOrchestrator'
import { executeHubLocalCli, listHubCliFiles, listHubCliHistory, normalizeVfsPath } from './localCli'

export const hubRoutes = new Hono<{ Bindings: Bindings }>()

// --- 送信元メールアドレス登録・即時セッション発行 (Googleログイン不要) ---
hubRoutes.post('/api/register-email', async (c) => {
  const ctype = c.req.header('Content-Type') || ''
  const body: any = ctype.includes('application/json')
    ? await c.req.json().catch(() => ({}))
    : await c.req.parseBody().catch(() => ({}))

  const senderEmail = String(body?.senderEmail || body?.email || '').trim().toLowerCase()
  const desiredAlias = String(body?.desiredAlias || body?.alias || '').trim().toLowerCase()
  const domainProfile = await detectAccountProfile(senderEmail, c.env, {
    resolveMx: body?.resolveMx !== false,
  })

  const reg = await registerEmailHubAccount(c.env.DB, {
    senderEmail,
    desiredAlias,
    provider: domainProfile.provider || 'email',
  })
  if (!reg.ok) {
    return c.json({ ok: false, error: reg.error }, reg.status as any)
  }

  const isAdmin = await isCloudflareMember(reg.senderEmail, c.env.CF_API_TOKEN || '')
  const sub = `email:${reg.tenantAlias}`
  const secret = c.env.MCP_PROXY_TOKEN || c.env.SESSION_SECRET || 'gc2223_secret'
  const bridgeKey = await generateUserBridgeKey(reg.tenantAlias, secret)
  const exchangeCode = `hub_${crypto.randomUUID().replace(/-/g, '')}`
  const deepLink = `antigravity://auth/callback?code=${encodeURIComponent(exchangeCode)}`

  await initTables(c.env.DB)
  await c.env.DB.prepare(
    'INSERT OR REPLACE INTO agy_configs (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)'
  )
    .bind(
      `hub_code:${exchangeCode}`,
      JSON.stringify({
        email: reg.senderEmail,
        sub,
        provider: reg.provider,
        role: isAdmin ? 'Cloudflare Admin' : 'Tenant (Email Direct)',
        tier: isAdmin ? 'owner-admin' : reg.tier,
        tenantAlias: reg.tenantAlias,
        accessToken: '',
        idToken: '',
        githubAccessToken: '',
        bridgeKey,
        mcpUrl: 'https://gc2223.com/mcp',
        expiresAt: Date.now() + 300_000,
      })
    )
    .run()

  await setHubSessionCookie(c, {
    email: reg.senderEmail,
    sub,
    provider: reg.provider,
    role: isAdmin ? 'Cloudflare Admin' : 'Tenant (Email Direct)',
    tier: isAdmin ? 'owner-admin' : reg.tier,
    tenantAlias: reg.tenantAlias,
    isAdmin,
  })

  // 登録通知をメールボックスへ記録（外部送信は失敗してもブロックしない）
  const noticeText =
    `AntiGravity Hub 送信元メールアドレス登録が完了しました（Googleログイン不要）。\n\n` +
    `送信元メールアドレス: ${reg.senderEmail}\n` +
    `発行 @gc2223.com アカウント: ${reg.tenantAlias}\n` +
    `Hub WebUI: https://gc2223.com/hub\n` +
    `MCP Endpoint: https://gc2223.com/mcp\n`
  await c.env.DB.prepare(
    `INSERT INTO inbound_emails (id, recipient, sender, subject, body_text, body_html, otp_code, status, received_at)
     VALUES (?, ?, ?, ?, ?, '', '', 'received', ?)`
  )
    .bind(
      crypto.randomUUID(),
      reg.tenantAlias,
      reg.senderEmail,
      `[AntiGravity Hub] アカウント登録完了 (${reg.tenantAlias})`,
      noticeText,
      new Date().toISOString()
    )
    .run()
    .catch(() => {})

  if (c.env.RESEND_API_KEY && !reg.senderEmail.endsWith('@gc2223.com')) {
    c.executionCtx?.waitUntil?.(
      fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${c.env.RESEND_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: 'AntiGravity Hub <info@gc2223.com>',
          to: [reg.senderEmail],
          subject: `[AntiGravity Hub] ${reg.tenantAlias} の登録が完了しました`,
          text: noticeText,
        }),
      }).catch(() => {})
    )
  }

  return c.json({
    ok: true,
    email: reg.senderEmail,
    senderEmail: reg.senderEmail,
    tenantAlias: reg.tenantAlias,
    provider: reg.provider,
    tier: isAdmin ? 'owner-admin' : reg.tier,
    isNew: reg.isNew,
    googleLoginRequired: false,
    domainProfile,
    bridgeKey,
    exchangeCode,
    deepLink,
    hubUrl: 'https://gc2223.com/hub',
    mcpUrl: 'https://gc2223.com/mcp',
    apkDownloadUrl: 'https://gc2223.com/hub/download/latest.apk',
  })
})

hubRoutes.get('/api/status', async (c) => {
  const session = await getHubSession(c)
  const [ctxInfo, health, clientConfig, termuxSetup] = await Promise.all([
    inspectMcpBridgeContext(c.env, session, 'edge'),
    callEdgeMcpGet(c.env, '/health'),
    callEdgeMcpGet(c.env, '/v1/client-config'),
    callEdgeMcpGet(c.env, '/v1/setup/termux-bridge'),
  ])

  let bridgeKey = ''
  if (session) {
    const secret = c.env.MCP_PROXY_TOKEN || c.env.SESSION_SECRET || 'gc2223_secret'
    bridgeKey = await generateUserBridgeKey(session.tenantAlias || session.email, secret)
  }
  const domainProfile = session?.email
    ? await detectAccountProfile(session.email, c.env, { resolveMx: false, tenantHint: session.tenantAlias })
    : null

  return c.json({
    ok: true,
    session: session || null,
    domainProfile,
    bridgeKey,
    context: ctxInfo,
    edgeHealth: health,
    clientConfig: clientConfig.data,
    termuxBridge: termuxSetup.data,
    googleLoginRequired: false,
    standaloneCliAvailable: true,
    providers: [
      { id: 'email', label: '送信元メール登録 (Google不要)', configured: true, loginUrl: '/hub?register=1' },
      { id: 'google.com', label: 'Google (任意連携)', configured: Boolean(c.env.GOOGLE_CLIENT_ID && c.env.GOOGLE_CLIENT_SECRET), loginUrl: '/auth/login?next=hub_web' },
      { id: 'github.com', label: 'GitHub (任意連携)', configured: Boolean(c.env.GITHUB_CLIENT_ID && c.env.GITHUB_CLIENT_SECRET), loginUrl: '/auth/github/login?next=hub_web' },
      { id: 'apple.com', label: 'Apple (任意連携)', configured: Boolean(c.env.APPLE_CLIENT_ID && c.env.APPLE_CLIENT_SECRET), loginUrl: '/auth/apple/login?next=hub_web' },
      { id: 'facebook.com', label: 'Meta (任意連携)', configured: Boolean(c.env.META_APP_ID && c.env.META_APP_SECRET), loginUrl: '/auth/meta/login?next=hub_web' },
    ],
  })
})

// --- Hub 内蔵ローカルCLI API (他ワークフロー連携ゼロで単体稼働 / Web & APK 共通) ---
hubRoutes.get('/api/cli/state', async (c) => {
  const session = await getHubSession(c)
  const [files, history] = await Promise.all([
    listHubCliFiles(c.env.DB, session),
    listHubCliHistory(c.env.DB, session, 25),
  ])
  const secret = c.env.MCP_PROXY_TOKEN || c.env.SESSION_SECRET || 'gc2223_secret'
  const bridgeKey = session ? await generateUserBridgeKey(session.tenantAlias || session.email, secret) : ''

  return c.json({
    ok: true,
    authenticated: Boolean(session),
    mode: session ? 'tenant-standalone' : 'guest-sandbox',
    senderEmail: session?.email || 'guest@gc2223.com',
    tenantAlias: session?.tenantAlias || 'guest@gc2223.com',
    bridgeKey,
    files,
    history,
  })
})

hubRoutes.post('/api/cli/exec', async (c) => {
  const session = await getHubSession(c)
  const body = (await c.req.json().catch(() => ({}))) as any
  const command = String(body?.command || body?.prompt || '').trim()
  const result = await executeHubLocalCli(c, session, command)
  return c.json(result, result.ok ? 200 : 200)
})

hubRoutes.post('/api/cli/sync', async (c) => {
  const session = await getHubSession(c)
  if (!session) {
    return c.json({ ok: false, error: '送信元メール登録 (または Bearer Bridge Key) が必要です。' }, 401)
  }
  await initTables(c.env.DB)
  const owner = (session.tenantAlias || session.email).toLowerCase().trim()
  const body = (await c.req.json().catch(() => ({}))) as any
  const incomingFiles = Array.isArray(body?.files) ? body.files : []

  if (incomingFiles.length > 0) {
    const stmt = c.env.DB.prepare(
      'INSERT INTO agy_vfs (user_email, filename, content, updated_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP) ON CONFLICT(user_email, filename) DO UPDATE SET content = excluded.content, updated_at = CURRENT_TIMESTAMP'
    )
    const batch = incomingFiles
      .map((f: any) => ({
        filename: normalizeVfsPath(String(f?.filename || '')),
        content: typeof f?.content === 'string' ? f.content : '',
      }))
      .filter((f: any) => f.filename && f.content.length <= 200_000)
      .slice(0, 50)
      .map((f: any) => stmt.bind(owner, f.filename, f.content))
    if (batch.length > 0) {
      await c.env.DB.batch(batch)
    }
  }

  const all = await c.env.DB.prepare(
    'SELECT filename, content, updated_at FROM agy_vfs WHERE user_email = ? ORDER BY filename LIMIT 100'
  )
    .bind(owner)
    .all()
  return c.json({
    ok: true,
    tenantAlias: session.tenantAlias,
    files: all.results || [],
  })
})

hubRoutes.post('/api/mcp', async (c) => {
  const session = await getHubSession(c)
  const body = (await c.req.json().catch(() => ({}))) as any
  const target: McpTarget = body?.target === 'cloud' ? 'cloud' : 'edge'
  const rpcPayload = body?.rpc || {
    jsonrpc: '2.0',
    id: body?.id || `hub-${Date.now()}`,
    method: body?.method || 'tools/list',
    params: body?.params || {},
  }
  const result = await callUpstreamMcpRpc(c, {
    target,
    session,
    rpcPayload,
    overrides: body?.overrides || {},
  })
  return c.json(result, result.ok ? 200 : (result.status as any) || 500)
})

hubRoutes.get('/api/release', async (c) => {
  const session = await getHubSession(c)
  const tag = c.req.query('tag') || 'antigravity-hub-latest'
  const result = await callUpstreamMcpRpc(c, {
    target: 'edge',
    session,
    rpcPayload: {
      jsonrpc: '2.0',
      id: `hub-release-${Date.now()}`,
      method: 'tools/call',
      params: { name: 'antigravity_hub_release_info', arguments: { tag, includeRuns: true } },
    },
  })
  const txt = result?.data?.result?.content?.[0]?.text
  if (typeof txt === 'string') {
    try {
      return c.json(JSON.parse(txt), result.ok ? 200 : 502)
    } catch {}
  }
  return c.json(result, result.ok ? 200 : (result.status as any) || 502)
})

// メール登録済みセッションまたは Bearer Bridge Key があれば Google ログインなしで APK を直接取得可能
hubRoutes.get('/download/latest.apk', async (c) => {
  const session = await getHubSession(c)
  if (!session) {
    return c.redirect('/hub?register=1&next=' + encodeURIComponent('/hub/download/latest.apk'))
  }
  if (!c.env.ANTIGRAVITY_MCP) {
    return c.text('ANTIGRAVITY_MCP Service Binding unavailable', 503)
  }
  const tag = c.req.query('tag') || 'antigravity-hub-latest'
  const upstreamReq = new Request(`https://gc2223.com/v1/hub/download?tag=${encodeURIComponent(tag)}`, {
    method: 'GET',
    headers: {
      'User-Agent': 'gc2223-hub-webui/3.6.0',
      'X-Virtual-Alias': session.tenantAlias,
    },
  })
  const res = await c.env.ANTIGRAVITY_MCP.fetch(upstreamReq)
  if (!res.ok) {
    const errText = await res.text().catch(() => 'APK release unavailable')
    return c.text(`AntiGravity Hub APK 取得エラー (${res.status}): ${errText}`, res.status as any)
  }
  return res
})

hubRoutes.get('/', async (c) => {
  const session = await getHubSession(c)
  const [ctxInfo, health] = await Promise.all([
    inspectMcpBridgeContext(c.env, session, 'edge'),
    callEdgeMcpGet(c.env, '/health'),
  ])

  let bridgeKey = ''
  if (session) {
    const secret = c.env.MCP_PROXY_TOKEN || c.env.SESSION_SECRET || 'gc2223_secret'
    bridgeKey = await generateUserBridgeKey(session.tenantAlias || session.email, secret)
  }

  const nextParam = c.req.query('next') || ''
  const initialBootstrap = {
    authenticated: Boolean(session),
    email: session?.email || null,
    provider: session?.provider || 'guest',
    tenantAlias: ctxInfo.tenantAlias,
    tier: ctxInfo.tier,
    isAdmin: Boolean(session?.isAdmin),
    hasGoogleToken: ctxInfo.hasGoogleToken,
    hasGithubToken: ctxInfo.hasGithubToken,
    edgeOnline: health.ok,
    edgeVersion: health.data?.version || '3.6.0',
    bridgeKey,
    nextAfterRegister: nextParam.startsWith('/') ? nextParam : '',
  }

  return c.html(html`<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>AntiGravity Hub WebUI (v3.6) | gc2223.com</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <style>
    body {
      background: radial-gradient(circle at top right, #1e1b4b 0%, #0b1020 45%, #060913 100%);
      color: #e2e8f0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Hiragino Kaku Gothic ProN", "Noto Sans JP", sans-serif;
    }
    .glass {
      background: rgba(15, 23, 42, 0.72);
      backdrop-filter: blur(12px);
      border: 1px solid rgba(148, 163, 184, 0.16);
    }
  </style>
</head>
<body class="min-h-screen flex flex-col">
  <!-- Header -->
  <header class="sticky top-0 z-40 border-b border-slate-800/90 bg-[#070b17]/90 backdrop-blur">
    <div class="max-w-7xl mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
      <div class="flex items-center gap-3">
        <div class="w-9 h-9 rounded-xl bg-gradient-to-br from-sky-400 to-indigo-600 flex items-center justify-center text-slate-950 font-black text-base shadow-lg shadow-sky-500/20">AG</div>
        <div>
          <div class="flex items-center gap-2">
            <span class="font-black text-white tracking-tight">AntiGravity Hub</span>
            <span class="text-[10px] font-mono px-2 py-0.5 rounded-full bg-sky-500/15 border border-sky-400/30 text-sky-300">WebUI v${initialBootstrap.edgeVersion}</span>
            <span class="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
              ● 単体ローカルCLI対応
            </span>
          </div>
          <div class="text-[11px] font-mono text-slate-400">
            Account: <span class="text-sky-300">${ctxInfo.tenantAlias}</span> • 送信元: <span class="text-emerald-300">${session ? session.email : '未登録 (下のフォームで即開始)'}</span>
          </div>
        </div>
      </div>

      <nav class="flex flex-wrap items-center gap-1.5 text-xs">
        <a href="/hub" class="px-3 py-1.5 rounded-lg bg-sky-500 text-slate-950 font-bold">🚀 Hub WebUI</a>
        <button type="button" onclick="switchHubTab('localcli')" class="px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 font-bold">💻 ローカルCLI</button>
        ${session?.isAdmin ? html`
          <a href="/console" class="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-amber-300 border border-slate-700 font-bold">🛠️ 管理コンソール</a>
          <a href="/antigravity" class="px-3 py-1.5 rounded-lg bg-violet-950/80 hover:bg-violet-900 text-violet-200 border border-violet-700/70 font-bold">💻 Admin WebUI</a>
        ` : ''}
        ${session
          ? html`<a href="/auth/logout?next=/hub" class="px-2.5 py-1.5 rounded-lg bg-red-950/60 hover:bg-red-900/60 text-red-300 border border-red-800/60">ログアウト</a>`
          : html`<button type="button" onclick="document.getElementById('hub-register-email')?.focus()" class="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-bold">✉️ メール登録</button>`}
      </nav>
    </div>
  </header>

  <main class="max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6 flex-1">
    <!-- Email-First Registration & Identity Banner (Googleログイン不要) -->
    <section class="glass rounded-2xl p-5 space-y-4">
      <div class="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
        <div class="space-y-1">
          <div class="flex flex-wrap items-center gap-2 text-xs font-mono">
            <span class="px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-400/30">Googleログイン不要</span>
            <span class="px-2.5 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 border border-indigo-400/30">${ctxInfo.tier}</span>
            <span class="text-slate-300">
              ${session ? `登録済み送信元: ${session.email} → ${ctxInfo.tenantAlias} (${session.provider})` : '未登録 (送信元メールアドレス登録で即座に専用アカウント起動)'}
            </span>
          </div>
          <h1 class="text-xl sm:text-2xl font-black text-white">送信元メールアドレス登録 &amp; 単体ローカルCLI内蔵 AntiGravity Hub</h1>
          <p class="text-xs sm:text-sm text-slate-400">
            送信元メールアドレス（または <code>@gc2223.com</code> アカウント）を登録した時点で Google アカウントログインを通過せず即座に WebUI・内蔵ローカルCLI・APK を利用できます。外部ワークフロー連携（Google / GitHub / GCP / Termux）はすべて任意です。
          </p>
        </div>

        <div class="flex flex-wrap gap-1.5 text-[11px] font-bold shrink-0">
          <span class="text-slate-500 self-center mr-1 font-mono">任意外部連携:</span>
          <a href="/auth/login?next=hub_web" class="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700">Google</a>
          <a href="/auth/github/login?next=hub_web" class="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700">GitHub</a>
          <a href="/auth/apple/login?next=hub_web" class="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700">Apple</a>
          <a href="/auth/meta/login?next=hub_web" class="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700">Meta</a>
          <a href="/onboarding" class="px-2.5 py-1.5 rounded-lg bg-teal-950/80 hover:bg-teal-900 text-teal-200 border border-teal-700">OTP確認</a>
        </div>
      </div>

      <!-- Inline Sender Email Registration Form -->
      <form id="hub-email-register-form" onsubmit="submitHubEmailRegister(event)" class="grid grid-cols-1 md:grid-cols-12 gap-2.5 pt-2 border-t border-slate-800/80">
        <div class="md:col-span-5">
          <label class="block text-[11px] font-mono text-sky-300 mb-1">送信元メールアドレス (必須・Google不要)</label>
          <input id="hub-register-email" type="email" required value="${session?.email || ''}" placeholder="you@example.com または yourname@gc2223.com" class="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-sky-400" />
        </div>
        <div class="md:col-span-4">
          <label class="block text-[11px] font-mono text-slate-400 mb-1">発行 @gc2223.com アカウント名 (任意・空欄なら自動割当)</label>
          <input id="hub-register-alias" type="text" placeholder="例: taro (→ taro@gc2223.com)" class="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-sky-400" />
        </div>
        <div class="md:col-span-3 flex items-end">
          <button id="hub-register-btn" type="submit" class="w-full px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-black text-xs transition">
            ${session ? '✉️ 送信元メールを切替 / 再登録' : '✉️ メール登録して即時開始'}
          </button>
        </div>
      </form>
      <div id="hub-register-result" class="hidden text-xs font-mono bg-slate-950/90 border border-emerald-600/50 rounded-xl p-3 text-emerald-300"></div>
    </section>

    <!-- Main 5-Tab Bar (Local CLI first-class!) -->
    <div class="flex flex-wrap gap-2 border-b border-slate-800 pb-3 text-xs sm:text-sm font-bold">
      <button type="button" data-hub-tab="localcli" onclick="switchHubTab('localcli')" class="hub-tab-btn px-4 py-2 rounded-xl bg-sky-500 text-slate-950">💻 ローカルCLI (単体動作)</button>
      <button type="button" data-hub-tab="orchestrate" onclick="switchHubTab('orchestrate')" class="hub-tab-btn px-4 py-2 rounded-xl bg-slate-900 text-slate-300 border border-slate-800 hover:bg-slate-800">✨ AI &amp; MCP オーケストレーション</button>
      <button type="button" data-hub-tab="ecosystem" onclick="switchHubTab('ecosystem')" class="hub-tab-btn px-4 py-2 rounded-xl bg-slate-900 text-slate-300 border border-slate-800 hover:bg-slate-800">🔗 任意外部連携 (GCP / Termux)</button>
      <button type="button" data-hub-tab="cloudci" onclick="switchHubTab('cloudci')" class="hub-tab-btn px-4 py-2 rounded-xl bg-slate-900 text-slate-300 border border-slate-800 hover:bg-slate-800">🚀 Cloud CI &amp; Terraform</button>
      <button type="button" data-hub-tab="workspace" onclick="switchHubTab('workspace')" class="hub-tab-btn px-4 py-2 rounded-xl bg-slate-900 text-slate-300 border border-slate-800 hover:bg-slate-800">🛠️ APK &amp; 接続設定</button>
    </div>

    <!-- TAB 0 (DEFAULT): Standalone Built-in Local CLI (Zero External Workflows Required!) -->
    <section id="tab-localcli" class="hub-tab-panel space-y-5">
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div class="lg:col-span-4 space-y-4">
          <div class="glass rounded-2xl p-4 space-y-3">
            <div class="flex items-center justify-between gap-2">
              <h2 class="text-sm font-bold text-emerald-300 font-mono">📁 ワークスペースファイル (<span id="cli-file-count">0</span>)</h2>
              <button type="button" onclick="loadLocalCliState()" class="text-[11px] px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-300 font-mono">↻ 同期</button>
            </div>
            <div class="flex gap-1.5 text-[11px] font-mono">
              <button type="button" id="cli-engine-tenant" onclick="setCliEngine('tenant')" class="flex-1 px-2.5 py-1.5 rounded-lg bg-emerald-500 text-slate-950 font-bold">☁️ テナントVFS</button>
              <button type="button" id="cli-engine-browser" onclick="setCliEngine('browser')" class="flex-1 px-2.5 py-1.5 rounded-lg bg-slate-900 text-slate-300 border border-slate-700">🖥️ ブラウザ完結</button>
            </div>
            <p class="text-[11px] text-slate-400">
              他ワークフロー連携（GCP / GitHub / Termux）が一切なくても動作します。「ブラウザ完結」モードは完全オフライン・JS評価にも対応します。
            </p>
            <div id="cli-file-list" class="space-y-1 max-h-56 overflow-y-auto text-xs font-mono bg-slate-950/80 border border-slate-800 rounded-xl p-2.5">
              <div class="text-slate-500">ファイル一覧を取得中...</div>
            </div>
          </div>

          <div class="glass rounded-2xl p-4 space-y-2.5">
            <h2 class="text-xs font-bold text-sky-300 font-mono">⚡ クイックコマンド</h2>
            <div class="flex flex-wrap gap-1.5 text-[11px] font-mono">
              <button type="button" onclick="runQuickCli('help')" class="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-300">help</button>
              <button type="button" onclick="runQuickCli('whoami')" class="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-emerald-300">whoami</button>
              <button type="button" onclick="runQuickCli('ls')" class="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200">ls</button>
              <button type="button" onclick="runQuickCli('write hello.txt AntiGravity Hub Local CLI')" class="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-300">write hello.txt</button>
              <button type="button" onclick="runQuickCli('cat hello.txt')" class="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200">cat hello.txt</button>
              <button type="button" onclick="runQuickCli('mcp status')" class="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-violet-300">mcp status</button>
              <button type="button" onclick="runQuickCli('js 2 + 2 * 10')" class="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-teal-300">js 2+2*10</button>
              <button type="button" onclick="clearLocalCliScreen()" class="px-2.5 py-1.5 rounded-lg bg-red-950/60 hover:bg-red-900/60 text-red-300">clear</button>
            </div>
          </div>

          <div class="glass rounded-2xl p-4 space-y-2">
            <div class="flex items-center justify-between">
              <h2 class="text-xs font-bold text-slate-300 font-mono">🔌 端末 Termux Bridge (任意)</h2>
              <button type="button" onclick="probeLocalTermuxBridge()" class="text-[11px] px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-emerald-300 font-mono">疎通確認</button>
            </div>
            <div id="local-termux-probe" class="text-[11px] font-mono text-slate-400">
              未接続でも内蔵ローカルCLIはそのまま利用できます（Termux 起動時のみ 127.0.0.1:8787 へ任意連携）。
            </div>
          </div>
        </div>

        <div class="lg:col-span-8 glass rounded-2xl overflow-hidden flex flex-col min-h-[520px]">
          <div class="px-4 py-2.5 bg-slate-950/90 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 font-mono text-xs">
            <div class="flex items-center gap-2">
              <span class="w-2.5 h-2.5 rounded-full bg-emerald-400"></span>
              <span class="font-bold text-white">AntiGravity Hub Local CLI</span>
              <span id="cli-engine-badge" class="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px]">テナントVFS + 単体実行</span>
            </div>
            <span id="cli-cwd-label" class="text-[11px] text-sky-300">/workspace/${ctxInfo.tenantAlias.split('@')[0]}</span>
          </div>

          <div id="localcli-terminal" class="flex-1 p-4 space-y-3 overflow-y-auto max-h-[460px] bg-[#030712] font-mono text-xs">
            <div class="text-emerald-300">
              AntiGravity Hub 内蔵ローカルCLI v3.6 (Googleログイン不要・外部ワークフロー非依存)<br/>
              <span class="text-slate-400">Account: ${ctxInfo.tenantAlias} | 'help' でコマンド一覧を表示します。</span>
            </div>
          </div>

          <form id="localcli-form" onsubmit="submitLocalCliCommand(event)" class="p-3 bg-slate-950 border-t border-slate-800 flex items-center gap-2 font-mono">
            <span class="text-emerald-400 font-bold text-xs shrink-0">$</span>
            <input id="localcli-input" type="text" autocomplete="off" placeholder="コマンド入力 (help, whoami, ls, write memo.txt 内容, cat, grep, json, curl, js, mcp status...)" class="flex-1 bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-400" />
            <button id="localcli-submit" type="submit" class="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs shrink-0">実行</button>
          </form>
        </div>
      </div>
    </section>

    <!-- TAB 1: AI & MCP Orchestration -->
    <section id="tab-orchestrate" class="hub-tab-panel hidden space-y-5">
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div class="lg:col-span-5 space-y-4">
          <div class="glass rounded-2xl p-5 space-y-3">
            <h2 class="text-sm font-bold text-sky-300 font-mono">🧠 自律オーケストレーション指示 (orchestrate_operation)</h2>
            <p class="text-xs text-slate-400">日本語の自然言語指示またはプレイブック指定で <code>https://gc2223.com/mcp</code> を自律実行します。</p>
            <div class="flex gap-2">
              <input id="orch-prompt" type="text" placeholder="例: 全層ヘルスチェックして / 最新同期してデプロイ" class="flex-1 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2.5 text-xs text-white focus:outline-none focus:border-sky-400" />
              <button type="button" onclick="runOrchestratePrompt()" class="px-4 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-xs shrink-0">実行</button>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 text-xs">
              <button type="button" onclick="runPlaybook('system_health_check')" class="text-left p-2.5 rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-slate-800">
                <div class="font-bold text-emerald-300">🩺 全層ヘルスチェック</div>
                <div class="text-[11px] text-slate-400 font-mono">system_health_check</div>
              </button>
              <button type="button" onclick="runPlaybook('sync_and_deploy_mcp')" class="text-left p-2.5 rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-slate-800">
                <div class="font-bold text-sky-300">⚡ 同期 → MCP デプロイ</div>
                <div class="text-[11px] text-slate-400 font-mono">sync_and_deploy_mcp</div>
              </button>
              <button type="button" onclick="runPlaybook('full_backup')" class="text-left p-2.5 rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-slate-800">
                <div class="font-bold text-amber-300">💾 統合バックアップ</div>
                <div class="text-[11px] text-slate-400 font-mono">full_backup</div>
              </button>
              <button type="button" onclick="runPlaybook('terraform_plan_check')" class="text-left p-2.5 rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-slate-800">
                <div class="font-bold text-violet-300">🏗️ Terraform Plan 診断</div>
                <div class="text-[11px] text-slate-400 font-mono">terraform_plan_check</div>
              </button>
              <button type="button" onclick="runPlaybook('build_antigravity_hub')" class="sm:col-span-2 text-left p-2.5 rounded-xl bg-sky-950/60 hover:bg-sky-900/60 border border-sky-700/60">
                <div class="font-bold text-sky-200">📱 AntiGravity Hub 最新 APK クラウド生成＆リリース</div>
                <div class="text-[11px] text-sky-300/80 font-mono">build_antigravity_hub → GitHub Actions (antigravity-hub-latest)</div>
              </button>
            </div>
          </div>

          <div class="glass rounded-2xl p-5 space-y-3">
            <div class="flex items-center justify-between gap-2">
              <h2 class="text-sm font-bold text-sky-300 font-mono">📱 AntiGravity Hub 最新版 APK (メール登録で取得可)</h2>
              <button type="button" onclick="loadHubRelease()" class="text-xs px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-300 font-mono">↻ 確認</button>
            </div>
            <div id="hub-release-summary" class="text-xs text-slate-300 font-mono bg-slate-950/80 border border-slate-800 rounded-xl p-3">
              最新リリース状態を取得中...
            </div>
            <div class="flex flex-wrap gap-2 text-xs font-bold">
              <a href="/antigravity-hub.apk" class="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 transition">📥 最新 APK をダウンロード</a>
              <button type="button" onclick="quickHubCall('cloud_run_workflow', {workflow: 'build_apk'})" class="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white transition">⚙️ 今すぐクラウドビルド</button>
            </div>
          </div>

          <div class="glass rounded-2xl p-5 space-y-3">
            <div class="flex items-center justify-between">
              <h2 class="text-sm font-bold text-white font-mono">🧰 Edge MCP ツール一覧 (<span id="hub-tool-count">0</span>)</h2>
              <button type="button" onclick="loadHubTools()" class="text-xs px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-300 font-mono">↻ 更新</button>
            </div>
            <div id="hub-tool-list" class="space-y-1.5 max-h-[300px] overflow-y-auto pr-1 text-xs">
              <div class="text-slate-500 font-mono">ツールを読み込み中...</div>
            </div>
          </div>
        </div>

        <div class="lg:col-span-7 glass rounded-2xl p-5 flex flex-col space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 class="text-sm font-bold text-emerald-300 font-mono">⚡ MCP ライブ実行コンソール</h2>
            <span id="hub-rpc-status" class="text-xs font-mono text-slate-400">Ready</span>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs font-mono">
            <div class="sm:col-span-2">
              <label class="block text-[11px] text-slate-400 mb-1">Tool Name</label>
              <input id="hub-tool-name" type="text" value="mcp_inspect_session_context" class="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white" />
            </div>
            <div>
              <label class="block text-[11px] text-slate-400 mb-1">Target MCP</label>
              <select id="hub-mcp-target" class="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sky-300">
                <option value="edge">Edge (gc2223.com/mcp)</option>
                <option value="cloud">Cloud (mcp.gc2223.com)</option>
              </select>
            </div>
          </div>
          <div class="text-xs font-mono">
            <label class="block text-[11px] text-slate-400 mb-1">Arguments JSON</label>
            <textarea id="hub-tool-args" rows="4" class="w-full bg-slate-950 border border-slate-700 rounded-xl p-3 text-emerald-300">{}</textarea>
          </div>
          <div class="flex flex-wrap gap-2 text-xs font-mono">
            <button type="button" onclick="executeHubTool()" class="px-5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold">▶ tools/call 実行</button>
            <button type="button" onclick="quickHubCall('auto_connect_ecosystem', {})" class="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-sky-300">🔍 auto_connect</button>
            <button type="button" onclick="quickHubCall('mcp_inspect_session_context', {})" class="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200">🩺 session</button>
          </div>
          <pre id="hub-output" class="flex-1 min-h-[260px] max-h-[440px] overflow-auto bg-[#030712] border border-slate-800 rounded-xl p-4 text-xs font-mono text-sky-200 whitespace-pre-wrap break-words">ツールを選択して実行すると、MCP レスポンスがここに表示されます。</pre>
        </div>
      </div>
    </section>

    <!-- TAB 2: Optional External Ecosystem -->
    <section id="tab-ecosystem" class="hub-tab-panel hidden space-y-5">
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div class="glass rounded-2xl p-5 space-y-4">
          <div class="flex items-center justify-between">
            <h2 class="text-sm font-bold text-sky-300 font-mono">🌐 任意外部連携スキャン (GCP / Drive / GitHub)</h2>
            <button type="button" onclick="runEcosystemScan()" class="px-3 py-1.5 rounded-lg bg-sky-500 text-slate-950 font-bold text-xs">🔍 診断</button>
          </div>
          <p class="text-xs text-slate-400">外部ワークフロー連携は完全に任意です。未連携のままでも「ローカルCLI」タブで単体利用できます。</p>
          <div class="flex flex-wrap gap-2 text-xs font-mono">
            <button type="button" onclick="quickHubCall('gcp_discover_resources', {}); switchHubTab('orchestrate')" class="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-emerald-300">☁️ GCP リソース検出</button>
            <button type="button" onclick="quickHubCall('gcp_bootstrap_free_project', {dry_run: true}); switchHubTab('orchestrate')" class="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-300">🆓 GCP 無料PJ作成 (Dry-Run)</button>
            <button type="button" onclick="quickHubCall('workspace_list_drive_files', {page_size: 10}); switchHubTab('orchestrate')" class="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-sky-300">📁 Google Drive 一覧</button>
          </div>
          <pre id="ecosystem-output" class="bg-[#030712] border border-slate-800 rounded-xl p-3 text-[11px] font-mono text-slate-300 max-h-72 overflow-auto">「診断」を押すと auto_connect_ecosystem の結果を表示します。</pre>
        </div>

        <div class="glass rounded-2xl p-5 space-y-4">
          <div class="flex items-center justify-between">
            <h2 class="text-sm font-bold text-emerald-300 font-mono">📱 Termux Bridge &amp; テナント状態</h2>
            <button type="button" onclick="loadHubStatus()" class="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-mono">↻ 同期</button>
          </div>
          <pre id="termux-bridge-info" class="bg-[#030712] border border-slate-800 rounded-xl p-3 text-[11px] font-mono text-emerald-300 max-h-72 overflow-auto">ステータスを取得中...</pre>
        </div>
      </div>
    </section>

    <!-- TAB 3: Cloud CI & Terraform -->
    <section id="tab-cloudci" class="hub-tab-panel hidden space-y-5">
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div class="glass rounded-2xl p-5 space-y-4">
          <div class="flex items-center justify-between">
            <h2 class="text-sm font-bold text-indigo-300 font-mono">⚙️ サーバーレス GitHub Actions 実行履歴 (任意)</h2>
            <button type="button" onclick="loadCloudRuns()" class="px-3 py-1.5 rounded-lg bg-indigo-500 text-white font-bold text-xs">↻ 最新履歴を取得</button>
          </div>
          <div class="flex flex-wrap gap-2 text-xs font-mono">
            <button type="button" onclick="quickHubCall('cloud_run_workflow', {workflow: 'deploy_edge', dry_run: true}); switchHubTab('orchestrate')" class="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-sky-300">☁️ deploy_edge (Dry-Run)</button>
            <button type="button" onclick="quickHubCall('cloud_run_workflow', {workflow: 'terraform_engine', dry_run: true}); switchHubTab('orchestrate')" class="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-violet-300">🏗️ terraform_engine (Dry-Run)</button>
            <button type="button" onclick="quickHubCall('cloud_run_workflow', {workflow: 'build_apk', dry_run: true}); switchHubTab('orchestrate')" class="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-emerald-300">📱 build_apk (Dry-Run)</button>
          </div>
          <pre id="cloud-runs-output" class="bg-[#030712] border border-slate-800 rounded-xl p-3 text-[11px] font-mono text-sky-200 max-h-80 overflow-auto">「最新履歴を取得」をクリックして GitHub Actions 状態を取得します。</pre>
        </div>

        <div class="glass rounded-2xl p-5 space-y-4">
          <h2 class="text-sm font-bold text-violet-300 font-mono">🏗️ Zero-Cost Terraform Solution Engine</h2>
          <p class="text-xs text-slate-400"><code>zero_cost_only=true</code>・<code>max_monthly_usd=0</code> ガード付きでクラウド基盤を自動設計・Plan します。</p>
          <div class="space-y-2 text-xs font-mono">
            <input id="tf-solution-goal" type="text" placeholder="構築したい構成 (例: 無料枠 Cloud Run + Cloudflare Workers 構成)" class="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white" />
            <div class="flex gap-2">
              <button type="button" onclick="runTerraformSolution(false)" class="px-4 py-2 rounded-xl bg-violet-500 hover:bg-violet-400 text-slate-950 font-bold">📋 Terraform Plan 作成</button>
              <button type="button" onclick="quickHubCall('terraform_deploy_solution', {action: 'catalog'}); switchHubTab('orchestrate')" class="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200">📚 Zero-Cost カタログ</button>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- TAB 4: APK & Connection Settings -->
    <section id="tab-workspace" class="hub-tab-panel hidden space-y-5">
      <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div class="glass rounded-2xl p-5 space-y-2.5">
          <div class="text-lg font-black text-emerald-300">📱 AntiGravity Hub APK</div>
          <p class="text-xs text-slate-400">APK版も送信元メール登録（Googleログイン不要）と端末内蔵ローカルCLI（外部連携ゼロで単体動作）を標準搭載しています。</p>
          <div class="pt-1 flex flex-wrap gap-2 text-xs font-bold">
            <a href="/antigravity-hub.apk" class="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950">📥 APK ダウンロード</a>
          </div>
        </div>

        <div class="glass rounded-2xl p-5 space-y-2">
          <div class="text-lg font-black text-sky-300">🔌 直接 MCP / CLI 接続情報</div>
          <p class="text-xs text-slate-400">登録済みアカウントの <code>X-Virtual-Alias</code> と <code>Bridge Key</code> で CLI / APK から直結できます。</p>
          <code class="block bg-slate-950 border border-slate-800 rounded-lg p-2 text-[11px] font-mono text-emerald-300 select-all">https://gc2223.com/mcp</code>
          <code class="block bg-slate-950 border border-slate-800 rounded-lg p-2 text-[11px] font-mono text-sky-300 select-all">X-Virtual-Alias: ${ctxInfo.tenantAlias}</code>
          ${bridgeKey ? html`<code class="block bg-slate-950 border border-slate-800 rounded-lg p-2 text-[11px] font-mono text-amber-300 select-all">Bridge Key: ${bridgeKey}</code>` : ''}
        </div>

        ${session?.isAdmin ? html`
          <a href="/console" class="glass hover:border-amber-400/60 rounded-2xl p-5 transition space-y-2">
            <div class="text-lg font-black text-amber-300">🛠️ 管理コンソール (/console)</div>
            <p class="text-xs text-slate-400">Cloudflare 管理者向けメールボックス (@gc2223.com)・Spotify・Admin WebUI (/antigravity)。</p>
          </a>
        ` : html`
          <div class="glass rounded-2xl p-5 space-y-2">
            <div class="text-lg font-black text-violet-300">🛡️ Zero-Workflow スタンドアロン保証</div>
            <p class="text-xs text-slate-400">GCP・GitHub・Firebase・Termux のアカウントやトークンを一切設定しなくても、送信元メール登録だけで Web版・APK版双方のローカルCLIとワークスペースを利用できます。</p>
          </div>
        `}
      </div>
    </section>
  </main>

  <footer class="border-t border-slate-800/80 bg-[#070b17] px-6 py-3 text-center text-[11px] text-slate-500 font-mono">
    GlobalCommerce2223 LLC &amp; 満電気工事 | AntiGravity Hub WebUI (/hub) | ${getUsEasternTimestamp()}
  </footer>

  <script>
    (function () {
      const BOOT = ${raw(JSON.stringify(initialBootstrap))};
      let hubTools = [];
      let cliEngine = 'tenant';
      const cmdHistory = [];
      let historyIdx = -1;
      const BROWSER_VFS_KEY = 'ag_hub_local_vfs_v1_' + (BOOT.tenantAlias || 'guest');

      function readBrowserVfs() {
        try {
          return JSON.parse(localStorage.getItem(BROWSER_VFS_KEY) || '{}') || {};
        } catch (_) {
          return {};
        }
      }

      function writeBrowserVfs(map) {
        try {
          localStorage.setItem(BROWSER_VFS_KEY, JSON.stringify(map));
        } catch (_) {}
      }

      window.switchHubTab = function (tabId) {
        document.querySelectorAll('.hub-tab-panel').forEach((el) => {
          el.classList.toggle('hidden', el.id !== 'tab-' + tabId);
        });
        document.querySelectorAll('.hub-tab-btn').forEach((btn) => {
          const active = btn.dataset.hubTab === tabId;
          btn.className = active
            ? 'hub-tab-btn px-4 py-2 rounded-xl bg-sky-500 text-slate-950'
            : 'hub-tab-btn px-4 py-2 rounded-xl bg-slate-900 text-slate-300 border border-slate-800 hover:bg-slate-800';
        });
      };

      window.submitHubEmailRegister = async function (ev) {
        ev.preventDefault();
        const emailEl = document.getElementById('hub-register-email');
        const aliasEl = document.getElementById('hub-register-alias');
        const btn = document.getElementById('hub-register-btn');
        const box = document.getElementById('hub-register-result');
        const senderEmail = (emailEl?.value || '').trim();
        const desiredAlias = (aliasEl?.value || '').trim();
        if (!senderEmail) return;
        if (btn) btn.disabled = true;
        if (box) {
          box.classList.remove('hidden');
          box.textContent = '送信元メールアドレスを登録してセッションを発行中...';
        }
        try {
          const res = await fetch('/hub/api/register-email', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ senderEmail, desiredAlias })
          });
          const data = await res.json();
          if (!res.ok || !data.ok) {
            if (box) box.textContent = '❌ 登録エラー: ' + (data.error || ('HTTP ' + res.status));
            return;
          }
          if (box) {
            box.textContent = '✅ 登録完了: ' + data.senderEmail + ' → ' + data.tenantAlias + ' (Googleログイン不要でセッション確立済み)';
          }
          if (BOOT.nextAfterRegister) {
            window.location.href = BOOT.nextAfterRegister;
          } else {
            window.location.reload();
          }
        } catch (e) {
          if (box) box.textContent = '❌ 通信エラー: ' + e.message;
        } finally {
          if (btn) btn.disabled = false;
        }
      };

      function appendCliEntry(command, output, ok, badge) {
        const term = document.getElementById('localcli-terminal');
        if (!term) return;
        const wrap = document.createElement('div');
        wrap.className = 'border-t border-slate-800/80 pt-2.5 space-y-1';

        const hdr = document.createElement('div');
        hdr.className = 'flex items-center justify-between gap-2 text-[11px]';
        const left = document.createElement('span');
        left.className = 'text-sky-300 font-bold';
        left.textContent = '$ ' + command;
        const right = document.createElement('span');
        right.className = ok ? 'text-emerald-400' : 'text-amber-400';
        right.textContent = (badge || cliEngine) + ' • ' + new Date().toTimeString().slice(0, 8);
        hdr.appendChild(left);
        hdr.appendChild(right);

        const pre = document.createElement('pre');
        pre.className = 'whitespace-pre-wrap break-words text-slate-200 bg-slate-950/70 border border-slate-900 rounded-lg p-2.5';
        pre.textContent = output;

        wrap.appendChild(hdr);
        wrap.appendChild(pre);
        term.appendChild(wrap);
        term.scrollTop = term.scrollHeight;
      }

      window.clearLocalCliScreen = function () {
        const term = document.getElementById('localcli-terminal');
        if (term) {
          term.textContent = '';
          appendCliEntry('clear', '画面をクリアしました。', true, 'local');
        }
      };

      function renderFileList(files) {
        const listEl = document.getElementById('cli-file-list');
        const cntEl = document.getElementById('cli-file-count');
        if (cntEl) cntEl.textContent = String(files.length);
        if (!listEl) return;
        listEl.textContent = '';
        if (!files.length) {
          const empty = document.createElement('div');
          empty.className = 'text-slate-500';
          empty.textContent = 'ファイルなし ("write memo.txt 内容" で作成)';
          listEl.appendChild(empty);
          return;
        }
        files.forEach((f) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'w-full text-left px-2 py-1 rounded hover:bg-slate-800 text-slate-200 flex justify-between gap-2';
          btn.onclick = () => window.runQuickCli('cat ' + f.filename);
          const nm = document.createElement('span');
          nm.className = 'truncate text-sky-300';
          nm.textContent = '📄 ' + f.filename;
          const sz = document.createElement('span');
          sz.className = 'text-slate-500 shrink-0';
          sz.textContent = (f.size ?? 0) + 'B';
          btn.appendChild(nm);
          btn.appendChild(sz);
          listEl.appendChild(btn);
        });
      }

      window.setCliEngine = function (mode) {
        cliEngine = mode === 'browser' ? 'browser' : 'tenant';
        const tBtn = document.getElementById('cli-engine-tenant');
        const bBtn = document.getElementById('cli-engine-browser');
        const badge = document.getElementById('cli-engine-badge');
        if (tBtn && bBtn) {
          tBtn.className = cliEngine === 'tenant'
            ? 'flex-1 px-2.5 py-1.5 rounded-lg bg-emerald-500 text-slate-950 font-bold'
            : 'flex-1 px-2.5 py-1.5 rounded-lg bg-slate-900 text-slate-300 border border-slate-700';
          bBtn.className = cliEngine === 'browser'
            ? 'flex-1 px-2.5 py-1.5 rounded-lg bg-sky-400 text-slate-950 font-bold'
            : 'flex-1 px-2.5 py-1.5 rounded-lg bg-slate-900 text-slate-300 border border-slate-700';
        }
        if (badge) {
          badge.textContent = cliEngine === 'browser' ? 'ブラウザ完結 (完全オフライン可)' : 'テナントVFS + 単体実行';
        }
        window.loadLocalCliState();
      };

      function execBrowserLocalCli(cmd) {
        const trimmed = cmd.trim();
        const parts = trimmed.split(/\s+/);
        const base = (parts[0] || '').toLowerCase();
        const vfs = readBrowserVfs();

        if (base === 'clear') {
          window.clearLocalCliScreen();
          return null;
        }
        if (base === 'history') {
          return { ok: true, output: cmdHistory.map((c, i) => (i + 1) + '  ' + c).join('\n') || '(履歴なし)' };
        }
        if (base === 'help') {
          return {
            ok: true,
            output: [
              '=== ブラウザ完結ローカルCLI (オフライン単体動作) ===',
              '  ls / cat <file> / write <file> <text> / append <file> <text> / rm <file>',
              '  grep <word> / echo <text> / date / whoami / pwd / js <expr> / history / clear',
            ].join('\n')
          };
        }
        if (base === 'whoami') {
          return { ok: true, output: 'Sender: ' + (BOOT.email || 'guest') + ' | Account: ' + BOOT.tenantAlias + ' | Engine: browser-local' };
        }
        if (base === 'pwd') return { ok: true, output: '/browser-local/' + (BOOT.tenantAlias || 'guest').split('@')[0] };
        if (base === 'date') return { ok: true, output: new Date().toISOString() };
        if (base === 'echo') return { ok: true, output: trimmed.slice(base.length).trim() };
        if (base === 'ls') {
          const names = Object.keys(vfs).sort();
          return { ok: true, output: names.length ? names.map((k) => String((vfs[k] || '').length).padStart(6) + 'B  ' + k).join('\n') : '(空)' };
        }
        if (base === 'write' || base === 'append') {
          const f = parts[1];
          if (!f) return { ok: false, output: 'Usage: ' + base + ' <file> <content>' };
          const content = trimmed.replace(new RegExp('^' + base + '\\s+\\S+\\s*', 'i'), '');
          vfs[f] = base === 'append' && vfs[f] ? vfs[f] + '\n' + content : content;
          writeBrowserVfs(vfs);
          renderFileList(Object.keys(vfs).sort().map((k) => ({ filename: k, size: (vfs[k] || '').length })));
          return { ok: true, output: '✅ Saved ' + f + ' (' + vfs[f].length + 'B in browser localStorage)' };
        }
        if (base === 'cat') {
          const f = parts[1];
          if (!f || !(f in vfs)) return { ok: false, output: 'cat: ' + (f || '') + ': Not found' };
          return { ok: true, output: vfs[f] || '(empty)' };
        }
        if (base === 'rm') {
          const f = parts[1];
          if (!f) return { ok: false, output: 'Usage: rm <file>' };
          delete vfs[f];
          writeBrowserVfs(vfs);
          renderFileList(Object.keys(vfs).sort().map((k) => ({ filename: k, size: (vfs[k] || '').length })));
          return { ok: true, output: '🗑️ Removed ' + f };
        }
        if (base === 'grep') {
          const pat = (parts[1] || '').toLowerCase();
          if (!pat) return { ok: false, output: 'Usage: grep <pattern>' };
          const hits = [];
          for (const [k, v] of Object.entries(vfs)) {
            String(v || '').split(/\r?\n/).forEach((ln, idx) => {
              if (ln.toLowerCase().includes(pat)) hits.push(k + ':' + (idx + 1) + ': ' + ln);
            });
          }
          return { ok: true, output: hits.join('\n') || '(一致なし)' };
        }
        if (base === 'js') {
          const expr = trimmed.slice(2).trim();
          if (!expr) return { ok: false, output: 'Usage: js <expression>' };
          try {
            const val = Function('"use strict"; return (' + expr + ')')();
            return { ok: true, output: typeof val === 'object' ? JSON.stringify(val, null, 2) : String(val) };
          } catch (e) {
            return { ok: false, output: 'JS Error: ' + e.message };
          }
        }
        return { ok: false, output: "不明なコマンド: '" + base + "' ('help' で確認)" };
      }

      window.loadLocalCliState = async function () {
        if (cliEngine === 'browser') {
          const vfs = readBrowserVfs();
          renderFileList(Object.keys(vfs).sort().map((k) => ({ filename: k, size: (vfs[k] || '').length })));
          return;
        }
        try {
          const res = await fetch('/hub/api/cli/state', { cache: 'no-store' });
          const data = await res.json();
          if (Array.isArray(data.files)) renderFileList(data.files);
        } catch (_) {
          const vfs = readBrowserVfs();
          renderFileList(Object.keys(vfs).sort().map((k) => ({ filename: k, size: (vfs[k] || '').length })));
        }
      };

      window.runQuickCli = async function (cmd) {
        const inp = document.getElementById('localcli-input');
        if (inp) inp.value = cmd;
        await window.executeLocalCliInput(cmd);
      };

      window.executeLocalCliInput = async function (cmd) {
        const trimmed = String(cmd || '').trim();
        if (!trimmed) return;
        cmdHistory.push(trimmed);
        historyIdx = cmdHistory.length;

        const base = trimmed.split(/\s+/)[0].toLowerCase();
        if (base === 'clear') {
          window.clearLocalCliScreen();
          return;
        }
        if (base === 'history') {
          appendCliEntry(trimmed, cmdHistory.map((c, i) => (i + 1) + '  ' + c).join('\n'), true, 'local');
          return;
        }
        if (cliEngine === 'browser' || base === 'js') {
          const localRes = execBrowserLocalCli(trimmed);
          if (localRes) appendCliEntry(trimmed, localRes.output, localRes.ok, 'browser-local');
          return;
        }
        try {
          const res = await fetch('/hub/api/cli/exec', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ command: trimmed })
          });
          const data = await res.json();
          appendCliEntry(trimmed, data.output || JSON.stringify(data, null, 2), Boolean(data.ok), data.mode || 'tenant-cli');
          if (data.filesChanged) await window.loadLocalCliState();
        } catch (e) {
          // ネットワーク断絶時は自動でブラウザ完結ローカルCLIへフォールバック
          const fallback = execBrowserLocalCli(trimmed);
          if (fallback) appendCliEntry(trimmed, '[offline fallback]\n' + fallback.output, fallback.ok, 'browser-fallback');
        }
      };

      window.submitLocalCliCommand = async function (ev) {
        ev.preventDefault();
        const inp = document.getElementById('localcli-input');
        const cmd = (inp?.value || '').trim();
        if (!cmd) return;
        if (inp) inp.value = '';
        await window.executeLocalCliInput(cmd);
      };

      const cliInputEl = document.getElementById('localcli-input');
      if (cliInputEl) {
        cliInputEl.addEventListener('keydown', (e) => {
          if (e.key === 'ArrowUp' && cmdHistory.length > 0) {
            e.preventDefault();
            historyIdx = Math.max(0, historyIdx - 1);
            cliInputEl.value = cmdHistory[historyIdx] || '';
          } else if (e.key === 'ArrowDown' && cmdHistory.length > 0) {
            e.preventDefault();
            historyIdx = Math.min(cmdHistory.length, historyIdx + 1);
            cliInputEl.value = cmdHistory[historyIdx] || '';
          }
        });
      }

      window.probeLocalTermuxBridge = async function () {
        const el = document.getElementById('local-termux-probe');
        if (el) el.textContent = 'http://127.0.0.1:8787/status を確認中...';
        try {
          const r = await fetch('http://127.0.0.1:8787/status', { mode: 'cors' });
          const txt = await r.text();
          if (el) el.textContent = '✅ Termux Bridge オンライン: ' + txt.slice(0, 140);
        } catch (_) {
          if (el) el.textContent = 'ℹ️ Termux 未起動（問題なし：内蔵ローカルCLIのみで全機能動作します）';
        }
      };

      function formatMcpOutput(res) {
        const txt = res?.data?.result?.content?.[0]?.text;
        if (typeof txt === 'string') {
          try { return JSON.stringify(JSON.parse(txt), null, 2); } catch (_) { return txt; }
        }
        return JSON.stringify(res, null, 2);
      }

      async function callHubMcp(target, rpc) {
        const st = document.getElementById('hub-rpc-status');
        if (st) st.textContent = '実行中 (' + target + ')...';
        const res = await fetch('/hub/api/mcp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ target, rpc })
        });
        const data = await res.json();
        if (st) st.textContent = data.ok ? 'OK (' + new Date().toTimeString().slice(0, 8) + ')' : 'ERROR (' + res.status + ')';
        return data;
      }

      window.loadHubTools = async function () {
        const listEl = document.getElementById('hub-tool-list');
        const cntEl = document.getElementById('hub-tool-count');
        try {
          const data = await callHubMcp('edge', {
            jsonrpc: '2.0',
            id: 'hub-tools-' + Date.now(),
            method: 'tools/list',
            params: {}
          });
          hubTools = data?.data?.result?.tools || [];
          if (cntEl) cntEl.textContent = String(hubTools.length);
          if (!listEl) return;
          listEl.textContent = '';
          hubTools.forEach((t) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'w-full text-left bg-slate-950/70 hover:bg-slate-900 border border-slate-800 rounded-xl p-2.5 transition';
            btn.onclick = () => {
              document.getElementById('hub-tool-name').value = t.name;
              document.getElementById('hub-tool-args').value = '{}';
            };
            const nameEl = document.createElement('div');
            nameEl.className = 'font-bold text-sky-300 font-mono';
            nameEl.textContent = t.name;
            const descEl = document.createElement('div');
            descEl.className = 'text-[11px] text-slate-400 mt-0.5 line-clamp-2';
            descEl.textContent = t.description || '';
            btn.appendChild(nameEl);
            btn.appendChild(descEl);
            listEl.appendChild(btn);
          });
        } catch (e) {
          if (listEl) listEl.textContent = 'ツール取得エラー: ' + e.message;
        }
      };

      window.executeHubTool = async function () {
        const name = (document.getElementById('hub-tool-name')?.value || '').trim();
        const target = document.getElementById('hub-mcp-target')?.value || 'edge';
        const rawArgs = (document.getElementById('hub-tool-args')?.value || '{}').trim();
        const out = document.getElementById('hub-output');
        let args = {};
        try {
          args = rawArgs ? JSON.parse(rawArgs) : {};
        } catch (e) {
          if (out) out.textContent = 'JSON パースエラー: ' + e.message;
          return;
        }
        const data = await callHubMcp(target, {
          jsonrpc: '2.0',
          id: 'hub-call-' + Date.now(),
          method: 'tools/call',
          params: { name, arguments: args }
        });
        if (out) out.textContent = formatMcpOutput(data);
      };

      window.quickHubCall = async function (name, args) {
        document.getElementById('hub-tool-name').value = name;
        document.getElementById('hub-tool-args').value = JSON.stringify(args || {}, null, 2);
        document.getElementById('hub-mcp-target').value = 'edge';
        await window.executeHubTool();
      };

      window.runPlaybook = async function (playbook) {
        await window.quickHubCall('orchestrate_operation', { playbook });
      };

      window.runOrchestratePrompt = async function () {
        const prompt = (document.getElementById('orch-prompt')?.value || '').trim();
        if (!prompt) return;
        await window.quickHubCall('orchestrate_operation', { prompt });
      };

      window.runEcosystemScan = async function () {
        const out = document.getElementById('ecosystem-output');
        if (out) out.textContent = 'auto_connect_ecosystem 実行中...';
        const data = await callHubMcp('edge', {
          jsonrpc: '2.0',
          id: 'eco-' + Date.now(),
          method: 'tools/call',
          params: { name: 'auto_connect_ecosystem', arguments: {} }
        });
        if (out) out.textContent = formatMcpOutput(data);
      };

      window.loadCloudRuns = async function () {
        const out = document.getElementById('cloud-runs-output');
        if (out) out.textContent = 'GitHub Actions 実行履歴を取得中...';
        const data = await callHubMcp('edge', {
          jsonrpc: '2.0',
          id: 'runs-' + Date.now(),
          method: 'tools/call',
          params: { name: 'cloud_list_workflow_runs', arguments: { limit: 8 } }
        });
        if (out) out.textContent = formatMcpOutput(data);
      };

      window.runTerraformSolution = async function (apply) {
        const goal = (document.getElementById('tf-solution-goal')?.value || '').trim() || '無料枠 Cloud Run + Cloudflare Workers 構成';
        window.switchHubTab('orchestrate');
        await window.quickHubCall('terraform_deploy_solution', { goal, apply: Boolean(apply) });
      };

      window.loadHubStatus = async function () {
        const box = document.getElementById('termux-bridge-info');
        try {
          const res = await fetch('/hub/api/status', { cache: 'no-store' });
          const data = await res.json();
          if (box) box.textContent = JSON.stringify({
            session: data.session ? { email: data.session.email, tenantAlias: data.session.tenantAlias, provider: data.session.provider, tier: data.session.tier } : null,
            googleLoginRequired: data.googleLoginRequired,
            standaloneCliAvailable: data.standaloneCliAvailable,
            edgeHealth: data.edgeHealth?.data,
          }, null, 2);
        } catch (e) {
          if (box) box.textContent = 'Status 取得エラー: ' + e.message;
        }
      };

      window.loadHubRelease = async function () {
        const box = document.getElementById('hub-release-summary');
        try {
          const res = await fetch('/hub/api/release', { cache: 'no-store' });
          const data = await res.json();
          if (!box) return;
          const rel = data?.release;
          const latestRun = Array.isArray(data?.recentBuilds) ? data.recentBuilds[0] : null;
          const lines = [];
          if (rel) {
            const mb = rel.apkAsset?.size ? (rel.apkAsset.size / (1024 * 1024)).toFixed(1) + ' MB' : '-';
            lines.push('Release: ' + (rel.title || rel.tag));
            lines.push('Published: ' + (rel.publishedAt || '-') + ' | Size: ' + mb);
          } else {
            lines.push('Release: 未公開 (初回ビルド待機中)');
          }
          if (latestRun) {
            lines.push('Latest CI: #' + latestRun.runNumber + ' [' + latestRun.status + '/' + (latestRun.conclusion || 'running') + '] (' + latestRun.headSha + ')');
          }
          lines.push('CLI Update: gh release download antigravity-hub-latest -R 17crown1901mituru/gc2223-workspace -p antigravity-hub-latest.apk');
          box.textContent = lines.join('\n');
        } catch (e) {
          if (box) box.textContent = 'リリース情報取得エラー: ' + e.message;
        }
      };

      window.loadLocalCliState();
      window.loadHubTools();
      window.loadHubStatus();
      window.loadHubRelease();
    })();
  </script>
</body>
</html>`)
})
