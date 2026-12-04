import { Hono } from 'hono'
import { html, raw } from 'hono/html'
import { Bindings, initTables, getAuthenticatedSession, getUsEasternTimestamp } from '../../core/context'

export const spotifyRoutes = new Hono<{ Bindings: Bindings }>()

// Spotify 管理コンソール & Serve API 共通ガード（/spotify/* 直接アクセスも含め Cloudflare 管理メンバー限定）
spotifyRoutes.use('*', async (c, next) => {
  const session = await getAuthenticatedSession(c)
  if (!session) {
    const pathname = new URL(c.req.url).pathname
    const accept = c.req.header('Accept') || ''
    const isJsonApi =
      (accept.includes('application/json') && !accept.includes('text/html')) ||
      pathname.endsWith('/serve/token') ||
      pathname.endsWith('/serve/now-playing') ||
      pathname.endsWith('/serve/control') ||
      c.req.query('format') === 'json'
    if (isJsonApi) {
      return c.json({ ok: false, error: 'Cloudflare Admin authentication required' }, 401)
    }
    return c.redirect('/auth/login?next=' + encodeURIComponent(pathname))
  }
  await next()
})

const SPOTIFY_SCOPES = [
  'streaming',
  'user-read-email',
  'user-read-private',
  'user-read-playback-state',
  'user-modify-playback-state',
  'user-read-currently-playing',
  'playlist-read-private',
  'playlist-read-collaborative'
].join(' ')

const REDIRECT_URI = 'https://gc2223.com/spotify/callback'

const DEFAULT_CATALOG = [
  {
    id: 1,
    title: 'Today\'s Top Hits',
    artist: 'Spotify Official',
    spotify_uri: 'spotify:playlist:37i9dQZF1DXcBWIGoYBM5M',
    embed_url: 'https://open.spotify.com/embed/playlist/37i9dQZF1DXcBWIGoYBM5M?utm_source=generator&theme=0',
    category: 'playlist'
  },
  {
    id: 2,
    title: 'Lo-Fi Beats (Work & Coding)',
    artist: 'Spotify Official',
    spotify_uri: 'spotify:playlist:37i9dQZF1DWWQRwui0ExPn',
    embed_url: 'https://open.spotify.com/embed/playlist/37i9dQZF1DWWQRwui0ExPn?utm_source=generator&theme=0',
    category: 'playlist'
  },
  {
    id: 3,
    title: 'Top Tracks Japan',
    artist: 'Spotify Japan',
    spotify_uri: 'spotify:playlist:37i9dQZEVXbKXQ4mDTEBXq',
    embed_url: 'https://open.spotify.com/embed/playlist/37i9dQZEVXbKXQ4mDTEBXq?utm_source=generator&theme=0',
    category: 'playlist'
  },
  {
    id: 4,
    title: 'Synthwave / Cyberpunk Coding',
    artist: 'Spotify Official',
    spotify_uri: 'spotify:playlist:37i9dQZF1DXdLEN7aqioXM',
    embed_url: 'https://open.spotify.com/embed/playlist/37i9dQZF1DXdLEN7aqioXM?utm_source=generator&theme=0',
    category: 'playlist'
  }
]

async function ensureSpotifyTables(db: D1Database) {
  await initTables(db)
  await db.prepare(`CREATE TABLE IF NOT EXISTS spotify_catalog (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    artist TEXT DEFAULT '',
    spotify_uri TEXT NOT NULL,
    embed_url TEXT NOT NULL,
    category TEXT DEFAULT 'track',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`).run()

  const countRow = await db.prepare('SELECT COUNT(*) as cnt FROM spotify_catalog').first<{ cnt: number }>()
  if (!countRow || countRow.cnt === 0) {
    for (const item of DEFAULT_CATALOG) {
      await db.prepare(
        'INSERT INTO spotify_catalog (title, artist, spotify_uri, embed_url, category) VALUES (?, ?, ?, ?, ?)'
      ).bind(item.title, item.artist, item.spotify_uri, item.embed_url, item.category).run()
    }
  }
}

async function getSpotifyCredentials(c: any): Promise<{ clientId: string; clientSecret: string }> {
  await initTables(c.env.DB)
  const idRow = await c.env.DB.prepare('SELECT value FROM agy_configs WHERE key = ?').bind('SPOTIFY_CLIENT_ID').first<{ value: string }>()
  const secRow = await c.env.DB.prepare('SELECT value FROM agy_configs WHERE key = ?').bind('SPOTIFY_CLIENT_SECRET').first<{ value: string }>()
  return {
    clientId: (c.env.SPOTIFY_CLIENT_ID || idRow?.value || '').trim(),
    clientSecret: (c.env.SPOTIFY_CLIENT_SECRET || secRow?.value || '').trim()
  }
}

async function getValidSpotifyAccessToken(c: any): Promise<{ accessToken: string | null; expiresAt: number | null; error?: string }> {
  await initTables(c.env.DB)
  const row = await c.env.DB.prepare(
    'SELECT access_token, refresh_token, expires_at FROM oauth_tokens WHERE provider = ?'
  ).bind('spotify').first<{ access_token: string; refresh_token: string; expires_at: number }>()

  if (!row || !row.access_token) {
    return { accessToken: null, expiresAt: null, error: 'Spotify OAuth not connected yet' }
  }

  if (Date.now() < (row.expires_at || 0) || !row.refresh_token) {
    return { accessToken: row.access_token, expiresAt: row.expires_at }
  }

  const { clientId, clientSecret } = await getSpotifyCredentials(c)
  if (!clientId || !clientSecret) {
    return { accessToken: row.access_token, expiresAt: row.expires_at, error: 'Missing SPOTIFY_CLIENT_ID / SECRET for refresh' }
  }

  const basicAuth = btoa(`${clientId}:${clientSecret}`)
  const refreshRes = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basicAuth}`,
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: row.refresh_token
    })
  }).then(r => r.json() as Promise<any>).catch(() => null)

  if (!refreshRes || !refreshRes.access_token) {
    return { accessToken: null, expiresAt: null, error: 'Failed to refresh Spotify token' }
  }

  const newAccessToken = refreshRes.access_token
  const newRefreshToken = refreshRes.refresh_token || row.refresh_token
  const newExpiresAt = Date.now() + ((refreshRes.expires_in || 3600) - 60) * 1000

  await c.env.DB.prepare(
    'UPDATE oauth_tokens SET access_token = ?, refresh_token = ?, expires_at = ?, updated_at = CURRENT_TIMESTAMP WHERE provider = ?'
  ).bind(newAccessToken, newRefreshToken, newExpiresAt, 'spotify').run()

  return { accessToken: newAccessToken, expiresAt: newExpiresAt }
}

export function normalizeSpotifyUriToEmbed(input: string): { uri: string; embedUrl: string; type: string; id: string } {
  const rawStr = input.trim()
  // e.g. spotify:track:4cOdK2wGLETKBW3PvgPWqT or https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT
  const uriMatch = rawStr.match(/^spotify:(track|playlist|album|artist|episode|show):([a-zA-Z0-9]+)/)
  if (uriMatch) {
    const [, type, id] = uriMatch
    return {
      uri: `spotify:${type}:${id}`,
      embedUrl: `https://open.spotify.com/embed/${type}/${id}?utm_source=generator&theme=0`,
      type,
      id
    }
  }
  const urlMatch = rawStr.match(/open\.spotify\.com\/(?:intl-[a-z]+\/)?(?:embed\/)?(track|playlist|album|artist|episode|show)\/([a-zA-Z0-9]+)/)
  if (urlMatch) {
    const [, type, id] = urlMatch
    return {
      uri: `spotify:${type}:${id}`,
      embedUrl: `https://open.spotify.com/embed/${type}/${id}?utm_source=generator&theme=0`,
      type,
      id
    }
  }
  return {
    uri: 'spotify:playlist:37i9dQZF1DXcBWIGoYBM5M',
    embedUrl: 'https://open.spotify.com/embed/playlist/37i9dQZF1DXcBWIGoYBM5M?utm_source=generator&theme=0',
    type: 'playlist',
    id: '37i9dQZF1DXcBWIGoYBM5M'
  }
}

function getSpotifyBasePath(c: any): '/console/spotify' | '/spotify' {
  const pathname = new URL(c.req.url).pathname
  return pathname.startsWith('/console/spotify') ? '/console/spotify' : '/spotify'
}

function renderSpotifyLayout(
  activePage: 'hub' | 'player' | 'serve',
  connected: boolean,
  sessionEmail: string | null,
  content: any,
  basePath: '/console/spotify' | '/spotify' = '/console/spotify'
) {
  return html`<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Spotify ${activePage.toUpperCase()} | gc2223.com 管理コンソール</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <style>
    :root {
      --spotify-green: #1DB954;
      --spotify-green-hover: #1ed760;
      --spotify-black: #121212;
      --spotify-dark: #181818;
      --spotify-card: #282828;
    }
    body {
      background-color: #090909;
      color: #ffffff;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Hiragino Kaku Gothic ProN", "Noto Sans JP", sans-serif;
    }
    .spotify-gradient {
      background: linear-gradient(180deg, rgba(29, 185, 84, 0.22) 0%, rgba(18, 18, 18, 0.95) 340px, #121212 100%);
    }
    ::-webkit-scrollbar { width: 8px; height: 8px; }
    ::-webkit-scrollbar-track { background: #121212; }
    ::-webkit-scrollbar-thumb { background: #3e3e3e; border-radius: 4px; }
    ::-webkit-scrollbar-thumb:hover { background: #555; }
  </style>
</head>
<body class="min-h-screen flex flex-col">
  <!-- Unified Management Console Top Bar -->
  <div class="bg-[#020617] border-b border-slate-800 px-4 sm:px-6 py-2">
    <div class="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-2 text-xs">
      <div class="flex items-center gap-2 font-bold text-slate-200">
        <a href="/console" class="hover:text-indigo-300 transition">🛠️ gc2223 管理コンソール</a>
        <span class="text-slate-600">/</span>
        <span class="text-[#1DB954]">🎵 Spotify メディア管理</span>
      </div>
      <div class="flex flex-wrap items-center gap-1.5">
        <a href="/console" class="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800">📊 概要</a>
        <a href="/console/mail" class="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-indigo-300 border border-slate-800 font-bold">📥 メールボックス</a>
        <a href="/console/spotify" class="px-2.5 py-1 rounded-lg bg-[#1DB954] text-black font-bold">🎵 Spotify</a>
        <a href="/console/nodes" class="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800">⚡ Node</a>
        <a href="/hub" class="px-2.5 py-1 rounded-lg bg-sky-950/80 hover:bg-sky-900 text-sky-300 border border-sky-800/80 font-bold">🚀 Hub</a>
        <a href="/antigravity" class="px-2.5 py-1 rounded-lg bg-violet-950/80 hover:bg-violet-900 text-violet-300 border border-violet-800/80 font-bold">💻 WebUI</a>
      </div>
    </div>
  </div>
  <!-- Top Navigation Bar (Spotify Web UI Style) -->
  <header class="sticky top-0 z-50 bg-[#000000]/95 backdrop-blur border-b border-[#282828] px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
    <div class="flex items-center gap-3">
      <a href="${basePath}" class="flex items-center gap-2.5 group">
        <div class="w-9 h-9 rounded-full bg-[#1DB954] flex items-center justify-center text-black font-black text-lg shadow-lg shadow-[#1DB954]/20 group-hover:scale-105 transition">
          <svg class="w-5 h-5 fill-current" viewBox="0 0 24 24">
            <path d="M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.521 17.34c-.24.359-.66.48-1.021.24-2.82-1.74-6.36-2.101-10.561-1.141-.418.122-.779-.179-.899-.539-.12-.421.18-.78.54-.9 4.56-1.021 8.52-.6 11.64 1.32.42.18.479.659.301 1.02zm1.44-3.3c-.301.42-.841.6-1.262.3-3.239-1.98-8.159-2.58-11.939-1.38-.479.12-1.02-.12-1.14-.6-.12-.48.12-1.021.6-1.141C9.6 9.9 15 10.561 18.72 12.84c.361.181.54.78.241 1.2zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.301c-.6.179-1.2-.181-1.38-.721-.18-.601.18-1.2.72-1.381 4.26-1.26 11.28-1.02 15.721 1.621.539.3.719 1.02.419 1.56-.299.421-1.02.599-1.559.3z"/>
          </svg>
        </div>
        <div>
          <span class="font-bold text-white tracking-tight text-base">gc2223.com <span class="text-[#1DB954]">${basePath}</span></span>
          <span class="block text-[10px] text-[#b3b3b3] font-mono">Web Playback SDK &amp; Edge Media Server</span>
        </div>
      </a>
    </div>

    <nav class="flex flex-wrap items-center gap-2 text-xs font-medium">
      <a href="${basePath}" class="px-4 py-2 rounded-full transition flex items-center gap-1.5 ${activePage === 'hub' ? 'bg-white text-black font-bold' : 'bg-[#282828] text-[#b3b3b3] hover:text-white hover:bg-[#333333]'}">
        <span>🏠</span> <span>Overview</span>
      </a>
      <a href="${basePath}/player" class="px-4 py-2 rounded-full transition flex items-center gap-1.5 ${activePage === 'player' ? 'bg-[#1DB954] text-black font-bold shadow-md shadow-[#1DB954]/20' : 'bg-[#282828] text-[#b3b3b3] hover:text-white hover:bg-[#333333]'}">
        <span>▶️</span> <span>Web Player</span>
      </a>
      <a href="${basePath}/serve" class="px-4 py-2 rounded-full transition flex items-center gap-1.5 ${activePage === 'serve' ? 'bg-[#1DB954] text-black font-bold shadow-md shadow-[#1DB954]/20' : 'bg-[#282828] text-[#b3b3b3] hover:text-white hover:bg-[#333333]'}">
        <span>📡</span> <span>Serve &amp; API</span>
      </a>
      <div class="h-4 w-[1px] bg-[#282828] mx-1 hidden sm:block"></div>
      ${connected ? html`
        <span class="px-3 py-1.5 rounded-full bg-[#1DB954]/15 border border-[#1DB954]/40 text-[#1DB954] text-[11px] font-mono flex items-center gap-1.5">
          <span class="w-2 h-2 rounded-full bg-[#1DB954] animate-pulse"></span> Spotify OAuth Connected
        </span>
      ` : html`
        <a href="${basePath}/auth/login?next=${encodeURIComponent(`${basePath}/player`)}" class="px-3.5 py-1.5 rounded-full bg-[#1DB954] hover:bg-[#1ed760] text-black font-bold text-[11px] transition">
          🔗 Connect Spotify OAuth
        </a>
      `}
      <a href="/" class="px-3 py-1.5 rounded-full bg-[#181818] border border-[#282828] text-[#b3b3b3] hover:text-white text-[11px]">
        ↗ Portal
      </a>
    </nav>
  </header>

  <!-- Main Workspace -->
  <main class="flex-1 spotify-gradient">
    <div class="max-w-6xl mx-auto px-4 sm:px-6 py-6">
      ${content}
    </div>
  </main>

  <!-- Footer -->
  <footer class="bg-[#000000] border-t border-[#282828] px-6 py-4 text-xs text-[#b3b3b3] flex flex-wrap justify-between items-center gap-2 font-mono">
    <div>GlobalCommerce2223 LLC &amp; 満電気工事 | Management Console Media Gateway (gc2223.com${basePath})</div>
    <div class="flex items-center gap-4">
      <span>Session: ${sessionEmail || 'Public Guest'}</span>
      <span>${getUsEasternTimestamp()}</span>
    </div>
  </footer>
</body>
</html>`
}

// ============================================================================
// 1. /spotify & /spotify/ — Spotify Hub Overview & Setup Page
// ============================================================================
spotifyRoutes.get('/', async (c) => {
  await ensureSpotifyTables(c.env.DB)
  const basePath = getSpotifyBasePath(c)
  const session = await getAuthenticatedSession(c)
  const { clientId, clientSecret } = await getSpotifyCredentials(c)
  const tokenInfo = await getValidSpotifyAccessToken(c)
  const connected = !!tokenInfo.accessToken
  const catalog = await c.env.DB.prepare('SELECT * FROM spotify_catalog ORDER BY id ASC').all()
  const items = (catalog.results || []) as any[]
  const savedMsg = c.req.query('saved')

  return c.html(renderSpotifyLayout('hub', connected, session?.email || null, html`
    <div class="space-y-6">
      ${savedMsg ? html`
        <div class="bg-[#1DB954]/20 border border-[#1DB954] text-white px-4 py-3 rounded-xl text-sm flex items-center justify-between">
          <span>✅ 設定・カタログを更新しました (${savedMsg})</span>
          <a href="${basePath}" class="text-xs underline text-[#1DB954]">閉じる</a>
        </div>
      ` : ''}

      <!-- Hero Banner -->
      <div class="bg-gradient-to-r from-[#1DB954]/25 via-[#181818] to-[#181818] border border-[#282828] rounded-2xl p-6 sm:p-8 flex flex-col md:flex-row justify-between items-start md:items-center gap-6">
        <div class="space-y-2 max-w-2xl">
          <div class="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#1DB954]/20 text-[#1DB954] text-xs font-bold uppercase tracking-wider">
            Spotify Web Platform &amp; Edge Server
          </div>
          <h1 class="text-2xl sm:text-3xl font-black tracking-tight text-white">
            gc2223.com${basePath} 統合メディアコンソール
          </h1>
          <p class="text-sm text-[#b3b3b3] leading-relaxed">
            Spotify公式の <strong>Web Playback SDK / IFrame Player (<code>${basePath}/player</code>)</strong> と、エッジ配信・OAuthトークン自動更新・リモート再生制御を担う <strong>Serve API (<code>${basePath}/serve</code>)</strong> を管理コンソールへ統合したサーバー基盤です。
          </p>
        </div>
        <div class="flex flex-wrap gap-3">
          <a href="${basePath}/player" class="px-6 py-3 rounded-full bg-[#1DB954] hover:bg-[#1ed760] text-black font-bold text-sm transition shadow-lg shadow-[#1DB954]/25 flex items-center gap-2">
            <span>▶️</span> <span>Player を開く</span>
          </a>
          <a href="${basePath}/serve" class="px-6 py-3 rounded-full bg-white hover:bg-gray-200 text-black font-bold text-sm transition flex items-center gap-2">
            <span>📡</span> <span>Serve コンソール</span>
          </a>
        </div>
      </div>

      <!-- Architecture & Endpoints Grid -->
      <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
        <a href="${basePath}/player" class="bg-[#181818] hover:bg-[#242424] border border-[#282828] rounded-2xl p-5 transition group">
          <div class="w-10 h-10 rounded-xl bg-[#1DB954]/20 text-[#1DB954] flex items-center justify-center font-bold text-lg mb-3 group-hover:scale-110 transition">▶️</div>
          <h2 class="font-bold text-base text-white mb-1">${basePath}/player</h2>
          <p class="text-xs text-[#b3b3b3] leading-relaxed">
            Spotify公式Web Player互換UI。IFrame APIによる即時再生と、Web Playback SDK (Spotify Connectデバイス化・リアルタイム再生制御) の両方に対応。
          </p>
        </a>

        <a href="${basePath}/serve" class="bg-[#181818] hover:bg-[#242424] border border-[#282828] rounded-2xl p-5 transition group">
          <div class="w-10 h-10 rounded-xl bg-[#1DB954]/20 text-[#1DB954] flex items-center justify-center font-bold text-lg mb-3 group-hover:scale-110 transition">📡</div>
          <h2 class="font-bold text-base text-white mb-1">${basePath}/serve</h2>
          <p class="text-xs text-[#b3b3b3] leading-relaxed">
            トラック・プレイリスト配信サーバー＆CLI/APIゲートウェイ。Now Playing取得、リモート再生操作、D1カタログ管理、OAuthトークン配信を提供。
          </p>
        </a>

        <div class="bg-[#181818] border border-[#282828] rounded-2xl p-5">
          <div class="w-10 h-10 rounded-xl bg-[#1DB954]/20 text-[#1DB954] flex items-center justify-center font-bold text-lg mb-3">🔐</div>
          <h2 class="font-bold text-base text-white mb-1">/spotify/callback</h2>
          <p class="text-xs text-[#b3b3b3] leading-relaxed mb-2">
            Spotify Developer Dashboard 登録用 OAuth 2.0 Redirect URI。Cloudflare D1 に Refresh Token を安全に保存し自動更新します。
          </p>
          <code class="block bg-[#000000] border border-[#333] rounded px-2.5 py-1.5 text-[11px] text-[#1DB954] font-mono select-all">${REDIRECT_URI}</code>
        </div>
      </div>

      <!-- Featured Catalog Preview -->
      <div class="bg-[#181818] border border-[#282828] rounded-2xl p-6 space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 class="text-lg font-bold text-white">🎵 登録済みプレイリスト・トラック (D1 Serve Catalog)</h2>
            <p class="text-xs text-[#b3b3b3]">クリックすると <code>${basePath}/player</code> で即座に再生します</p>
          </div>
          <a href="${basePath}/serve" class="text-xs text-[#1DB954] hover:underline font-mono">+ カタログ追加・API確認 (${basePath}/serve) →</a>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          ${items.map((item) => html`
            <a href="${basePath}/player?uri=${encodeURIComponent(item.spotify_uri)}" class="bg-[#242424] hover:bg-[#2e2e2e] border border-[#333333] rounded-xl p-4 transition flex flex-col justify-between gap-3 group">
              <div>
                <div class="flex items-center justify-between gap-2 mb-2">
                  <span class="text-[10px] uppercase font-mono px-2 py-0.5 rounded bg-[#1DB954]/20 text-[#1DB954]">${item.category}</span>
                  <span class="w-8 h-8 rounded-full bg-[#1DB954] text-black flex items-center justify-center opacity-80 group-hover:opacity-100 group-hover:scale-105 transition font-bold text-xs">▶</span>
                </div>
                <div class="font-bold text-sm text-white truncate">${item.title}</div>
                <div class="text-xs text-[#b3b3b3] truncate">${item.artist}</div>
              </div>
              <div class="text-[10px] text-[#888] font-mono truncate">${item.spotify_uri}</div>
            </a>
          `)}
        </div>
      </div>

      <!-- CLI & OAuth Configuration Section -->
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div class="bg-[#181818] border border-[#282828] rounded-2xl p-6 space-y-4">
          <h3 class="text-base font-bold text-white flex items-center gap-2">
            <span>⚙️</span> <span>Spotify API クレデンシャル状態</span>
          </h3>
          <div class="space-y-2 text-xs font-mono">
            <div class="flex justify-between py-2 border-b border-[#282828]">
              <span class="text-[#b3b3b3]">SPOTIFY_CLIENT_ID:</span>
              <span class="${clientId ? 'text-[#1DB954]' : 'text-yellow-400'}">${clientId ? `${clientId.slice(0, 8)}... (設定済)` : '未設定 (IFrame再生のみ有効)'}</span>
            </div>
            <div class="flex justify-between py-2 border-b border-[#282828]">
              <span class="text-[#b3b3b3]">SPOTIFY_CLIENT_SECRET:</span>
              <span class="${clientSecret ? 'text-[#1DB954]' : 'text-yellow-400'}">${clientSecret ? '******** (設定済)' : '未設定'}</span>
            </div>
            <div class="flex justify-between py-2 border-b border-[#282828]">
              <span class="text-[#b3b3b3]">Redirect URI:</span>
              <span class="text-white select-all">${REDIRECT_URI}</span>
            </div>
            <div class="flex justify-between py-2">
              <span class="text-[#b3b3b3]">OAuth Token (D1):</span>
              <span class="${connected ? 'text-[#1DB954]' : 'text-[#b3b3b3]'}">${connected ? 'Connected & Active' : 'Not Connected'}</span>
            </div>
          </div>

          <div class="bg-[#121212] border border-[#282828] rounded-xl p-4 space-y-2">
            <div class="text-xs font-bold text-[#1DB954] font-mono">💻 CLI からのシークレット登録コマンド (Wrangler)</div>
            <pre class="text-[11px] text-[#b3b3b3] font-mono overflow-x-auto leading-relaxed">cd ~/gc2223_workspace/cloudflare/flareworker
npx wrangler secret put SPOTIFY_CLIENT_ID
npx wrangler secret put SPOTIFY_CLIENT_SECRET</pre>
          </div>
        </div>

        <div class="bg-[#181818] border border-[#282828] rounded-2xl p-6 space-y-4">
          <h3 class="text-base font-bold text-white flex items-center gap-2">
            <span>🔑</span> <span>D1 クレデンシャル登録 (管理者セッションまたはCLIトークン)</span>
          </h3>
          <form method="POST" action="${basePath}/config" class="space-y-3 text-xs">
            <div>
              <label class="block text-[#b3b3b3] mb-1 font-mono">SPOTIFY_CLIENT_ID</label>
              <input type="text" name="client_id" value="${clientId}" placeholder="Spotify Developer Client ID" class="w-full bg-[#121212] border border-[#333] rounded-lg px-3 py-2 text-white font-mono focus:border-[#1DB954] focus:outline-none" />
            </div>
            <div>
              <label class="block text-[#b3b3b3] mb-1 font-mono">SPOTIFY_CLIENT_SECRET</label>
              <input type="password" name="client_secret" value="${clientSecret}" placeholder="Spotify Developer Client Secret" class="w-full bg-[#121212] border border-[#333] rounded-lg px-3 py-2 text-white font-mono focus:border-[#1DB954] focus:outline-none" />
            </div>
            <div class="flex flex-wrap gap-3 pt-2">
              <button type="submit" class="px-5 py-2.5 rounded-full bg-[#1DB954] hover:bg-[#1ed760] text-black font-bold transition">
                💾 D1 に保存して連携準備
              </button>
              <a href="${basePath}/auth/login?next=${encodeURIComponent(`${basePath}/player`)}" class="px-5 py-2.5 rounded-full bg-[#282828] hover:bg-[#333] text-white font-bold transition">
                🔗 Spotify OAuth 認可へ進む
              </a>
            </div>
          </form>
        </div>
      </div>
    </div>
  `, basePath))
})

// Save Spotify Client ID/Secret into D1 agy_configs
spotifyRoutes.post('/config', async (c) => {
  await ensureSpotifyTables(c.env.DB)
  const basePath = getSpotifyBasePath(c)
  const session = await getAuthenticatedSession(c)
  if (!session) {
    return c.redirect('/auth/login?next=' + encodeURIComponent(basePath))
  }
  const body = await c.req.parseBody()
  const clientId = String(body['client_id'] || '').trim()
  const clientSecret = String(body['client_secret'] || '').trim()

  if (clientId) {
    await c.env.DB.prepare(
      'INSERT INTO agy_configs (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP'
    ).bind('SPOTIFY_CLIENT_ID', clientId).run()
  }
  if (clientSecret) {
    await c.env.DB.prepare(
      'INSERT INTO agy_configs (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP'
    ).bind('SPOTIFY_CLIENT_SECRET', clientSecret).run()
  }
  return c.redirect(`${basePath}?saved=credentials`)
})

// ============================================================================
// 2. Spotify OAuth 2.0 Flow (/spotify/auth/login & /spotify/callback)
// ============================================================================
spotifyRoutes.get('/auth/login', async (c) => {
  const basePath = getSpotifyBasePath(c)
  const { clientId } = await getSpotifyCredentials(c)
  if (!clientId) {
    return c.html(renderSpotifyLayout('hub', false, null, html`
      <div class="bg-[#181818] border border-yellow-500/40 rounded-2xl p-6 space-y-4">
        <h2 class="text-lg font-bold text-yellow-400">⚠️ SPOTIFY_CLIENT_ID が未設定です</h2>
        <p class="text-sm text-[#b3b3b3]">
          Spotify OAuth 連携を開始する前に、<code>wrangler secret put SPOTIFY_CLIENT_ID</code> または <a href="${basePath}" class="text-[#1DB954] underline">${basePath} 設定画面</a> から Client ID と Client Secret を登録してください。
          <br>※ OAuth 未連携でも <a href="${basePath}/player" class="text-[#1DB954] underline">${basePath}/player</a> の IFrame プレイヤーおよび <a href="${basePath}/serve" class="text-[#1DB954] underline">${basePath}/serve</a> のカタログ配信はそのままご利用いただけます。
        </p>
        <a href="${basePath}" class="inline-block px-5 py-2.5 rounded-full bg-[#1DB954] text-black font-bold text-xs">← ${basePath} に戻る</a>
      </div>
    `, basePath), 400)
  }

  const nextPath = c.req.query('next') || `${basePath}/player`
  const params = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: REDIRECT_URI,
    scope: SPOTIFY_SCOPES,
    state: nextPath,
    show_dialog: 'true'
  })
  return c.redirect(`https://accounts.spotify.com/authorize?${params.toString()}`)
})

spotifyRoutes.get('/callback', async (c) => {
  await ensureSpotifyTables(c.env.DB)
  const code = c.req.query('code')
  const state = c.req.query('state') || '/spotify/player'
  const err = c.req.query('error')

  if (err || !code) {
    return c.text(`Spotify OAuth Error: ${err || 'missing_code'}`, 400)
  }

  const { clientId, clientSecret } = await getSpotifyCredentials(c)
  if (!clientId || !clientSecret) {
    return c.text('Missing SPOTIFY_CLIENT_ID or SPOTIFY_CLIENT_SECRET', 500)
  }

  const basicAuth = btoa(`${clientId}:${clientSecret}`)
  const tokenRes = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basicAuth}`,
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT_URI
    })
  }).then(r => r.json() as Promise<any>)

  if (!tokenRes.access_token) {
    return c.json({ error: 'Spotify token exchange failed', details: tokenRes }, 401)
  }

  const expiresAt = Date.now() + ((tokenRes.expires_in || 3600) - 60) * 1000
  const existing = await c.env.DB.prepare('SELECT refresh_token FROM oauth_tokens WHERE provider = ?').bind('spotify').first<{ refresh_token: string }>()
  const refreshToken = tokenRes.refresh_token || existing?.refresh_token || ''

  await c.env.DB.prepare(
    'INSERT OR REPLACE INTO oauth_tokens (provider, access_token, refresh_token, expires_at, updated_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)'
  ).bind('spotify', tokenRes.access_token, refreshToken, expiresAt).run()

  const redirectTarget =
    state.startsWith('/spotify') || state.startsWith('/console/spotify')
      ? state
      : '/console/spotify/player'
  return c.redirect(redirectTarget)
})

// ============================================================================
// 3. /spotify/player & /console/spotify/player — Official-Style Spotify Web Player
// ============================================================================
spotifyRoutes.get('/player', async (c) => {
  await ensureSpotifyTables(c.env.DB)
  const basePath = getSpotifyBasePath(c)
  const session = await getAuthenticatedSession(c)
  const tokenInfo = await getValidSpotifyAccessToken(c)
  const connected = !!tokenInfo.accessToken
  const queryUri = c.req.query('uri') || 'spotify:playlist:37i9dQZF1DXcBWIGoYBM5M'
  const activeTarget = normalizeSpotifyUriToEmbed(queryUri)

  const catalog = await c.env.DB.prepare('SELECT * FROM spotify_catalog ORDER BY id ASC').all()
  const items = (catalog.results || []) as any[]

  return c.html(renderSpotifyLayout('player', connected, session?.email || null, html`
    <div class="grid grid-cols-1 lg:grid-cols-12 gap-6">
      <!-- Left Sidebar: Library & Quick URI Selector -->
      <aside class="lg:col-span-4 bg-[#121212] border border-[#282828] rounded-2xl p-4 flex flex-col justify-between space-y-4">
        <div class="space-y-4">
          <div class="flex items-center justify-between border-b border-[#282828] pb-3">
            <h2 class="font-bold text-sm text-[#b3b3b3] flex items-center gap-2">
              <span>📚</span> <span>Your Library / Serve Catalog</span>
            </h2>
            <a href="${basePath}/serve" class="text-[11px] bg-[#282828] hover:bg-[#333] text-white px-2.5 py-1 rounded-full transition">+ 追加</a>
          </div>

          <!-- Custom Spotify URI / URL Loader -->
          <form onsubmit="loadCustomUri(event)" class="space-y-2">
            <label class="block text-[11px] text-[#b3b3b3] font-mono">Spotify URI または URL を直接再生</label>
            <div class="flex gap-2">
              <input id="customUriInput" type="text" value="${activeTarget.uri}" placeholder="spotify:track:... or https://open.spotify.com/..." class="flex-1 bg-[#181818] border border-[#333] rounded-lg px-3 py-1.5 text-xs text-white font-mono focus:border-[#1DB954] focus:outline-none" />
              <button type="submit" class="bg-[#1DB954] hover:bg-[#1ed760] text-black font-bold px-3.5 py-1.5 rounded-lg text-xs transition">
                再生
              </button>
            </div>
          </form>

          <!-- Saved Playlist / Track List -->
          <div class="space-y-2 max-h-[420px] overflow-y-auto pr-1">
            ${items.map((item) => html`
              <button
                type="button"
                onclick="switchTrack('${item.spotify_uri}', '${item.title.replace(/'/g, "\\'")}', '${item.artist.replace(/'/g, "\\'")}')"
                class="w-full text-left bg-[#181818] hover:bg-[#282828] border border-[#242424] rounded-xl p-3 transition flex items-center justify-between gap-3 group"
              >
                <div class="min-w-0">
                  <div class="font-bold text-xs text-white truncate group-hover:text-[#1DB954] transition">${item.title}</div>
                  <div class="text-[11px] text-[#b3b3b3] truncate">${item.artist} • <span class="font-mono text-[10px] text-[#888]">${item.category}</span></div>
                </div>
                <span class="w-7 h-7 rounded-full bg-[#1DB954] text-black flex items-center justify-center font-bold text-xs shrink-0">▶</span>
              </button>
            `)}
          </div>
        </div>

        <!-- Spotify Connect Web Playback SDK Status Box -->
        <div class="bg-[#181818] border border-[#282828] rounded-xl p-3.5 space-y-2">
          <div class="flex items-center justify-between">
            <span class="text-xs font-bold text-white flex items-center gap-1.5">
              <span id="sdkDot" class="w-2 h-2 rounded-full ${connected ? 'bg-[#1DB954]' : 'bg-gray-500'}"></span>
              <span>Spotify Web Playback SDK</span>
            </span>
            <span id="sdkStatusBadge" class="text-[10px] font-mono text-[#1DB954]">${connected ? 'Ready' : 'Guest Embed Mode'}</span>
          </div>
          <p class="text-[11px] text-[#b3b3b3] leading-relaxed">
            ${connected
              ? 'Spotify Premium OAuth 接続済み。ブラウザ自体が Spotify Connect デバイス (gc2223.com Web Player) として動作します。'
              : 'OAuth 未接続でも右側の Spotify IFrame API プレイヤーで全プレイリスト・楽曲を再生できます。'}
          </p>
        </div>
      </aside>

      <!-- Main Stage: Spotify Embed IFrame API + Web Playback SDK Controller -->
      <section class="lg:col-span-8 space-y-5">
        <!-- Main Spotify Embed Container -->
        <div class="bg-[#181818] border border-[#282828] rounded-2xl p-5 space-y-4 shadow-2xl">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span class="text-[10px] font-mono uppercase tracking-wider text-[#1DB954] bg-[#1DB954]/15 px-2.5 py-0.5 rounded-full">Active Stream</span>
              <h1 id="nowPlayingTitle" class="text-xl font-black text-white mt-1">Spotify Web Player</h1>
              <p id="nowPlayingUri" class="text-xs text-[#b3b3b3] font-mono">${activeTarget.uri}</p>
            </div>
            <div class="flex items-center gap-2">
              <button type="button" onclick="toggleEmbedPlay()" class="px-4 py-2 rounded-full bg-[#1DB954] hover:bg-[#1ed760] text-black font-bold text-xs transition">
                ⏯ Play / Pause
              </button>
              <a id="openInSpotifyBtn" href="https://open.spotify.com/${activeTarget.type}/${activeTarget.id}" target="_blank" rel="noopener" class="px-3.5 py-2 rounded-full bg-[#282828] hover:bg-[#333] text-white text-xs font-mono transition">
                ↗ open.spotify.com
              </a>
            </div>
          </div>

          <!-- Official Spotify IFrame API Mount Point -->
          <div class="w-full rounded-xl overflow-hidden bg-[#000000] min-h-[380px] flex items-center justify-center">
            <div id="embed-iframe" class="w-full"></div>
          </div>
        </div>

        <!-- Remote Control & Now Playing Bar (Connects to /spotify/serve/control & Web Playback SDK) -->
        <div class="bg-[#181818] border border-[#282828] rounded-2xl p-5 space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 class="text-sm font-bold text-white flex items-center gap-2">
                <span>🎛️</span> <span>Spotify Connect リモートコントロール &amp; ステータス</span>
              </h3>
              <p class="text-xs text-[#b3b3b3]"><code>/spotify/serve/control</code> 経由または Web Playback SDK でアクティブデバイスを操作します</p>
            </div>
            <button type="button" onclick="fetchNowPlaying()" class="px-3 py-1.5 rounded-lg bg-[#282828] hover:bg-[#333] text-xs font-mono text-[#1DB954] transition">
              🔄 再生状態を同期
            </button>
          </div>

          <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <button type="button" onclick="sendRemoteCommand('previous')" class="bg-[#242424] hover:bg-[#333] border border-[#333] rounded-xl py-2.5 text-xs font-bold text-white transition">
              ⏮ Previous
            </button>
            <button type="button" onclick="sendRemoteCommand('play')" class="bg-[#1DB954] hover:bg-[#1ed760] rounded-xl py-2.5 text-xs font-bold text-black transition">
              ▶ Play / Resume
            </button>
            <button type="button" onclick="sendRemoteCommand('pause')" class="bg-[#242424] hover:bg-[#333] border border-[#333] rounded-xl py-2.5 text-xs font-bold text-white transition">
              ⏸ Pause
            </button>
            <button type="button" onclick="sendRemoteCommand('next')" class="bg-[#242424] hover:bg-[#333] border border-[#333] rounded-xl py-2.5 text-xs font-bold text-white transition">
              ⏭ Next
            </button>
          </div>

          <pre id="remoteStatusOutput" class="bg-[#0c0c0c] border border-[#282828] rounded-xl p-3.5 text-[11px] font-mono text-[#1DB954] overflow-x-auto max-h-44">Waiting for playback telemetry...</pre>
        </div>
      </section>
    </div>

    <!-- Spotify Official IFrame API + Web Playback SDK Scripts -->
    <script src="https://open.spotify.com/embed/iframe-api/v1" async></script>
    ${connected ? html`<script src="https://sdk.scdn.co/spotify-player.js"></script>` : ''}
    <script>
      const SPOTIFY_BASE_PATH = ${raw(JSON.stringify(basePath))};
      let embedController = null;
      let currentUri = ${raw(JSON.stringify(activeTarget.uri))};

      window.onSpotifyIframeApiReady = (IFrameAPI) => {
        const element = document.getElementById('embed-iframe');
        const options = {
          uri: currentUri,
          width: '100%',
          height: 380,
          theme: 'dark'
        };
        IFrameAPI.createController(element, options, (EmbedController) => {
          embedController = EmbedController;
          embedController.addListener('playback_update', (e) => {
            const out = document.getElementById('remoteStatusOutput');
            if (out && e && e.data) {
              out.textContent = JSON.stringify({
                engine: 'Spotify IFrame API',
                uri: currentUri,
                isPaused: e.data.isPaused,
                position_ms: e.data.position,
                duration_ms: e.data.duration
              }, null, 2);
            }
          });
        });
      };

      function switchTrack(uri, title, artist) {
        currentUri = uri;
        document.getElementById('customUriInput').value = uri;
        document.getElementById('nowPlayingTitle').textContent = title ? (title + (artist ? ' — ' + artist : '')) : 'Spotify Web Player';
        document.getElementById('nowPlayingUri').textContent = uri;
        if (embedController) {
          embedController.loadUri(uri);
          embedController.play();
        } else {
          window.location.href = SPOTIFY_BASE_PATH + '/player?uri=' + encodeURIComponent(uri);
        }
      }

      function loadCustomUri(e) {
        e.preventDefault();
        const rawVal = document.getElementById('customUriInput').value.trim();
        if (!rawVal) return;
        // Convert https://open.spotify.com/{type}/{id} to spotify:{type}:{id}
        const m = rawVal.match(/open\\.spotify\\.com\\/(?:intl-[a-z]+\\/)?(?:embed\\/)?(track|playlist|album|artist|episode|show)\\/([a-zA-Z0-9]+)/);
        const normalized = m ? ('spotify:' + m[1] + ':' + m[2]) : rawVal;
        switchTrack(normalized, 'Custom Selection', normalized);
      }

      function toggleEmbedPlay() {
        if (embedController) {
          embedController.togglePlay();
        }
      }

      async function fetchNowPlaying() {
        const out = document.getElementById('remoteStatusOutput');
        try {
          const res = await fetch('/spotify/serve/now-playing');
          const data = await res.json();
          out.textContent = JSON.stringify(data, null, 2);
        } catch (err) {
          out.textContent = 'Error fetching /spotify/serve/now-playing: ' + err;
        }
      }

      async function sendRemoteCommand(action) {
        if (embedController && (action === 'play' || action === 'pause')) {
          embedController.togglePlay();
        }
        const out = document.getElementById('remoteStatusOutput');
        try {
          const res = await fetch('/spotify/serve/control', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action, uri: currentUri })
          });
          const data = await res.json();
          out.textContent = JSON.stringify(data, null, 2);
        } catch (err) {
          out.textContent = 'Remote command error: ' + err;
        }
      }

      window.onSpotifyWebPlaybackSDKReady = async () => {
        try {
          const tokRes = await fetch('/spotify/serve/token');
          if (!tokRes.ok) return;
          const tokData = await tokRes.json();
          if (!tokData.access_token) return;

          const player = new Spotify.Player({
            name: 'gc2223.com Web Player',
            getOAuthToken: cb => { cb(tokData.access_token); },
            volume: 0.8
          });

          player.addListener('ready', ({ device_id }) => {
            const badge = document.getElementById('sdkStatusBadge');
            if (badge) badge.textContent = 'Device ID: ' + device_id.slice(0, 8) + '...';
          });

          player.addListener('player_state_changed', state => {
            if (!state) return;
            const track = state.track_window?.current_track;
            if (track) {
              document.getElementById('nowPlayingTitle').textContent = track.name + ' — ' + track.artists.map(a => a.name).join(', ');
              document.getElementById('nowPlayingUri').textContent = track.uri;
            }
          });

          player.connect();
        } catch (e) {}
      };
    </script>
  `, basePath))
})

// ============================================================================
// 4. /spotify/serve & /console/spotify/serve — Spotify Serve Console & JSON API
// ============================================================================
spotifyRoutes.get('/serve', async (c) => {
  await ensureSpotifyTables(c.env.DB)
  const basePath = getSpotifyBasePath(c)
  const accept = c.req.header('Accept') || ''
  const format = c.req.query('format')

  const catalogRes = await c.env.DB.prepare('SELECT * FROM spotify_catalog ORDER BY id ASC').all()
  const items = (catalogRes.results || []) as any[]
  const tokenInfo = await getValidSpotifyAccessToken(c)
  const connected = !!tokenInfo.accessToken

  // When called via curl / API client or ?format=json, return structured JSON directly
  if (format === 'json' || (!accept.includes('text/html') && accept.includes('application/json'))) {
    return c.json({
      service: 'gc2223.com Spotify Serve Gateway',
      status: 'operational',
      oauth_connected: connected,
      token_expires_at: tokenInfo.expiresAt,
      endpoints: {
        player_ui: `https://gc2223.com${basePath}/player`,
        serve_ui: `https://gc2223.com${basePath}/serve`,
        serve_json: `https://gc2223.com${basePath}/serve?format=json`,
        now_playing: `https://gc2223.com${basePath}/serve/now-playing`,
        playback_control: `https://gc2223.com${basePath}/serve/control`,
        token_endpoint: `https://gc2223.com${basePath}/serve/token`
      },
      catalog: items,
      timestamp_est: getUsEasternTimestamp()
    })
  }

  const session = await getAuthenticatedSession(c)

  return c.html(renderSpotifyLayout('serve', connected, session?.email || null, html`
    <div class="space-y-6">
      <!-- Header Info -->
      <div class="bg-[#181818] border border-[#282828] rounded-2xl p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <span class="text-[11px] font-mono uppercase text-[#1DB954] bg-[#1DB954]/15 px-2.5 py-0.5 rounded-full">Edge Media Server</span>
          <h1 class="text-2xl font-black text-white mt-1">${basePath}/serve — 配信・API・リモート制御サーバー</h1>
          <p class="text-xs text-[#b3b3b3] mt-1">
            Cloudflare Workers + D1 上で稼働する Spotify カタログ配信・Web API プロキシ・リモート再生制御エンドポイントです。
          </p>
        </div>
        <div class="flex gap-2">
          <a href="${basePath}/serve?format=json" target="_blank" class="px-4 py-2 rounded-full bg-[#282828] hover:bg-[#333] text-xs font-mono text-[#1DB954] border border-[#333] transition">
            { } JSON API を表示
          </a>
          <a href="${basePath}/player" class="px-4 py-2 rounded-full bg-[#1DB954] hover:bg-[#1ed760] text-xs font-bold text-black transition">
            ▶️ Player で再生
          </a>
        </div>
      </div>

      <!-- Add to Serve Catalog & Catalog Table -->
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div class="lg:col-span-5 bg-[#181818] border border-[#282828] rounded-2xl p-5 space-y-4">
          <h2 class="text-base font-bold text-white">➕ Serve カタログへ楽曲・プレイリストを追加</h2>
          <form method="POST" action="${basePath}/serve/catalog" class="space-y-3 text-xs">
            <div>
              <label class="block text-[#b3b3b3] mb-1">タイトル (曲名 / プレイリスト名)</label>
              <input type="text" name="title" required placeholder="例: Night Drive Synthwave" class="w-full bg-[#121212] border border-[#333] rounded-lg px-3 py-2 text-white focus:border-[#1DB954] focus:outline-none" />
            </div>
            <div>
              <label class="block text-[#b3b3b3] mb-1">アーティスト / 作成者</label>
              <input type="text" name="artist" placeholder="例: GlobalCommerce2223" class="w-full bg-[#121212] border border-[#333] rounded-lg px-3 py-2 text-white focus:border-[#1DB954] focus:outline-none" />
            </div>
            <div>
              <label class="block text-[#b3b3b3] mb-1">Spotify URI または URL</label>
              <input type="text" name="spotify_uri" required placeholder="spotify:track:... または https://open.spotify.com/..." class="w-full bg-[#121212] border border-[#333] rounded-lg px-3 py-2 text-white font-mono focus:border-[#1DB954] focus:outline-none" />
            </div>
            <button type="submit" class="w-full py-2.5 rounded-full bg-[#1DB954] hover:bg-[#1ed760] text-black font-bold transition">
              📡 Serve カタログに登録
            </button>
          </form>
        </div>

        <div class="lg:col-span-7 bg-[#181818] border border-[#282828] rounded-2xl p-5 space-y-4">
          <h2 class="text-base font-bold text-white">📋 配信中カタログ一覧 (D1: <code>spotify_catalog</code>)</h2>
          <div class="space-y-2 max-h-[340px] overflow-y-auto">
            ${items.map((item) => html`
              <div class="bg-[#121212] border border-[#282828] rounded-xl p-3 flex items-center justify-between gap-3">
                <div class="min-w-0">
                  <div class="font-bold text-xs text-white truncate">${item.title} <span class="text-[#b3b3b3] font-normal">— ${item.artist}</span></div>
                  <div class="text-[11px] text-[#1DB954] font-mono truncate">${item.spotify_uri}</div>
                </div>
                <div class="flex items-center gap-2 shrink-0">
                  <a href="${basePath}/player?uri=${encodeURIComponent(item.spotify_uri)}" class="px-3 py-1 rounded-full bg-[#1DB954] text-black font-bold text-[11px]">▶ Play</a>
                  <form method="POST" action="${basePath}/serve/catalog/delete" class="inline">
                    <input type="hidden" name="id" value="${item.id}" />
                    <button type="submit" class="px-2.5 py-1 rounded-full bg-[#282828] hover:bg-red-900/60 text-[#b3b3b3] hover:text-white text-[11px]">削除</button>
                  </form>
                </div>
              </div>
            `)}
          </div>
        </div>
      </div>

      <!-- CLI / API Reference Box -->
      <div class="bg-[#181818] border border-[#282828] rounded-2xl p-6 space-y-4">
        <h2 class="text-base font-bold text-white font-mono">💻 CLI 運用コマンド &amp; エンドポイント仕様</h2>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs font-mono">
          <div class="bg-[#121212] border border-[#282828] rounded-xl p-4 space-y-2">
            <div class="text-[#1DB954] font-bold">1. カタログ &amp; サーバーステータス取得 (GET)</div>
            <pre class="text-[#b3b3b3] overflow-x-auto">curl -s https://gc2223.com/spotify/serve?format=json | jq .</pre>
          </div>
          <div class="bg-[#121212] border border-[#282828] rounded-xl p-4 space-y-2">
            <div class="text-[#1DB954] font-bold">2. 現在再生中のトラック取得 (GET)</div>
            <pre class="text-[#b3b3b3] overflow-x-auto">curl -s https://gc2223.com/spotify/serve/now-playing | jq .</pre>
          </div>
          <div class="bg-[#121212] border border-[#282828] rounded-xl p-4 space-y-2">
            <div class="text-[#1DB954] font-bold">3. CLI からリモート再生・一時停止・スキップ制御 (POST)</div>
            <pre class="text-[#b3b3b3] overflow-x-auto">curl -X POST https://gc2223.com/spotify/serve/control \\
  -H "Content-Type: application/json" \\
  -d '{"action":"play","uri":"spotify:playlist:37i9dQZF1DXcBWIGoYBM5M"}'</pre>
          </div>
          <div class="bg-[#121212] border border-[#282828] rounded-xl p-4 space-y-2">
            <div class="text-[#1DB954] font-bold">4. CLI からカタログへ新規トラック追加 (POST)</div>
            <pre class="text-[#b3b3b3] overflow-x-auto">curl -X POST https://gc2223.com/spotify/serve/catalog \\
  -H "Content-Type: application/json" \\
  -d '{"title":"My Track","artist":"Artist","spotify_uri":"spotify:track:4cOdK2wGLETKBW3PvgPWqT"}'</pre>
          </div>
        </div>
      </div>
    </div>
  `, basePath))
})

// Add item to spotify_catalog (supports both HTML form and JSON API)
spotifyRoutes.post('/serve/catalog', async (c) => {
  await ensureSpotifyTables(c.env.DB)
  const basePath = getSpotifyBasePath(c)
  const contentType = c.req.header('Content-Type') || ''
  let title = ''
  let artist = ''
  let rawUri = ''

  if (contentType.includes('application/json')) {
    const body = await c.req.json() as Record<string, string>
    title = (body.title || 'Untitled Track').trim()
    artist = (body.artist || 'Spotify').trim()
    rawUri = (body.spotify_uri || body.uri || '').trim()
  } else {
    const body = await c.req.parseBody()
    title = String(body['title'] || 'Untitled Track').trim()
    artist = String(body['artist'] || 'Spotify').trim()
    rawUri = String(body['spotify_uri'] || '').trim()
  }

  const normalized = normalizeSpotifyUriToEmbed(rawUri)
  await c.env.DB.prepare(
    'INSERT INTO spotify_catalog (title, artist, spotify_uri, embed_url, category) VALUES (?, ?, ?, ?, ?)'
  ).bind(title, artist, normalized.uri, normalized.embedUrl, normalized.type).run()

  if (contentType.includes('application/json')) {
    return c.json({ ok: true, title, artist, uri: normalized.uri, embed_url: normalized.embedUrl })
  }
  return c.redirect(`${basePath}/serve`)
})

spotifyRoutes.post('/serve/catalog/delete', async (c) => {
  await ensureSpotifyTables(c.env.DB)
  const basePath = getSpotifyBasePath(c)
  const body = await c.req.parseBody()
  const id = Number(body['id'] || 0)
  if (id > 0) {
    await c.env.DB.prepare('DELETE FROM spotify_catalog WHERE id = ?').bind(id).run()
  }
  return c.redirect(`${basePath}/serve`)
})

// Return active OAuth access token for Web Playback SDK (authenticated or same-origin player)
spotifyRoutes.get('/serve/token', async (c) => {
  const tokenInfo = await getValidSpotifyAccessToken(c)
  if (!tokenInfo.accessToken) {
    return c.json({ connected: false, error: tokenInfo.error || 'Not connected' }, 401)
  }
  return c.json({
    connected: true,
    access_token: tokenInfo.accessToken,
    expires_at: tokenInfo.expiresAt
  })
})

// Get currently playing track from Spotify Web API (or fallback to catalog status)
spotifyRoutes.get('/serve/now-playing', async (c) => {
  await ensureSpotifyTables(c.env.DB)
  const tokenInfo = await getValidSpotifyAccessToken(c)
  if (!tokenInfo.accessToken) {
    const first = await c.env.DB.prepare('SELECT * FROM spotify_catalog ORDER BY id ASC LIMIT 1').first()
    return c.json({
      mode: 'embed_catalog_fallback',
      oauth_connected: false,
      message: 'Spotify OAuth未連携のためD1カタログのデフォルトストリームを返却しています',
      featured_stream: first
    })
  }

  const res = await fetch('https://api.spotify.com/v1/me/player/currently-playing', {
    headers: { Authorization: `Bearer ${tokenInfo.accessToken}` }
  })

  if (res.status === 204) {
    return c.json({ mode: 'spotify_web_api', oauth_connected: true, is_playing: false, message: '現在アクティブな再生デバイスはありません' })
  }
  const data = await res.json().catch(() => ({}))
  return c.json({
    mode: 'spotify_web_api',
    oauth_connected: true,
    status: res.status,
    now_playing: data
  })
})

// Control playback via Spotify Web API (/v1/me/player/play, pause, next, previous)
spotifyRoutes.post('/serve/control', async (c) => {
  const body = await c.req.json().catch(() => ({})) as { action?: string; uri?: string; device_id?: string }
  const action = (body.action || 'play').toLowerCase()
  const uri = body.uri || ''
  const tokenInfo = await getValidSpotifyAccessToken(c)

  if (!tokenInfo.accessToken) {
    return c.json({
      ok: true,
      mode: 'iframe_local_control',
      action,
      uri,
      note: 'ブラウザ側の Spotify IFrame API プレイヤーで実行されました（Spotify Connect リモートAPI制御を使う場合は /spotify/auth/login からOAuth連携してください）'
    })
  }

  const devQuery = body.device_id ? `?device_id=${encodeURIComponent(body.device_id)}` : ''
  let endpoint = `https://api.spotify.com/v1/me/player/play${devQuery}`
  let method = 'PUT'
  let payload: any = undefined

  if (action === 'pause') {
    endpoint = `https://api.spotify.com/v1/me/player/pause${devQuery}`
  } else if (action === 'next') {
    endpoint = `https://api.spotify.com/v1/me/player/next${devQuery}`
    method = 'POST'
  } else if (action === 'previous') {
    endpoint = `https://api.spotify.com/v1/me/player/previous${devQuery}`
    method = 'POST'
  } else if (action === 'play' && uri) {
    if (uri.startsWith('spotify:track:')) {
      payload = JSON.stringify({ uris: [uri] })
    } else if (uri.startsWith('spotify:')) {
      payload = JSON.stringify({ context_uri: uri })
    }
  }

  const apiRes = await fetch(endpoint, {
    method,
    headers: {
      Authorization: `Bearer ${tokenInfo.accessToken}`,
      ...(payload ? { 'Content-Type': 'application/json' } : {})
    },
    body: payload
  })

  return c.json({
    ok: apiRes.ok || apiRes.status === 204,
    status: apiRes.status,
    action,
    uri
  })
})
