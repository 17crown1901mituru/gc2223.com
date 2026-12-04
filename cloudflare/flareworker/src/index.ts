import { handleOnboardingHttp } from "./onboardingGateway.js";
import { handleMcpRequest } from "./mcpHandler";
import { MailNotifier } from "./mailNotifier";
export { MailNotifier };
import { handleInboundEmail } from "./emailHandler"
import { Hono } from 'hono'
import { Bindings, setHubSessionCookie } from './core/context'
import { authRoutes } from './routes/auth/index'
import { portalRoutes } from './routes/portal/index'
import { siteRoutes } from './routes/site/index'
import { usRoutes } from './routes/us/index'
import { inboxRoutes } from './routes/inbox/index'
import { repoRoutes } from './routes/repo/index'
import { edgeRoutes } from './routes/edge/index'
import { checkoutRoutes } from './routes/checkout/index'
import { antigravityRoutes } from './antigravity/index'
import { spotifyRoutes } from './routes/spotify/index'
import { hubRoutes } from './routes/hub/index'
import { consoleRoutes } from './routes/console/index'

const app = new Hono<{ Bindings: Bindings }>()
// Google Site Verification
app.get("/google8d180ddb95baf3ed.html", (c) => c.text("google-site-verification: google8d180ddb95baf3ed.html"));


// 全リクエスト共通ミドルウェア: www正規化 + サブドメイン透過プロキシ
app.use('*', async (c, next) => {
  const url = new URL(c.req.url)
  if (url.hostname === 'www.gc2223.com') {
    url.hostname = 'gc2223.com'
    url.protocol = 'https:'
    return c.redirect(url.toString(), 301)
  }

  // /v1/hub/download は必ず認証ガード付き /hub/download/latest.apk を経由させる
  if (url.pathname === '/v1/hub/download') {
    const target = new URL('/hub/download/latest.apk' + url.search, url.origin)
    return c.redirect(target.toString(), 302)
  }

  // AntiGravity Stateless Zero-PII MCP Router (gc2223.com/mcp*, /v1/*, /health)
  // Custom Domain 経由の Service Binding 委譲により Zone Route 競合（HTTP 525 誘発）を回避
  if (
    (url.hostname === 'gc2223.com' || url.hostname.endsWith('.workers.dev')) &&
    (url.pathname === '/mcp' ||
      url.pathname.startsWith('/mcp/') ||
      url.pathname.startsWith('/v1/') ||
      url.pathname === '/health') &&
    c.env.ANTIGRAVITY_MCP
  ) {
    return c.env.ANTIGRAVITY_MCP.fetch(c.req.raw)
  }

  // UCP US Commerce Server (shop.gc2223.com & /.well-known/ucp) 透過プロキシ
  if ((url.hostname === 'shop.gc2223.com' && !url.pathname.startsWith('/checkout')) || url.pathname.startsWith('/.well-known/ucp')) {
    const upstream = new URL(url.pathname + url.search, 'https://ucp-us-commerce-server-gbuv6cd56q-uc.a.run.app')
    const headers = new Headers(c.req.raw.headers)
    headers.delete('host')
    headers.set('X-Forwarded-Host', url.hostname)
    const res = await fetch(upstream.toString(), {
      method: c.req.method,
      headers,
      body: ['GET', 'HEAD'].includes(c.req.method) ? undefined : c.req.raw.body,
      redirect: 'manual'
    })
    const outHeaders = new Headers(res.headers)
    outHeaders.set('Content-Language', url.pathname.startsWith('/.well-known/ucp') ? 'en-US' : 'ja-JP')
    outHeaders.set('X-Jurisdiction', 'US-WY')
    outHeaders.set('X-Infrastructure-Region', 'us-east-1')
    return new Response(res.body, { status: res.status, headers: outHeaders })
  }

  if (url.hostname === 'mcp.gc2223.com') {
    return handleMcpRequest(c)
  }

  // UCP JP Campaign Router (go.gc2223.com) 透過プロキシ
  if (url.hostname === 'go.gc2223.com') {
    const upstream = new URL(url.pathname + url.search, 'https://ucp-jp-campaign-router-3zb6m6vzca-an.a.run.app')
    const headers = new Headers(c.req.raw.headers)
    headers.delete('host')
    headers.set('X-Forwarded-Host', url.hostname)
    const res = await fetch(upstream.toString(), {
      method: c.req.method,
      headers,
      body: ['GET', 'HEAD'].includes(c.req.method) ? undefined : c.req.raw.body,
      redirect: 'manual'
    })
    return new Response(res.body, { status: res.status, headers: res.headers })
  }

  await next()
  if (
    ['/', '/api/contact', '/api/identity/detect', '/api/identity/orchestrate', '/api/mail-workers', '/sitemap.xml', '/robots.txt', '/onboarding', '/join'].includes(url.pathname) ||
    url.pathname.startsWith('/hub') ||
    url.pathname.startsWith('/antigravity-hub') ||
    url.pathname.startsWith('/console') ||
    url.pathname.startsWith('/inbox') ||
    url.pathname.startsWith('/node') ||
    url.pathname.startsWith('/antigravity') ||
    url.pathname.startsWith('/spotify')
  ) {
    c.header('Content-Language', 'ja-JP')
  } else {
    c.header('Content-Language', 'en-US')
    c.header('X-Jurisdiction', 'US-WY')
    c.header('X-Infrastructure-Region', 'us-east-1')
  }
})

// オンボーディングゲートウェイを Hono 経由でマウントし、OTP/メール登録完了時にそのまま gc_hub_session Cookie を発行
const handleOnboardingRoute = async (c: any) => {
  const res = await handleOnboardingHttp(c.req.raw, c.env, c.executionCtx)
  if (!res) return c.notFound()
  const initHeader = res.headers.get('X-Hub-Session-Init')
  if (initHeader) {
    try {
      const sessionData = JSON.parse(initHeader)
      await setHubSessionCookie(c, sessionData)
    } catch {}
    const outHeaders = new Headers(res.headers)
    outHeaders.delete('X-Hub-Session-Init')
    const setCookieHeader = c.res.headers.get('Set-Cookie')
    if (setCookieHeader) {
      outHeaders.append('Set-Cookie', setCookieHeader)
    }
    return new Response(res.body, { status: res.status, headers: outHeaders })
  }
  return res
}
app.all('/onboarding', handleOnboardingRoute)
app.all('/join', handleOnboardingRoute)
app.all('/api/identity/resolve', handleOnboardingRoute)
app.all('/api/onboarding/*', handleOnboardingRoute)

// 階層分割された各モジュールをマウント
app.route('/', authRoutes)
app.route('/', siteRoutes) // 新サイト。旧 portal の '/' と未確認メール登録APIより先に評価させる
app.route('/', portalRoutes)
app.route('/', usRoutes)
app.route('/', inboxRoutes)
app.route('/', repoRoutes)
app.route('/', edgeRoutes)
app.route('/', checkoutRoutes)
app.route('/hub', hubRoutes)
app.get('/antigravity-hub', (c) => c.redirect('/hub', 302))
app.get('/antigravity-hub/*', (c) => c.redirect('/hub', 302))
app.route('/console', consoleRoutes)
app.route('/antigravity', antigravityRoutes)
app.route('/spotify', spotifyRoutes)

// *@gc2223.com アドレス別受信箱一覧API
app.get("/api/mailboxes", async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT LOWER(TRIM(recipient)) AS address, COUNT(*) AS count, MAX(received_at) AS latest_at FROM inbound_emails GROUP BY LOWER(TRIM(recipient)) ORDER BY latest_at DESC"
  ).all();
  return c.json({ mailboxes: results });
});

// *@gc2223.com 受信メール一覧取得API（事前抽出済みOTP ＋ 添付ファイル一覧付き）
app.get("/api/emails", async (c) => {
  const to = c.req.query("to");
  const status = c.req.query("status");
  const conds: string[] = [];
  const binds: any[] = [];

  if (to && to !== "ALL") {
    if (to.toLowerCase() === "agy@gc2223.com") {
      conds.push("(LOWER(TRIM(recipient)) = 'agy@gc2223.com' OR LOWER(TRIM(recipient)) LIKE 'agy+%@gc2223.com')");
    } else {
      conds.push("LOWER(TRIM(recipient)) = LOWER(TRIM(?))");
      binds.push(to);
    }
  }
  if (status) {
    conds.push("status = ?");
    binds.push(status);
  }

  const where = conds.length ? "WHERE " + conds.join(" AND ") : "";
  const sql = `SELECT id, recipient, sender, subject, body_text, body_html, otp_code, status, received_at FROM inbound_emails ${where} ORDER BY received_at DESC LIMIT 100`;
  const stmt = binds.length ? c.env.DB.prepare(sql).bind(...binds) : c.env.DB.prepare(sql);
  const { results: emails } = await stmt.all();

  if (!emails.length) return c.json({ emails: [] });

  const ids = emails.map((e: any) => e.id);
  const placeholders = ids.map(() => "?").join(",");
  const { results: atts } = await c.env.DB.prepare(
    `SELECT id, email_id, filename, mime_type, size_bytes FROM email_attachments WHERE email_id IN (${placeholders})`
  ).bind(...ids).all();

  const attMap: Record<string, any[]> = {};
  for (const a of atts as any[]) {
    if (!attMap[a.email_id]) attMap[a.email_id] = [];
    attMap[a.email_id].push(a);
  }

  const enriched = emails.map((e: any) => ({
    ...e,
    attachments: attMap[e.id] || []
  }));
  return c.json({ emails: enriched });
});

// 添付ファイル取得API（?format=json でBase64/テキスト返却、デフォルトはバイナリ返却）
app.get("/api/attachments/:id", async (c) => {
  const id = c.req.param("id");
  const format = c.req.query("format");
  const row: any = await c.env.DB.prepare(
    "SELECT id, filename, mime_type, size_bytes, data_base64 FROM email_attachments WHERE id = ?"
  ).bind(id).first();

  if (!row) return c.json({ error: "Attachment not found" }, 404);
  if (format === "json") {
    return c.json(row);
  }

  const bin = atob(row.data_base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);

  return new Response(bytes, {
    headers: {
      "Content-Type": row.mime_type || "application/octet-stream",
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(row.filename)}`,
      "Access-Control-Allow-Origin": "*"
    }
  });
});

// AntiGravity ローカル処理完了マークAPI
app.patch("/api/emails/:id/status", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json().catch(() => ({}));
  const status = body.status || "done";
  await c.env.DB.prepare("UPDATE inbound_emails SET status = ? WHERE id = ?").bind(status, id).run();
  return c.json({ ok: true, id, status });
});

// メール削除API
app.delete("/api/emails/:id", async (c) => {
  const id = c.req.param("id");
  await c.env.DB.prepare("DELETE FROM email_attachments WHERE email_id = ?").bind(id).run();
  await c.env.DB.prepare("DELETE FROM inbound_emails WHERE id = ?").bind(id).run();
  return c.json({ ok: true });
});


// Android アプリ用 リアルタイム WebSocket エンドポイント
app.all("/mcp", handleMcpRequest);

app.get("/ws", async (c) => {
  if (c.req.header("Upgrade") !== "websocket") {
    return c.text("Expected WebSocket", 426);
  }
  const stub = c.env.MAIL_HUB.get(c.env.MAIL_HUB.idFromName("global"));
  return stub.fetch(c.req.raw);
});

const __originalWorker = {
  fetch: app.fetch,
  async email(message: any, env: any, ctx: any) {
    await handleInboundEmail(message, env, ctx);
  }
}


export default {
  async fetch(request: any, env: any, ctx: any) {
    return __originalWorker.fetch(request, env, ctx);
  },
  async email(message: any, env: any, ctx: any) {
    if (typeof (__originalWorker as any).email === "function") {
      return (__originalWorker as any).email(message, env, ctx);
    }
  }
};