import { Hono } from 'hono'
import { html } from 'hono/html'
import { Bindings, fetchCloudflareAdminMembers, getAuthenticatedSession, getUsEasternTimestamp, initTables } from '../../core/context'
import { renderInboxConsole, handleInboxSend, handleInboxLinks, renderNodeConsole } from '../inbox/index'
import { spotifyRoutes } from '../spotify/index'

export const consoleRoutes = new Hono<{ Bindings: Bindings }>()

// 管理コンソール共通認証ガード (/console/*)
consoleRoutes.use('*', async (c, next) => {
  const session = await getAuthenticatedSession(c)
  if (!session) {
    const pathname = new URL(c.req.url).pathname
    const accept = c.req.header('Accept') || ''
    if (accept.includes('application/json') && !accept.includes('text/html')) {
      return c.json({ ok: false, error: 'Admin authentication required' }, 401)
    }
    return c.redirect('/auth/login?next=' + encodeURIComponent(pathname))
  }
  await next()
})

// 統合管理コンソール トップ (/console) — メールボックス + Spotify 統合ダッシュボード
consoleRoutes.get('/', async (c) => {
  const session = await getAuthenticatedSession(c)
  await initTables(c.env.DB)

  const [
    mailCountRow,
    sentCountRow,
    webhookCountRow,
    linkCountRow,
    recentMailsRes,
    spotifyTokenRow,
    spotifyCatalogRes,
    cfMembersInfo,
  ] = await Promise.all([
    c.env.DB.prepare('SELECT COUNT(*) AS cnt FROM emails').first<{ cnt: number }>().catch(() => ({ cnt: 0 })),
    c.env.DB.prepare('SELECT COUNT(*) AS cnt FROM sent_emails').first<{ cnt: number }>().catch(() => ({ cnt: 0 })),
    c.env.DB.prepare('SELECT COUNT(*) AS cnt FROM webhooks').first<{ cnt: number }>().catch(() => ({ cnt: 0 })),
    c.env.DB.prepare('SELECT COUNT(*) AS cnt FROM shortlinks').first<{ cnt: number }>().catch(() => ({ cnt: 0 })),
    c.env.DB.prepare('SELECT id, recipient, sender, subject, received_at FROM emails ORDER BY id DESC LIMIT 5').all().catch(() => ({ results: [] })),
    c.env.DB.prepare("SELECT expires_at FROM oauth_tokens WHERE provider = 'spotify'").first<{ expires_at: number }>().catch(() => null),
    c.env.DB.prepare('SELECT id, title, artist, spotify_uri, category FROM spotify_catalog ORDER BY id ASC LIMIT 6').all().catch(() => ({ results: [] })),
    fetchCloudflareAdminMembers(c.env.CF_API_TOKEN),
  ])

  const cfGuardBadge = cfMembersInfo.apiOk
    ? `Cloudflare Admin Guard: LIVE (${cfMembersInfo.adminEmails.size} members)`
    : 'Cloudflare Admin Guard: Owner Fail-Closed (CF_API_TOKEN 要 Account Members:Read)'

  const mailCount = Number(mailCountRow?.cnt || 0)
  const sentCount = Number(sentCountRow?.cnt || 0)
  const webhookCount = Number(webhookCountRow?.cnt || 0)
  const linkCount = Number(linkCountRow?.cnt || 0)
  const recentMails = (recentMailsRes?.results || []) as any[]
  const spotifyConnected = Boolean(spotifyTokenRow)
  const spotifyItems = (spotifyCatalogRes?.results || []) as any[]

  return c.html(html`<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>管理コンソール (Mail &amp; Spotify) | gc2223.com</title>
  <script src="https://cdn.tailwindcss.com"></script>
</head>
<body class="bg-slate-950 text-slate-100 min-h-screen font-sans flex flex-col">
  <header class="border-b border-slate-800 bg-slate-950/90 sticky top-0 z-40 backdrop-blur">
    <div class="px-4 sm:px-6 py-3.5 flex flex-wrap justify-between items-center gap-3 max-w-6xl mx-auto">
      <div class="flex items-center space-x-3">
        <a href="/console" class="font-bold text-base sm:text-lg text-white">🛠️ gc2223 管理コンソール</a>
        <span class="text-[10px] bg-emerald-950 text-emerald-300 border border-emerald-800 px-2 py-0.5 rounded font-mono hidden sm:inline">US-East: ${getUsEasternTimestamp()}</span>
      </div>
      <nav class="flex flex-wrap items-center gap-1.5 text-xs">
        <a href="/console" class="bg-indigo-600 text-white px-3 py-1.5 rounded-lg font-bold">📊 概要</a>
        <a href="/console/mail" class="bg-slate-900 hover:bg-slate-800 text-indigo-300 px-3 py-1.5 rounded-lg border border-slate-800 font-bold">📥 メールボックス</a>
        <a href="/console/spotify" class="bg-slate-900 hover:bg-slate-800 text-[#1DB954] px-3 py-1.5 rounded-lg border border-slate-800 font-bold">🎵 Spotify</a>
        <a href="/console/nodes" class="bg-slate-900 hover:bg-slate-800 text-slate-300 px-3 py-1.5 rounded-lg border border-slate-800">⚡ Node</a>
        <a href="/repo/" class="bg-slate-900 hover:bg-slate-800 text-emerald-400 px-3 py-1.5 rounded-lg border border-slate-800">📁 Repo</a>
        <span class="h-4 w-[1px] bg-slate-800 mx-0.5 hidden sm:inline-block"></span>
        <a href="/hub" class="bg-sky-950/80 hover:bg-sky-900 text-sky-300 px-3 py-1.5 rounded-lg border border-sky-800/80 font-bold">🚀 Hub</a>
        <a href="/antigravity" class="bg-violet-950/80 hover:bg-violet-900 text-violet-300 px-3 py-1.5 rounded-lg border border-violet-800/80 font-bold">💻 WebUI</a>
        <a href="/auth/logout" class="bg-red-950/60 hover:bg-red-900/60 text-red-300 px-2.5 py-1.5 rounded-lg border border-red-800/60">Logout</a>
      </nav>
    </div>
  </header>

  <main class="max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6 flex-1">
    <section class="bg-gradient-to-r from-indigo-950/70 via-slate-900 to-emerald-950/40 border border-slate-800 rounded-2xl p-6 flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
      <div class="space-y-1.5">
        <div class="text-xs font-mono text-indigo-300">Unified Operations Console — ${session?.email || ''} • <span class="${cfMembersInfo.apiOk ? 'text-emerald-300' : 'text-amber-300'}">${cfGuardBadge}</span></div>
        <h1 class="text-2xl font-black text-white">メールボックス &amp; Spotify 統合管理コンソール</h1>
        <p class="text-xs sm:text-sm text-slate-400">
          <code>@gc2223.com</code> 受信箱・送信・Webhook・短縮URL と、Spotify Web Player / Serve メディア基盤を一元管理します。
        </p>
      </div>
      <div class="flex flex-wrap gap-2">
        <a href="/console/mail" class="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs transition">📥 メールボックスを開く</a>
        <a href="/console/spotify/player" class="px-4 py-2.5 rounded-xl bg-[#1DB954] hover:bg-[#1ed760] text-black font-bold text-xs transition">🎵 Spotify Player</a>
      </div>
    </section>

    <!-- ステータスカード -->
    <section class="grid grid-cols-2 lg:grid-cols-4 gap-4">
      <a href="/console/mail?tab=mail" class="bg-slate-900/80 hover:bg-slate-900 border border-slate-800 rounded-2xl p-4 transition">
        <div class="text-xs text-slate-400">📬 受信メール</div>
        <div class="text-2xl font-black text-white mt-1 font-mono">${mailCount}</div>
        <div class="text-[11px] text-indigo-400 mt-1">/console/mail →</div>
      </a>
      <a href="/console/mail?tab=sent" class="bg-slate-900/80 hover:bg-slate-900 border border-slate-800 rounded-2xl p-4 transition">
        <div class="text-xs text-slate-400">📤 送信済み</div>
        <div class="text-2xl font-black text-white mt-1 font-mono">${sentCount}</div>
        <div class="text-[11px] text-emerald-400 mt-1">Resend Outbound →</div>
      </a>
      <a href="/console/spotify" class="bg-slate-900/80 hover:bg-slate-900 border border-slate-800 rounded-2xl p-4 transition">
        <div class="text-xs text-slate-400">🎵 Spotify ステータス</div>
        <div class="text-lg font-black mt-1 ${spotifyConnected ? 'text-[#1DB954]' : 'text-amber-300'}">${spotifyConnected ? 'OAuth Connected' : 'Embed Mode'}</div>
        <div class="text-[11px] text-[#1DB954] mt-1">Catalog ${spotifyItems.length} 件 →</div>
      </a>
      <a href="/console/mail?tab=links" class="bg-slate-900/80 hover:bg-slate-900 border border-slate-800 rounded-2xl p-4 transition">
        <div class="text-xs text-slate-400">🪝 Webhook / 🔗 URL</div>
        <div class="text-2xl font-black text-white mt-1 font-mono">${webhookCount} / ${linkCount}</div>
        <div class="text-[11px] text-slate-400 mt-1">運用ログ管理 →</div>
      </a>
    </section>

    <!-- メイン2カラム: 最新メールボックス + Spotify メディア -->
    <section class="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <div class="bg-slate-900/70 border border-slate-800 rounded-2xl p-5 space-y-4">
        <div class="flex items-center justify-between">
          <h2 class="font-bold text-base text-white">📥 最新メールボックス (@gc2223.com)</h2>
          <div class="flex gap-2">
            <a href="/console/mail?tab=compose" class="text-xs bg-emerald-600 hover:bg-emerald-500 text-white px-3 py-1 rounded-lg font-bold">✉️ 新規送信</a>
            <a href="/console/mail" class="text-xs text-indigo-400 hover:underline self-center">すべて表示 →</a>
          </div>
        </div>
        <div class="space-y-2.5">
          ${recentMails.length === 0 ? html`
            <div class="text-xs text-slate-500 bg-slate-950/60 border border-slate-800 rounded-xl p-6 text-center">受信メールはまだありません。</div>
          ` : recentMails.map((m) => html`
            <a href="/console/mail?tab=mail" class="block bg-slate-950/70 hover:bg-slate-950 border border-slate-800 rounded-xl p-3 transition">
              <div class="flex items-center justify-between gap-2 text-[11px]">
                <span class="px-2 py-0.5 rounded bg-indigo-950 text-indigo-300 border border-indigo-800 font-mono">${m.recipient}</span>
                <span class="text-slate-500 font-mono">${m.received_at}</span>
              </div>
              <div class="font-bold text-sm text-white truncate mt-1.5">${m.subject || '(件名なし)'}</div>
              <div class="text-xs text-slate-400 truncate">From: ${m.sender}</div>
            </a>
          `)}
        </div>
      </div>

      <div class="bg-slate-900/70 border border-slate-800 rounded-2xl p-5 space-y-4">
        <div class="flex items-center justify-between">
          <h2 class="font-bold text-base text-white">🎵 Spotify メディア管理 &amp; クイック再生</h2>
          <div class="flex gap-2">
            <a href="/console/spotify/serve" class="text-xs bg-slate-800 hover:bg-slate-700 text-[#1DB954] px-3 py-1 rounded-lg border border-slate-700">📡 Serve API</a>
            <a href="/console/spotify/player" class="text-xs bg-[#1DB954] hover:bg-[#1ed760] text-black px-3 py-1 rounded-lg font-bold">▶ Player</a>
          </div>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          ${spotifyItems.length === 0 ? html`
            <div class="sm:col-span-2 text-xs text-slate-500 bg-slate-950/60 border border-slate-800 rounded-xl p-6 text-center">
              <a href="/console/spotify" class="text-[#1DB954] underline">Spotify コンソールを開いてカタログを初期化 →</a>
            </div>
          ` : spotifyItems.map((it) => html`
            <a href="/console/spotify/player?uri=${encodeURIComponent(it.spotify_uri)}" class="bg-slate-950/80 hover:bg-slate-950 border border-slate-800 hover:border-[#1DB954]/60 rounded-xl p-3 transition flex items-center justify-between gap-2">
              <div class="min-w-0">
                <div class="font-bold text-xs text-white truncate">${it.title}</div>
                <div class="text-[11px] text-slate-400 truncate">${it.artist}</div>
              </div>
              <span class="w-7 h-7 rounded-full bg-[#1DB954] text-black font-bold text-xs flex items-center justify-center shrink-0">▶</span>
            </a>
          `)}
        </div>
      </div>
    </section>

    <!-- ワークスペース連携導線 -->
    <section class="grid grid-cols-1 md:grid-cols-3 gap-4">
      <a href="/hub" class="bg-sky-950/30 hover:bg-sky-950/50 border border-sky-800/60 rounded-2xl p-5 transition">
        <div class="text-sm font-bold text-sky-300">🚀 AntiGravity Hub WebUI (/hub)</div>
        <p class="text-xs text-slate-400 mt-1">最新の AntiGravity Hub v3.4。Multi-IdP、MCP オーケストレーション、Cloud CI / Terraform 実行。</p>
      </a>
      <a href="/antigravity" class="bg-violet-950/30 hover:bg-violet-950/50 border border-violet-800/60 rounded-2xl p-5 transition">
        <div class="text-sm font-bold text-violet-300">💻 AntiGravity WebUI (/antigravity)</div>
        <p class="text-xs text-slate-400 mt-1">従来の Tokyo Night Web Workspace（localcli / agent / config / skills）＋ MCP 接続タブ。</p>
      </a>
      <a href="/console/nodes" class="bg-emerald-950/30 hover:bg-emerald-950/50 border border-emerald-800/60 rounded-2xl p-5 transition">
        <div class="text-sm font-bold text-emerald-300">⚡ Node &amp; APK 管理 (/console/nodes)</div>
        <p class="text-xs text-slate-400 mt-1">ZeroTermux ノード初期化・ブートストラップコマンド管理および APK ダウンロード。</p>
      </a>
    </section>
  </main>

  <footer class="border-t border-slate-800 px-6 py-3 text-center text-[11px] text-slate-500 font-mono">
    GlobalCommerce2223 LLC &amp; 満電気工事 | Management Console (gc2223.com/console)
  </footer>
</body>
</html>`)
})

// メールボックス管理 (/console/mail*)
consoleRoutes.get('/mail', (c) => renderInboxConsole(c, '/console/mail'))
consoleRoutes.post('/mail/send', (c) => handleInboxSend(c, '/console/mail'))
consoleRoutes.post('/mail/links', (c) => handleInboxLinks(c, '/console/mail'))

// ノード管理 (/console/nodes)
consoleRoutes.get('/nodes', (c) => renderNodeConsole(c))

// Spotify メディア管理 (/console/spotify*)
consoleRoutes.route('/spotify', spotifyRoutes)
