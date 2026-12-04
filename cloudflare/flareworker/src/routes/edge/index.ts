import { Hono } from "hono"
import { Bindings, initTables, getUsEasternTimestamp } from "../../core/context"
export const edgeRoutes = new Hono<{ Bindings: Bindings }>()
const app = edgeRoutes
// --- Webhookロガー & 短縮URL ---
app.all('/webhook/:source', async (c) => {
  await initTables(c.env.DB)
  const source = c.req.param('source')
  const method = c.req.method
  const headersObj: Record<string, string> = {}
  c.req.raw.headers.forEach((v, k) => { headersObj[k] = v })
  const payload = await c.req.text()

  await c.env.DB.prepare(
    'INSERT INTO webhooks (source, method, headers, payload) VALUES (?, ?, ?, ?)'
  ).bind(source, method, JSON.stringify(headersObj), payload || '(empty)').run()

  return c.json({
    received: true,
    source,
    region: 'us-east-1',
    timestamp_utc: new Date().toISOString(),
    timestamp_est: getUsEasternTimestamp()
  })
})

app.get('/go/:slug', async (c) => {
  await initTables(c.env.DB)
  const slug = c.req.param('slug')
  const row = await c.env.DB.prepare('SELECT target_url FROM shortlinks WHERE slug = ?').bind(slug).first<{ target_url: string }>()
  if (!row) return c.text('Shortlink not found', 404)

  await c.env.DB.prepare('UPDATE shortlinks SET clicks = clicks + 1 WHERE slug = ?').bind(slug).run()
  return c.redirect(row.target_url, 302)
})
app.get('/api/status', (c) => {
  return c.json({
    organization: 'GlobalCommerce2223 LLC',
    jurisdiction: 'State of Wyoming, USA',
    domain: 'gc2223.com',
    region: 'us-east-1',
    status: 'operational',
    timestamp_utc: new Date().toISOString(),
    timestamp_est: getUsEasternTimestamp()
  })
})

// --- Google Pay & Wallet Developer MCP Proxy ---
const PAY_MCP_UPSTREAM = 'https://paydeveloper.googleapis.com/mcp'
const PAY_MCP_SCOPES = [
  'openid', 'email', 'profile',
  'https://www.googleapis.com/auth/paydeveloper.merchant',
  'https://www.googleapis.com/auth/paydeveloper.issuer.readonly'
].join(' ')

app.get('/auth/pay-mcp/login', (c) => {
  const params = new URLSearchParams({
    client_id: c.env.GOOGLE_CLIENT_ID,
    redirect_uri: 'https://gc2223.com/auth/callback',
    response_type: 'code',
    scope: PAY_MCP_SCOPES,
    access_type: 'offline',
    prompt: 'consent',
    state: 'pay_mcp'
  })
  return c.redirect('https://accounts.google.com/o/oauth2/v2/auth?' + params.toString())
})

app.all('/pay-mcp', (c) => handlePayMcpProxy(c))
app.all('/pay-mcp/*', (c) => handlePayMcpProxy(c))

async function handlePayMcpProxy(c: any) {
  const authHeader = c.req.header('Authorization') || ''
  const expectedToken = c.env.MCP_PROXY_TOKEN || c.env.SESSION_SECRET
  if (!expectedToken || authHeader !== 'Bearer ' + expectedToken) {
    return c.json({ error: 'Unauthorized MCP Proxy Access' }, 401)
  }

  await initTables(c.env.DB)
  const row = await c.env.DB.prepare(
    'SELECT access_token, refresh_token, expires_at FROM oauth_tokens WHERE provider = ?'
  ).bind('google_pay_mcp').first<{ access_token: string; refresh_token: string; expires_at: number }>()

  if (!row || !row.refresh_token) {
    return c.json({ error: 'MCP token not initialized. Visit https://gc2223.com/auth/pay-mcp/login first.' }, 401)
  }

  let accessToken = row.access_token
  if (Date.now() >= (row.expires_at || 0)) {
    const refreshRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: c.env.GOOGLE_CLIENT_ID,
        client_secret: c.env.GOOGLE_CLIENT_SECRET,
        refresh_token: row.refresh_token,
        grant_type: 'refresh_token'
      })
    }).then(r => r.json() as Promise<any>)

    if (!refreshRes.access_token) {
      return c.json({ error: 'Failed to refresh Google OAuth token', details: refreshRes }, 502)
    }

    accessToken = refreshRes.access_token
    const newExpiresAt = Date.now() + ((refreshRes.expires_in || 3500) - 60) * 1000
    await c.env.DB.prepare(
      'UPDATE oauth_tokens SET access_token = ?, expires_at = ?, updated_at = CURRENT_TIMESTAMP WHERE provider = ?'
    ).bind(accessToken, newExpiresAt, 'google_pay_mcp').run()
  }

  const url = new URL(c.req.url)
  const subPath = url.pathname.replace(/^\/pay-mcp/, '')
  const upstreamUrl = PAY_MCP_UPSTREAM + subPath + url.search

  const headers = new Headers(c.req.raw.headers)
  headers.set('Authorization', 'Bearer ' + accessToken)
  headers.delete('host')

  const res = await fetch(upstreamUrl, {
    method: c.req.method,
    headers,
    body: ['GET', 'HEAD'].includes(c.req.method) ? undefined : c.req.raw.body,
    redirect: 'manual'
  })

  return new Response(res.body, { status: res.status, headers: res.headers })
}