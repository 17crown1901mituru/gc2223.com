import { Hono } from 'hono'
import { html } from 'hono/html'
import { Bindings, initTables, getAuthenticatedSession } from '../../core/context'
import { renderAgyLayout } from '../index'

export const configRoutes = new Hono<{ Bindings: Bindings }>()

const DEFAULT_SETTINGS = JSON.stringify({
  colorScheme: "tokyo night",
  permissions: {
    allow: ["command(*)", "mcp(*)"],
    deny: ["command(rm -rf /)", "command(terraform destroy*)"]
  },
  trustedWorkspaces: [
    "/data/data/com.termux/files/home",
    "/data/data/com.termux/files/home/gc2223_workspace"
  ]
}, null, 2)

const DEFAULT_AGENTS = `# GlobalCommerce2223 & 満電気工事 統合コンテキスト (AGENTS.md)
- 常に日本語で返事をすること。
- GUI操作の提案は厳禁。すべてCLI (gcloud, terraform, wrangler, git) で回答・実行すること。
- 日本個人事業: 満電気工事 / 米国法人: GlobalCommerce22LLC / 総指揮GCP: antigravity-513415
`

export async function ensureUserConfigTable(db: D1Database) {
  await initTables(db)
  await db.prepare(`CREATE TABLE IF NOT EXISTS agy_user_configs (
    user_email TEXT PRIMARY KEY,
    gemini_api_key TEXT DEFAULT '',
    github_token TEXT DEFAULT '',
    cf_api_token TEXT DEFAULT '',
    gcp_token TEXT DEFAULT '',
    settings_json TEXT DEFAULT '',
    agents_md TEXT DEFAULT '',
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`).run()
}

configRoutes.get('/', async (c) => {
  await ensureUserConfigTable(c.env.DB)
  const session = await getAuthenticatedSession(c)
  const email = session?.email || '17crown2223@gmail.com'
  const row: any = await c.env.DB.prepare('SELECT * FROM agy_user_configs WHERE user_email = ?').bind(email).first()
  const settingsJson = row?.settings_json || DEFAULT_SETTINGS
  const agentsMd = row?.agents_md || DEFAULT_AGENTS

  return c.html(renderAgyLayout('config', email, html`
    <form method="POST" action="/antigravity/config/save" class="space-y-6">
      <div class="bg-[#16161e] border border-[#292e42] rounded-2xl p-5 space-y-4">
        <h2 class="text-sm font-bold text-[#7dcfff] font-mono">☁️ Web Workspace API 連携設定 (${email})</h2>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs font-mono">
          <div>
            <label class="block text-[#a9b1d6] mb-1">⚡ Gemini API Key (任意: AIza...)</label>
            <input type="password" name="gemini_api_key" value="${row?.gemini_api_key || ''}" class="w-full bg-[#0f0f14] border border-[#414868] rounded-lg px-3 py-2 text-white" />
          </div>
          <div>
            <label class="block text-[#a9b1d6] mb-1">🐙 GitHub Token (任意: ghp_...)</label>
            <input type="password" name="github_token" value="${row?.github_token || ''}" class="w-full bg-[#0f0f14] border border-[#414868] rounded-lg px-3 py-2 text-white" />
          </div>
        </div>
      </div>
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div class="bg-[#16161e] border border-[#292e42] rounded-2xl p-5 flex flex-col space-y-3">
          <span class="font-bold text-sm text-[#7aa2f7] font-mono">settings.json</span>
          <textarea name="settings_json" rows="10" class="w-full bg-[#0f0f14] border border-[#414868] rounded-xl p-4 text-xs font-mono text-[#9ece6a]">${settingsJson}</textarea>
        </div>
        <div class="bg-[#16161e] border border-[#292e42] rounded-2xl p-5 flex flex-col space-y-3">
          <span class="font-bold text-sm text-[#bb9af7] font-mono">AGENTS.md</span>
          <textarea name="agents_md" rows="10" class="w-full bg-[#0f0f14] border border-[#414868] rounded-xl p-4 text-xs font-mono text-[#c0caf5]">${agentsMd}</textarea>
        </div>
      </div>
      <div class="flex justify-end">
        <button type="submit" class="bg-[#9ece6a] hover:bg-[#7dcfff] text-[#16161e] font-bold px-8 py-3 rounded-xl text-sm transition">💾 保存</button>
      </div>
    </form>
  `))
})

configRoutes.post('/save', async (c) => {
  await ensureUserConfigTable(c.env.DB)
  const session = await getAuthenticatedSession(c)
  const email = session?.email || '17crown2223@gmail.com'
  const body = await c.req.parseBody()
  await c.env.DB.prepare(`
    INSERT INTO agy_user_configs (user_email, gemini_api_key, github_token, settings_json, agents_md, updated_at)
    VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(user_email) DO UPDATE SET
      gemini_api_key = excluded.gemini_api_key,
      github_token = excluded.github_token,
      settings_json = excluded.settings_json,
      agents_md = excluded.agents_md,
      updated_at = CURRENT_TIMESTAMP
  `).bind(
    email,
    String(body['gemini_api_key'] || '').trim(),
    String(body['github_token'] || '').trim(),
    String(body['settings_json'] || DEFAULT_SETTINGS),
    String(body['agents_md'] || DEFAULT_AGENTS)
  ).run()
  return c.redirect('/antigravity/config')
})

configRoutes.get('/settings.json', async (c) => {
  await ensureUserConfigTable(c.env.DB)
  const session = await getAuthenticatedSession(c)
  const email = session?.email || '17crown2223@gmail.com'
  const row: any = await c.env.DB.prepare('SELECT settings_json FROM agy_user_configs WHERE user_email = ?').bind(email).first()
  return c.text(row?.settings_json || DEFAULT_SETTINGS, 200, { 'Content-Type': 'application/json' })
})

configRoutes.get('/AGENTS.md', async (c) => {
  await ensureUserConfigTable(c.env.DB)
  const session = await getAuthenticatedSession(c)
  const email = session?.email || '17crown2223@gmail.com'
  const row: any = await c.env.DB.prepare('SELECT agents_md FROM agy_user_configs WHERE user_email = ?').bind(email).first()
  return c.text(row?.agents_md || DEFAULT_AGENTS, 200, { 'Content-Type': 'text/markdown; charset=utf-8' })
})