import { Hono } from 'hono'
import { setSignedCookie, deleteCookie } from 'hono/cookie'
import {
  Bindings,
  getHubSession,
  initTables,
  isCloudflareMember,
  registerEmailHubAccount,
  setHubSessionCookie,
  verifyAuthorizedRole,
  generateUserBridgeKey,
  verifyUserBridgeKey,
  sanitizeTenantLocalPart,
} from '../../core/context'
import {
  buildAutoLoginMatrix,
  detectAccountProfile,
  MAIL_WORKER_CATALOG,
} from '../../core/identityOrchestrator'
import { callUpstreamMcpRpc } from '../../core/mcpBridge'

export const authRoutes = new Hono<{ Bindings: Bindings }>()

const HUB_OAUTH_SCOPES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/cloud-platform',
  'https://www.googleapis.com/auth/drive.metadata.readonly',
].join(' ')

const TENANT_HUB_STATES = new Set(['hub_app', 'hub_app_basic', 'tenant_mcp', 'hub_web'])

const FLAREWORKER_WORKERS_DEV_ORIGIN = 'https://flareworker.17crown2223.workers.dev'

function hasValidSecret(raw?: string): boolean {
  const v = String(raw || '').trim()
  return Boolean(v && !v.includes('<') && !v.includes('>'))
}

async function fetchJsonChecked(url: string, init?: RequestInit): Promise<{ ok: boolean; status: number; data: any }> {
  const resp = await fetch(url, init)
  const text = await resp.text()
  let data: any = null
  try {
    data = text ? JSON.parse(text) : {}
  } catch {
    data = null
  }
  return { ok: resp.ok, status: resp.status, data }
}

async function relayOAuthCallbackIf525(c: any, bodyText?: string): Promise<Response | null> {
  const reqUrl = new URL(c.req.url)
  if (reqUrl.hostname.endsWith('.workers.dev') || c.req.header('X-OAuth-Relay-Hop') === '1') {
    return null
  }
  const target = `${FLAREWORKER_WORKERS_DEV_ORIGIN}${reqUrl.pathname}${reqUrl.search}`
  const headers = new Headers(c.req.raw.headers)
  headers.delete('host')
  headers.set('X-OAuth-Relay-Hop', '1')
  const relayed = await fetch(target, {
    method: c.req.method,
    headers,
    body: ['GET', 'HEAD'].includes(c.req.method) ? undefined : (bodyText ?? c.req.raw.body),
    redirect: 'manual',
  })
  const outHeaders = new Headers(relayed.headers)
  outHeaders.set('X-OAuth-Relayed', 'workers.dev')
  return new Response(relayed.body, { status: relayed.status, headers: outHeaders })
}

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function decodeJwtPayload(jwt: string): Record<string, any> | null {
  try {
    const parts = String(jwt || '').split('.')
    if (parts.length !== 3) return null
    const pad = parts[1].replace(/-/g, '+').replace(/_/g, '/')
    const json = atob(pad + '==='.slice((pad.length + 3) % 4))
    return JSON.parse(json)
  } catch {
    return null
  }
}

async function upsertTier0Tenant(
  db: D1Database,
  opts: { provider: string; externalEmail: string; seed?: string }
): Promise<{ tenantAlias: string; tier: string; saAccountId: string }> {
  await initTables(db)
  const email = opts.externalEmail.toLowerCase().trim()
  const existing = await db
    .prepare(
      "SELECT gc_alias_email, sa_account_id, status FROM onboarding_requests WHERE LOWER(external_email) = ? AND status IN ('verified', 'provisioned') ORDER BY created_at DESC LIMIT 1"
    )
    .bind(email)
    .first<{ gc_alias_email: string; sa_account_id: string; status: string }>()

  if (existing?.gc_alias_email) {
    return {
      tenantAlias: existing.gc_alias_email,
      tier: existing.status === 'provisioned' ? 'tier2-dedicated-sa' : 'tier0-managed-zero-start',
      saAccountId: existing.sa_account_id || `runner-${existing.gc_alias_email.split('@')[0]}`,
    }
  }

  const local = sanitizeTenantLocalPart(email, opts.seed || '')
  const gcAliasEmail = `${local}@gc2223.com`
  const saAccountId = `runner-${local}`
  const now = new Date().toISOString()
  await db
    .prepare(
      `INSERT INTO onboarding_requests
       (request_id, provider, external_email, gc_alias_email, sa_account_id, otp_hash, status, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, 'oauth-verified', 'verified', ?, ?)`
    )
    .bind(crypto.randomUUID(), opts.provider, email, gcAliasEmail, saAccountId, now, now)
    .run()

  return {
    tenantAlias: gcAliasEmail,
    tier: 'tier0-managed-zero-start',
    saAccountId,
  }
}

async function issueHubExchangeSession(
  c: any,
  opts: {
    email: string
    sub: string
    provider: string
    role: string
    tier: string
    tenantAlias: string
    accessToken?: string
    idToken?: string
    githubAccessToken?: string
    state: string
    isAdmin: boolean
  }
) {
  await initTables(c.env.DB)
  const exchangeCode = `hub_${crypto.randomUUID().replace(/-/g, '')}`
  const bridgeSecret = c.env.MCP_PROXY_TOKEN || c.env.SESSION_SECRET || 'gc2223_secret'
  const bridgeKey = await generateUserBridgeKey(opts.email, bridgeSecret)
  const exchangePayload = JSON.stringify({
    email: opts.email,
    sub: opts.sub,
    provider: opts.provider,
    role: opts.role,
    tier: opts.tier,
    tenantAlias: opts.tenantAlias,
    accessToken: opts.accessToken || '',
    idToken: opts.idToken || '',
    githubAccessToken: opts.githubAccessToken || '',
    bridgeKey,
    mcpUrl: 'https://gc2223.com/mcp',
    expiresAt: Date.now() + 120_000,
  })
  await c.env.DB.prepare(
    'INSERT OR REPLACE INTO agy_configs (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)'
  )
    .bind(`hub_code:${exchangeCode}`, exchangePayload)
    .run()

  if (opts.githubAccessToken) {
    await c.env.DB.prepare(
      'INSERT OR REPLACE INTO oauth_tokens (provider, access_token, refresh_token, expires_at, updated_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)'
    )
      .bind(`github_hub:${opts.email}`, opts.githubAccessToken, '', Date.now() + 1000 * 60 * 60 * 24 * 30)
      .run()
  }

  await setSignedCookie(
    c,
    'gc_hub_session',
    JSON.stringify({
      email: opts.email,
      sub: opts.sub,
      provider: opts.provider,
      role: opts.role,
      tier: opts.tier,
      tenantAlias: opts.tenantAlias,
      isAdmin: opts.isAdmin,
    }),
    c.env.SESSION_SECRET,
    { path: '/', secure: true, httpOnly: true, sameSite: 'Lax', maxAge: 60 * 60 * 24 * 7 }
  )

  if (opts.isAdmin) {
    await setSignedCookie(
      c,
      'gc_admin_session',
      JSON.stringify({ email: opts.email, role: opts.role }),
      c.env.SESSION_SECRET,
      { path: '/', secure: true, httpOnly: true, sameSite: 'Lax', maxAge: 60 * 60 * 24 * 7 }
    )
  } else {
    deleteCookie(c, 'gc_admin_session', { path: '/' })
  }

  if (opts.state === 'hub_web') {
    return c.redirect('/hub')
  }

  const deepLink = `antigravity://auth/callback?code=${encodeURIComponent(exchangeCode)}`
  if (opts.state === 'tenant_mcp') {
    const safeEmail = escapeHtml(opts.email)
    const safeAlias = escapeHtml(opts.tenantAlias)
    const safeProvider = escapeHtml(opts.provider)
    const safeTier = escapeHtml(opts.tier)
    const safeBridge = escapeHtml(bridgeKey)
    return c.html(`<!doctype html>
<html lang="ja">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>AntiGravity Hub MCP テナント起動完了</title>
  <style>
    body{font-family:system-ui,sans-serif;background:#0b1020;color:#eef2ff;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;padding:24px;}
    .card{max-width:520px;width:100%;background:#151d38;border:1px solid #2b3868;border-radius:16px;padding:24px;}
    h2{margin:0 0 8px;font-size:1.2rem;}
    p{color:#cbd5e1;font-size:13px;line-height:1.6;}
    .kv{background:#090e1c;border:1px solid #243055;border-radius:10px;padding:12px;font-family:ui-monospace,monospace;font-size:12px;color:#7dd3fc;word-break:break-all;margin:12px 0;}
    .actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:14px;}
    a.btn,button.btn{display:inline-block;padding:10px 16px;border-radius:10px;background:#4f46e5;color:#fff;text-decoration:none;border:none;font-weight:700;font-size:13px;cursor:pointer;}
    button.btn.sec{background:#0f766e;}
    pre{background:#020617;border-radius:10px;padding:12px;font-size:11px;color:#a5f3fc;overflow:auto;max-height:260px;display:none;}
  </style>
</head>
<body>
  <div class="card">
    <h2>✅ ${safeAlias} MCP テナント起動完了</h2>
    <p>送信元アカウント <strong>${safeEmail}</strong> (${safeProvider}) を基盤に、AntiGravity Hub MCP テナント（${safeTier} / 月額 $0）を発行しました。</p>
    <div class="kv">
      MCP Endpoint: https://gc2223.com/mcp<br/>
      Tenant Alias: ${safeAlias}<br/>
      Bridge Key: ${safeBridge}
    </div>
    <div class="actions">
      <a class="btn" href="/hub">AntiGravity Hub WebUI を開く</a>
      <a class="btn" href="${deepLink}">AntiGravity Hub アプリで開く</a>
      <button class="btn sec" id="btnAutoConnect" onclick="runAutoConnect()">連携先を自動検出 (auto_connect_ecosystem)</button>
    </div>
    <pre id="out"></pre>
  </div>
  <script>
    const TENANT_ALIAS = ${JSON.stringify(opts.tenantAlias).replace(/</g, '\\u003c')};
    const GOOGLE_TOKEN = ${JSON.stringify(opts.accessToken || '').replace(/</g, '\\u003c')};
    const GITHUB_TOKEN = ${JSON.stringify(opts.githubAccessToken || '').replace(/</g, '\\u003c')};
    async function runAutoConnect() {
      const out = document.getElementById('out');
      out.style.display = 'block';
      out.textContent = 'gc2223.com/mcp で連携先を自動検出中...';
      const headers = { 'Content-Type': 'application/json', 'X-Virtual-Alias': TENANT_ALIAS };
      if (GOOGLE_TOKEN) headers['X-Google-Access-Token'] = GOOGLE_TOKEN;
      if (GITHUB_TOKEN) headers['X-Scoped-GitHub-Token'] = GITHUB_TOKEN;
      try {
        const res = await fetch('/mcp', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 'web-autoconnect',
            method: 'tools/call',
            params: { name: 'auto_connect_ecosystem', arguments: {} }
          })
        });
        const data = await res.json();
        out.textContent = data?.result?.content?.[0]?.text || JSON.stringify(data, null, 2);
      } catch (e) {
        out.textContent = 'Error: ' + e.message;
      }
    }
  </script>
</body>
</html>`)
  }

  const safeEmail = escapeHtml(opts.email)
  const safeAlias = escapeHtml(opts.tenantAlias)
  return c.html(`<!doctype html>
<html lang="ja">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>AntiGravity Hub 認証完了</title>
  <meta http-equiv="refresh" content="0;url=${deepLink}" />
  <style>
    body{font-family:system-ui,sans-serif;background:#0b1020;color:#eef2ff;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;padding:24px;}
    .card{max-width:420px;background:#151d38;border:1px solid #2b3868;border-radius:16px;padding:24px;text-align:center;}
    a.btn{display:inline-block;margin-top:16px;padding:12px 20px;border-radius:12px;background:#6366f1;color:#fff;text-decoration:none;font-weight:700;}
    p{color:#cbd5e1;font-size:14px;line-height:1.6;}
  </style>
</head>
<body>
  <div class="card">
    <h2>認証完了</h2>
    <p>${safeEmail} (<code>${safeAlias}</code>) で gc2223.com MCP へログインしました。<br/>自動で AntiGravity Hub アプリに戻ります。</p>
    <a class="btn" href="${deepLink}">AntiGravity Hub を開く</a>
  </div>
  <script>window.location.replace(${JSON.stringify(deepLink)});</script>
</body>
</html>`)
}

// --- 対応 IdP 一覧（Google / GitHub / Apple / Meta + 自動ログイン判定マトリクス + メールワーカー）---
authRoutes.get('/auth/providers', (c) => {
  return c.json({
    ok: true,
    googleLoginRequired: false,
    mcpEndpoint: 'https://gc2223.com/mcp',
    hubWebUrl: 'https://gc2223.com/hub',
    consoleUrl: 'https://gc2223.com/console',
    webuiUrl: 'https://gc2223.com/antigravity',
    onboardingUrl: 'https://gc2223.com/onboarding',
    detectEndpoint: 'https://gc2223.com/api/identity/detect',
    orchestrateEndpoint: 'https://gc2223.com/api/identity/orchestrate',
    mailWorkersEndpoint: 'https://gc2223.com/api/mail-workers',
    tier0ManagedZeroStart: true,
    autoLoginMatrix: buildAutoLoginMatrix(c.env),
    mailWorkers: MAIL_WORKER_CATALOG,
    providers: [
      {
        id: 'email',
        label: '送信元メール登録 (Googleログイン不要)',
        oauthConfigured: true,
        registerUrl: 'https://gc2223.com/hub/api/register-email',
        hubWebLoginUrl: 'https://gc2223.com/hub?register=1',
        hubLoginUrl: 'https://gc2223.com/hub?register=1',
        otpFallbackUrl: 'https://gc2223.com/onboarding?provider=email',
      },
      {
        id: 'google.com',
        label: 'Google',
        oauthConfigured: hasValidSecret(c.env.GOOGLE_CLIENT_ID) && hasValidSecret(c.env.GOOGLE_CLIENT_SECRET),
        loginUrl: 'https://gc2223.com/auth/login?next=tenant_mcp',
        hubWebLoginUrl: 'https://gc2223.com/auth/login?next=hub_web',
        hubLoginUrl: 'https://gc2223.com/auth/login?next=hub_app',
        otpFallbackUrl: 'https://gc2223.com/onboarding?provider=google.com',
      },
      {
        id: 'github.com',
        label: 'GitHub',
        oauthConfigured: hasValidSecret(c.env.GITHUB_CLIENT_ID) && hasValidSecret(c.env.GITHUB_CLIENT_SECRET),
        loginUrl: 'https://gc2223.com/auth/github/login?next=tenant_mcp',
        hubWebLoginUrl: 'https://gc2223.com/auth/github/login?next=hub_web',
        hubLoginUrl: 'https://gc2223.com/auth/github/login?next=hub_app',
        otpFallbackUrl: 'https://gc2223.com/onboarding?provider=github.com',
      },
      {
        id: 'apple.com',
        label: 'Apple',
        oauthConfigured: hasValidSecret(c.env.APPLE_CLIENT_ID) && hasValidSecret(c.env.APPLE_CLIENT_SECRET),
        loginUrl: 'https://gc2223.com/auth/apple/login?next=tenant_mcp',
        hubWebLoginUrl: 'https://gc2223.com/auth/apple/login?next=hub_web',
        hubLoginUrl: 'https://gc2223.com/auth/apple/login?next=hub_app',
        otpFallbackUrl: 'https://gc2223.com/onboarding?provider=apple.com',
      },
      {
        id: 'facebook.com',
        label: 'Meta',
        oauthConfigured: hasValidSecret(c.env.META_APP_ID) && hasValidSecret(c.env.META_APP_SECRET),
        loginUrl: 'https://gc2223.com/auth/meta/login?next=tenant_mcp',
        hubWebLoginUrl: 'https://gc2223.com/auth/meta/login?next=hub_web',
        hubLoginUrl: 'https://gc2223.com/auth/meta/login?next=hub_app',
        otpFallbackUrl: 'https://gc2223.com/onboarding?provider=facebook.com',
      },
    ],
  })
})

// --- メールドメイン自動判定・自動ログイン可否・連携可能ワークフロー API (Googleログイン不要) ---
const handleDetectIdentity = async (c: any) => {
  let rawInput = ''
  let resolveMx = true
  if (c.req.method === 'POST') {
    const body = (await c.req.json().catch(() => ({}))) as any
    rawInput = String(body?.email || body?.domain || '').trim()
    if (body?.resolveMx === false) resolveMx = false
  } else {
    rawInput = String(c.req.query('email') || c.req.query('domain') || '').trim()
    if (c.req.query('mx') === '0' || c.req.query('resolveMx') === 'false') resolveMx = false
  }
  const session = await getHubSession(c)
  const target = rawInput || session?.email || ''
  const profile = await detectAccountProfile(target, c.env, {
    resolveMx,
    tenantHint: session?.tenantAlias || '',
  })
  return c.json({
    ok: true,
    googleLoginRequired: false,
    profile,
    autoLoginMatrix: buildAutoLoginMatrix(c.env),
  })
}
authRoutes.get('/api/identity/detect', handleDetectIdentity)
authRoutes.post('/api/identity/detect', handleDetectIdentity)

// --- ドメイン判定連動 ワークフロー・オーケストレーション実行 API (Googleログイン不要) ---
authRoutes.post('/api/identity/orchestrate', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as any
  let session = await getHubSession(c)
  const rawEmail = String(body?.email || session?.email || '').trim().toLowerCase()
  const desiredAlias = String(body?.desiredAlias || '').trim().toLowerCase()
  const workflowId = String(body?.workflowId || '').trim()
  const registerIfNeeded = body?.register !== false

  const profile = await detectAccountProfile(rawEmail || String(body?.domain || ''), c.env, {
    resolveMx: body?.resolveMx !== false,
    tenantHint: session?.tenantAlias || '',
  })

  let registration: any = null
  if (rawEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail) && (registerIfNeeded || !session)) {
    const reg = await registerEmailHubAccount(c.env.DB, {
      senderEmail: rawEmail,
      desiredAlias,
      provider: profile.provider,
    })
    if (reg.ok) {
      const isAdmin = await isCloudflareMember(reg.senderEmail, c.env.CF_API_TOKEN || '')
      const nextSession = {
        email: reg.senderEmail,
        sub: `email:${reg.tenantAlias}`,
        provider: reg.provider,
        role: isAdmin ? 'Cloudflare Admin' : `Tenant (${profile.providerLabel})`,
        tier: isAdmin ? 'owner-admin' : reg.tier,
        tenantAlias: reg.tenantAlias,
        isAdmin,
      }
      await setHubSessionCookie(c, nextSession)
      session = nextSession
      registration = {
        senderEmail: reg.senderEmail,
        tenantAlias: reg.tenantAlias,
        provider: reg.provider,
        tier: nextSession.tier,
        isNew: reg.isNew,
      }
    }
  }

  const selectedWorkflow =
    profile.workflows.find((w) => w.id === workflowId) ||
    profile.workflows.find((w) => w.readyWithoutGoogle) ||
    profile.workflows[0]

  const mcpTool = selectedWorkflow?.mcpTool || 'detect_account_workflows'
  const mcpArgs = {
    ...(selectedWorkflow?.mcpArgs || {}),
    ...(mcpTool === 'detect_account_workflows' || mcpTool === 'orchestrate_operation' || mcpTool === 'auto_connect_ecosystem'
      ? { emailDomain: profile.domain, provider: profile.provider }
      : {}),
  }

  const mcpResult = await callUpstreamMcpRpc(c, {
    target: 'edge',
    session,
    rpcPayload: {
      jsonrpc: '2.0',
      id: `orch-${Date.now()}`,
      method: 'tools/call',
      params: { name: mcpTool, arguments: mcpArgs },
    },
  })

  // 選択ワークフローのメールワーカーへも連携イベントを記録
  const workerAddr = selectedWorkflow?.mailWorker || 'agy@gc2223.com'
  const targetAddress = workerAddr === '*@gc2223.com' ? (session?.tenantAlias || 'guest@gc2223.com') : workerAddr
  if (c.env.DB) {
    const eventId = crypto.randomUUID()
    const summaryText =
      `[Domain Orchestration] ${profile.providerLabel} (${profile.domain || 'unknown'})\n` +
      `Workflow: ${selectedWorkflow?.title || mcpTool}\n` +
      `Tenant: ${session?.tenantAlias || 'guest@gc2223.com'}\n` +
      `AutoLogin: ${profile.autoLogin.nativeMechanism}\n` +
      `MCP Tool: ${mcpTool}`
    await c.env.DB.prepare(
      `INSERT INTO inbound_emails (id, recipient, sender, subject, body_text, body_html, otp_code, status, received_at)
       VALUES (?, ?, ?, ?, ?, '', '', ?, ?)`
    )
      .bind(
        eventId,
        targetAddress,
        rawEmail || session?.email || 'guest@gc2223.com',
        `[Workflow Orchestration] ${profile.providerLabel} → ${selectedWorkflow?.id || mcpTool}`,
        summaryText,
        targetAddress.toLowerCase() === 'agy@gc2223.com' ? 'pending' : 'received',
        new Date().toISOString()
      )
      .run()
      .catch(() => {})
  }

  return c.json({
    ok: true,
    googleLoginRequired: false,
    profile,
    registration,
    selectedWorkflow,
    mailWorkerDispatched: targetAddress,
    mcpResult,
  })
})

// --- 稼働中の各メールワーカー接続ステータス一覧 API ---
authRoutes.get('/api/mail-workers', async (c) => {
  await initTables(c.env.DB)
  const [inboundCountsRes, legacyCountsRes] = await Promise.all([
    c.env.DB.prepare(
      'SELECT LOWER(TRIM(recipient)) AS address, COUNT(*) AS cnt, MAX(received_at) AS latest_at FROM inbound_emails GROUP BY LOWER(TRIM(recipient))'
    )
      .all()
      .catch(() => ({ results: [] })),
    c.env.DB.prepare(
      'SELECT LOWER(TRIM(recipient)) AS address, COUNT(*) AS cnt, MAX(received_at) AS latest_at FROM emails GROUP BY LOWER(TRIM(recipient))'
    )
      .all()
      .catch(() => ({ results: [] })),
  ])

  const countMap = new Map<string, { count: number; latestAt: string }>()
  for (const row of [...((inboundCountsRes.results || []) as any[]), ...((legacyCountsRes.results || []) as any[])]) {
    const addr = String(row?.address || '').toLowerCase().trim()
    if (!addr) continue
    const prev = countMap.get(addr) || { count: 0, latestAt: '' }
    const latestAt = String(row?.latest_at || '')
    countMap.set(addr, {
      count: prev.count + Number(row?.cnt || 0),
      latestAt: latestAt > prev.latestAt ? latestAt : prev.latestAt,
    })
  }

  const totalInbound = Array.from(countMap.values()).reduce((sum, item) => sum + item.count, 0)
  const workers = MAIL_WORKER_CATALOG.map((w) => {
    const stat = w.address === '*@gc2223.com'
      ? { count: totalInbound, latestAt: '' }
      : countMap.get(w.address.toLowerCase()) || { count: 0, latestAt: '' }
    return {
      ...w,
      status: 'active',
      messageCount: stat.count,
      latestReceivedAt: stat.latestAt || null,
    }
  })

  return c.json({
    ok: true,
    domain: 'gc2223.com',
    websocketEndpoint: 'wss://gc2223.com/ws',
    realtimeMailHubConnected: Boolean(c.env.MAIL_HUB),
    workers,
  })
})

authRoutes.post('/auth/onetap', async (c) => {
  const body = await c.req.parseBody()
  const credential = body['credential'] as string
  if (!credential) return c.text('Missing credential', 400)

  const tokenInfo = await fetch(
    `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`
  ).then(r => r.json() as Promise<any>)

  if (tokenInfo.aud !== c.env.GOOGLE_CLIENT_ID) return c.text('Invalid Client ID', 401)

  const email = (tokenInfo.email || '').toLowerCase()
  const sub = String(tokenInfo.sub || '').trim()
  const hd = (tokenInfo.hd || '').toLowerCase()
  const verified = tokenInfo.email_verified === 'true' || tokenInfo.email_verified === true
  if (!email || !verified) return c.text('403 Verified Google email is required', 403)

  const authRole = await verifyAuthorizedRole(email, hd, verified, c.env)
  const tenant = await upsertTier0Tenant(c.env.DB, {
    provider: 'google.com',
    externalEmail: email,
    seed: sub,
  })

  await setHubSessionCookie(c, {
    email,
    sub,
    provider: 'google.com',
    role: authRole || 'Tenant (Google One Tap)',
    tier: authRole ? 'owner-admin' : tenant.tier,
    tenantAlias: tenant.tenantAlias,
    isAdmin: Boolean(authRole),
  })

  if (authRole) {
    await setSignedCookie(c, 'gc_admin_session', JSON.stringify({ email, role: authRole }), c.env.SESSION_SECRET, {
      path: '/', secure: true, httpOnly: true, sameSite: 'Lax', maxAge: 60 * 60 * 24 * 7
    })
  } else {
    deleteCookie(c, 'gc_admin_session', { path: '/' })
  }

  const requestedNext = String(body['next'] || c.req.query('next') || (authRole ? '/console' : '/hub'))
  return c.redirect(requestedNext.startsWith('/') ? requestedNext : '/hub')
})

authRoutes.get('/auth/login', (c) => {
  const nextUrl = c.req.query('next') || '/console'
  const loginHint = String(c.req.query('login_hint') || '').trim()
  const isHubFlow = TENANT_HUB_STATES.has(nextUrl)
  const scope = nextUrl === 'hub_app' || nextUrl === 'tenant_mcp' || nextUrl === 'hub_web' ? HUB_OAUTH_SCOPES : 'openid email profile'
  const params = new URLSearchParams({
    client_id: c.env.GOOGLE_CLIENT_ID,
    redirect_uri: 'https://gc2223.com/auth/callback',
    response_type: 'code',
    scope,
    prompt: isHubFlow ? 'select_account consent' : 'select_account',
    state: nextUrl
  })
  if (loginHint && loginHint.includes('@')) {
    params.set('login_hint', loginHint)
  }
  if (isHubFlow) {
    params.set('access_type', 'offline')
    params.set('include_granted_scopes', 'true')
  }
  return c.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`)
})

authRoutes.get('/auth/callback', async (c) => {
  const oauthError = c.req.query('error')
  const state = c.req.query('state') || '/inbox'
  if (oauthError) {
    if (state === 'hub_app' || state === 'hub_app_basic') {
      const deepLink = `antigravity://auth/callback?error=${encodeURIComponent(oauthError)}`
      return c.html(`<!doctype html><html lang="ja"><head><meta charset="utf-8" /><meta http-equiv="refresh" content="0;url=${deepLink}" /></head><body><p>Google 認証が中断されました (${escapeHtml(oauthError)})</p><a href="${deepLink}">AntiGravity Hub に戻る</a></body></html>`, 400)
    }
    return c.text(`Google OAuth error: ${oauthError}`, 400)
  }

  const code = c.req.query('code')
  if (!code) return c.text('Missing code', 400)

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code, client_id: c.env.GOOGLE_CLIENT_ID, client_secret: c.env.GOOGLE_CLIENT_SECRET,
      redirect_uri: 'https://gc2223.com/auth/callback', grant_type: 'authorization_code'
    })
  }).then(r => r.json() as Promise<any>)

  if (!tokenRes.access_token) return c.text('Auth failed', 401)

  const userRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: `Bearer ${tokenRes.access_token}` }
  }).then(r => r.json() as Promise<any>)

  const email = (userRes.email || '').toLowerCase()
  const sub = String(userRes.sub || '').trim()
  const emailVerified = !!userRes.email_verified
  const authRole = await verifyAuthorizedRole(email, userRes.hd || '', emailVerified, c.env)

  if (TENANT_HUB_STATES.has(state)) {
    if (!email || !emailVerified) {
      return c.text('403 Verified Google email is required', 403)
    }
    await initTables(c.env.DB)
    const expiresAt = Date.now() + ((Number(tokenRes.expires_in) || 3500) - 60) * 1000
    const providerKey = `google_hub:${email}`
    const existing = await c.env.DB.prepare('SELECT refresh_token FROM oauth_tokens WHERE provider = ?')
      .bind(providerKey)
      .first<{ refresh_token: string }>()
    const refreshToken = tokenRes.refresh_token || existing?.refresh_token || ''
    await c.env.DB.prepare(
      'INSERT OR REPLACE INTO oauth_tokens (provider, access_token, refresh_token, expires_at, updated_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)'
    ).bind(providerKey, tokenRes.access_token, refreshToken, expiresAt).run()

    const tenant = await upsertTier0Tenant(c.env.DB, {
      provider: 'google.com',
      externalEmail: email,
      seed: sub,
    })

    return issueHubExchangeSession(c, {
      email,
      sub,
      provider: 'google.com',
      role: authRole || 'Tenant (Tier 0 Managed Zero-Start)',
      tier: authRole ? 'owner-admin' : tenant.tier,
      tenantAlias: tenant.tenantAlias,
      accessToken: tokenRes.access_token,
      idToken: tokenRes.id_token || '',
      state,
      isAdmin: Boolean(authRole),
    })
  }

  // 管理画面 (/inbox, /repo, /antigravity, /pay-mcp) は従来通り管理者のみ許可
  if (!authRole) return c.text(`403 Forbidden: Cloudflare アカウントの管理メンバーのみアクセス可能です (${email})`, 403)

  if (state === 'pay_mcp') {
    await initTables(c.env.DB)
    const expiresAt = Date.now() + ((tokenRes.expires_in || 3500) - 60) * 1000
    const existing = await c.env.DB.prepare('SELECT refresh_token FROM oauth_tokens WHERE provider = ?').bind('google_pay_mcp').first<{ refresh_token: string }>()
    const refreshToken = tokenRes.refresh_token || existing?.refresh_token || ''
    await c.env.DB.prepare(
      'INSERT OR REPLACE INTO oauth_tokens (provider, access_token, refresh_token, expires_at, updated_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)'
    ).bind('google_pay_mcp', tokenRes.access_token, refreshToken, expiresAt).run()
    return c.text('✅ Google Pay & Wallet MCP Token Saved in D1! You can now connect to https://gc2223.com/pay-mcp from Termux.')
  }

  await setSignedCookie(c, 'gc_admin_session', JSON.stringify({ email, role: authRole }), c.env.SESSION_SECRET, {
    path: '/', secure: true, httpOnly: true, sameSite: 'Lax', maxAge: 60 * 60 * 24 * 7
  })
  const redirectTarget = state.startsWith('/') ? state : '/inbox'
  return c.redirect(redirectTarget)
})

// --- GitHub OAuth (未設定時は /onboarding?provider=github.com OTP へ自動誘導) ---
authRoutes.get('/auth/github/login', (c) => {
  const nextUrl = c.req.query('next') || 'tenant_mcp'
  if (!hasValidSecret(c.env.GITHUB_CLIENT_ID) || !hasValidSecret(c.env.GITHUB_CLIENT_SECRET)) {
    return c.redirect('/onboarding?provider=github.com')
  }
  const params = new URLSearchParams({
    client_id: c.env.GITHUB_CLIENT_ID!.trim(),
    redirect_uri: 'https://gc2223.com/auth/github/callback',
    scope: 'read:user user:email',
    state: TENANT_HUB_STATES.has(nextUrl) ? nextUrl : 'tenant_mcp',
  })
  return c.redirect(`https://github.com/login/oauth/authorize?${params.toString()}`)
})

authRoutes.get('/auth/github/callback', async (c) => {
  const code = c.req.query('code')
  const state = c.req.query('state') || 'tenant_mcp'
  if (!code || !hasValidSecret(c.env.GITHUB_CLIENT_ID) || !hasValidSecret(c.env.GITHUB_CLIENT_SECRET)) {
    return c.redirect('/onboarding?provider=github.com')
  }
  const tokenOut = await fetchJsonChecked('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: c.env.GITHUB_CLIENT_ID!.trim(),
      client_secret: c.env.GITHUB_CLIENT_SECRET!.trim(),
      code,
      redirect_uri: 'https://gc2223.com/auth/github/callback',
    }),
  })
  if (tokenOut.status === 525) {
    const relayed = await relayOAuthCallbackIf525(c)
    if (relayed) return relayed
  }
  const tokenRes = tokenOut.data
  if (!tokenRes?.access_token) return c.text('GitHub OAuth failed', 401)
  const ghHeaders = {
    Authorization: `Bearer ${tokenRes.access_token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'gc2223-auth/3.4',
  }
  const [userOut, emailsOut] = await Promise.all([
    fetchJsonChecked('https://api.github.com/user', { headers: ghHeaders }),
    fetchJsonChecked('https://api.github.com/user/emails', { headers: ghHeaders }),
  ])
  if (userOut.status === 525 || emailsOut.status === 525) {
    const relayed = await relayOAuthCallbackIf525(c)
    if (relayed) return relayed
  }
  const userRes = userOut.data || {}
  const emailsRes = Array.isArray(emailsOut.data) ? emailsOut.data : []
  const primaryVerified = emailsRes.find((e: any) => e?.primary && e?.verified) || emailsRes.find((e: any) => e?.verified) || null
  const loginName = String(userRes?.login || '').trim()
  const email = String(primaryVerified?.email || userRes?.email || (loginName ? `${loginName}@users.noreply.github.com` : '')).toLowerCase()
  if (!email) return c.text('Unable to resolve verified GitHub identity', 403)

  const tenant = await upsertTier0Tenant(c.env.DB, {
    provider: 'github.com',
    externalEmail: email,
    seed: loginName || String(userRes?.id || ''),
  })
  return issueHubExchangeSession(c, {
    email,
    sub: `github:${userRes?.id || loginName}`,
    provider: 'github.com',
    role: 'Tenant (Tier 0 Managed Zero-Start / GitHub)',
    tier: tenant.tier,
    tenantAlias: tenant.tenantAlias,
    githubAccessToken: tokenRes.access_token,
    state: TENANT_HUB_STATES.has(state) ? state : 'tenant_mcp',
    isAdmin: false,
  })
})

// --- Meta (Facebook) OAuth (未設定時は /onboarding?provider=facebook.com OTP へ自動誘導) ---
authRoutes.get('/auth/meta/login', (c) => {
  const nextUrl = c.req.query('next') || 'tenant_mcp'
  if (!hasValidSecret(c.env.META_APP_ID) || !hasValidSecret(c.env.META_APP_SECRET)) {
    return c.redirect('/onboarding?provider=facebook.com')
  }
  const params = new URLSearchParams({
    client_id: c.env.META_APP_ID!.trim(),
    redirect_uri: 'https://gc2223.com/auth/meta/callback',
    scope: 'email,public_profile',
    response_type: 'code',
    state: TENANT_HUB_STATES.has(nextUrl) ? nextUrl : 'tenant_mcp',
  })
  return c.redirect(`https://www.facebook.com/v21.0/dialog/oauth?${params.toString()}`)
})

authRoutes.get('/auth/meta/callback', async (c) => {
  const code = c.req.query('code')
  const state = c.req.query('state') || 'tenant_mcp'
  if (!code || !hasValidSecret(c.env.META_APP_ID) || !hasValidSecret(c.env.META_APP_SECRET)) {
    return c.redirect('/onboarding?provider=facebook.com')
  }
  const tokenParams = new URLSearchParams({
    client_id: c.env.META_APP_ID!.trim(),
    client_secret: c.env.META_APP_SECRET!.trim(),
    redirect_uri: 'https://gc2223.com/auth/meta/callback',
    code,
  })
  const tokenOut = await fetchJsonChecked(`https://graph.facebook.com/v21.0/oauth/access_token?${tokenParams.toString()}`)
  if (tokenOut.status === 525) {
    const relayed = await relayOAuthCallbackIf525(c)
    if (relayed) return relayed
  }
  const tokenRes = tokenOut.data
  if (!tokenRes?.access_token) return c.text('Meta OAuth failed', 401)

  const meOut = await fetchJsonChecked(
    `https://graph.facebook.com/me?fields=id,name,email&access_token=${encodeURIComponent(tokenRes.access_token)}`
  )
  if (meOut.status === 525) {
    const relayed = await relayOAuthCallbackIf525(c)
    if (relayed) return relayed
  }
  const meRes = meOut.data || {}
  const email = String(meRes?.email || '').toLowerCase().trim()
  if (!email) return c.redirect('/onboarding?provider=facebook.com')

  const tenant = await upsertTier0Tenant(c.env.DB, {
    provider: 'facebook.com',
    externalEmail: email,
    seed: String(meRes?.id || ''),
  })
  return issueHubExchangeSession(c, {
    email,
    sub: `meta:${meRes?.id || ''}`,
    provider: 'facebook.com',
    role: 'Tenant (Tier 0 Managed Zero-Start / Meta)',
    tier: tenant.tier,
    tenantAlias: tenant.tenantAlias,
    state: TENANT_HUB_STATES.has(state) ? state : 'tenant_mcp',
    isAdmin: false,
  })
})

// --- Sign in with Apple OIDC (未設定時は /onboarding?provider=apple.com OTP へ自動誘導) ---
authRoutes.get('/auth/apple/login', (c) => {
  const nextUrl = c.req.query('next') || 'tenant_mcp'
  if (!hasValidSecret(c.env.APPLE_CLIENT_ID) || !hasValidSecret(c.env.APPLE_CLIENT_SECRET)) {
    return c.redirect('/onboarding?provider=apple.com')
  }
  const params = new URLSearchParams({
    client_id: c.env.APPLE_CLIENT_ID!.trim(),
    redirect_uri: 'https://gc2223.com/auth/apple/callback',
    response_type: 'code',
    response_mode: 'form_post',
    scope: 'name email',
    state: TENANT_HUB_STATES.has(nextUrl) ? nextUrl : 'tenant_mcp',
  })
  return c.redirect(`https://appleid.apple.com/auth/authorize?${params.toString()}`)
})

authRoutes.post('/auth/apple/callback', async (c) => {
  const body = await c.req.parseBody()
  const code = String(body['code'] || '').trim()
  const state = String(body['state'] || 'tenant_mcp').trim()
  if (!code || !hasValidSecret(c.env.APPLE_CLIENT_ID) || !hasValidSecret(c.env.APPLE_CLIENT_SECRET)) {
    return c.redirect('/onboarding?provider=apple.com')
  }
  const tokenOut = await fetchJsonChecked('https://appleid.apple.com/auth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: c.env.APPLE_CLIENT_ID!.trim(),
      client_secret: c.env.APPLE_CLIENT_SECRET!.trim(),
      code,
      grant_type: 'authorization_code',
      redirect_uri: 'https://gc2223.com/auth/apple/callback',
    }),
  })
  if (tokenOut.status === 525) {
    const relayed = await relayOAuthCallbackIf525(c, new URLSearchParams({ code, state }).toString())
    if (relayed) return relayed
  }
  const tokenRes = tokenOut.data

  const claims = decodeJwtPayload(tokenRes?.id_token || '')
  const email = String(claims?.email || '').toLowerCase().trim()
  const sub = String(claims?.sub || '').trim()
  if (!email || !sub) return c.text('Apple OAuth failed', 401)

  const tenant = await upsertTier0Tenant(c.env.DB, {
    provider: 'apple.com',
    externalEmail: email,
    seed: sub,
  })
  return issueHubExchangeSession(c, {
    email,
    sub: `apple:${sub}`,
    provider: 'apple.com',
    role: 'Tenant (Tier 0 Managed Zero-Start / Apple)',
    tier: tenant.tier,
    tenantAlias: tenant.tenantAlias,
    idToken: tokenRes?.id_token || '',
    state: TENANT_HUB_STATES.has(state) ? state : 'tenant_mcp',
    isAdmin: false,
  })
})

authRoutes.post('/auth/hub-exchange', async (c) => {
  await initTables(c.env.DB)
  let body: any = {}
  try {
    body = await c.req.json()
  } catch {
    return c.json({ ok: false, error: 'Invalid JSON body' }, 400)
  }
  const code = String(body?.code || '').trim()
  if (!code || !code.startsWith('hub_')) {
    return c.json({ ok: false, error: 'Missing or invalid exchange code' }, 400)
  }
  const key = `hub_code:${code}`
  const row = await c.env.DB.prepare('SELECT value FROM agy_configs WHERE key = ?')
    .bind(key)
    .first<{ value: string }>()
  await c.env.DB.prepare('DELETE FROM agy_configs WHERE key = ?').bind(key).run()
  if (!row?.value) {
    return c.json({ ok: false, error: 'Exchange code not found or already consumed' }, 401)
  }
  let payload: any
  try {
    payload = JSON.parse(row.value)
  } catch {
    return c.json({ ok: false, error: 'Corrupted exchange payload' }, 500)
  }
  if (Date.now() > Number(payload.expiresAt || 0)) {
    return c.json({ ok: false, error: 'Exchange code expired; please sign in again' }, 401)
  }
  return c.json({
    ok: true,
    email: payload.email,
    sub: payload.sub,
    provider: payload.provider || 'google.com',
    role: payload.role,
    tier: payload.tier || 'tier0-managed-zero-start',
    tenantAlias: payload.tenantAlias || '',
    accessToken: payload.accessToken || '',
    idToken: payload.idToken || '',
    githubAccessToken: payload.githubAccessToken || '',
    bridgeKey: payload.bridgeKey || '',
    mcpUrl: payload.mcpUrl || 'https://gc2223.com/mcp',
  })
})

authRoutes.post('/auth/hub-refresh', async (c) => {
  await initTables(c.env.DB)
  const rawAuth = (c.req.header('Authorization') || '').replace(/^Bearer\s+/i, '').trim()
  const bridgeSecret = c.env.MCP_PROXY_TOKEN || c.env.SESSION_SECRET || 'gc2223_secret'
  const email = await verifyUserBridgeKey(rawAuth, bridgeSecret)
  if (!email) {
    return c.json({ ok: false, error: 'Invalid or missing bridgeKey' }, 401)
  }
  const providerKey = `google_hub:${email}`
  const row = await c.env.DB.prepare(
    'SELECT access_token, refresh_token, expires_at FROM oauth_tokens WHERE provider = ?'
  ).bind(providerKey).first<{ access_token: string; refresh_token: string; expires_at: number }>()
  if (!row) {
    return c.json({ ok: false, error: 'No stored Google Hub session; please sign in again' }, 404)
  }
  if (row.access_token && Date.now() < Number(row.expires_at || 0)) {
    return c.json({ ok: true, email, accessToken: row.access_token, mcpUrl: 'https://gc2223.com/mcp' })
  }
  if (!row.refresh_token) {
    return c.json({ ok: false, error: 'Refresh token unavailable; please sign in again' }, 401)
  }
  const refreshed = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: c.env.GOOGLE_CLIENT_ID,
      client_secret: c.env.GOOGLE_CLIENT_SECRET,
      refresh_token: row.refresh_token,
      grant_type: 'refresh_token',
    })
  }).then(r => r.json() as Promise<any>)
  if (!refreshed.access_token) {
    return c.json({ ok: false, error: 'Failed to refresh Google OAuth token' }, 401)
  }
  const nextExpires = Date.now() + ((Number(refreshed.expires_in) || 3500) - 60) * 1000
  await c.env.DB.prepare(
    'INSERT OR REPLACE INTO oauth_tokens (provider, access_token, refresh_token, expires_at, updated_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)'
  ).bind(providerKey, refreshed.access_token, row.refresh_token, nextExpires).run()
  return c.json({
    ok: true,
    email,
    accessToken: refreshed.access_token,
    idToken: refreshed.id_token || '',
    mcpUrl: 'https://gc2223.com/mcp',
  })
})

authRoutes.get('/auth/logout', (c) => {
  deleteCookie(c, 'gc_admin_session', { path: '/' })
  deleteCookie(c, 'gc_hub_session', { path: '/' })
  const next = c.req.query('next') || '/'
  return c.redirect(next.startsWith('/') ? next : '/')
})
