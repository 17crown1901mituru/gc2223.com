import { Hono } from "hono"
import { html, raw } from "hono/html"
import { getSignedCookie } from "hono/cookie"
import { Bindings, initTables, getUsEasternTimestamp, extractEmailAddress, getAuthenticatedSession } from "../../core/context"
export const inboxRoutes = new Hono<{ Bindings: Bindings }>()

function linkifyMailBody(text: any): string {
  const escaped = String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
  return escaped.replace(
    /(https?:\/\/[^\s<>"'\u3000]+)/g,
    '<a href="$1" target="_blank" rel="noopener noreferrer" class="text-sky-400 underline hover:text-sky-300 break-all">$1</a>'
  );
}

const app = inboxRoutes

export async function renderInboxConsole(c: any, basePath: '/inbox' | '/console/mail' = '/inbox') {
  const session = await getAuthenticatedSession(c)
  if (!session) return c.redirect('/auth/login?next=' + encodeURIComponent(basePath))
  const tab = c.req.query('tab') || 'mail'
  const filterTo = c.req.query('to') || 'all'
  const msgStatus = c.req.query('msg') || ''

  const replyTo = c.req.query('reply_to') || ''
  const replyFrom = c.req.query('reply_from') || 'admin@gc2223.com'
  const replySubject = c.req.query('reply_subject') || ''

  await initTables(c.env.DB)

  let mails: any[] = []
  let sentMails: any[] = []
  let webhooks: any[] = []
  let links: any[] = []

  if (tab === 'sent') {
    const q = await c.env.DB.prepare('SELECT * FROM sent_emails ORDER BY id DESC LIMIT 50').all()
    sentMails = q.results || []
  } else if (tab === 'webhooks') {
    const q = await c.env.DB.prepare('SELECT * FROM webhooks ORDER BY id DESC LIMIT 50').all()
    webhooks = q.results || []
  } else if (tab === 'links') {
    const q = await c.env.DB.prepare('SELECT * FROM shortlinks ORDER BY created_at DESC LIMIT 50').all()
    links = q.results || []
  } else if (tab === 'mail') {
    const q = filterTo !== 'all'
      ? await c.env.DB.prepare('SELECT * FROM emails WHERE recipient = ? ORDER BY id DESC LIMIT 50').bind(filterTo).all()
      : await c.env.DB.prepare('SELECT * FROM emails ORDER BY id DESC LIMIT 50').all()
    mails = q.results || []
  }

  return c.html(html`
    <!DOCTYPE html>
    <html lang="ja">
    <head>
      <meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>Mail Console | gc2223.com 管理コンソール</title>
      <script src="https://cdn.tailwindcss.com"></script>
    </head>
    <body class="bg-slate-950 text-slate-100 min-h-screen font-sans">
      <header class="border-b border-slate-800 bg-slate-950/90 sticky top-0 z-40 backdrop-blur">
        <div class="px-4 sm:px-6 py-3.5 flex flex-wrap justify-between items-center gap-3 max-w-6xl mx-auto">
          <div class="flex items-center space-x-3">
            <a href="/console" class="font-bold text-base sm:text-lg text-white hover:text-indigo-300 transition">🛠️ gc2223 管理コンソール</a>
            <span class="text-[10px] bg-emerald-950 text-emerald-300 border border-emerald-800 px-2 py-0.5 rounded font-mono hidden sm:inline">US-East: ${getUsEasternTimestamp()}</span>
          </div>
          <nav class="flex flex-wrap items-center gap-1.5 text-xs">
            <a href="/console" class="bg-slate-900 hover:bg-slate-800 text-slate-300 px-3 py-1.5 rounded-lg border border-slate-800">📊 概要</a>
            <a href="/console/mail" class="bg-indigo-600 text-white px-3 py-1.5 rounded-lg font-bold">📥 メールボックス</a>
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

      <main class="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        <div class="flex flex-wrap justify-between items-center gap-2">
          <div class="text-xs text-slate-400 font-mono">Signed in as <span class="text-white">${session.email}</span></div>
          <div class="flex items-center gap-2">
            <a href="/gc2223-mail.apk" class="text-xs bg-indigo-600 hover:bg-indigo-500 text-white px-3 py-1.5 rounded-lg font-bold">📱 APKダウンロード</a>
            <a href="${basePath}?tab=compose" class="text-xs bg-emerald-600 hover:bg-emerald-500 text-white px-3 py-1.5 rounded-lg font-bold">✉️ 新規作成</a>
            <a href="${basePath}?tab=${tab}" class="text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 px-3 py-1.5 rounded-lg border border-slate-700">↻</a>
          </div>
        </div>
        ${msgStatus === 'sent' ? html`
          <div class="bg-emerald-950/80 border border-emerald-700 text-emerald-200 px-4 py-3 rounded-xl text-sm">
            ✅ メールを正常に送信しました！
          </div>
        ` : msgStatus ? html`
          <div class="bg-red-950/80 border border-red-700 text-red-200 px-4 py-3 rounded-xl text-sm">
            ⚠️ 送信エラー: ${msgStatus}
          </div>
        ` : ''}

        <div class="flex overflow-x-auto border-b border-slate-800 space-x-5 text-sm font-medium whitespace-nowrap">
          <a href="${basePath}?tab=mail" class="pb-3 ${tab === 'mail' ? 'border-b-2 border-indigo-500 text-white' : 'text-slate-400 hover:text-slate-200'}">📬 受信箱</a>
          <a href="${basePath}?tab=compose" class="pb-3 ${tab === 'compose' ? 'border-b-2 border-emerald-500 text-emerald-400' : 'text-slate-400 hover:text-slate-200'}">✉️ メール作成・返信</a>
          <a href="${basePath}?tab=sent" class="pb-3 ${tab === 'sent' ? 'border-b-2 border-indigo-500 text-white' : 'text-slate-400 hover:text-slate-200'}">📤 送信済み</a>
          <a href="${basePath}?tab=webhooks" class="pb-3 ${tab === 'webhooks' ? 'border-b-2 border-indigo-500 text-white' : 'text-slate-400 hover:text-slate-200'}">🪝 Webhook</a>
          <a href="${basePath}?tab=links" class="pb-3 ${tab === 'links' ? 'border-b-2 border-indigo-500 text-white' : 'text-slate-400 hover:text-slate-200'}">🔗 短縮URL</a>
        </div>

        ${tab === 'compose' ? html`
          <form method="POST" action="${basePath}/send" class="bg-slate-900/70 border border-slate-800 rounded-xl p-6 space-y-4">
            <div class="flex justify-between items-center">
              <h2 class="text-base font-bold text-white">新規メール送信 / 返信</h2>
              <span class="text-xs text-emerald-400 font-mono">Outbound: US-East (Virginia)</span>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label class="block text-xs text-slate-400 mb-1">差出人 (From 名義)</label>
                <select name="from_address" class="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-white">
                  <option value="満電気工事 <info@gc2223.com>" ${replyFrom.includes('info@') ? 'selected' : ''}>info@gc2223.com (満電気工事 / General Info)</option>
                  <option value="GlobalCommerce2223 LLC <admin@gc2223.com>" ${replyFrom.includes('admin@') ? 'selected' : ''}>admin@gc2223.com (Corporate Admin)</option>
                  <option value="GlobalCommerce2223 Support <support@gc2223.com>" ${replyFrom.includes('support@') ? 'selected' : ''}>support@gc2223.com (Customer Support)</option>
                  <option value="GlobalCommerce2223 Engineering <dev@gc2223.com>" ${replyFrom.includes('dev@') ? 'selected' : ''}>dev@gc2223.com (Engineering / Dev)</option>
                </select>
              </div>
              <div>
                <label class="block text-xs text-slate-400 mb-1">宛先 (To メールアドレス)</label>
                <input name="to_address" type="email" value="${replyTo}" placeholder="partner@company.com" required class="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-white" />
              </div>
            </div>
            <div>
              <label class="block text-xs text-slate-400 mb-1">件名 (Subject)</label>
              <input name="subject" type="text" value="${replySubject}" placeholder="Subject" required class="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-white" />
            </div>
            <div>
              <label class="block text-xs text-slate-400 mb-1">本文 (Body)</label>
              <textarea name="body" rows="8" placeholder="Enter message..." required class="w-full bg-slate-950 border border-slate-800 rounded-lg p-3 text-sm text-white font-mono"></textarea>
            </div>
            <div class="flex justify-end">
              <button type="submit" class="bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm px-6 py-2.5 rounded-lg transition">
                🚀 メールを送信する
              </button>
            </div>
          </form>
        ` : tab === 'sent' ? html`
          <div class="space-y-3">
            ${sentMails.length === 0 ? html`
              <div class="bg-slate-900/50 border border-slate-800 rounded-xl p-10 text-center text-slate-400 text-sm">送信済みメールはまだありません。</div>
            ` : sentMails.map((s: any) => html`
              <details class="bg-slate-900/80 border border-slate-800 rounded-xl overflow-hidden">
                <summary class="p-4 cursor-pointer hover:bg-slate-900 flex flex-col sm:flex-row sm:items-center justify-between gap-2 list-none">
                  <div class="space-y-1">
                    <div class="flex items-center gap-2">
                      <span class="text-xs px-2 py-0.5 rounded bg-emerald-950 text-emerald-300 border border-emerald-800 font-mono">To: ${s.recipient}</span>
                      <span class="font-bold text-white">${s.subject}</span>
                    </div>
                    <div class="text-xs text-slate-400">From: ${s.sender}</div>
                  </div>
                  <div class="text-xs text-slate-500 font-mono">${s.sent_at} UTC</div>
                </summary>
                <div class="p-4 border-t border-slate-800 bg-slate-950/60 text-sm text-slate-200 whitespace-pre-wrap break-words font-mono">${raw(linkifyMailBody(s.body))}</div>
              </details>
            `)}
          </div>
        ` : tab === 'mail' ? html`
          <div class="flex flex-wrap gap-2 text-xs">
            <a href="${basePath}?tab=mail&to=all" class="px-3 py-1.5 rounded-lg border ${filterTo === 'all' ? 'bg-indigo-600 border-indigo-500 text-white' : 'bg-slate-900 border-slate-800 text-slate-400'}">すべて</a>
            <a href="${basePath}?tab=mail&to=info@gc2223.com" class="px-3 py-1.5 rounded-lg border ${filterTo === 'info@gc2223.com' ? 'bg-indigo-600 border-indigo-500 text-white' : 'bg-slate-900 border-slate-800 text-slate-400'}">info@</a>
            <a href="${basePath}?tab=mail&to=admin@gc2223.com" class="px-3 py-1.5 rounded-lg border ${filterTo === 'admin@gc2223.com' ? 'bg-indigo-600 border-indigo-500 text-white' : 'bg-slate-900 border-slate-800 text-slate-400'}">admin@</a>
            <a href="${basePath}?tab=mail&to=dev@gc2223.com" class="px-3 py-1.5 rounded-lg border ${filterTo === 'dev@gc2223.com' ? 'bg-indigo-600 border-indigo-500 text-white' : 'bg-slate-900 border-slate-800 text-slate-400'}">dev@</a>
            <a href="${basePath}?tab=mail&to=support@gc2223.com" class="px-3 py-1.5 rounded-lg border ${filterTo === 'support@gc2223.com' ? 'bg-indigo-600 border-indigo-500 text-white' : 'bg-slate-900 border-slate-800 text-slate-400'}">support@</a>
          </div>
          <div class="space-y-3">
            ${mails.length === 0 ? html`
              <div class="bg-slate-900/50 border border-slate-800 rounded-xl p-10 text-center text-slate-400 text-sm">受信メールはありません。</div>
            ` : mails.map((m: any) => {
              const cleanReplyTo = encodeURIComponent(extractEmailAddress(m.sender))
              const cleanReplySubj = encodeURIComponent(String(m.subject || '').startsWith('Re:') ? m.subject : `Re: ${m.subject}`)
              const cleanReplyFrom = encodeURIComponent(m.recipient || 'info@gc2223.com')
              return html`
                <details class="bg-slate-900/80 border border-slate-800 rounded-xl overflow-hidden">
                  <summary class="p-4 cursor-pointer hover:bg-slate-900 flex flex-col sm:flex-row sm:items-center justify-between gap-2 list-none">
                    <div class="space-y-1">
                      <div class="flex items-center gap-2">
                        <span class="text-xs px-2 py-0.5 rounded bg-indigo-950 text-indigo-300 border border-indigo-800 font-mono">${m.recipient}</span>
                        <span class="font-bold text-white">${m.subject}</span>
                      </div>
                      <div class="text-xs text-slate-400">From: ${m.sender}</div>
                    </div>
                    <div class="text-xs text-slate-500 font-mono">${m.received_at} UTC</div>
                  </summary>
                  <div class="p-4 border-t border-slate-800 bg-slate-950/60 space-y-4">
                    <div class="text-sm text-slate-200 whitespace-pre-wrap break-words font-mono">${raw(linkifyMailBody(m.body))}</div>
                    <div class="pt-2 border-t border-slate-800/80 flex justify-end">
                      <a href="${basePath}?tab=compose&reply_to=${cleanReplyTo}&reply_from=${cleanReplyFrom}&reply_subject=${cleanReplySubj}"
                         class="text-xs bg-indigo-600 hover:bg-indigo-500 text-white font-bold px-4 py-2 rounded-lg">
                        ↩️ このメールに返信する
                      </a>
                    </div>
                  </div>
                </details>
              `
            })}
          </div>
        ` : tab === 'webhooks' ? html`
          <div class="bg-slate-900/40 border border-slate-800 rounded-xl p-4 text-xs text-slate-400 font-mono">
            Endpoint: <span class="text-emerald-400">https://gc2223.com/webhook/stripe</span>
          </div>
          <div class="space-y-3">
            ${webhooks.length === 0 ? html`
              <div class="bg-slate-900/50 border border-slate-800 rounded-xl p-10 text-center text-slate-400 text-sm">Webhook受信履歴はまだありません。</div>
            ` : webhooks.map((w: any) => html`
              <details class="bg-slate-900/80 border border-slate-800 rounded-xl overflow-hidden">
                <summary class="p-4 cursor-pointer hover:bg-slate-900 flex justify-between items-center list-none">
                  <div class="flex items-center gap-2">
                    <span class="text-xs px-2 py-0.5 rounded bg-emerald-950 text-emerald-300 border border-emerald-800 font-mono">${w.method}</span>
                    <span class="font-bold text-white font-mono">/webhook/${w.source}</span>
                  </div>
                  <span class="text-xs text-slate-500 font-mono">${w.received_at} UTC</span>
                </summary>
                <div class="p-4 border-t border-slate-800 bg-slate-950/60 text-xs text-slate-300 font-mono">
                  <pre class="whitespace-pre-wrap break-words text-emerald-300">${w.payload}</pre>
                </div>
              </details>
            `)}
          </div>
        ` : html`
          <form method="POST" action="${basePath}/links" class="bg-slate-900/60 border border-slate-800 rounded-xl p-4 flex flex-col sm:flex-row gap-3">
            <input name="slug" placeholder="スラッグ (例: ucp-promo)" required class="bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-white sm:w-48" />
            <input name="target_url" type="url" placeholder="転送先URL (https://...)" required class="bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-white flex-1" />
            <button type="submit" class="bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold px-4 py-2 rounded-lg">＋ 短縮URL作成</button>
          </form>
          <div class="space-y-2">
            ${links.map((l: any) => html`
              <div class="bg-slate-900/80 border border-slate-800 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div class="space-y-1">
                  <a href="/go/${l.slug}" target="_blank" class="text-indigo-400 font-mono font-bold text-sm hover:underline">https://gc2223.com/go/${l.slug}</a>
                  <div class="text-xs text-slate-400 truncate max-w-md">&rarr; ${l.target_url}</div>
                </div>
                <div class="text-xs font-mono bg-slate-950 px-3 py-1.5 rounded border border-slate-800 text-emerald-400">
                  Clicks: <b>${l.clicks}</b>
                </div>
              </div>
            `)}
          </div>
        `}
      </main>
    </body>
    </html>
  `)
}

export async function handleInboxSend(c: any, basePath: '/inbox' | '/console/mail' = '/inbox') {
  const session = await getAuthenticatedSession(c)
  if (!session) return c.redirect('/auth/login?next=' + encodeURIComponent(basePath))

  const body = await c.req.parseBody()
  const fromAddress = String(body['from_address'] || '満電気工事 <info@gc2223.com>')
  const toAddress = String(body['to_address'] || '').trim()
  const subject = String(body['subject'] || '').trim()
  const textBody = String(body['body'] || '').trim()

  if (!c.env.RESEND_API_KEY) {
    return c.redirect(`${basePath}?tab=compose&msg=` + encodeURIComponent('RESEND_API_KEY が未設定です'))
  }

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${c.env.RESEND_API_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      from: fromAddress,
      to: [toAddress],
      subject,
      text: textBody,
      headers: {
        'X-Originating-Region': 'us-east-1',
        'X-Entity-Jurisdiction': 'US-WY'
      }
    })
  }).then(r => r.json() as Promise<any>)

  if (!res.id) {
    const errMsg = res.message || JSON.stringify(res)
    return c.redirect(`${basePath}?tab=compose&msg=` + encodeURIComponent(errMsg))
  }

  await initTables(c.env.DB)
  await c.env.DB.prepare(
    'INSERT INTO sent_emails (sender, recipient, subject, body, resend_id) VALUES (?, ?, ?, ?, ?)'
  ).bind(fromAddress, toAddress, subject, textBody, res.id).run()

  return c.redirect(`${basePath}?tab=sent&msg=sent`)
}

export async function handleInboxLinks(c: any, basePath: '/inbox' | '/console/mail' = '/inbox') {
  const session = await getAuthenticatedSession(c)
  if (!session) return c.redirect('/auth/login?next=' + encodeURIComponent(basePath))

  const body = await c.req.parseBody()
  const slug = String(body['slug'] || '').trim().replace(/[^a-zA-Z0-9_-]/g, '')
  const targetUrl = String(body['target_url'] || '').trim()

  if (slug && targetUrl) {
    await initTables(c.env.DB)
    await c.env.DB.prepare('INSERT OR REPLACE INTO shortlinks (slug, target_url, clicks) VALUES (?, ?, 0)').bind(slug, targetUrl).run()
  }
  return c.redirect(`${basePath}?tab=links`)
}

// --- 管理コンソール (/inbox — /console/mail と完全互換) ---
app.get('/inbox', (c) => renderInboxConsole(c, '/inbox'))
app.post('/inbox/send', (c) => handleInboxSend(c, '/inbox'))
app.post('/inbox/links', (c) => handleInboxLinks(c, '/inbox'))
// --- モバイルAPK用 ノード役割選択 & ZeroTermux ワンタップ起動画面 (/node) ---
app.post('/node/bootstrap', async (c) => {
  const session = await getAuthenticatedSession(c)
  if (!session) return c.json({ ok: false }, 401)

  const { role, command } = await c.req.json()
  await c.env.DB.prepare(`CREATE TABLE IF NOT EXISTS agy_node_bootstrap (role TEXT PRIMARY KEY, command TEXT, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP)`).run()
  await c.env.DB.prepare(`INSERT OR REPLACE INTO agy_node_bootstrap (role, command, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)`).bind(role, command).run()
  return c.json({ ok: true, role })
})

export async function renderNodeConsole(c: any) {
  const session = await getAuthenticatedSession(c)
  if (!session) return c.redirect('/auth/login?next=/console/nodes')

  await initTables(c.env.DB)
  await c.env.DB.prepare(`CREATE TABLE IF NOT EXISTS agy_node_bootstrap (role TEXT PRIMARY KEY, command TEXT, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP)`).run()

  const rows = await c.env.DB.prepare('SELECT role, command, updated_at FROM agy_node_bootstrap').all()
  const bootMap: Record<string, string> = {}
  const updatedMap: Record<string, string> = {}
  for (const r of (rows.results || []) as any[]) {
    bootMap[r.role] = r.command
    updatedMap[r.role] = r.updated_at || ''
  }

  const mailsRes = await c.env.DB.prepare("SELECT * FROM emails WHERE recipient IN ('ollama@gc2223.com', 'scp-mcp@gc2223.com') ORDER BY id DESC LIMIT 20").all()
  const mails = (mailsRes.results || []) as any[]

  c.header('Cache-Control', 'no-store, no-cache, must-revalidate')
  return c.html(html`
    <!DOCTYPE html>
    <html lang="ja">
    <head>
      <meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>GC2223 Node Console</title>
      <script src="https://cdn.tailwindcss.com"></script>
    </head>
    <body class="bg-slate-950 text-slate-100 min-h-screen p-4 font-sans">
      <div class="max-w-lg mx-auto space-y-4">
        <div class="flex items-center justify-between border-b border-slate-800 pb-3">
          <div>
            <div class="text-xs text-emerald-400 font-mono">LOGGED IN AS</div>
            <div class="font-bold text-sm">${session.email}</div>
          </div>
          <div class="flex gap-2">
            <a href="/gc2223-mail.apk" class="text-xs bg-indigo-600 hover:bg-indigo-500 text-white px-3 py-1.5 rounded-lg font-bold">📱 APK</a>
            <a href="/inbox" class="text-xs bg-slate-800 px-3 py-1.5 rounded-lg border border-slate-700">全受信箱</a>
            <button onclick="localStorage.removeItem('gc_node_role'); renderRole()" class="text-xs bg-slate-800 px-3 py-1.5 rounded-lg border border-slate-700">役割変更</button>
          </div>
        </div>

        <div class="bg-slate-900 border border-dashed border-amber-500/50 rounded-xl p-3 space-y-1.5">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-bold text-amber-400">① 初回のみ（ZeroTermux 外部実行許可）</span>
            <button onclick="copyTextById('initCmdBox', this)" class="text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 px-2.5 py-1 rounded-lg border border-slate-700 shrink-0">📋 コピー</button>
          </div>
          <code id="initCmdBox" class="block text-[11px] font-mono text-slate-300 break-all select-all leading-relaxed">mkdir -p ~/.termux &amp;&amp; grep -q "allow-external-apps" ~/.termux/termux.properties 2&gt;/dev/null || echo "allow-external-apps = true" &gt;&gt; ~/.termux/termux.properties &amp;&amp; termux-reload-settings</code>
        </div>

        <div id="roleSelector" class="space-y-3">
          <h2 class="text-base font-bold text-slate-200">② この端末のノード役割を選択してください</h2>
          <button onclick="selectRole('ollama')" class="w-full text-left bg-slate-900 hover:bg-slate-800 border border-indigo-500/50 rounded-xl p-4 transition">
            <div class="font-bold text-indigo-400">🧠 Ollama 推論ノード (ollama@gc2223.com)</div>
            <div class="text-xs text-slate-400 mt-1">ollama.gc2223.com / LLM推論専用サーバーとしてセットアップ・受信箱表示</div>
          </button>
          <button onclick="selectRole('scp-mcp')" class="w-full text-left bg-slate-900 hover:bg-slate-800 border border-emerald-500/50 rounded-xl p-4 transition">
            <div class="font-bold text-emerald-400">🔌 SCP-MCP ゲートウェイ (scp-mcp@gc2223.com)</div>
            <div class="text-xs text-slate-400 mt-1">mcp.gc2223.com / MCP・ファイル/コマンド受け口としてセットアップ・受信箱表示</div>
          </button>
        </div>

        <div id="nodePanel" class="hidden space-y-4">
          <div class="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3">
            <div class="flex items-center justify-between">
              <span id="roleBadge" class="text-sm font-bold text-emerald-400"></span>
              <span id="roleAddr" class="text-xs font-mono text-slate-400"></span>
            </div>
            <button onclick="execBootstrap()" class="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-bold py-3 px-4 rounded-xl shadow">
              ⚡ ZeroTermux に初期セットアップを自動送信・実行
            </button>
            <div class="bg-slate-950 border border-slate-800 rounded-lg p-2.5 space-y-1.5">
              <div class="flex items-center justify-between">
                <span class="text-[11px] text-slate-400">実行コマンド（手動貼り付け用） <span id="cmdUpdatedAt" class="text-slate-500"></span></span>
                <button onclick="copyTextById('bootCmdBox', this)" class="text-xs bg-slate-800 hover:bg-slate-700 text-emerald-400 px-2.5 py-1 rounded border border-slate-700 font-bold">📋 コピー</button>
              </div>
              <pre id="bootCmdBox" class="text-[11px] font-mono text-slate-300 whitespace-pre-wrap break-all select-all max-h-40 overflow-y-auto"></pre>
            </div>
          </div>

          <div class="space-y-2">
            <div class="text-xs font-bold text-slate-400">📬 ノード宛て受信メール</div>
            ${mails.length === 0 ? html`<div class="text-xs text-slate-500 bg-slate-900/50 p-4 rounded-xl">受信メールはまだありません</div>` : mails.map(m => html`
              <div class="bg-slate-900 border border-slate-800 rounded-xl p-3 space-y-1">
                <div class="flex justify-between text-[11px] text-slate-400">
                  <span>To: ${m.recipient}</span>
                  <span>${m.created_at}</span>
                </div>
                <div class="font-bold text-sm">${m.subject || '(件名なし)'}</div>
                <pre class="text-xs text-slate-300 whitespace-pre-wrap break-all bg-slate-950 p-2 rounded">${m.body_text || ''}</pre>
              </div>
            `)}
          </div>
        </div>
      </div>

      <script>
        const BOOT_CMDS = ${raw(JSON.stringify(bootMap))};
        const UPDATED_AT = ${raw(JSON.stringify(updatedMap))};
        function copyTextById(id, btn) {
          const text = document.getElementById(id).textContent;
          if (window.AndroidBridge && window.AndroidBridge.copyText) {
            window.AndroidBridge.copyText(text);
          } else {
            navigator.clipboard?.writeText(text);
          }
          if (btn) {
            const orig = btn.textContent;
            btn.textContent = '✅ コピー済';
            setTimeout(() => { btn.textContent = orig; }, 1500);
          }
        }
        function selectRole(role) {
          localStorage.setItem('gc_node_role', role);
          renderRole();
        }
        function renderRole() {
          const role = localStorage.getItem('gc_node_role');
          const sel = document.getElementById('roleSelector');
          const pan = document.getElementById('nodePanel');
          if (!role) {
            sel.classList.remove('hidden');
            pan.classList.add('hidden');
            return;
          }
          sel.classList.add('hidden');
          pan.classList.remove('hidden');
          document.getElementById('roleBadge').textContent = role === 'ollama' ? '🧠 Ollama 推論ノード' : '🔌 SCP-MCP ゲートウェイ';
          document.getElementById('roleAddr').textContent = role + '@gc2223.com';
          document.getElementById('bootCmdBox').textContent = BOOT_CMDS[role] || '(未登録)';
          document.getElementById('cmdUpdatedAt').textContent = UPDATED_AT[role] ? '(' + UPDATED_AT[role] + ')' : '';
        }
        function execBootstrap() {
          const role = localStorage.getItem('gc_node_role');
          const cmd = BOOT_CMDS[role];
          if (!cmd) {
            alert('ブートストラップコマンドが未登録です。');
            return;
          }
          if (window.AndroidBridge && window.AndroidBridge.runTermux) {
            window.AndroidBridge.runTermux(cmd);
          } else if (window.Gc2223Bridge && window.Gc2223Bridge.runTermux) {
            window.Gc2223Bridge.runTermux(cmd);
          } else {
            navigator.clipboard?.writeText(cmd);
            alert('コマンドをコピーしました。ZeroTermux に貼り付けて実行してください。');
          }
        }
        renderRole();
      </script>
    </body>
    </html>
  `)
}

app.get('/node', (c) => renderNodeConsole(c))
