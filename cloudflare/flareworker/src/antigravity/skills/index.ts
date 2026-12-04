import { Hono } from 'hono'
import { html } from 'hono/html'
import { Bindings, getAuthenticatedSession } from '../../core/context'
import { renderAgyLayout } from '../index'

export const skillsRoutes = new Hono<{ Bindings: Bindings }>()

const PRESET_SKILLS = [
  { name: 'mcp-auto-connect', desc: 'gc2223.com/mcp 経由で Google / GCP / GitHub / Termux 連携先を自動検出', mode: 'mcp', cmd: 'auto_connect_ecosystem {}' },
  { name: 'mcp-cloud-workflows', desc: 'GitHub Actions の最新サーバーレス実行履歴を MCP 経由で取得', mode: 'mcp', cmd: 'cloud_list_workflow_runs {"limit":5}' },
  { name: 'mcp-health-orchestrate', desc: 'MCP 自律オーケストレーションで全層ヘルスチェックを実行', mode: 'mcp', cmd: 'orchestrate_operation {"playbook":"system_health_check"}' },
  { name: 'mcp-session-inspect', desc: 'ステートレス MCP セッション状態・レート制限残量を確認', mode: 'mcp', cmd: 'mcp_inspect_session_context {}' },
  { name: 'workspace-files', desc: 'リンク先ディレクトリのファイル構成を確認', mode: 'bash', cmd: 'ls -la' },
  { name: 'git-status', desc: 'リンク先ディレクトリの Git 状態とブランチ確認', mode: 'git', cmd: 'status -sb' },
  { name: 'wrangler-whoami', desc: 'Cloudflare 認証状態の確認', mode: 'wrangler', cmd: 'whoami' },
  { name: 'gcloud-projects', desc: 'GCP プロジェクト一覧の確認 (Web Workspace直結)', mode: 'web', cmd: 'mcp call gcp_discover_resources {}' },
  { name: 'agy-code-review', desc: 'リンク先ディレクトリのコードを AI (agy) で要約・診断', mode: 'agy', cmd: '現在のディレクトリの構成と主要なファイルを日本語で要約して' }
]

skillsRoutes.get('/', async (c) => {
  const session = await getAuthenticatedSession(c)
  const email = session?.email || '17crown2223@gmail.com'

  return c.html(renderAgyLayout('skills', email, html`
    <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
      ${PRESET_SKILLS.map(s => html`
        <div class="bg-[#16161e] border border-[#292e42] rounded-2xl p-5 flex flex-col justify-between space-y-4">
          <div>
            <div class="flex items-center justify-between">
              <span class="font-bold text-sm text-[#7dcfff] font-mono">🧩 ${s.name}</span>
              <span class="text-[10px] bg-[#24283b] text-[#9ece6a] px-2 py-0.5 rounded font-mono">Target: ${s.mode}</span>
            </div>
            <p class="text-xs text-[#a9b1d6] mt-1">${s.desc}</p>
            <code class="block mt-2 bg-[#0f0f14] border border-[#292e42] p-2 rounded text-[11px] text-[#7aa2f7] font-mono">${s.cmd}</code>
          </div>
          <form method="POST" action="/antigravity/localcli/exec">
            <input type="hidden" name="mode" value="${s.mode}" />
            <input type="hidden" name="prompt" value="${s.cmd}" />
            <button type="submit" class="w-full bg-[#24283b] hover:bg-[#7aa2f7] hover:text-[#16161e] text-[#c0caf5] font-bold py-2 rounded-xl text-xs font-mono transition">⚡ このスキルを実行</button>
          </form>
        </div>
      `)}
    </div>
  `))
})
