import { Hono } from 'hono'
import { html } from 'hono/html'
import { Bindings, getAuthenticatedSession, getUsEasternTimestamp } from '../core/context'
import { agentRoutes } from './agent/index'
import { configRoutes } from './config/index'
import { skillsRoutes } from './skills/index'
import { localcliRoutes } from './localcli/index'
import { agyMcpRoutes } from './mcp/index'

export const antigravityRoutes = new Hono<{ Bindings: Bindings }>()

export function renderAgyLayout(activeTab: 'agent' | 'localcli' | 'mcp' | 'config' | 'skills', email: string, bodyContent: any) {
  return html`<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>AntiGravity WebUI (${activeTab.toUpperCase()}) | gc2223.com</title>
  <script src="https://cdn.tailwindcss.com"></script>
</head>
<body class="bg-[#1a1b26] text-[#c0caf5] min-h-screen font-sans flex flex-col">
  <header class="border-b border-[#292e42] bg-[#16161e] px-4 sm:px-6 py-3 flex flex-wrap justify-between items-center gap-3">
    <div class="flex items-center space-x-3">
      <div class="w-3 h-3 rounded-full bg-[#7dcfff]"></div>
      <span class="font-bold text-white tracking-wide font-mono">AntiGravity WebUI</span>
      <span class="text-[11px] bg-[#24283b] text-[#7aa2f7] border border-[#414868] px-2 py-0.5 rounded font-mono">🌐 Web Workspace + MCP</span>
    </div>
    <nav class="flex flex-wrap items-center gap-2 text-xs font-mono">
      <a href="/antigravity/localcli" class="px-3 py-1.5 rounded-lg transition ${activeTab === 'localcli' ? 'bg-[#7dcfff] text-[#16161e] font-bold' : 'bg-[#24283b] text-[#a9b1d6] hover:text-white'}">💻 /localcli</a>
      <a href="/antigravity/agent" class="px-3 py-1.5 rounded-lg transition ${activeTab === 'agent' ? 'bg-[#7aa2f7] text-[#16161e] font-bold' : 'bg-[#24283b] text-[#a9b1d6] hover:text-white'}">💬 /agent</a>
      <a href="/antigravity/mcp" class="px-3 py-1.5 rounded-lg transition ${activeTab === 'mcp' ? 'bg-[#9ece6a] text-[#16161e] font-bold' : 'bg-[#24283b] text-[#9ece6a] hover:text-white'}">🔌 /mcp</a>
      <a href="/antigravity/config" class="px-3 py-1.5 rounded-lg transition ${activeTab === 'config' ? 'bg-[#7aa2f7] text-[#16161e] font-bold' : 'bg-[#24283b] text-[#a9b1d6] hover:text-white'}">⚙️ /config</a>
      <a href="/antigravity/skills" class="px-3 py-1.5 rounded-lg transition ${activeTab === 'skills' ? 'bg-[#7aa2f7] text-[#16161e] font-bold' : 'bg-[#24283b] text-[#a9b1d6] hover:text-white'}">🧩 /skills</a>
      <a href="/hub" class="px-2.5 py-1.5 rounded-lg bg-[#1f2335] border border-[#414868] text-[#7dcfff] hover:underline">🚀 Hub</a>
      <a href="/console" class="px-2.5 py-1.5 rounded-lg bg-[#24283b] text-[#e0af68] hover:underline">🛠️ Console</a>
      <span class="hidden md:inline text-[11px] text-[#565f89] pl-2">${email}</span>
    </nav>
  </header>
  <main class="max-w-5xl w-full mx-auto p-4 sm:p-6 flex-1 flex flex-col">
    ${bodyContent}
  </main>
  <footer class="border-t border-[#292e42] bg-[#16161e] px-6 py-3 text-center text-[11px] text-[#565f89] font-mono">
    GlobalCommerce2223 LLC &amp; 満電気工事 | Tokyo Night Theme | ${getUsEasternTimestamp()}
  </footer>
</body>
</html>`
}

antigravityRoutes.use('*', async (c, next) => {
  if (c.req.query('login') !== undefined) {
    return c.redirect('/auth/login?next=/antigravity/localcli')
  }
  const session = await getAuthenticatedSession(c)
  if (!session) {
    const accept = c.req.header('Accept') || ''
    if (accept.includes('text/html')) {
      return c.redirect('/auth/login?next=' + encodeURIComponent(new URL(c.req.url).pathname))
    }
    return c.json({ error: 'Unauthorized. Visit https://gc2223.com/antigravity?login' }, 401)
  }
  await next()
})

antigravityRoutes.get('/', (c) => c.redirect('/antigravity/localcli'))
antigravityRoutes.route('/localcli', localcliRoutes)
antigravityRoutes.route('/agent', agentRoutes)
antigravityRoutes.route('/mcp', agyMcpRoutes)
antigravityRoutes.route('/config', configRoutes)
antigravityRoutes.route('/skills', skillsRoutes)