import { Bindings, HubSession, initTables, resolveTenantAliasForEmail } from './context'
import { handleMcpRequest } from '../mcpHandler'

export type McpTarget = 'edge' | 'cloud'

export type McpBridgeContextInfo = {
  target: McpTarget
  endpoint: string
  tenantAlias: string
  hasGoogleToken: boolean
  hasGithubToken: boolean
  authenticated: boolean
  email: string | null
  tier: string
}

async function getValidGoogleHubAccessToken(env: Bindings, email: string): Promise<string> {
  if (!email) return ''
  try {
    await initTables(env.DB)
    const providerKey = `google_hub:${email.toLowerCase()}`
    const row = await env.DB.prepare(
      'SELECT access_token, refresh_token, expires_at FROM oauth_tokens WHERE provider = ?'
    )
      .bind(providerKey)
      .first<{ access_token: string; refresh_token: string; expires_at: number }>()

    if (!row) return ''
    if (row.access_token && Date.now() < Number(row.expires_at || 0)) {
      return row.access_token
    }
    if (!row.refresh_token || !env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
      return row.access_token || ''
    }

    const refreshed = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        refresh_token: row.refresh_token,
        grant_type: 'refresh_token',
      }),
    })
      .then((r) => r.json() as Promise<any>)
      .catch(() => null)

    if (!refreshed?.access_token) return row.access_token || ''
    const nextExpires = Date.now() + ((Number(refreshed.expires_in) || 3500) - 60) * 1000
    await env.DB.prepare(
      'INSERT OR REPLACE INTO oauth_tokens (provider, access_token, refresh_token, expires_at, updated_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)'
    )
      .bind(providerKey, refreshed.access_token, row.refresh_token, nextExpires)
      .run()
    return refreshed.access_token
  } catch {
    return ''
  }
}

async function getStoredGithubToken(env: Bindings, email: string): Promise<string> {
  if (!email) return ''
  try {
    await initTables(env.DB)
    const oauthRow = await env.DB.prepare(
      'SELECT access_token FROM oauth_tokens WHERE provider = ?'
    )
      .bind(`github_hub:${email.toLowerCase()}`)
      .first<{ access_token: string }>()
    if (oauthRow?.access_token) return oauthRow.access_token

    const cfgRow = await env.DB.prepare(
      'SELECT github_token FROM agy_user_configs WHERE user_email = ?'
    )
      .bind(email.toLowerCase())
      .first<{ github_token: string }>()
      .catch(() => null)
    return String(cfgRow?.github_token || '').trim()
  } catch {
    return ''
  }
}

export async function inspectMcpBridgeContext(
  env: Bindings,
  session: HubSession | null,
  target: McpTarget = 'edge'
): Promise<McpBridgeContextInfo> {
  const email = session?.email || null
  const tenantAlias = session?.tenantAlias || (email ? await resolveTenantAliasForEmail(env.DB, email) : 'guest@gc2223.com')
  const [googleToken, githubToken] = email
    ? await Promise.all([getValidGoogleHubAccessToken(env, email), getStoredGithubToken(env, email)])
    : ['', '']

  return {
    target,
    endpoint: target === 'cloud' ? 'https://mcp.gc2223.com' : 'https://gc2223.com/mcp',
    tenantAlias,
    hasGoogleToken: Boolean(googleToken),
    hasGithubToken: Boolean(githubToken),
    authenticated: Boolean(session),
    email,
    tier: session?.tier || 'guest-readonly',
  }
}

export async function callEdgeMcpGet(env: Bindings, path: string): Promise<{ ok: boolean; status: number; data: any }> {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  if (!env.ANTIGRAVITY_MCP) {
    return { ok: false, status: 503, data: { error: 'ANTIGRAVITY_MCP service binding is not configured' } }
  }
  try {
    const req = new Request(`https://gc2223.com${normalizedPath}`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'gc2223-hub-webui/3.4.0',
      },
    })
    const res = await env.ANTIGRAVITY_MCP.fetch(req)
    const text = await res.text()
    try {
      return { ok: res.ok, status: res.status, data: JSON.parse(text) }
    } catch {
      return { ok: res.ok, status: res.status, data: { raw: text } }
    }
  } catch (e: any) {
    return { ok: false, status: 502, data: { error: String(e?.message || e) } }
  }
}

export async function callUpstreamMcpRpc(
  c: any,
  opts: {
    target?: McpTarget
    session: HubSession | null
    rpcPayload: Record<string, any>
    overrides?: {
      gcpProject?: string
      termuxBridgeUrl?: string
      termuxBridgeToken?: string
    }
  }
): Promise<{ ok: boolean; status: number; target: McpTarget; endpoint: string; data: any }> {
  const target: McpTarget = opts.target === 'cloud' ? 'cloud' : 'edge'
  const env: Bindings = c.env

  if (target === 'cloud') {
    if (!opts.session?.isAdmin) {
      return {
        ok: false,
        status: 403,
        target,
        endpoint: 'https://mcp.gc2223.com',
        data: { jsonrpc: '2.0', error: { code: -32001, message: 'Admin session required for Cloud D1/Mail MCP' } },
      }
    }
    const fakeCtx = {
      env,
      req: {
        method: 'POST',
        header: (name: string) => {
          if (name.toLowerCase() === 'authorization' && env.MCP_API_KEY) {
            return `Bearer ${env.MCP_API_KEY}`
          }
          return ''
        },
        json: async () => opts.rpcPayload,
      },
      json: (payload: any, status = 200) =>
        new Response(JSON.stringify(payload), {
          status,
          headers: { 'Content-Type': 'application/json' },
        }),
      body: (body: any, status = 200) => new Response(body, { status }),
    }
    const res: Response = await handleMcpRequest(fakeCtx)
    const text = await res.text()
    let data: any = {}
    try {
      data = text ? JSON.parse(text) : { ok: true }
    } catch {
      data = { raw: text }
    }
    return { ok: res.ok, status: res.status, target, endpoint: 'https://mcp.gc2223.com', data }
  }

  if (!env.ANTIGRAVITY_MCP) {
    return {
      ok: false,
      status: 503,
      target,
      endpoint: 'https://gc2223.com/mcp',
      data: { jsonrpc: '2.0', error: { code: -32000, message: 'ANTIGRAVITY_MCP Service Binding unavailable' } },
    }
  }

  const email = opts.session?.email || ''
  const tenantAlias = opts.session?.tenantAlias || (email ? await resolveTenantAliasForEmail(env.DB, email) : 'guest@gc2223.com')
  const [googleToken, githubToken] = email
    ? await Promise.all([getValidGoogleHubAccessToken(env, email), getStoredGithubToken(env, email)])
    : ['', '']

  const headers = new Headers({
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'User-Agent': 'gc2223-hub-webui/3.4.0',
    'X-Virtual-Alias': tenantAlias,
  })
  if (opts.session?.sub) headers.set('X-Google-Sub', opts.session.sub)
  if (googleToken) headers.set('X-Google-Access-Token', googleToken)
  if (githubToken) headers.set('X-Scoped-GitHub-Token', githubToken)
  if (opts.overrides?.gcpProject) headers.set('X-GCP-Project', opts.overrides.gcpProject)
  if (opts.overrides?.termuxBridgeUrl) headers.set('X-Termux-Bridge-Url', opts.overrides.termuxBridgeUrl)
  if (opts.overrides?.termuxBridgeToken) headers.set('X-Termux-Bridge-Token', opts.overrides.termuxBridgeToken)

  try {
    const req = new Request('https://gc2223.com/mcp', {
      method: 'POST',
      headers,
      body: JSON.stringify(opts.rpcPayload),
    })
    const res = await env.ANTIGRAVITY_MCP.fetch(req)
    const text = await res.text()
    let data: any = {}
    try {
      data = text ? JSON.parse(text) : { ok: true }
    } catch {
      data = { raw: text }
    }
    return { ok: res.ok, status: res.status, target, endpoint: 'https://gc2223.com/mcp', data }
  } catch (e: any) {
    return {
      ok: false,
      status: 502,
      target,
      endpoint: 'https://gc2223.com/mcp',
      data: { jsonrpc: '2.0', error: { code: -32002, message: String(e?.message || e) } },
    }
  }
}
