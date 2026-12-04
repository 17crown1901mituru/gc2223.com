import { Hono } from "hono"
import { html, raw } from "hono/html"
import {
  Bindings,
  generateUserBridgeKey,
  getAuthenticatedSession,
  getHubSession,
  initTables,
  isCloudflareMember,
  registerEmailHubAccount,
  setHubSessionCookie,
} from "../../core/context"
import {
  buildAutoLoginMatrix,
  detectAccountProfile,
  MAIL_WORKER_CATALOG,
} from "../../core/identityOrchestrator"
import { callUpstreamMcpRpc } from "../../core/mcpBridge"

export const portalRoutes = new Hono<{ Bindings: Bindings }>()
const app = portalRoutes

const ALLOWED_EXTRA_MAIL_WORKERS = new Set([
  "info@gc2223.com",
  "agy@gc2223.com",
  "hub@gc2223.com",
  "ollama@gc2223.com",
  "scp-mcp@gc2223.com",
])

async function recordMailWorkerMessage(
  c: any,
  opts: {
    recipient: string
    sender: string
    subject: string
    bodyText: string
    status?: string
    syncLegacyEmails?: boolean
  }
) {
  const emailId = crypto.randomUUID()
  const now = new Date().toISOString()
  const status = opts.status || (opts.recipient.toLowerCase() === "agy@gc2223.com" ? "pending" : "received")

  await c.env.DB.prepare(
    `INSERT INTO inbound_emails (id, recipient, sender, subject, body_text, body_html, otp_code, status, received_at)
     VALUES (?, ?, ?, ?, ?, '', '', ?, ?)`
  )
    .bind(emailId, opts.recipient, opts.sender, opts.subject, opts.bodyText, status, now)
    .run()
    .catch(() => {})

  if (opts.syncLegacyEmails) {
    await c.env.DB.prepare(
      "INSERT INTO emails (sender, recipient, subject, body) VALUES (?, ?, ?, ?)"
    )
      .bind(opts.sender, opts.recipient, opts.subject, opts.bodyText)
      .run()
      .catch(() => {})
  }

  if (c.env.MAIL_HUB) {
    const broadcastPromise = c.env.MAIL_HUB.get(c.env.MAIL_HUB.idFromName("global"))
      .fetch("https://hub/broadcast", {
        method: "POST",
        body: JSON.stringify({
          type: "new_mail",
          id: emailId,
          recipient: opts.recipient,
          sender: opts.sender,
          subject: opts.subject,
          otp_code: "",
        }),
      })
      .catch(() => {})
    if (c.executionCtx?.waitUntil) {
      c.executionCtx.waitUntil(broadcastPromise)
    } else {
      await broadcastPromise
    }
  }
  return emailId
}

// --- お問い合わせ・資料請求 + アカウント同時登録 + 各メールワーカー接続 + オーケストレーション連携 API ---
app.post('/api/contact', async (c) => {
  try {
    const data = (await c.req.json()) as Record<string, any>
    const company = String(data.company || '未記入').trim()
    const name = String(data.name || '名称未設定').trim()
    const email = String(data.email || '').trim().toLowerCase()
    const phone = String(data.phone || '').trim()
    const postal = String(data.postal || '未記入').trim()
    const address = String(data.address || '').trim()
    const category = String(data.category || '資料請求・お問い合わせ').trim()
    const message = String(data.message || 'なし').trim()
    const desiredAlias = String(data.desiredAlias || '').trim().toLowerCase()
    const shouldRegisterAccount =
      data.registerAccount !== false &&
      data.registerAccount !== 'false' &&
      data.registerAccount !== '0'
    const shouldOrchestrate = data.autoOrchestrate !== false && data.autoOrchestrate !== 'false'

    const rawWorkers = Array.isArray(data.mailWorkers)
      ? data.mailWorkers
      : typeof data.mailWorkers === 'string'
      ? data.mailWorkers.split(',')
      : ['info@gc2223.com', 'agy@gc2223.com', 'hub@gc2223.com', 'tenant']

    const selectedWorkers = new Set<string>(['info@gc2223.com'])
    let includeTenantMailbox = false
    for (const item of rawWorkers) {
      const cleaned = String(item || '').trim().toLowerCase()
      if (cleaned === 'tenant' || cleaned === '*@gc2223.com') {
        includeTenantMailbox = true
      } else if (ALLOWED_EXTRA_MAIL_WORKERS.has(cleaned)) {
        selectedWorkers.add(cleaned)
      }
    }

    await initTables(c.env.DB)

    // 1. メールドメイン＆MX自動判定（Googleログイン不要）
    const domainProfile = email
      ? await detectAccountProfile(email, c.env, { resolveMx: data.resolveMx !== false })
      : null

    // 2. アカウント同時登録（希望時 & 有効メールアドレス時）
    let accountResult: any = null
    let activeSession = await getHubSession(c)
    if (shouldRegisterAccount && email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      const reg = await registerEmailHubAccount(c.env.DB, {
        senderEmail: email,
        desiredAlias,
        provider: domainProfile?.provider || 'email',
      })
      if (reg.ok) {
        const isAdmin = await isCloudflareMember(reg.senderEmail, c.env.CF_API_TOKEN || '')
        const sub = `email:${reg.tenantAlias}`
        const secret = c.env.MCP_PROXY_TOKEN || c.env.SESSION_SECRET || 'gc2223_secret'
        const bridgeKey = await generateUserBridgeKey(reg.tenantAlias, secret)
        const exchangeCode = `hub_${crypto.randomUUID().replace(/-/g, '')}`
        const deepLink = `antigravity://auth/callback?code=${encodeURIComponent(exchangeCode)}`

        await c.env.DB.prepare(
          'INSERT OR REPLACE INTO agy_configs (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)'
        )
          .bind(
            `hub_code:${exchangeCode}`,
            JSON.stringify({
              email: reg.senderEmail,
              sub,
              provider: reg.provider,
              role: isAdmin ? 'Cloudflare Admin' : `Tenant (${domainProfile?.providerLabel || 'Email Direct'})`,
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
          .catch(() => {})

        activeSession = {
          email: reg.senderEmail,
          sub,
          provider: reg.provider,
          role: isAdmin ? 'Cloudflare Admin' : `Tenant (${domainProfile?.providerLabel || 'Email Direct'})`,
          tier: isAdmin ? 'owner-admin' : reg.tier,
          tenantAlias: reg.tenantAlias,
          isAdmin,
        }
        await setHubSessionCookie(c, activeSession)

        accountResult = {
          registered: true,
          isNew: reg.isNew,
          senderEmail: reg.senderEmail,
          tenantAlias: reg.tenantAlias,
          provider: reg.provider,
          tier: activeSession.tier,
          googleLoginRequired: false,
          bridgeKey,
          exchangeCode,
          deepLink,
        }
      } else {
        accountResult = { registered: false, error: reg.error }
      }
    }

    const subject = `【満電気工事 オンライン窓口】${category}（${name}様）`
    const bodyLines = [
      `宛先: info@gc2223.com`,
      `■ 法人名・屋号: ${company}`,
      `■ ご担当者名: ${name}`,
      `■ メールアドレス: ${email}`,
      `■ 電話番号: ${phone}`,
      `■ 郵便番号: ${postal}`,
      `■ ご住所・施工予定エリア: ${address}`,
      `■ ご希望の項目: ${category}`,
      `■ ご要望・ご質問内容:`,
      message,
    ]
    if (domainProfile) {
      bodyLines.push(
        ``,
        `--- ドメイン自動判定 & オーケストレーション情報 ---`,
        `■ 検出プロバイダ: ${domainProfile.providerLabel} (${domainProfile.provider} / ${domainProfile.detectedVia})`,
        `■ 自動ログイン方式: ${domainProfile.autoLogin.nativeMechanism}`,
        `■ 連携可能ワークフロー: ${domainProfile.workflows.map((w) => w.id).join(', ')}`
      )
    }
    if (accountResult?.registered) {
      bodyLines.push(`■ 同時発行 @gc2223.com アカウント: ${accountResult.tenantAlias}`)
    }
    const bodyText = bodyLines.join('\n')

    // 3. 各メールワーカーへ統一接続・配信 (emails + inbound_emails + MAIL_HUB WebSocket)
    const connectedMailWorkers: Array<{ address: string; worker: string; status: string; messageId: string }> = []

    const infoId = await recordMailWorkerMessage(c, {
      recipient: 'info@gc2223.com',
      sender: `${name} <${email}>`,
      subject,
      bodyText,
      status: 'received',
      syncLegacyEmails: true,
    })
    connectedMailWorkers.push({ address: 'info@gc2223.com', worker: 'flareworker', status: 'delivered', messageId: infoId })

    for (const workerAddr of selectedWorkers) {
      if (workerAddr === 'info@gc2223.com') continue
      const isNode = workerAddr === 'ollama@gc2223.com' || workerAddr === 'scp-mcp@gc2223.com'
      const msgId = await recordMailWorkerMessage(c, {
        recipient: workerAddr,
        sender: email || `${name} <info@gc2223.com>`,
        subject: `[${workerAddr.split('@')[0].toUpperCase()}連携] ${subject}`,
        bodyText,
        status: workerAddr === 'agy@gc2223.com' ? 'pending' : 'received',
        syncLegacyEmails: isNode,
      })
      connectedMailWorkers.push({
        address: workerAddr,
        worker: 'flareworker',
        status: workerAddr === 'agy@gc2223.com' ? 'queued-pending' : 'delivered',
        messageId: msgId,
      })
    }

    if (includeTenantMailbox && accountResult?.tenantAlias) {
      const tenantNotice = [
        `${name} 様、資料請求・お問い合わせおよびアカウント登録を受け付けました（Googleログイン不要）。`,
        ``,
        `専用アカウント: ${accountResult.tenantAlias}`,
        `検出プロバイダ: ${domainProfile?.providerLabel || '汎用メール'}`,
        `AntiGravity Hub WebUI: https://gc2223.com/hub`,
        `Edge MCP Endpoint: https://gc2223.com/mcp`,
        `連携可能ワークフロー:`,
        ...(domainProfile?.workflows || []).map((w) => `  - ${w.title} (${w.mcpTool})`),
      ].join('\n')
      const tenantMsgId = await recordMailWorkerMessage(c, {
        recipient: accountResult.tenantAlias,
        sender: 'info@gc2223.com',
        subject: `[GC2223] 資料請求受付＆アカウント連携完了 (${accountResult.tenantAlias})`,
        bodyText: tenantNotice,
        status: 'received',
        syncLegacyEmails: false,
      })
      connectedMailWorkers.push({
        address: accountResult.tenantAlias,
        worker: 'flareworker (tenant-catchall)',
        status: 'delivered',
        messageId: tenantMsgId,
      })
    }

    // 4. Edge MCP オーケストレーション連携
    let orchestration: any = null
    if (shouldOrchestrate && domainProfile) {
      const primaryWf =
        domainProfile.workflows.find((w) => w.readyWithoutGoogle) || domainProfile.workflows[0]
      const mcpRes = await callUpstreamMcpRpc(c, {
        target: 'edge',
        session: activeSession,
        rpcPayload: {
          jsonrpc: '2.0',
          id: `contact-orch-${Date.now()}`,
          method: 'tools/call',
          params: {
            name: 'detect_account_workflows',
            arguments: {
              emailDomain: domainProfile.domain,
              provider: domainProfile.provider,
            },
          },
        },
      })
      orchestration = {
        ok: mcpRes.ok,
        endpoint: mcpRes.endpoint,
        recommendedWorkflow: primaryWf?.id || null,
        mcpResponse: mcpRes.data?.result?.content?.[0]?.text || mcpRes.data,
      }
    }

    // 5. 外部メール送信 (Resend 優先 / 非ブロッキング)
    if (c.env.RESEND_API_KEY) {
      const resendTask = fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${c.env.RESEND_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: '満電気工事 オンライン窓口 <info@gc2223.com>',
          to: ['info@gc2223.com'],
          reply_to: email || undefined,
          subject,
          text: bodyText,
        }),
      }).catch(() => {})
      if (c.executionCtx?.waitUntil) {
        c.executionCtx.waitUntil(resendTask)
      } else {
        await resendTask
      }
    }

    return c.json({
      ok: true,
      recipient: 'info@gc2223.com',
      googleLoginRequired: false,
      domainProfile,
      account: accountResult,
      connectedMailWorkers,
      orchestration,
      hubUrl: 'https://gc2223.com/hub',
      mcpUrl: 'https://gc2223.com/mcp',
    })
  } catch (err: any) {
    return c.json({ ok: false, error: String(err?.message || err) }, 400)
  }
})

// --- Google Search Console / クローラー用 robots.txt & sitemap.xml ---
app.get('/robots.txt', (c) => {
  return c.text("User-agent: *\nAllow: /\nDisallow: /inbox\nDisallow: /auth/\nSitemap: https://gc2223.com/sitemap.xml\n")
})

app.get('/sitemap.xml', (c) => {
  const today = new Date().toISOString().split('T')[0]
  c.header('Content-Type', 'application/xml; charset=utf-8')
  return c.body(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>https://gc2223.com/</loc>
    <lastmod>${today}</lastmod>
    <changefreq>daily</changefreq>
    <priority>1.0</priority>
  </url>
</urlset>`)
})

// --- ルートページ: 満電気工事 総合案内・マルチドメインアカウント登録・メールワーカー接続・資料請求窓口 ---
app.get('/', async (c) => {
  const [adminSession, hubSession] = await Promise.all([
    getAuthenticatedSession(c),
    getHubSession(c),
  ])
  const autoLoginMatrix = buildAutoLoginMatrix(c.env)
  const googleConfigured = Boolean(c.env.GOOGLE_CLIENT_ID && c.env.GOOGLE_CLIENT_SECRET)

  return c.html(html`<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>満電気工事 | 石川県金沢市・富山の電気設備・通信工事・オンライン窓口 (gc2223.com)</title>
  <link rel="canonical" href="https://gc2223.com/">
  <meta property="og:title" content="満電気工事 | 電気・通信設備工事 オンライン窓口">
  <meta property="og:site_name" content="満電気工事">
  <meta property="og:url" content="https://gc2223.com/">
  <meta property="og:locale" content="ja_JP">
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@type": ["LocalBusiness", "Electrician"],
    "@id": "https://gc2223.com/#organization",
    "name": "満電気工事",
    "url": "https://gc2223.com/",
    "email": "info@gc2223.com",
    "description": "石川県金沢市・富山エリアを中心に、一般電気設備工事・高所点検作業・通信ネットワークおよび店舗向けキャッシュレス設備の導入支援を行う満電気工事の公式オンライン窓口。",
    "areaServed": [
      { "@type": "City", "name": "金沢市" },
      { "@type": "AdministrativeArea", "name": "石川県" },
      { "@type": "AdministrativeArea", "name": "富山県" }
    ],
    "paymentAccepted": "Cash, Credit Card, Google Pay, PayPay",
    "currenciesAccepted": "JPY",
    "hasMap": "https://maps.google.com/maps?cid=7764195054196708507",
    "sameAs": [
      "https://maps.google.com/maps?cid=7764195054196708507"
    ]
  }
  </script>
  <meta name="description" content="満電気工事の公式ポータルサイト。Googleログイン不要でiCloud・Google・GitHub・Meta等のメールドメインに応じた自動連携とアカウント登録、各メールワーカー接続に対応した資料請求・見積もり窓口です。">
  ${!hubSession && googleConfigured ? html`<script src="https://accounts.google.com/gsi/client" async defer></script>` : ''}
  <style>
    :root {
      --primary: #0f172a;
      --accent: #2563eb;
      --accent-hover: #1d4ed8;
      --emerald: #059669;
      --bg: #f8fafc;
      --card-bg: #ffffff;
      --text: #1e293b;
      --text-muted: #64748b;
      --border: #e2e8f0;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Hiragino Kaku Gothic ProN", "Noto Sans JP", sans-serif;
      background-color: var(--bg);
      color: var(--text);
      line-height: 1.6;
    }
    header {
      background-color: var(--card-bg);
      border-bottom: 1px solid var(--border);
      position: sticky;
      top: 0;
      z-index: 100;
    }
    .header-inner {
      max-width: 1120px;
      margin: 0 auto;
      padding: 0.9rem 1.25rem;
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 0.75rem;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 0.75rem;
      text-decoration: none;
      color: var(--primary);
    }
    .brand-icon {
      width: 36px;
      height: 36px;
      background-color: var(--accent);
      color: #fff;
      border-radius: 8px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-weight: 700;
      font-size: 1.1rem;
    }
    .brand-title { font-size: 1.2rem; font-weight: 700; letter-spacing: 0.02em; }
    .brand-sub { font-size: 0.74rem; color: var(--text-muted); display: block; font-weight: 400; }
    .nav-btn {
      display: inline-flex;
      align-items: center;
      gap: 0.45rem;
      background-color: #ffffff;
      color: #1e293b;
      border: 1px solid #cbd5e1;
      border-radius: 7px;
      padding: 0.48rem 0.9rem;
      font-size: 0.83rem;
      font-weight: 600;
      cursor: pointer;
      transition: background-color 0.15s, border-color 0.15s;
      text-decoration: none;
    }
    .nav-btn:hover { background-color: #f1f5f9; border-color: #94a3b8; }
    .nav-btn.primary { background-color: var(--accent); color: #fff; border-color: var(--accent); }
    .nav-btn.primary:hover { background-color: var(--accent-hover); }
    .nav-btn.emerald { background-color: #ecfdf5; color: #065f46; border-color: #a7f3d0; }
    main { max-width: 1120px; margin: 0 auto; padding: 2rem 1.25rem 4rem; }
    .overview-section {
      background: linear-gradient(135deg, #0f172a 0%, #1e3a8a 100%);
      color: #ffffff;
      border-radius: 14px;
      padding: 2.2rem 1.85rem;
      margin-bottom: 2rem;
      box-shadow: 0 10px 25px rgba(15, 23, 42, 0.08);
    }
    .overview-badge {
      display: inline-block;
      background: rgba(16, 185, 129, 0.22);
      border: 1px solid rgba(52, 211, 153, 0.45);
      color: #a7f3d0;
      padding: 0.22rem 0.75rem;
      border-radius: 999px;
      font-size: 0.74rem;
      font-weight: 700;
      margin-bottom: 0.85rem;
      letter-spacing: 0.04em;
    }
    .overview-section h1 { font-size: 1.65rem; margin-bottom: 0.65rem; font-weight: 800; }
    .overview-section p { color: #cbd5e1; font-size: 0.92rem; max-width: 820px; margin-bottom: 1.5rem; }
    .service-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 0.9rem; }
    .service-card {
      background: rgba(255, 255, 255, 0.08);
      border: 1px solid rgba(255, 255, 255, 0.14);
      border-radius: 10px;
      padding: 1.1rem;
    }
    .service-card h3 { font-size: 0.96rem; margin-bottom: 0.35rem; color: #ffffff; }
    .service-card p { font-size: 0.82rem; color: #cbd5e1; margin-bottom: 0; }
    .portal-grid { display: grid; grid-template-columns: 1.05fr 1.45fr; gap: 1.75rem; align-items: start; }
    @media (max-width: 900px) { .portal-grid { grid-template-columns: 1fr; } }
    .card {
      background-color: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 1.65rem;
      box-shadow: 0 2px 8px rgba(15, 23, 42, 0.03);
    }
    .card h2 {
      font-size: 1.15rem;
      color: var(--primary);
      margin-bottom: 0.45rem;
      padding-bottom: 0.65rem;
      border-bottom: 1px solid var(--border);
    }
    .card-desc { font-size: 0.85rem; color: var(--text-muted); margin: 0.65rem 0 1.2rem; }
    .pill {
      display: inline-block;
      font-size: 0.7rem;
      font-weight: 700;
      padding: 0.16rem 0.55rem;
      border-radius: 999px;
      border: 1px solid #cbd5e1;
      background: #f1f5f9;
      color: #334155;
    }
    .pill.green { background: #ecfdf5; border-color: #a7f3d0; color: #065f46; }
    .pill.blue { background: #eff6ff; border-color: #bfdbfe; color: #1d4ed8; }
    .pill.amber { background: #fffbeb; border-color: #fde68a; color: #92400e; }
    .form-group { margin-bottom: 1rem; }
    .form-row { display: grid; grid-template-columns: 1fr 1fr; gap: 0.9rem; }
    @media (max-width: 560px) { .form-row { grid-template-columns: 1fr; } }
    label { display: block; font-size: 0.83rem; font-weight: 600; margin-bottom: 0.3rem; color: var(--primary); }
    .req { background-color: #ef4444; color: #fff; font-size: 0.66rem; padding: 0.08rem 0.38rem; border-radius: 4px; margin-left: 0.35rem; }
    .opt { background-color: #94a3b8; color: #fff; font-size: 0.66rem; padding: 0.08rem 0.38rem; border-radius: 4px; margin-left: 0.35rem; }
    input[type="text"], input[type="email"], input[type="tel"], select, textarea {
      width: 100%;
      padding: 0.6rem 0.8rem;
      border: 1px solid #cbd5e1;
      border-radius: 7px;
      font-size: 0.88rem;
      font-family: inherit;
      background-color: #fff;
    }
    input:focus, select:focus, textarea:focus {
      outline: none;
      border-color: var(--accent);
      box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.12);
    }
    textarea { min-height: 90px; resize: vertical; }
    .btn-block {
      width: 100%;
      background-color: var(--accent);
      color: #ffffff;
      border: none;
      border-radius: 7px;
      padding: 0.78rem 1.2rem;
      font-size: 0.92rem;
      font-weight: 700;
      cursor: pointer;
    }
    .btn-block:hover { background-color: var(--accent-hover); }
    .btn-block.emerald { background-color: var(--emerald); }
    .btn-block.emerald:hover { background-color: #047857; }
    .btn-block.secondary { background-color: #f1f5f9; color: #0f172a; border: 1px solid #cbd5e1; }
    .btn-block.secondary:hover { background-color: #e2e8f0; }
    .detect-box {
      margin: 0.85rem 0 1rem;
      padding: 0.9rem;
      border-radius: 9px;
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      font-size: 0.8rem;
    }
    .workflow-item {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 0.5rem;
      padding: 0.5rem 0.65rem;
      border: 1px solid #e2e8f0;
      border-radius: 7px;
      background: #ffffff;
      margin-top: 0.45rem;
    }
    .workflow-run-btn {
      flex-shrink: 0;
      padding: 0.3rem 0.6rem;
      font-size: 0.74rem;
      font-weight: 700;
      border-radius: 6px;
      border: none;
      background: #0f172a;
      color: #fff;
      cursor: pointer;
    }
    .workflow-run-btn:hover { background: #1e3a8a; }
    .oauth-grid {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 0.5rem;
      margin-top: 0.75rem;
    }
    .oauth-link {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 0.48rem 0.65rem;
      border: 1px solid #cbd5e1;
      border-radius: 7px;
      background: #fff;
      color: #1e293b;
      text-decoration: none;
      font-size: 0.78rem;
      font-weight: 600;
    }
    .oauth-link:hover { background: #f8fafc; border-color: #94a3b8; }
    .worker-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
      gap: 0.55rem;
      margin-top: 0.5rem;
    }
    .worker-check {
      display: flex;
      align-items: flex-start;
      gap: 0.45rem;
      padding: 0.55rem 0.65rem;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      background: #f8fafc;
      font-size: 0.78rem;
      cursor: pointer;
    }
    .worker-check input { margin-top: 0.2rem; }
    .worker-status-list {
      margin-top: 1.25rem;
      padding-top: 1rem;
      border-top: 1px dashed var(--border);
    }
    .worker-status-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 0.5rem;
      padding: 0.4rem 0;
      border-bottom: 1px solid #f1f5f9;
      font-size: 0.77rem;
    }
    .matrix-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.74rem;
      margin-top: 0.65rem;
    }
    .matrix-table th, .matrix-table td {
      border: 1px solid #e2e8f0;
      padding: 0.4rem 0.45rem;
      text-align: left;
      vertical-align: top;
    }
    .matrix-table th { background: #f1f5f9; font-weight: 700; }
    .status-msg {
      display: none;
      margin-top: 1rem;
      padding: 0.9rem 1rem;
      border-radius: 8px;
      font-size: 0.84rem;
      background-color: #ecfdf5;
      border: 1px solid #a7f3d0;
      color: #065f46;
    }
    .status-msg.error {
      background-color: #fef2f2;
      border-color: #fecaca;
      color: #991b1b;
    }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
    .info-list {
      margin-top: 1.25rem;
      padding-top: 1rem;
      border-top: 1px dashed var(--border);
      list-style: none;
      font-size: 0.8rem;
      color: var(--text-muted);
    }
    .info-list li { margin-bottom: 0.5rem; display: flex; justify-content: space-between; gap: 0.5rem; }
    .info-list strong { color: var(--text); text-align: right; }
    .privacy-consent { display: flex; align-items: flex-start; gap: 0.5rem; font-size: 0.8rem; color: var(--text-muted); margin: 1rem 0; }
    .privacy-consent input { margin-top: 0.25rem; }
    footer {
      text-align: center;
      padding: 1.8rem 1.25rem;
      border-top: 1px solid var(--border);
      font-size: 0.8rem;
      color: var(--text-muted);
      background-color: var(--card-bg);
    }
    footer a { color: var(--text-muted); text-decoration: none; }
  </style>
</head>
<body>
  ${!hubSession && googleConfigured ? html`
    <div id="g_id_onload"
         data-client_id="${c.env.GOOGLE_CLIENT_ID}"
         data-context="signin"
         data-ux_mode="redirect"
         data-login_uri="https://gc2223.com/auth/onetap"
         data-auto_prompt="false"
         data-itp_support="true">
    </div>
  ` : ''}

  <header>
    <div class="header-inner">
      <a href="/" class="brand">
        <div class="brand-icon">満</div>
        <div>
          <span class="brand-title">満電気工事 / GC2223</span>
          <span class="brand-sub">電気・通信設備施工 / マルチドメイン連携・メールワーカー窓口</span>
        </div>
      </a>
      <div style="display:flex;flex-wrap:wrap;gap:0.45rem;align-items:center;">
        <a href="/hub" class="nav-btn primary">🚀 AntiGravity Hub</a>
        ${adminSession ? html`
          <a href="/console" class="nav-btn">🛠️ 管理コンソール (${adminSession.email})</a>
          <a href="/antigravity" class="nav-btn">💻 WebUI</a>
        ` : hubSession ? html`
          <a href="/hub" class="nav-btn emerald">✅ ${hubSession.tenantAlias} (${hubSession.provider})</a>
          <a href="/auth/logout?next=/" class="nav-btn">ログアウト</a>
        ` : html`
          <a href="#account-panel" class="nav-btn emerald">✉️ アカウント登録 (Google不要)</a>
          <a href="/onboarding" class="nav-btn">🔑 OTP / Magic Link</a>
        `}
      </div>
    </div>
  </header>

  <main>
    <section class="overview-section">
      <span class="overview-badge">Googleログイン不要・メールドメイン自動判定＆メールワーカー接続対応</span>
      <h1>満電気工事 オンライン窓口 &amp; マルチアカウント連携ポータル</h1>
      <p>
        石川県金沢市・富山エリアを中心に、一般電気設備工事・高所点検・通信ネットワーク・キャッシュレス決済導入を支援しています。
        <strong>iCloud / Google / GitHub / Meta / Microsoft / 独自ドメイン</strong> のいずれのメールアドレスでも Google ログインを強制せず、ドメインに応じた自動ログイン方式と連携可能なオーケストレーション・ワークフロー、各 <code>@gc2223.com</code> メールワーカーへ即座に接続します。
      </p>
      <div class="service-grid">
        <div class="service-card">
          <h3>一般電気工事・高所作業・見積</h3>
          <p>配線・照明施工・高所安全点検の事前見積もりと Google Pay / PayPay オンライン決済対応</p>
        </div>
        <div class="service-card">
          <h3>ドメイン判定オーケストレーション</h3>
          <p>メールのドメイン・MX レコードから自動ログイン可否と最適なワークフロー (MCP / Webhook / Actions / Drive) を自動連携</p>
        </div>
        <div class="service-card">
          <h3>マルチメールワーカー直結</h3>
          <p><code>info@</code> / <code>agy@</code> / <code>hub@</code> / <code>ollama@</code> / <code>scp-mcp@</code> / 個人専用 <code>@gc2223.com</code> へ即時ルーティング</p>
        </div>
      </div>
    </section>

    <div class="portal-grid">
      <!-- LEFT: Googleログイン非強制 アカウント登録・ドメイン判定・自動ログイン案内 -->
      <section class="card" id="account-panel">
        <h2>アカウント登録 &amp; 自動ログイン判定 <span class="pill green" style="margin-left:0.35rem;">Google不要</span></h2>
        <p class="card-desc">
          お使いのメールアドレスを入力すると、ドメイン（独自ドメインは DNS MX 含む）を自動判別し、利用可能な自動ログインシステムと連携可能なワークフローを即座に提示・登録します。
        </p>

        ${hubSession ? html`
          <div class="detect-box" style="background:#ecfdf5;border-color:#a7f3d0;">
            <div style="font-weight:700;color:#065f46;margin-bottom:0.3rem;">✅ ログイン済みセッション (自動維持中)</div>
            <div class="mono" style="font-size:0.76rem;color:#047857;">
              送信元: ${hubSession.email}<br/>
              専用アカウント: ${hubSession.tenantAlias}<br/>
              プロバイダ: ${hubSession.provider} / Tier: ${hubSession.tier}
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:0.45rem;margin-top:0.6rem;">
              <a href="/hub" class="nav-btn primary">🚀 AntiGravity Hub を開く</a>
              ${adminSession ? html`<a href="/console" class="nav-btn">🛠️ 管理コンソール</a>` : ''}
            </div>
          </div>
        ` : ''}

        <form id="accountRegisterForm" onsubmit="handlePortalAccountRegister(event)">
          <div class="form-group">
            <label for="portalAccountEmail">お使いのメールアドレス (iCloud / Gmail / GitHub / Meta / 独自ドメイン) <span class="req">必須</span></label>
            <input type="email" id="portalAccountEmail" required value="${hubSession?.email || ''}" placeholder="例: name@icloud.com / user@gmail.com / dev@users.noreply.github.com" oninput="scheduleDomainDetect(this.value)" />
          </div>
          <div class="form-group">
            <label for="portalDesiredAlias">発行する @gc2223.com アカウント名 <span class="opt">任意</span></label>
            <input type="text" id="portalDesiredAlias" placeholder="空欄なら自動割当 (例: mituru → mituru@gc2223.com)" />
          </div>

          <div id="portalDetectPanel" class="detect-box">
            <div style="color:#475569;">メールアドレスを入力すると、<strong>ドメイン判定・自動ログイン可否・連携可能ワークフロー・メールワーカー接続先</strong>を自動表示します。</div>
          </div>

          <div style="display:flex;flex-direction:column;gap:0.5rem;">
            <button type="submit" id="portalRegSubmitBtn" class="btn-block emerald">✉️ Googleログイン不要でアカウント登録＆連携開始</button>
            <button type="button" class="btn-block secondary" onclick="startPortalOtpFlow()">🔑 承認コード (6桁OTP / Magic Link) で登録する</button>
          </div>

          <div id="portalOtpStep" style="display:none;margin-top:0.75rem;padding:0.75rem;border:1px solid #bfdbfe;border-radius:8px;background:#eff6ff;">
            <label for="portalOtpCode">届いた 6桁承認コード（iOS/macOS/Android 自動入力対応）</label>
            <div style="display:flex;gap:0.5rem;">
              <input type="text" id="portalOtpCode" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="123456" />
              <button type="button" class="nav-btn primary" onclick="verifyPortalOtpFlow()">承認</button>
            </div>
          </div>

          <div id="portalAccountMsg" class="status-msg"></div>
        </form>

        <div style="margin-top:1.15rem;padding-top:0.9rem;border-top:1px dashed var(--border);">
          <div style="font-size:0.78rem;font-weight:700;color:#475569;margin-bottom:0.35rem;">任意の外部 OAuth 連携（すべて強制なし・必要な方のみ）</div>
          <div class="oauth-grid" id="optionalOauthGrid">
            <a class="oauth-link" href="/auth/login?next=hub_web"><span>Google 連携</span><span class="pill ${googleConfigured ? 'green' : 'amber'}">${googleConfigured ? 'OAuth稼働' : 'OTP案内'}</span></a>
            <a class="oauth-link" href="/auth/github/login?next=hub_web"><span>GitHub 連携</span><span class="pill blue">OAuth / OTP</span></a>
            <a class="oauth-link" href="/auth/apple/login?next=hub_web"><span>Apple / iCloud</span><span class="pill blue">MagicLink / OTP</span></a>
            <a class="oauth-link" href="/auth/meta/login?next=hub_web"><span>Meta 連携</span><span class="pill blue">Webhook / OTP</span></a>
          </div>
        </div>

        <details style="margin-top:1rem;">
          <summary style="font-size:0.8rem;font-weight:700;color:#1e3a8a;cursor:pointer;">📋 各アカウントの自動ログインシステム対応一覧を表示</summary>
          <table class="matrix-table">
            <thead>
              <tr><th>アカウント種別</th><th>自動ログイン</th><th>仕組み・連携方式</th></tr>
            </thead>
            <tbody>
              ${autoLoginMatrix.map((m) => html`
                <tr>
                  <td><strong>${m.label}</strong><div class="mono" style="font-size:0.68rem;color:#64748b;">${m.sampleDomains.join(', ')}</div></td>
                  <td><span class="pill ${m.canSilentBrowserAutoLogin ? 'green' : m.hasNativeAutoLogin ? 'blue' : 'amber'}">${m.canSilentBrowserAutoLogin ? '稼働中' : m.hasNativeAutoLogin ? '仕様対応' : 'メール即時'}</span></td>
                  <td>${m.nativeMechanism}</td>
                </tr>
              `)}
            </tbody>
          </table>
        </details>

        <ul class="info-list">
          <li><span>屋号 / 米国法人</span><strong>満電気工事 / GlobalCommerce2223 LLC</strong></li>
          <li><span>対応エリア</span><strong>石川県金沢市・富山県および近郊</strong></li>
          <li><span>対応決済</span><strong>Google Pay / PayPay / 各種クレジット</strong></li>
          <li><span>お問い合わせ窓口</span><strong>info@gc2223.com</strong></li>
        </ul>
      </section>

      <!-- RIGHT: 資料請求・見積もりフォーム + アカウント同時登録 + 各メールワーカー接続 -->
      <section class="card">
        <h2>資料請求・概算お見積もり &amp; メールワーカー接続フォーム</h2>
        <p class="card-desc">
          資料請求・お見積もり相談を送信すると、選択した各 <code>@gc2223.com</code> メールワーカーへ即時接続され、ご希望に応じて専用アカウント登録およびドメイン別ワークフロー連携も同時に完了します。
        </p>

        <form id="requestForm" onsubmit="handleFormSubmit(event)">
          <div class="form-row">
            <div class="form-group">
              <label for="company">法人名・屋号 <span class="opt">任意</span></label>
              <input type="text" id="company" name="company" placeholder="例：株式会社〇〇">
            </div>
            <div class="form-group">
              <label for="name">ご担当者名（お名前） <span class="req">必須</span></label>
              <input type="text" id="name" name="name" required placeholder="例：山田 太郎">
            </div>
          </div>

          <div class="form-row">
            <div class="form-group">
              <label for="email">メールアドレス <span class="req">必須</span></label>
              <input type="email" id="email" name="email" required value="${hubSession?.email || ''}" placeholder="name@icloud.com / example@domain.com" oninput="syncContactEmailDetect(this.value)">
              <div id="contactDomainBadge" style="margin-top:0.35rem;font-size:0.75rem;color:#475569;"></div>
            </div>
            <div class="form-group">
              <label for="phone">電話番号 <span class="req">必須</span></label>
              <input type="tel" id="phone" name="phone" required placeholder="090-0000-0000">
            </div>
          </div>

          <div class="form-row">
            <div class="form-group">
              <label for="postal">郵便番号 <span class="opt">任意</span></label>
              <input type="text" id="postal" name="postal" placeholder="920-0000">
            </div>
            <div class="form-group">
              <label for="address">ご住所・施工予定エリア <span class="req">必須</span></label>
              <input type="text" id="address" name="address" required placeholder="例：石川県金沢市〇〇">
            </div>
          </div>

          <div class="form-group">
            <label for="category">ご希望の項目 <span class="req">必須</span></label>
            <select id="category" name="category" required>
              <option value="">選択してください</option>
              <option value="業務案内・サービス資料の請求">業務案内・サービス資料の請求</option>
              <option value="一般電気工事・高所作業のお見積もり相談">一般電気工事・高所作業のお見積もり相談</option>
              <option value="通信・ネットワーク・店舗決済導入のご相談">通信・ネットワーク・店舗決済導入のご相談</option>
              <option value="AntiGravity Hub・メールワーカー・ワークフロー連携のご相談">AntiGravity Hub・メールワーカー・ワークフロー連携のご相談</option>
              <option value="Google Pay・オンライン決済連携に関するお問い合わせ">Google Pay・オンライン決済連携に関するお問い合わせ</option>
            </select>
          </div>

          <div class="form-group">
            <label for="message">ご要望・ご質問内容 <span class="opt">任意</span></label>
            <textarea id="message" name="message" placeholder="現場の状況やご希望の日程、連携したいワークフローや資料送付に関するご要望をご記入ください。"></textarea>
          </div>

          <!-- アカウント同時登録オプション -->
          <div class="detect-box" style="background:#eff6ff;border-color:#bfdbfe;">
            <label style="display:flex;align-items:flex-start;gap:0.5rem;margin-bottom:0.5rem;cursor:pointer;">
              <input type="checkbox" id="registerAccountCheck" name="registerAccount" checked style="margin-top:0.2rem;" />
              <span><strong>資料請求と同時に @gc2223.com アカウントを自動登録＆ワークフロー連携する</strong>（Googleログイン不要・月額 $0）</span>
            </label>
            <div class="form-group" style="margin-bottom:0;">
              <label for="contactDesiredAlias" style="font-size:0.76rem;color:#1e3a8a;">希望 @gc2223.com アカウント名（任意・空欄なら自動発行）</label>
              <input type="text" id="contactDesiredAlias" name="desiredAlias" placeholder="例: yamada (→ yamada@gc2223.com)" />
            </div>
          </div>

          <!-- 接続するメールワーカー選択 -->
          <div class="form-group">
            <label>接続・同時配信するメールワーカー <span class="pill blue" style="margin-left:0.35rem;">Cloudflare Email Workers</span></label>
            <div class="worker-grid">
              <label class="worker-check">
                <input type="checkbox" name="mailWorkers" value="info@gc2223.com" checked disabled />
                <span><strong class="mono">info@gc2223.com</strong><br/>資料請求・総合窓口 (必須)</span>
              </label>
              <label class="worker-check">
                <input type="checkbox" name="mailWorkers" value="agy@gc2223.com" checked />
                <span><strong class="mono">agy@gc2223.com</strong><br/>AntiGravity 自律タスク連携</span>
              </label>
              <label class="worker-check">
                <input type="checkbox" name="mailWorkers" value="hub@gc2223.com" checked />
                <span><strong class="mono">hub@gc2223.com</strong><br/>アカウント自動登録ワーカー</span>
              </label>
              <label class="worker-check">
                <input type="checkbox" name="mailWorkers" value="tenant" checked />
                <span><strong class="mono">&lt;専用&gt;@gc2223.com</strong><br/>お客様専用受信箱＆OTP抽出</span>
              </label>
              <label class="worker-check">
                <input type="checkbox" name="mailWorkers" value="ollama@gc2223.com" />
                <span><strong class="mono">ollama@gc2223.com</strong><br/>Ollama 推論ノード通知</span>
              </label>
              <label class="worker-check">
                <input type="checkbox" name="mailWorkers" value="scp-mcp@gc2223.com" />
                <span><strong class="mono">scp-mcp@gc2223.com</strong><br/>SCP-MCP ゲートウェイ通知</span>
              </label>
            </div>
          </div>

          <label class="privacy-consent">
            <input type="checkbox" required>
            <span>入力いただいた個人情報は、資料送付・お見積もり・アカウント発行およびご選択のメールワーカー連携の目的のみに利用します。</span>
          </label>

          <button type="submit" id="contactSubmitBtn" class="btn-block">資料請求を送信し、アカウント登録＆メールワーカーへ接続する</button>
          <div id="statusMsg" class="status-msg"></div>
        </form>

        <!-- 稼働中メールワーカー接続ステータス -->
        <div class="worker-status-list">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:0.45rem;">
            <strong style="font-size:0.84rem;color:#0f172a;">📡 接続済みメールワーカー稼働一覧 (/api/mail-workers)</strong>
            <button type="button" class="nav-btn" style="padding:0.25rem 0.6rem;font-size:0.74rem;" onclick="loadMailWorkerStatus()">↻ 更新</button>
          </div>
          <div id="mailWorkersLiveList">
            ${MAIL_WORKER_CATALOG.map((w) => html`
              <div class="worker-status-row">
                <div>
                  <span class="mono" style="font-weight:700;color:#0f172a;">${w.address}</span>
                  <span style="color:#64748b;margin-left:0.4rem;">${w.role}</span>
                </div>
                <span class="pill green">${w.workerName}</span>
              </div>
            `)}
          </div>
        </div>
      </section>
    </div>
  </main>

  <footer>
    <p>&copy; 2026 満電気工事 &amp; GlobalCommerce2223 LLC (gc2223.com) | Contact: <a href="mailto:info@gc2223.com">info@gc2223.com</a> | <a href="/hub">AntiGravity Hub</a></p>
  </footer>

  <script>
    (function () {
      let detectTimer = null;
      let lastDetectedProfile = null;
      let portalOtpReqId = '';

      function escapeHtml(s) {
        return String(s || '')
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;');
      }

      function renderDetectedProfile(profile) {
        lastDetectedProfile = profile;
        const panel = document.getElementById('portalDetectPanel');
        const badge = document.getElementById('contactDomainBadge');
        if (!profile || !profile.domain) {
          if (panel) panel.innerHTML = '<div style="color:#475569;">メールアドレスを入力すると、ドメイン判定と連携可能ワークフローを表示します。</div>';
          if (badge) badge.textContent = '';
          return;
        }

        const al = profile.autoLogin || {};
        const autoPill = al.canSilentBrowserAutoLogin
          ? '<span class="pill green">自動ログイン稼働中</span>'
          : al.hasNativeAutoLogin
          ? '<span class="pill blue">OAuth対応 / メール即時登録可</span>'
          : '<span class="pill amber">メール即時登録 + Magic Link自動認証</span>';

        const mxNote = profile.mxHosts && profile.mxHosts.length
          ? '<div class="mono" style="font-size:0.7rem;color:#64748b;margin-top:0.2rem;">MX: ' + escapeHtml(profile.mxHosts.slice(0, 2).join(', ')) + '</div>'
          : '';

        const wfHtml = (profile.workflows || []).map(function (wf) {
          return '<div class="workflow-item">' +
            '<div><div style="font-weight:700;color:#0f172a;">' + escapeHtml(wf.title) + '</div>' +
            '<div style="font-size:0.72rem;color:#64748b;">' + escapeHtml(wf.description) + '</div></div>' +
            '<button type="button" class="workflow-run-btn" onclick="runDomainWorkflow(\\'' + escapeHtml(wf.id) + '\\')">連携実行</button>' +
          '</div>';
        }).join('');

        const oauthHintBtn = al.loginUrl
          ? '<a class="nav-btn" style="margin-top:0.5rem;font-size:0.76rem;" href="' + escapeHtml(al.loginUrl) + '">🔐 ' + escapeHtml(profile.providerLabel) + ' で任意連携ログイン</a>'
          : '';

        if (panel) {
          panel.innerHTML =
            '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.4rem;">' +
              '<strong>検出アカウント: ' + escapeHtml(profile.providerLabel) + ' (' + escapeHtml(profile.domain) + ')</strong>' +
              autoPill +
            '</div>' +
            mxNote +
            '<div style="margin-top:0.35rem;color:#334155;">' + escapeHtml(al.summary || '') + '</div>' +
            '<div style="margin-top:0.55rem;font-weight:700;color:#1e3a8a;">連携可能なオーケストレーション・ワークフロー ($0)</div>' +
            wfHtml +
            oauthHintBtn;
        }

        if (badge) {
          badge.innerHTML =
            '<span class="pill blue">' + escapeHtml(profile.providerLabel) + '</span> ' +
            autoPill + ' <span>接続可能ワークフロー ' + (profile.workflows || []).length + '件</span>';
        }
      }

      async function detectDomainNow(emailValue) {
        const val = String(emailValue || '').trim();
        if (!val || !val.includes('@') || val.endsWith('@')) return;
        try {
          const res = await fetch('/api/identity/detect?email=' + encodeURIComponent(val));
          const data = await res.json();
          if (data && data.ok && data.profile) {
            renderDetectedProfile(data.profile);
          }
        } catch (_) {}
      }

      window.scheduleDomainDetect = function (val) {
        clearTimeout(detectTimer);
        detectTimer = setTimeout(function () { detectDomainNow(val); }, 320);
      };

      window.syncContactEmailDetect = function (val) {
        const leftInput = document.getElementById('portalAccountEmail');
        if (leftInput && !leftInput.value) leftInput.value = val;
        window.scheduleDomainDetect(val);
      };

      window.runDomainWorkflow = async function (workflowId) {
        const email = (document.getElementById('portalAccountEmail')?.value || document.getElementById('email')?.value || '').trim();
        const desiredAlias = (document.getElementById('portalDesiredAlias')?.value || '').trim();
        const msgBox = document.getElementById('portalAccountMsg');
        if (msgBox) {
          msgBox.className = 'status-msg';
          msgBox.style.display = 'block';
          msgBox.textContent = 'ワークフロー (' + workflowId + ') をオーケストレーション連携中...';
        }
        try {
          const res = await fetch('/api/identity/orchestrate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, desiredAlias, workflowId, register: Boolean(email) })
          });
          const data = await res.json();
          if (!res.ok || !data.ok) throw new Error(data.error || ('HTTP ' + res.status));
          const aliasText = data.registration?.tenantAlias ? ' / 発行: ' + data.registration.tenantAlias : '';
          if (msgBox) {
            msgBox.innerHTML =
              '✅ <strong>オーケストレーション連携完了</strong> (' + escapeHtml(data.selectedWorkflow?.title || workflowId) + aliasText + ')<br/>' +
              '接続メールワーカー: <span class="mono">' + escapeHtml(data.mailWorkerDispatched || 'agy@gc2223.com') + '</span> ' +
              '| <a href="/hub" style="color:#065f46;font-weight:700;">🚀 AntiGravity Hub を開く →</a>';
          }
          window.loadMailWorkerStatus();
        } catch (err) {
          if (msgBox) {
            msgBox.className = 'status-msg error';
            msgBox.style.display = 'block';
            msgBox.textContent = '❌ 連携エラー: ' + err.message;
          }
        }
      };

      window.handlePortalAccountRegister = async function (ev) {
        ev.preventDefault();
        const email = (document.getElementById('portalAccountEmail')?.value || '').trim();
        const desiredAlias = (document.getElementById('portalDesiredAlias')?.value || '').trim();
        const btn = document.getElementById('portalRegSubmitBtn');
        const msgBox = document.getElementById('portalAccountMsg');
        if (!email) return;
        if (btn) btn.disabled = true;
        if (msgBox) {
          msgBox.className = 'status-msg';
          msgBox.style.display = 'block';
          msgBox.textContent = 'アカウント登録とドメイン別ワークフロー連携を実行中...';
        }
        try {
          const res = await fetch('/hub/api/register-email', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ senderEmail: email, desiredAlias })
          });
          const data = await res.json();
          if (!res.ok || !data.ok) throw new Error(data.error || ('HTTP ' + res.status));
          if (data.domainProfile) renderDetectedProfile(data.domainProfile);
          const contactEmail = document.getElementById('email');
          if (contactEmail && !contactEmail.value) contactEmail.value = email;
          if (msgBox) {
            msgBox.innerHTML =
              '✅ <strong>アカウント登録完了（Googleログイン不要）</strong><br/>' +
              '専用アカウント: <span class="mono">' + escapeHtml(data.tenantAlias) + '</span> (' + escapeHtml(data.provider) + ')<br/>' +
              '30日自動ログイン Cookie 発行済み | <a href="/hub" style="color:#065f46;font-weight:700;">🚀 AntiGravity Hub WebUI を開く →</a>';
          }
          window.loadMailWorkerStatus();
        } catch (err) {
          if (msgBox) {
            msgBox.className = 'status-msg error';
            msgBox.style.display = 'block';
            msgBox.textContent = '❌ 登録エラー: ' + err.message;
          }
        } finally {
          if (btn) btn.disabled = false;
        }
      };

      window.startPortalOtpFlow = async function () {
        const email = (document.getElementById('portalAccountEmail')?.value || '').trim();
        const msgBox = document.getElementById('portalAccountMsg');
        if (!email) {
          alert('先にメールアドレスを入力してください。');
          return;
        }
        const provider = lastDetectedProfile?.provider || 'email';
        const res = await fetch('/api/onboarding/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ provider, email })
        });
        const data = await res.json();
        if (data.ok) {
          portalOtpReqId = data.request_id;
          const otpStep = document.getElementById('portalOtpStep');
          if (otpStep) otpStep.style.display = 'block';
          if (msgBox) {
            msgBox.className = 'status-msg';
            msgBox.style.display = 'block';
            msgBox.textContent = '📨 ' + email + ' へ承認コードおよびワンタップ Magic Link を送信しました (' + data.gc_alias_email + ')。';
          }
        } else if (msgBox) {
          msgBox.className = 'status-msg error';
          msgBox.style.display = 'block';
          msgBox.textContent = '❌ OTP 送信エラー: ' + (data.error || 'failed');
        }
      };

      window.verifyPortalOtpFlow = async function () {
        const otp = (document.getElementById('portalOtpCode')?.value || '').trim();
        const msgBox = document.getElementById('portalAccountMsg');
        if (!portalOtpReqId || !otp) return;
        const res = await fetch('/api/onboarding/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ request_id: portalOtpReqId, otp })
        });
        const data = await res.json();
        if (data.ok && msgBox) {
          msgBox.className = 'status-msg';
          msgBox.style.display = 'block';
          msgBox.innerHTML =
            '✅ <strong>OTP 承認＆セッション起動完了</strong> (<span class="mono">' + escapeHtml(data.gc_alias_email) + '</span>)<br/>' +
            '<a href="/hub" style="color:#065f46;font-weight:700;">🚀 AntiGravity Hub を開く →</a>';
        } else if (msgBox) {
          msgBox.className = 'status-msg error';
          msgBox.style.display = 'block';
          msgBox.textContent = '❌ 承認エラー: ' + (data.error || 'failed');
        }
      };

      window.handleFormSubmit = async function (event) {
        event.preventDefault();
        const form = event.target;
        const btn = document.getElementById('contactSubmitBtn');
        const statusMsg = document.getElementById('statusMsg');
        const formData = new FormData(form);
        const mailWorkers = ['info@gc2223.com'];
        form.querySelectorAll('input[name="mailWorkers"]:checked').forEach(function (el) {
          if (!mailWorkers.includes(el.value)) mailWorkers.push(el.value);
        });
        const payload = {
          company: formData.get('company') || '',
          name: formData.get('name') || '',
          email: formData.get('email') || '',
          phone: formData.get('phone') || '',
          postal: formData.get('postal') || '',
          address: formData.get('address') || '',
          category: formData.get('category') || '',
          message: formData.get('message') || '',
          desiredAlias: formData.get('desiredAlias') || '',
          registerAccount: Boolean(document.getElementById('registerAccountCheck')?.checked),
          mailWorkers,
          autoOrchestrate: true
        };

        if (btn) btn.disabled = true;
        try {
          const res = await fetch('/api/contact', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });
          const result = await res.json();
          if (!res.ok || !result.ok) throw new Error(result.error || 'API error');

          if (result.domainProfile) renderDetectedProfile(result.domainProfile);
          const workerBadges = (result.connectedMailWorkers || [])
            .map(function (w) { return '<span class="pill green mono">' + escapeHtml(w.address) + ' (' + escapeHtml(w.status) + ')</span>'; })
            .join(' ');
          const accountHtml = result.account?.registered
            ? '<div style="margin-top:0.45rem;">✅ 同時登録アカウント: <strong class="mono">' + escapeHtml(result.account.tenantAlias) + '</strong> (' + escapeHtml(result.account.provider) + ' / Googleログイン不要) ' +
              '<a href="/hub" style="color:#065f46;font-weight:700;">🚀 Hub を開く →</a></div>'
            : '';

          if (statusMsg) {
            statusMsg.className = 'status-msg';
            statusMsg.style.display = 'block';
            statusMsg.innerHTML =
              '<strong>✅ 資料請求・お問い合わせを受け付け、各メールワーカーへ接続しました。</strong>' +
              accountHtml +
              '<div style="margin-top:0.45rem;">接続メールワーカー: ' + workerBadges + '</div>';
          }
          window.loadMailWorkerStatus();
          form.reset();
        } catch (e) {
          if (statusMsg) {
            statusMsg.className = 'status-msg error';
            statusMsg.style.display = 'block';
            statusMsg.textContent = '❌ 送信エラー: ' + e.message;
          }
        } finally {
          if (btn) btn.disabled = false;
        }
      };

      window.loadMailWorkerStatus = async function () {
        const box = document.getElementById('mailWorkersLiveList');
        try {
          const res = await fetch('/api/mail-workers', { cache: 'no-store' });
          const data = await res.json();
          if (!data.ok || !Array.isArray(data.workers) || !box) return;
          box.innerHTML = data.workers.map(function (w) {
            return '<div class="worker-status-row">' +
              '<div><span class="mono" style="font-weight:700;color:#0f172a;">' + escapeHtml(w.address) + '</span> ' +
              '<span style="color:#64748b;">' + escapeHtml(w.role) + '</span></div>' +
              '<div style="display:flex;gap:0.35rem;align-items:center;flex-shrink:0;">' +
                '<span class="pill blue mono">' + Number(w.messageCount || 0) + '件</span>' +
                '<span class="pill green">' + escapeHtml(w.workerName) + '</span>' +
              '</div>' +
            '</div>';
          }).join('');
        } catch (_) {}
      };

      const initEmail = (document.getElementById('portalAccountEmail')?.value || '').trim();
      if (initEmail) detectDomainNow(initEmail);
      window.loadMailWorkerStatus();
    })();
  </script>
</body>
</html>`)
})
