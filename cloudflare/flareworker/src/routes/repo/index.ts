import { Hono } from 'hono'
import { html } from 'hono/html'
import { getSignedCookie } from 'hono/cookie'
import { Bindings, getAuthenticatedSession } from '../../core/context'

export const repoRoutes = new Hono<{ Bindings: Bindings }>()

function b64ToBytes(b64: string): Uint8Array {
  const binStr = atob(b64)
  const out = new Uint8Array(binStr.length)
  for (let i = 0; i < binStr.length; i++) out[i] = binStr.charCodeAt(i)
  return out
}

async function ensureRepoTables(db: D1Database) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS agy_repo_files (
      path TEXT PRIMARY KEY,
      parent TEXT,
      name TEXT,
      is_dir INTEGER DEFAULT 0,
      size INTEGER DEFAULT 0,
      content TEXT,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_agy_repo_parent ON agy_repo_files(parent)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS agy_repo_blobs (
      blob_key TEXT,
      chunk_idx INTEGER,
      data_b64 TEXT,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (blob_key, chunk_idx)
    )`),
  ])
}

repoRoutes.post('/api/repo/upload-blob', async (c) => {
  const session = await getAuthenticatedSession(c)
  if (!session) return c.json({ ok: false }, 401)
  const { key, idx, total, data_b64 } = await c.req.json()
  await ensureRepoTables(c.env.DB)
  if (idx === 0) {
    await c.env.DB.prepare('DELETE FROM agy_repo_blobs WHERE blob_key = ?').bind(key).run()
  }
  await c.env.DB.prepare(
    'INSERT OR REPLACE INTO agy_repo_blobs (blob_key, chunk_idx, data_b64, updated_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP)'
  ).bind(key, idx, data_b64).run()
  return c.json({ ok: true, key, idx, total })
})

repoRoutes.post('/api/repo/sync-batch', async (c) => {
  const session = await getAuthenticatedSession(c)
  if (!session) return c.json({ ok: false }, 401)
  const { reset, items } = await c.req.json()
  await ensureRepoTables(c.env.DB)
  if (reset) {
    await c.env.DB.prepare('DELETE FROM agy_repo_files').run()
  }
  if (Array.isArray(items) && items.length > 0) {
    const stmts = items.map((it: any) =>
      c.env.DB.prepare(
        'INSERT OR REPLACE INTO agy_repo_files (path, parent, name, is_dir, size, content, updated_at) VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)'
      ).bind(it.path, it.parent, it.name, it.is_dir ? 1 : 0, it.size || 0, it.content ?? null)
    )
    await c.env.DB.batch(stmts)
  }
  return c.json({ ok: true, count: items?.length || 0 })
})

repoRoutes.get('/antigravity-hub.apk', (c) => {
  const tag = c.req.query('tag')
  const target = tag ? `/hub/download/latest.apk?tag=${encodeURIComponent(tag)}` : '/hub/download/latest.apk'
  return c.redirect(target, 302)
})

repoRoutes.get('/gc2223-mail.apk', async (c) => {
  const session = await getAuthenticatedSession(c)
  if (!session) return c.redirect('/auth/login?next=/gc2223-mail.apk')
  await ensureRepoTables(c.env.DB)
  const rows = await c.env.DB.prepare(
    'SELECT data_b64 FROM agy_repo_blobs WHERE blob_key = ? ORDER BY chunk_idx ASC'
  ).bind('gc2223-mail.apk').all()
  const chunks = (rows.results || []) as { data_b64: string }[]
  if (chunks.length === 0) return c.text('APK未同期', 404)

  const parts = chunks.map((ch) => b64ToBytes(ch.data_b64))
  const totalLen = parts.reduce((acc, p) => acc + p.byteLength, 0)
  const merged = new Uint8Array(totalLen)
  let offset = 0
  for (const p of parts) {
    merged.set(p, offset)
    offset += p.byteLength
  }
  return new Response(merged, {
    headers: {
      'Content-Type': 'application/vnd.android.package-archive',
      'Content-Disposition': 'attachment; filename="gc2223-mail.apk"',
      'Content-Length': String(totalLen),
      'Cache-Control': 'no-store',
    },
  })
})

repoRoutes.get('/repo', (c) => c.redirect('/repo/'))
repoRoutes.get('/repo/*', async (c) => {
  const session = await getAuthenticatedSession(c)
  const reqPath = new URL(c.req.url).pathname
  if (!session) return c.redirect(`/auth/login?next=${encodeURIComponent(reqPath)}`)

  await ensureRepoTables(c.env.DB)
  const subPath = decodeURIComponent(reqPath.replace(/^\/repo\/?/, '').replace(/\/+$/, ''))
  const parts = subPath ? subPath.split('/') : []
  const breadcrumbs = parts.map((p, i) => {
    const href = '/repo/' + parts.slice(0, i + 1).map(encodeURIComponent).join('/')
    return `<a href="${href}" class="text-sky-400 hover:underline">${p.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</a>`
  }).join(' / ')

  if (subPath) {
    const fileRow = await c.env.DB.prepare('SELECT * FROM agy_repo_files WHERE path = ?').bind(subPath).first<any>()
    if (fileRow && fileRow.is_dir === 0) {
      const text = fileRow.content ?? '(バイナリまたは大容量ファイル)'
      return c.html(html`<!DOCTYPE html>
      <html lang="ja"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>${fileRow.name} | gc2223.com/repo</title><script src="https://cdn.tailwindcss.com"></script></head>
      <body class="bg-slate-950 text-slate-100 min-h-screen p-4 font-sans">
        <div class="max-w-5xl mx-auto space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <div class="text-sm font-mono"><a href="/repo/" class="text-emerald-400 font-bold">gc2223-workspace</a>${breadcrumbs ? html` / ` : ''}${breadcrumbs}</div>
            <div class="flex gap-2">
              <a href="/inbox" class="text-xs bg-slate-800 px-3 py-1.5 rounded-lg border border-slate-700">📥 Inbox</a>
              <a href="/repo/${parts.slice(0, -1).join('/')}" class="text-xs bg-slate-800 px-3 py-1.5 rounded-lg border border-slate-700">↑ 上へ</a>
            </div>
          </div>
          <div class="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
            <div class="px-4 py-2 bg-slate-900 border-b border-slate-800 flex justify-between items-center text-xs text-slate-400">
              <span>${fileRow.path} (${fileRow.size} bytes)</span>
              <button onclick="navigator.clipboard.writeText(document.getElementById('codeBox').textContent)" class="bg-slate-800 hover:bg-slate-700 text-slate-200 px-2.5 py-1 rounded">📋 コピー</button>
            </div>
            <pre id="codeBox" class="p-4 text-xs font-mono text-slate-200 overflow-x-auto leading-relaxed">${text}</pre>
          </div>
        </div>
      </body></html>`)
    }
  }

  const q = await c.env.DB.prepare(
    'SELECT path, name, is_dir, size FROM agy_repo_files WHERE parent = ? ORDER BY is_dir DESC, name ASC'
  ).bind(subPath).all()
  const items = (q.results || []) as any[]

  return c.html(html`<!DOCTYPE html>
  <html lang="ja"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>gc2223-workspace | gc2223.com/repo</title><script src="https://cdn.tailwindcss.com"></script></head>
  <body class="bg-slate-950 text-slate-100 min-h-screen p-4 font-sans">
    <div class="max-w-5xl mx-auto space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
        <div class="text-sm font-mono"><a href="/repo/" class="text-emerald-400 font-bold">📁 gc2223-workspace</a>${breadcrumbs ? html` / ` : ''}${breadcrumbs}</div>
        <div class="flex gap-2">
          <a href="/antigravity-hub.apk" class="text-xs bg-sky-500 hover:bg-sky-400 text-slate-950 px-3 py-1.5 rounded-lg font-bold">🚀 Hub APK</a>
          <a href="/gc2223-mail.apk" class="text-xs bg-indigo-600 hover:bg-indigo-500 text-white px-3 py-1.5 rounded-lg font-bold">📱 Mail APK</a>
          <a href="/hub" class="text-xs bg-slate-800 px-3 py-1.5 rounded-lg border border-slate-700">🌐 Hub WebUI</a>
          <a href="/node" class="text-xs bg-slate-800 px-3 py-1.5 rounded-lg border border-slate-700">⚡ Node</a>
          <a href="/inbox" class="text-xs bg-slate-800 px-3 py-1.5 rounded-lg border border-slate-700">📥 Inbox</a>
        </div>
      </div>
      <div class="bg-slate-900 border border-slate-800 rounded-xl divide-y divide-slate-800">
        ${subPath ? html`
          <a href="/repo/${parts.slice(0, -1).join('/')}" class="flex items-center gap-3 px-4 py-2.5 hover:bg-slate-800/60 text-sm text-slate-400 font-mono">
            <span>⬆️</span><span>..</span>
          </a>
        ` : ''}
        ${items.map((item: any) => html`
          <a href="/repo/${item.path}" class="flex items-center justify-between px-4 py-2.5 hover:bg-slate-800/60 transition">
            <div class="flex items-center gap-3 min-w-0">
              <span>${item.is_dir ? '📁' : '📄'}</span>
              <span class="text-sm font-mono truncate ${item.is_dir ? 'text-sky-400 font-semibold' : 'text-slate-200'}">${item.name}</span>
            </div>
            <span class="text-xs font-mono text-slate-500 shrink-0">${item.is_dir ? 'DIR' : `${item.size} B`}</span>
          </a>
        `)}
      </div>
    </div>
  </body></html>`)
})


repoRoutes.get('/api/node-bootstrap', async (c) => {
  const session = await getAuthenticatedSession(c)
  if (!session) return c.json({ ok: false }, 401)
  const role = c.req.query('role') || ''
  await c.env.DB.prepare(
    'CREATE TABLE IF NOT EXISTS agy_node_bootstrap (role TEXT PRIMARY KEY, command TEXT, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP)'
  ).run()
  const row = await c.env.DB.prepare('SELECT command FROM agy_node_bootstrap WHERE role = ?').bind(role).first<{ command: string }>()
  return c.json({ ok: true, role, command: row?.command || '' })
})

repoRoutes.post('/api/node-bootstrap', async (c) => {
  const session = await getAuthenticatedSession(c)
  if (!session) return c.json({ ok: false }, 401)
  const { role, command } = await c.req.json()
  await c.env.DB.prepare(
    'CREATE TABLE IF NOT EXISTS agy_node_bootstrap (role TEXT PRIMARY KEY, command TEXT, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP)'
  ).run()
  await c.env.DB.prepare(
    'INSERT OR REPLACE INTO agy_node_bootstrap (role, command, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)'
  ).bind(role, command).run()
  return c.json({ ok: true, role })
})
