import { Bindings, HubSession, initTables, generateUserBridgeKey } from '../../core/context'
import { callEdgeMcpGet, callUpstreamMcpRpc, inspectMcpBridgeContext } from '../../core/mcpBridge'

export type HubCliExecResult = {
  ok: boolean
  exitCode: number
  command: string
  output: string
  mode: 'local-standalone' | 'mcp' | 'ai'
  tenantAlias: string
  senderEmail: string
  cwd: string
  filesChanged?: boolean
}

function isBlockedSsrfHost(hostname: string): boolean {
  const h = String(hostname || '').toLowerCase().trim()
  if (!h) return true
  if (
    h === 'localhost' ||
    h.endsWith('.local') ||
    h.endsWith('.internal') ||
    h === 'metadata.google.internal' ||
    h === '169.254.169.254' ||
    h.startsWith('127.') ||
    h.startsWith('10.') ||
    h.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
    h === '::1' ||
    h.startsWith('[::1]') ||
    h.startsWith('fc') ||
    h.startsWith('fd')
  ) {
    return true
  }
  return false
}

export function normalizeVfsPath(rawPath: string): string | null {
  const clean = String(rawPath || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .replace(/^\.\//, '')
  if (!clean || clean.includes('..') || clean.length > 160 || /[\x00-\x1f]/.test(clean)) {
    return null
  }
  return clean
}

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

function getWorkspaceOwnerKey(session: HubSession | null): string {
  if (!session) return 'guest@gc2223.com'
  return (session.tenantAlias || session.email || 'guest@gc2223.com').toLowerCase().trim()
}

export async function listHubCliFiles(db: D1Database, session: HubSession | null) {
  await initTables(db)
  const owner = getWorkspaceOwnerKey(session)
  const q = await db
    .prepare('SELECT filename, length(content) as size, updated_at FROM agy_vfs WHERE user_email = ? ORDER BY filename')
    .bind(owner)
    .all()
  return (q.results || []) as Array<{ filename: string; size: number; updated_at: string }>
}

export async function listHubCliHistory(db: D1Database, session: HubSession | null, limit = 25) {
  await initTables(db)
  const owner = getWorkspaceOwnerKey(session)
  const q = await db
    .prepare('SELECT id, mode, prompt, output, status, updated_at FROM agy_tasks WHERE user_email = ? ORDER BY id DESC LIMIT ?')
    .bind(owner, Math.max(1, Math.min(limit, 50)))
    .all()
  return (q.results || []) as Array<{
    id: number
    mode: string
    prompt: string
    output: string
    status: string
    updated_at: string
  }>
}

export async function executeHubLocalCli(
  c: any,
  session: HubSession | null,
  rawCommand: string
): Promise<HubCliExecResult> {
  const env: Bindings = c.env
  await initTables(env.DB)

  const command = String(rawCommand || '').trim()
  const owner = getWorkspaceOwnerKey(session)
  const senderEmail = session?.email || 'guest@gc2223.com'
  const tenantAlias = session?.tenantAlias || 'guest@gc2223.com'
  const isGuest = !session

  const reply = async (
    output: string,
    opts?: { ok?: boolean; exitCode?: number; mode?: 'local-standalone' | 'mcp' | 'ai'; filesChanged?: boolean }
  ): Promise<HubCliExecResult> => {
    const ok = opts?.ok ?? true
    const exitCode = opts?.exitCode ?? (ok ? 0 : 1)
    const mode = opts?.mode ?? 'local-standalone'
    if (!isGuest && command) {
      await env.DB.prepare(
        'INSERT INTO agy_tasks (user_email, mode, prompt, output, status) VALUES (?, ?, ?, ?, ?)'
      )
        .bind(owner, mode, command.slice(0, 1000), output.slice(0, 16000), ok ? 'done' : 'error')
        .run()
        .catch(() => {})
    }
    return {
      ok,
      exitCode,
      command,
      output,
      mode,
      tenantAlias,
      senderEmail,
      cwd: `/workspace/${tenantAlias.split('@')[0]}`,
      filesChanged: opts?.filesChanged,
    }
  }

  if (!command) {
    return reply('コマンドを入力してください (`help` で一覧表示)', { ok: false, exitCode: 1 })
  }

  const parts = command.split(/\s+/)
  const base = (parts[0] || '').toLowerCase()

  if (base === 'help' || base === '?') {
    return reply(
      [
        `=== AntiGravity Hub 内蔵ローカルCLI (単体動作 / 外部ワークフロー不要) ===`,
        `Tenant: ${tenantAlias} | 送信元: ${senderEmail} (${isGuest ? 'Guest Sandbox' : session?.provider || 'email'})`,
        ``,
        `[基本コマンド]`,
        `  help                           : このヘルプを表示`,
        `  whoami / id / info             : 登録済み送信元メール・@gc2223.com テナント情報表示`,
        `  pwd / date / uname / env       : 環境・時刻・ワークスペース情報`,
        `  echo <text>                    : テキストを出力`,
        ``,
        `[ワークスペース VFS (他ワークフロー不要・単体完結)]`,
        `  ls [prefix]                    : ファイル一覧を表示`,
        `  cat <file>                     : ファイル内容を表示`,
        `  write <file> <content>         : ファイル作成・上書き保存`,
        `  append <file> <content>        : ファイル末尾へ追記`,
        `  touch <file>                   : 空ファイルを作成`,
        `  cp <src> <dst> / mv <src> <dst>: ファイル複製・移動`,
        `  rm <file>                      : ファイル削除`,
        `  grep <pattern> [file]          : ファイル内テキスト検索`,
        `  find [pattern]                 : ファイル名検索`,
        `  head <file> [n] / tail <file> [n] / wc <file>`,
        ``,
        `[ユーティリティ & ネットワーク]`,
        `  json <json-text>               : JSON 整形・構文チェック`,
        `  base64 encode|decode <text>    : Base64 変換`,
        `  sha256 <text>                  : SHA-256 ハッシュ計算`,
        `  curl <https://...>             : 外部 HTTPS 取得 (SSRF ガード付き)`,
        ``,
        `[任意 MCP 連携 (GCP/GitHub 未連携でも実行可)]`,
        `  mcp status                     : gc2223.com/mcp 接続・セッション診断`,
        `  mcp tools                      : 利用可能 MCP ツール一覧`,
        `  mcp call <tool> [json]         : Edge MCP ツール直接実行`,
      ].join('\n')
    )
  }

  if (base === 'whoami' || base === 'id' || base === 'info') {
    const stats = await env.DB.prepare(
      'SELECT COUNT(*) as cnt, COALESCE(SUM(LENGTH(content)), 0) as bytes FROM agy_vfs WHERE user_email = ?'
    )
      .bind(owner)
      .first<{ cnt: number; bytes: number }>()
    const secret = env.MCP_PROXY_TOKEN || env.SESSION_SECRET || 'gc2223_secret'
    const bridgeKeyPreview = isGuest ? '(未登録: メール登録で発行)' : `${(await generateUserBridgeKey(tenantAlias, secret)).slice(0, 20)}...`
    return reply(
      [
        `Sender Email   : ${senderEmail}`,
        `Tenant Account : ${tenantAlias}`,
        `Auth Provider  : ${session?.provider || 'guest-sandbox'}`,
        `Tier           : ${session?.tier || 'guest-sandbox'}`,
        `External Deps  : なし (単体ローカルCLI稼働中)`,
        `Workspace VFS  : ${stats?.cnt || 0} files (${stats?.bytes || 0} bytes)`,
        `Bridge Key     : ${bridgeKeyPreview}`,
        `MCP Endpoint   : https://gc2223.com/mcp`,
      ].join('\n')
    )
  }

  if (base === 'pwd') {
    return reply(`/workspace/${tenantAlias.split('@')[0]}`)
  }

  if (base === 'date') {
    return reply(new Date().toISOString())
  }

  if (base === 'uname') {
    return reply('AntiGravityHub-EdgeCLI 3.6.0 cloudflare-workers/standalone (Zero-External-Workflow)')
  }

  if (base === 'env') {
    return reply(
      [
        `TENANT_ALIAS=${tenantAlias}`,
        `SENDER_EMAIL=${senderEmail}`,
        `AUTH_PROVIDER=${session?.provider || 'guest'}`,
        `HUB_CLI_MODE=standalone`,
        `MCP_URL=https://gc2223.com/mcp`,
        `PWD=/workspace/${tenantAlias.split('@')[0]}`,
      ].join('\n')
    )
  }

  if (base === 'echo') {
    return reply(command.slice(base.length).trim())
  }

  if (base === 'ls') {
    const prefix = (parts[1] || '').trim()
    const files = await listHubCliFiles(env.DB, session)
    const filtered = prefix ? files.filter((f) => f.filename.startsWith(prefix) || f.filename.includes(prefix)) : files
    if (!filtered.length) {
      return reply('(ワークスペースは空です。`write memo.txt Hello AntiGravity` で作成できます)')
    }
    return reply(
      filtered
        .map((f) => `${String(f.size).padStart(7)}B  ${f.updated_at || '-'}  ${f.filename}`)
        .join('\n')
    )
  }

  if (base === 'find') {
    const pattern = (parts[1] || '').toLowerCase()
    const files = await listHubCliFiles(env.DB, session)
    const matched = pattern ? files.filter((f) => f.filename.toLowerCase().includes(pattern)) : files
    return reply(matched.length ? matched.map((f) => `./${f.filename}`).join('\n') : '(一致するファイルはありません)')
  }

  if (base === 'touch') {
    if (isGuest) return reply('ファイル保存には上部の送信元メールアドレス登録（Googleログイン不要）が必要です。', { ok: false })
    const fname = normalizeVfsPath(parts[1] || '')
    if (!fname) return reply('Usage: touch <filename>', { ok: false })
    const existing = await env.DB.prepare('SELECT 1 FROM agy_vfs WHERE user_email = ? AND filename = ?')
      .bind(owner, fname)
      .first()
    if (!existing) {
      await env.DB.prepare(
        'INSERT INTO agy_vfs (user_email, filename, content, updated_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP)'
      )
        .bind(owner, fname, '')
        .run()
    } else {
      await env.DB.prepare('UPDATE agy_vfs SET updated_at = CURRENT_TIMESTAMP WHERE user_email = ? AND filename = ?')
        .bind(owner, fname)
        .run()
    }
    return reply(`✅ touched ${fname}`, { filesChanged: true })
  }

  if (base === 'write' || base === 'append') {
    if (isGuest) return reply('ファイル保存には上部の送信元メールアドレス登録（Googleログイン不要）が必要です。', { ok: false })
    const fname = normalizeVfsPath(parts[1] || '')
    if (!fname) return reply(`Usage: ${base} <filename> <content>`, { ok: false })
    const content = command.replace(new RegExp(`^${base}\\s+\\S+\\s*`, 'i'), '')
    if (content.length > 200_000) return reply('エラー: ファイルサイズ上限 (200KB) を超えています。', { ok: false })

    let nextContent = content
    if (base === 'append') {
      const prev = await env.DB.prepare('SELECT content FROM agy_vfs WHERE user_email = ? AND filename = ?')
        .bind(owner, fname)
        .first<{ content: string }>()
      nextContent = prev?.content ? `${prev.content}\n${content}` : content
    }
    await env.DB.prepare(
      'INSERT INTO agy_vfs (user_email, filename, content, updated_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP) ON CONFLICT(user_email, filename) DO UPDATE SET content = excluded.content, updated_at = CURRENT_TIMESTAMP'
    )
      .bind(owner, fname, nextContent)
      .run()
    return reply(`✅ ${base === 'append' ? 'Appended to' : 'Saved'} ${fname} (${nextContent.length} bytes)`, {
      filesChanged: true,
    })
  }

  if (base === 'cat' || base === 'head' || base === 'tail' || base === 'wc') {
    const fname = normalizeVfsPath(parts[1] || '')
    if (!fname) return reply(`Usage: ${base} <filename>`, { ok: false })
    const row = await env.DB.prepare('SELECT content FROM agy_vfs WHERE user_email = ? AND filename = ?')
      .bind(owner, fname)
      .first<{ content: string }>()
    if (!row) return reply(`${base}: ${fname}: No such file`, { ok: false })
    const text = String(row.content || '')
    if (base === 'cat') return reply(text || '(empty file)')
    if (base === 'wc') {
      const lines = text ? text.split(/\r?\n/).length : 0
      const words = text.trim() ? text.trim().split(/\s+/).length : 0
      const bytes = new TextEncoder().encode(text).length
      return reply(`${lines} lines, ${words} words, ${bytes} bytes  ${fname}`)
    }
    const n = Math.max(1, Math.min(Number(parts[2] || 10) || 10, 200))
    const allLines = text.split(/\r?\n/)
    const sliced = base === 'head' ? allLines.slice(0, n) : allLines.slice(-n)
    return reply(sliced.join('\n'))
  }

  if (base === 'rm') {
    if (isGuest) return reply('ファイル削除には送信元メールアドレス登録が必要です。', { ok: false })
    const fname = normalizeVfsPath(parts[1] || '')
    if (!fname) return reply('Usage: rm <filename>', { ok: false })
    await env.DB.prepare('DELETE FROM agy_vfs WHERE user_email = ? AND filename = ?').bind(owner, fname).run()
    return reply(`🗑️ Removed ${fname}`, { filesChanged: true })
  }

  if (base === 'cp' || base === 'mv') {
    if (isGuest) return reply('ファイル操作には送信元メールアドレス登録が必要です。', { ok: false })
    const src = normalizeVfsPath(parts[1] || '')
    const dst = normalizeVfsPath(parts[2] || '')
    if (!src || !dst) return reply(`Usage: ${base} <src> <dst>`, { ok: false })
    const row = await env.DB.prepare('SELECT content FROM agy_vfs WHERE user_email = ? AND filename = ?')
      .bind(owner, src)
      .first<{ content: string }>()
    if (!row) return reply(`${base}: ${src}: No such file`, { ok: false })
    await env.DB.prepare(
      'INSERT INTO agy_vfs (user_email, filename, content, updated_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP) ON CONFLICT(user_email, filename) DO UPDATE SET content = excluded.content, updated_at = CURRENT_TIMESTAMP'
    )
      .bind(owner, dst, row.content)
      .run()
    if (base === 'mv' && src !== dst) {
      await env.DB.prepare('DELETE FROM agy_vfs WHERE user_email = ? AND filename = ?').bind(owner, src).run()
    }
    return reply(`✅ ${base}: ${src} -> ${dst}`, { filesChanged: true })
  }

  if (base === 'grep') {
    const pattern = parts[1] || ''
    if (!pattern) return reply('Usage: grep <pattern> [filename]', { ok: false })
    const targetFile = parts[2] ? normalizeVfsPath(parts[2]) : null
    const q = targetFile
      ? await env.DB.prepare('SELECT filename, content FROM agy_vfs WHERE user_email = ? AND filename = ?')
          .bind(owner, targetFile)
          .all()
      : await env.DB.prepare('SELECT filename, content FROM agy_vfs WHERE user_email = ? ORDER BY filename LIMIT 50')
          .bind(owner)
          .all()
    const hits: string[] = []
    const needle = pattern.toLowerCase()
    for (const row of (q.results || []) as Array<{ filename: string; content: string }>) {
      const lines = String(row.content || '').split(/\r?\n/)
      lines.forEach((line, idx) => {
        if (line.toLowerCase().includes(needle)) {
          hits.push(`${row.filename}:${idx + 1}: ${line}`)
        }
      })
    }
    return reply(hits.length ? hits.slice(0, 100).join('\n') : '(一致なし)')
  }

  if (base === 'json') {
    const rawJson = command.slice(base.length).trim()
    if (!rawJson) return reply('Usage: json {"a":1}', { ok: false })
    try {
      return reply(JSON.stringify(JSON.parse(rawJson), null, 2))
    } catch (e: any) {
      return reply(`JSON Syntax Error: ${e?.message || e}`, { ok: false })
    }
  }

  if (base === 'base64') {
    const sub = (parts[1] || '').toLowerCase()
    const payload = command.replace(/^base64\s+\S+\s*/i, '')
    if (!payload || (sub !== 'encode' && sub !== 'decode')) {
      return reply('Usage: base64 encode|decode <text>', { ok: false })
    }
    try {
      if (sub === 'encode') {
        const bytes = new TextEncoder().encode(payload)
        let bin = ''
        for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
        return reply(btoa(bin))
      }
      const bin = atob(payload.trim())
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
      return reply(new TextDecoder().decode(bytes))
    } catch (e: any) {
      return reply(`base64 error: ${e?.message || e}`, { ok: false })
    }
  }

  if (base === 'sha256') {
    const payload = command.slice(base.length).trim()
    if (!payload) return reply('Usage: sha256 <text>', { ok: false })
    return reply(await sha256Hex(payload))
  }

  if (base === 'curl') {
    const target = (parts[1] || '').trim()
    if (!target) return reply('Usage: curl https://example.com', { ok: false })
    let parsedUrl: URL
    try {
      parsedUrl = new URL(target)
    } catch {
      return reply('Invalid URL', { ok: false })
    }
    if (!['https:', 'http:'].includes(parsedUrl.protocol) || isBlockedSsrfHost(parsedUrl.hostname)) {
      return reply('Blocked URL: プライベートネットワークまたは不正スキームへのアクセスは禁止されています。', { ok: false })
    }
    try {
      const resp = await fetch(parsedUrl.toString(), {
        headers: { 'User-Agent': 'AntiGravity-Hub-CLI/3.6' },
      })
      const body = (await resp.text()).slice(0, 4000)
      return reply(`HTTP ${resp.status} ${resp.statusText}\n${body}`, { ok: resp.ok, exitCode: resp.ok ? 0 : 1 })
    } catch (e: any) {
      return reply(`curl error: ${e?.message || e}`, { ok: false })
    }
  }

  if (base === 'mcp') {
    const sub = (parts[1] || 'status').toLowerCase()
    if (sub === 'status') {
      const [ctxInfo, health] = await Promise.all([
        inspectMcpBridgeContext(env, session, 'edge'),
        callEdgeMcpGet(env, '/health'),
      ])
      return reply(JSON.stringify({ context: ctxInfo, edgeHealth: health }, null, 2), { mode: 'mcp' })
    }
    if (sub === 'tools') {
      const res = await callUpstreamMcpRpc(c, {
        target: 'edge',
        session,
        rpcPayload: { jsonrpc: '2.0', id: `hub-cli-tools-${Date.now()}`, method: 'tools/list', params: {} },
      })
      const tools = res?.data?.result?.tools
      if (Array.isArray(tools)) {
        return reply(tools.map((t: any) => `- ${t.name}: ${t.description || ''}`).join('\n'), { mode: 'mcp' })
      }
      return reply(JSON.stringify(res, null, 2), { ok: res.ok, mode: 'mcp' })
    }
    if (sub === 'call') {
      const toolName = parts[2]
      if (!toolName) return reply('Usage: mcp call <tool_name> [json_args]', { ok: false, mode: 'mcp' })
      const rawArgs = command.replace(/^mcp\s+call\s+\S+\s*/i, '').trim()
      let argsObj: Record<string, any> = {}
      if (rawArgs) {
        try {
          argsObj = JSON.parse(rawArgs)
        } catch (e: any) {
          return reply(`Invalid JSON arguments: ${e?.message || e}`, { ok: false, mode: 'mcp' })
        }
      }
      const res = await callUpstreamMcpRpc(c, {
        target: 'edge',
        session,
        rpcPayload: {
          jsonrpc: '2.0',
          id: `hub-cli-call-${Date.now()}`,
          method: 'tools/call',
          params: { name: toolName, arguments: argsObj },
        },
      })
      const txt = res?.data?.result?.content?.[0]?.text
      return reply(typeof txt === 'string' ? txt : JSON.stringify(res, null, 2), { ok: res.ok, mode: 'mcp' })
    }
    return reply('Usage: mcp [status | tools | call <tool> [json]]', { ok: false, mode: 'mcp' })
  }

  return reply(
    `不明なコマンド: '${base}'\n利用可能な内蔵コマンド一覧は 'help' を実行してください。（他ワークフロー未連携でも ls / write / cat / grep / json / curl / mcp などが単体で動作します）`,
    { ok: false, exitCode: 127 }
  )
}
