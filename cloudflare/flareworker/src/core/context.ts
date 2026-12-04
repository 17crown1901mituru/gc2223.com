const ALLOWED_ADMIN_EMAIL = "17crown2223@gmail.com";
import { Context } from 'hono'
import { getSignedCookie, setSignedCookie } from 'hono/cookie'

export type Bindings = {
  DB: D1Database
  GOOGLE_CLIENT_ID: string
  GOOGLE_CLIENT_SECRET: string
  SESSION_SECRET: string
  CF_API_TOKEN: string
  RESEND_API_KEY: string
  MCP_PROXY_TOKEN?: string
  MCP_API_KEY?: string
  SPOTIFY_CLIENT_ID?: string
  SPOTIFY_CLIENT_SECRET?: string
  GITHUB_CLIENT_ID?: string
  GITHUB_CLIENT_SECRET?: string
  APPLE_CLIENT_ID?: string
  APPLE_CLIENT_SECRET?: string
  META_APP_ID?: string
  META_APP_SECRET?: string
  BROWSER_USE_API_KEY?: string
  GEMINI_API_KEY?: string
  ANTIGRAVITY_MCP?: Fetcher
  MAIL_HUB?: DurableObjectNamespace
}

export type HubSession = {
  email: string
  sub?: string
  provider: string
  role: string
  tier: string
  tenantAlias: string
  isAdmin: boolean
}

export const CF_ACCOUNT_ID = '3e877e6b21aadb5d208212e13e63b7bb'
export const ORG_DOMAIN = 'gc2223.com'

export function getUsEasternTimestamp(): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    year: 'numeric', month: 'short', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    timeZoneName: 'short'
  }).format(new Date())
}

export async function initTables(db: D1Database) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS emails (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sender TEXT, recipient TEXT, subject TEXT, body TEXT,
      received_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS sent_emails (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sender TEXT, recipient TEXT, subject TEXT, body TEXT,
      resend_id TEXT,
      sent_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS webhooks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source TEXT, method TEXT, headers TEXT, payload TEXT,
      received_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS shortlinks (
      slug TEXT PRIMARY KEY,
      target_url TEXT,
      clicks INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS oauth_tokens (
      provider TEXT PRIMARY KEY,
      access_token TEXT,
      refresh_token TEXT,
      expires_at INTEGER,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS agy_tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      prompt TEXT,
      mode TEXT DEFAULT 'agy',
      status TEXT DEFAULT 'pending',
      output TEXT DEFAULT '',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS agy_configs (
      key TEXT PRIMARY KEY,
      value TEXT,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS onboarding_requests (
      request_id TEXT PRIMARY KEY,
      provider TEXT,
      external_email TEXT,
      gc_alias_email TEXT,
      sa_account_id TEXT,
      otp_hash TEXT,
      status TEXT DEFAULT 'pending',
      expires_at TEXT,
      created_at TEXT
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS agy_vfs (
      user_email TEXT,
      filename TEXT,
      content TEXT,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (user_email, filename)
    )`)
  ])
  try {
    await db.prepare('ALTER TABLE agy_tasks ADD COLUMN user_email TEXT DEFAULT "17crown2223@gmail.com"').run()
  } catch {}
}

export function isReservedTenantLocal(local: string): boolean {
  return RESERVED_TENANT_LOCALS.has(String(local || '').toLowerCase().trim())
}

export async function registerEmailHubAccount(
  db: D1Database,
  opts: { senderEmail: string; desiredAlias?: string; provider?: string; seed?: string }
): Promise<{
  ok: true
  senderEmail: string
  tenantAlias: string
  provider: string
  tier: string
  saAccountId: string
  isNew: boolean
} | { ok: false; error: string; status: number }> {
  await initTables(db)
  const senderEmail = String(opts.senderEmail || '').toLowerCase().trim()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(senderEmail)) {
    return { ok: false, error: '有効な送信元メールアドレスを入力してください。', status: 400 }
  }
  const provider = String(opts.provider || 'email').toLowerCase().trim() || 'email'

  // 既に登録済みの送信元メールまたは @gc2223.com アカウントがあればそのまま再利用
  const existing = await db
    .prepare(
      `SELECT external_email, gc_alias_email, sa_account_id, provider, status
       FROM onboarding_requests
       WHERE (LOWER(external_email) = ? OR LOWER(gc_alias_email) = ?)
         AND status IN ('verified', 'provisioned')
       ORDER BY created_at DESC LIMIT 1`
    )
    .bind(senderEmail, senderEmail)
    .first<{
      external_email: string
      gc_alias_email: string
      sa_account_id: string
      provider: string
      status: string
    }>()

  const rawDesired = String(opts.desiredAlias || '')
    .toLowerCase()
    .trim()
    .replace(/@gc2223\.com$/i, '')

  if (existing?.gc_alias_email && !rawDesired) {
    return {
      ok: true,
      senderEmail: existing.external_email || senderEmail,
      tenantAlias: existing.gc_alias_email,
      provider: existing.provider || provider,
      tier: existing.status === 'provisioned' ? 'tier2-dedicated-sa' : 'tier0-email-direct',
      saAccountId: existing.sa_account_id || `runner-${existing.gc_alias_email.split('@')[0]}`,
      isNew: false,
    }
  }

  let localPart = ''
  if (rawDesired) {
    const cleaned = rawDesired.replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 24)
    if (!cleaned || cleaned.length < 2 || !/^[a-z]/.test(cleaned)) {
      return {
        ok: false,
        error: '@gc2223.com アカウント名は英小文字で始まる 2〜24 文字の英数字・ハイフンで指定してください。',
        status: 400,
      }
    }
    if (isReservedTenantLocal(cleaned)) {
      return {
        ok: false,
        error: `${cleaned}@gc2223.com はシステム予約アドレスのため指定できません。`,
        status: 403,
      }
    }
    localPart = cleaned
  } else if (senderEmail.endsWith(`@${ORG_DOMAIN}`)) {
    const candidate = senderEmail.split('@')[0]
    if (isReservedTenantLocal(candidate)) {
      return {
        ok: false,
        error: `${senderEmail} はシステム予約アドレスです。個人または送信元メールアドレスを入力してください。`,
        status: 403,
      }
    }
    localPart = sanitizeTenantLocalPart(senderEmail, opts.seed || '')
  } else {
    localPart = sanitizeTenantLocalPart(senderEmail, opts.seed || '')
  }

  let gcAliasEmail = `${localPart}@${ORG_DOMAIN}`
  const claimed = await db
    .prepare(
      `SELECT external_email FROM onboarding_requests
       WHERE LOWER(gc_alias_email) = ? AND status IN ('verified', 'provisioned')
       ORDER BY created_at DESC LIMIT 1`
    )
    .bind(gcAliasEmail)
    .first<{ external_email: string }>()

  if (claimed?.external_email && claimed.external_email.toLowerCase() !== senderEmail) {
    if (rawDesired) {
      return {
        ok: false,
        error: `${gcAliasEmail} は既に別アカウントで登録済みです。別のアカウント名を指定してください。`,
        status: 409,
      }
    }
    let hash = 0
    for (let i = 0; i < senderEmail.length; i++) hash = ((hash << 5) - hash + senderEmail.charCodeAt(i)) | 0
    const suffix = Math.abs(hash).toString(16).padStart(4, '0').slice(0, 4)
    localPart = `${localPart.slice(0, 15)}-${suffix}`
    gcAliasEmail = `${localPart}@${ORG_DOMAIN}`
  }

  const saAccountId = `runner-${localPart}`
  const now = new Date().toISOString()
  await db
    .prepare(
      `INSERT INTO onboarding_requests
       (request_id, provider, external_email, gc_alias_email, sa_account_id, otp_hash, status, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, 'email-direct-registered', 'verified', ?, ?)`
    )
    .bind(crypto.randomUUID(), provider, senderEmail, gcAliasEmail, saAccountId, now, now)
    .run()

  return {
    ok: true,
    senderEmail,
    tenantAlias: gcAliasEmail,
    provider,
    tier: 'tier0-email-direct',
    saAccountId,
    isNew: true,
  }
}

export async function setHubSessionCookie(c: any, session: HubSession): Promise<void> {
  await setSignedCookie(
    c,
    'gc_hub_session',
    JSON.stringify({
      email: session.email,
      sub: session.sub || '',
      provider: session.provider || 'email',
      role: session.role || 'Tenant (Email Direct)',
      tier: session.tier || 'tier0-email-direct',
      tenantAlias: session.tenantAlias,
      isAdmin: Boolean(session.isAdmin),
    }),
    c.env.SESSION_SECRET,
    { path: '/', secure: true, httpOnly: true, sameSite: 'Lax', maxAge: 60 * 60 * 24 * 30 }
  )
}

const RESERVED_TENANT_LOCALS = new Set([
  'tantora', 'info', 'admin', 'root', 'guest', 'support', 'security',
  'postmaster', 'abuse', 'noreply', 'no-reply', 'agy', 'mcp', 'api', 'www', 'mail',
])

export function sanitizeTenantLocalPart(email: string, fallbackSeed = ''): string {
  const local = String(email || '').split('@')[0].toLowerCase()
  const clean = local.replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 20)
  if (!clean || !/^[a-z]/.test(clean) || clean.length < 2 || RESERVED_TENANT_LOCALS.has(clean)) {
    const seed = (fallbackSeed || local || 'user').replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 6) || 'user'
    let hash = 0
    const src = String(email || fallbackSeed || 'gc2223')
    for (let i = 0; i < src.length; i++) hash = ((hash << 5) - hash + src.charCodeAt(i)) | 0
    const suffix = Math.abs(hash).toString(16).padStart(4, '0').slice(0, 4)
    return `t-${seed.slice(0, 8)}-${suffix}`.replace(/-+/g, '-').slice(0, 20)
  }
  return clean
}

type CfMemberCacheEntry = {
  fetchedAt: number
  apiOk: boolean
  adminEmails: Set<string>
}

const CF_MEMBER_CACHE_TTL_MS = 60_000
let cfMemberCache: CfMemberCacheEntry | null = null

function isCloudflareAdminRoleName(roleName: string): boolean {
  const lower = String(roleName || '').toLowerCase()
  return (
    lower.includes('super administrator') ||
    lower.includes('administrator') ||
    lower === 'admin'
  )
}

export async function fetchCloudflareAdminMembers(cfToken: string): Promise<{ apiOk: boolean; adminEmails: Set<string> }> {
  const now = Date.now()
  if (cfMemberCache && now - cfMemberCache.fetchedAt < CF_MEMBER_CACHE_TTL_MS) {
    return { apiOk: cfMemberCache.apiOk, adminEmails: cfMemberCache.adminEmails }
  }

  const adminEmails = new Set<string>()
  if (!cfToken) {
    return { apiOk: false, adminEmails }
  }

  try {
    let page = 1
    let totalPages = 1
    while (page <= totalPages && page <= 10) {
      const resp = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT_ID}/members?page=${page}&per_page=50`,
        { headers: { Authorization: `Bearer ${cfToken}`, 'Content-Type': 'application/json' } }
      )
      const res = (await resp.json().catch(() => null)) as any
      if (!resp.ok || !res?.success || !Array.isArray(res?.result)) {
        return { apiOk: false, adminEmails }
      }
      for (const m of res.result) {
        const memberEmail = String(m?.user?.email || '').toLowerCase().trim()
        const status = String(m?.status || '').toLowerCase()
        const roles: any[] = Array.isArray(m?.roles) ? m.roles : []
        const hasAdminRole = roles.some((r) => isCloudflareAdminRoleName(r?.name || ''))
        if (memberEmail && status === 'accepted' && hasAdminRole) {
          adminEmails.add(memberEmail)
        }
      }
      totalPages = Number(res?.result_info?.total_pages || 1)
      page += 1
    }
    cfMemberCache = { fetchedAt: now, apiOk: true, adminEmails }
    return { apiOk: true, adminEmails }
  } catch {
    return { apiOk: false, adminEmails }
  }
}

export async function isCloudflareMember(email: string, cfToken: string): Promise<boolean> {
  const normalized = String(email || '').toLowerCase().trim()
  if (!normalized) return false
  const { apiOk, adminEmails } = await fetchCloudflareAdminMembers(cfToken)
  if (apiOk) {
    return adminEmails.has(normalized)
  }
  // Cloudflare Members API が権限不足や一時障害の場合でも fail-closed（アカウントオーナーのみ許可、@gc2223.com 等は一切許可しない）
  return normalized === ALLOWED_ADMIN_EMAIL.toLowerCase()
}

export async function verifyAuthorizedRole(email: string, _hostedDomain: string, emailVerified: boolean, env: Bindings): Promise<string> {
  if (!emailVerified) return ''
  const lowerEmail = String(email || '').toLowerCase().trim()
  if (!lowerEmail) return ''
  // @gc2223.com テナント自動発行アカウントでは管理コンソールへ入れないよう、Cloudflare 管理メンバー判定のみを許可する
  if (await isCloudflareMember(lowerEmail, env.CF_API_TOKEN)) {
    return 'Cloudflare Admin'
  }
  return ''
}

export function extractEmailAddress(raw: string): string {
  const m = String(raw || '').match(/<([^>]+)>/)
  return m ? m[1].trim() : String(raw || '').trim()
}

// ブラウザCookie (gc_admin_session) または CLI Bearerトークンによる統合認証チェック
export async function generateUserBridgeKey(email: string, secret: string): Promise<string> {
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey("raw", enc.encode(secret || "default_secret"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(email.toLowerCase().trim()))
  const hex = Array.from(new Uint8Array(sig)).map(b => b.toString(16).padStart(2, "0")).join("").slice(0, 24)
  return btoa(email.toLowerCase().trim()).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") + "." + hex
}

export async function verifyUserBridgeKey(token: string, secret: string): Promise<string | null> {
  if (!token || !token.includes(".")) return null
  const [b64Email] = token.split(".")
  try {
    const pad = b64Email.replace(/-/g, "+").replace(/_/g, "/")
    const email = atob(pad + "===".slice((pad.length + 3) % 4))
    const expected = await generateUserBridgeKey(email, secret)
    return token === expected ? email : null
  } catch {
    return null
  }
}

export async function getAuthenticatedSession(c: any): Promise<{ email: string; role: string; access_token?: string } | null> {
  const secret = c.env?.MCP_PROXY_TOKEN || c.env?.SESSION_SECRET || "gc2223_secret"
  const rawKey = (c.req.query("key") || (c.req.header("Authorization") || "").replace(/^Bearer\s+/i, "")).trim()
  const cfToken = c.env?.CF_API_TOKEN || ""

  if (rawKey) {
    if (rawKey.split(".").length === 2) {
      const verifiedEmail = await verifyUserBridgeKey(rawKey, secret)
      if (verifiedEmail && (await isCloudflareMember(verifiedEmail, cfToken))) {
        return { email: verifiedEmail.toLowerCase(), role: "Cloudflare Admin (Bridge Key)" }
      }
    }
    if (c.env?.MCP_PROXY_TOKEN && rawKey === c.env.MCP_PROXY_TOKEN) {
      return { email: ALLOWED_ADMIN_EMAIL, role: "CLI Bridge Token" }
    }
    if (c.env?.SESSION_SECRET && rawKey === c.env.SESSION_SECRET) {
      return { email: ALLOWED_ADMIN_EMAIL, role: "Session Secret Token" }
    }
    // gcloud auth print-identity-token (Google OIDC JWT) の検証（Cloudflare 管理メンバーのみ許可）
    if (rawKey.split(".").length === 3) {
      try {
        const info = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(rawKey)}`).then(r => r.json() as Promise<any>)
        const email = String(info?.email || "").toLowerCase().trim()
        const emailVerified = info?.email_verified === true || info?.email_verified === "true"
        if (email && emailVerified && (await isCloudflareMember(email, cfToken))) {
          return { email, role: "Cloudflare Admin (gcloud CLI)" }
        }
      } catch {}
    }
  }

  try {
    const rawSession = await getSignedCookie(c, c.env.SESSION_SECRET, "gc_admin_session")
    if (rawSession) {
      const parsed = JSON.parse(rawSession)
      const sessionEmail = String(parsed?.email || "").toLowerCase().trim()
      if (sessionEmail && (await isCloudflareMember(sessionEmail, cfToken))) {
        return { ...parsed, email: sessionEmail, role: "Cloudflare Admin" }
      }
    }
  } catch {}

  return null
}

export async function resolveTenantAliasForEmail(db: D1Database, email: string): Promise<string> {
  const normalized = String(email || '').toLowerCase().trim()
  if (!normalized) return 'guest@gc2223.com'
  try {
    await initTables(db)
    const row = await db
      .prepare(
        "SELECT gc_alias_email FROM onboarding_requests WHERE LOWER(external_email) = ? AND status IN ('verified', 'provisioned') ORDER BY created_at DESC LIMIT 1"
      )
      .bind(normalized)
      .first<{ gc_alias_email: string }>()
    if (row?.gc_alias_email) return row.gc_alias_email
  } catch {}
  if (normalized.endsWith(`@${ORG_DOMAIN}`)) return normalized
  return `${sanitizeTenantLocalPart(normalized)}@${ORG_DOMAIN}`
}

export async function getHubSession(c: any): Promise<HubSession | null> {
  try {
    const rawHub = await getSignedCookie(c, c.env.SESSION_SECRET, 'gc_hub_session')
    if (rawHub) {
      const parsed = JSON.parse(rawHub)
      if (parsed?.email) {
        const email = String(parsed.email).toLowerCase().trim()
        const isAdmin = Boolean(parsed.isAdmin) && (await isCloudflareMember(email, c.env?.CF_API_TOKEN || ''))
        return {
          email,
          sub: String(parsed.sub || ''),
          provider: String(parsed.provider || 'email'),
          role: isAdmin ? 'Cloudflare Admin' : String(parsed.role || 'Tenant'),
          tier: isAdmin ? 'owner-admin' : String(parsed.tier || 'tier0-email-direct'),
          tenantAlias: String(parsed.tenantAlias || `${sanitizeTenantLocalPart(email)}@${ORG_DOMAIN}`),
          isAdmin,
        }
      }
    }
  } catch {}

  // APK / ローカルCLI からの Bearer Bridge Key によるテナント認証（Googleログイン不要）
  try {
    const secret = c.env?.MCP_PROXY_TOKEN || c.env?.SESSION_SECRET || 'gc2223_secret'
    const rawKey = (c.req.query('key') || (c.req.header('Authorization') || '').replace(/^Bearer\s+/i, '')).trim()
    if (rawKey && rawKey.split('.').length === 2) {
      const verifiedIdentity = await verifyUserBridgeKey(rawKey, secret)
      if (verifiedIdentity) {
        const normalized = verifiedIdentity.toLowerCase().trim()
        const isAdmin = await isCloudflareMember(normalized, c.env?.CF_API_TOKEN || '')
        await initTables(c.env.DB)
        const row = await c.env.DB.prepare(
          `SELECT external_email, gc_alias_email, provider, status
           FROM onboarding_requests
           WHERE (LOWER(external_email) = ? OR LOWER(gc_alias_email) = ?)
             AND status IN ('verified', 'provisioned')
           ORDER BY created_at DESC LIMIT 1`
        )
          .bind(normalized, normalized)
          .first<{ external_email: string; gc_alias_email: string; provider: string; status: string }>()
        const email = row?.external_email || normalized
        const tenantAlias =
          row?.gc_alias_email ||
          (normalized.endsWith(`@${ORG_DOMAIN}`) ? normalized : `${sanitizeTenantLocalPart(normalized)}@${ORG_DOMAIN}`)
        return {
          email,
          sub: `email:${tenantAlias}`,
          provider: row?.provider || 'email',
          role: isAdmin ? 'Cloudflare Admin' : 'Tenant (Bridge Key)',
          tier: isAdmin ? 'owner-admin' : row?.status === 'provisioned' ? 'tier2-dedicated-sa' : 'tier0-email-direct',
          tenantAlias,
          isAdmin,
        }
      }
    }
  } catch {}

  const admin = await getAuthenticatedSession(c)
  if (admin?.email) {
    const tenantAlias = await resolveTenantAliasForEmail(c.env.DB, admin.email)
    return {
      email: admin.email.toLowerCase(),
      provider: 'google.com',
      role: admin.role || 'Cloudflare Admin',
      tier: 'owner-admin',
      tenantAlias,
      isAdmin: true,
    }
  }
  return null
}
