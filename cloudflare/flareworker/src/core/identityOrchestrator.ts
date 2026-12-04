import { Bindings, ORG_DOMAIN } from './context'

export type AccountProviderId =
  | 'google.com'
  | 'apple.com'
  | 'github.com'
  | 'facebook.com'
  | 'microsoft.com'
  | 'yahoo.com'
  | 'gc2223.com'
  | 'email'

export type MailWorkerSpec = {
  id: string
  address: string
  workerName: string
  role: string
  description: string
  supportsInbound: boolean
  supportsRealtimeWs: boolean
  mcpTool?: string
  defaultForContact?: boolean
}

export type WorkflowOrchestrationSpec = {
  id: string
  title: string
  category: 'mail' | 'mcp' | 'cloud' | 'workspace' | 'webhook' | 'cli'
  description: string
  mcpTool: string
  mcpArgs: Record<string, any>
  playbook?: string
  mailWorker?: string
  requiresOAuth: boolean
  readyWithoutGoogle: boolean
  monthlyCostUsd: number
}

export type AutoLoginCapability = {
  hasNativeAutoLogin: boolean
  canSilentBrowserAutoLogin: boolean
  nativeMechanism: string
  oauthConfiguredLive: boolean
  recommendedFlow: string
  loginUrl: string | null
  directRegisterUrl: string
  otpUrl: string
  summary: string
}

export type DetectedAccountProfile = {
  email: string
  domain: string
  provider: AccountProviderId
  providerLabel: string
  ecosystem: string
  detectedVia: 'domain_rule' | 'dns_mx' | 'fallback'
  mxHosts: string[]
  googleLoginRequired: false
  autoLogin: AutoLoginCapability
  workflows: WorkflowOrchestrationSpec[]
  connectedMailWorkers: MailWorkerSpec[]
}

export const MAIL_WORKER_CATALOG: readonly MailWorkerSpec[] = [
  {
    id: 'contact-info',
    address: 'info@gc2223.com',
    workerName: 'flareworker',
    role: '資料請求・総合窓口メールワーカー',
    description: '満電気工事 / GlobalCommerce2223 の資料請求・見積もり受信、D1永続化、Resend返信連携およびリアルタイム通知を担当。',
    supportsInbound: true,
    supportsRealtimeWs: true,
    defaultForContact: true,
  },
  {
    id: 'agy-task-worker',
    address: 'agy@gc2223.com',
    workerName: 'flareworker',
    role: 'AntiGravity 自律タスク実行メールワーカー',
    description: '受信した要望・資料請求を pending タスクとして格納し、MCP (fetch_agy_tasks / orchestrate_operation) 経由で自律実行へ連携。',
    supportsInbound: true,
    supportsRealtimeWs: true,
    mcpTool: 'fetch_agy_tasks',
  },
  {
    id: 'hub-register-worker',
    address: 'hub@gc2223.com',
    workerName: 'flareworker',
    role: 'アカウント即時登録メールワーカー',
    description: 'hub@ / register@ / join@ / signup@gc2223.com 宛のメール送信だけで送信元ドメインを判別し @gc2223.com テナントを即時発行。',
    supportsInbound: true,
    supportsRealtimeWs: true,
  },
  {
    id: 'tenant-catchall-worker',
    address: '*@gc2223.com',
    workerName: 'flareworker',
    role: 'テナント専用受信箱 & OTP 自動抽出ワーカー',
    description: '発行された <account>@gc2223.com 宛の全メールを受信・MIME解析・6桁OTP自動抽出し、WebSocket (MAIL_HUB) で即時配信。',
    supportsInbound: true,
    supportsRealtimeWs: true,
    mcpTool: 'get_latest_otp',
  },
  {
    id: 'node-ollama-worker',
    address: 'ollama@gc2223.com',
    workerName: 'flareworker',
    role: 'Ollama 推論ノード連携メールワーカー',
    description: 'ローカル推論ノード (ollama.gc2223.com) 向けプロンプト指示・ブートストラップ連携を受信・格納。',
    supportsInbound: true,
    supportsRealtimeWs: true,
  },
  {
    id: 'node-scp-mcp-worker',
    address: 'scp-mcp@gc2223.com',
    workerName: 'flareworker',
    role: 'SCP-MCP ゲートウェイ連携メールワーカー',
    description: 'MCP・ファイル/コマンド中継ノード (mcp.gc2223.com) 向け指示を受信・連携。',
    supportsInbound: true,
    supportsRealtimeWs: true,
  },
  {
    id: 'tantora-hub-worker',
    address: 'tantora@gc2223.com',
    workerName: 'tantora-hub',
    role: 'Tantora 専用コマンドメールワーカー',
    description: 'tantora-hub Worker へ Email Routing 直結された専用メールワーカー（許可リスト管理）。',
    supportsInbound: true,
    supportsRealtimeWs: false,
  },
]

const DOMAIN_RULES: Array<{
  provider: AccountProviderId
  providerLabel: string
  ecosystem: string
  domains: string[]
}> = [
  {
    provider: 'google.com',
    providerLabel: 'Google / Gmail',
    ecosystem: 'Google Workspace & GCP',
    domains: ['gmail.com', 'googlemail.com', 'google.com'],
  },
  {
    provider: 'apple.com',
    providerLabel: 'Apple / iCloud',
    ecosystem: 'iCloud Mail & Apple Shortcuts',
    domains: ['icloud.com', 'me.com', 'mac.com', 'privaterelay.appleid.com', 'apple.com'],
  },
  {
    provider: 'github.com',
    providerLabel: 'GitHub',
    ecosystem: 'GitHub Actions & Monorepo CI/CD',
    domains: ['users.noreply.github.com', 'github.com'],
  },
  {
    provider: 'facebook.com',
    providerLabel: 'Meta (Facebook / Instagram / WhatsApp)',
    ecosystem: 'Meta Webhooks & Graph API',
    domains: ['facebook.com', 'fb.com', 'meta.com', 'instagram.com', 'messenger.com', 'whatsapp.com', 'oculus.com'],
  },
  {
    provider: 'microsoft.com',
    providerLabel: 'Microsoft / Outlook',
    ecosystem: 'Microsoft 365 & Power Automate',
    domains: ['outlook.com', 'outlook.jp', 'hotmail.com', 'hotmail.co.jp', 'live.com', 'live.jp', 'msn.com', 'microsoft.com'],
  },
  {
    provider: 'yahoo.com',
    providerLabel: 'Yahoo! Mail',
    ecosystem: 'Yahoo! Mail & Email Direct',
    domains: ['yahoo.co.jp', 'yahoo.com', 'ymail.com', 'ybb.ne.jp'],
  },
  {
    provider: 'gc2223.com',
    providerLabel: 'GC2223 Native Tenant',
    ecosystem: 'GC2223 Edge MCP & Mail Workers',
    domains: [ORG_DOMAIN],
  },
]

export function hasConfiguredSecret(raw?: string): boolean {
  const v = String(raw || '').trim()
  return Boolean(v && !v.includes('<') && !v.includes('>') && v !== 'placeholder' && v !== 'changeme')
}

function matchDomainRule(domain: string) {
  const d = domain.toLowerCase().trim()
  for (const rule of DOMAIN_RULES) {
    if (rule.domains.some((cand) => d === cand || d.endsWith(`.${cand}`))) {
      return rule
    }
  }
  return null
}

function classifyProviderFromMx(mxHosts: string[]): {
  provider: AccountProviderId
  providerLabel: string
  ecosystem: string
} | null {
  const joined = mxHosts.join(' ').toLowerCase()
  if (!joined) return null
  if (/(aspmx\.l\.google\.com|googlemail\.com|smtp\.google\.com|\.google\.com)/.test(joined)) {
    return {
      provider: 'google.com',
      providerLabel: 'Google Workspace (独自ドメイン MX検出)',
      ecosystem: 'Google Workspace & GCP',
    }
  }
  if (/(mail\.icloud\.com|icloud\.com)/.test(joined)) {
    return {
      provider: 'apple.com',
      providerLabel: 'iCloud+ カスタムドメイン (MX検出)',
      ecosystem: 'iCloud Mail & Apple Shortcuts',
    }
  }
  if (/(mail\.protection\.outlook\.com|olc\.protection\.outlook\.com|outlook\.com)/.test(joined)) {
    return {
      provider: 'microsoft.com',
      providerLabel: 'Microsoft 365 (独自ドメイン MX検出)',
      ecosystem: 'Microsoft 365 & Power Automate',
    }
  }
  if (/(mx\.cloudflare\.net|route\d+\.mx\.cloudflare\.net)/.test(joined)) {
    return {
      provider: 'email',
      providerLabel: 'Cloudflare Email Routing ドメイン (MX検出)',
      ecosystem: 'Cloudflare Workers & Edge MCP',
    }
  }
  return null
}

export async function lookupMxHosts(domain: string, fetchImpl: typeof fetch = fetch): Promise<string[]> {
  const clean = String(domain || '').toLowerCase().trim()
  if (!clean || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(clean) || clean === 'example.com' || clean.endsWith('.invalid') || clean.endsWith('.local')) {
    return []
  }
  try {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
    const timer = controller ? setTimeout(() => controller.abort(), 1400) : null
    try {
      const resp = await fetchImpl(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(clean)}&type=MX`, {
        headers: { Accept: 'application/dns-json' },
        signal: controller?.signal,
      })
      if (!resp.ok) return []
      const data = (await resp.json().catch(() => null)) as any
      const answers = Array.isArray(data?.Answer) ? data.Answer : []
      return answers
        .map((a: any) => String(a?.data || '').trim().split(/\s+/).pop() || '')
        .map((host: string) => host.replace(/\.$/, '').toLowerCase())
        .filter(Boolean)
    } finally {
      if (timer) clearTimeout(timer)
    }
  } catch {
    return []
  }
}

function buildAutoLoginCapability(
  provider: AccountProviderId,
  email: string,
  env?: Partial<Bindings>
): AutoLoginCapability {
  const googleLive = hasConfiguredSecret(env?.GOOGLE_CLIENT_ID) && hasConfiguredSecret(env?.GOOGLE_CLIENT_SECRET)
  const githubLive = hasConfiguredSecret(env?.GITHUB_CLIENT_ID) && hasConfiguredSecret(env?.GITHUB_CLIENT_SECRET)
  const appleLive = hasConfiguredSecret(env?.APPLE_CLIENT_ID) && hasConfiguredSecret(env?.APPLE_CLIENT_SECRET)
  const metaLive = hasConfiguredSecret(env?.META_APP_ID) && hasConfiguredSecret(env?.META_APP_SECRET)
  const hint = email ? `&login_hint=${encodeURIComponent(email)}` : ''

  switch (provider) {
    case 'google.com':
      return {
        hasNativeAutoLogin: true,
        canSilentBrowserAutoLogin: googleLive,
        nativeMechanism: 'Google One Tap (FedCM Auto-Select) + Google OAuth 2.0 (login_hint)',
        oauthConfiguredLive: googleLive,
        recommendedFlow: googleLive ? 'google_onetap_or_email_direct' : 'email_direct',
        loginUrl: `/auth/login?next=hub_web${hint}`,
        directRegisterUrl: '/hub/api/register-email',
        otpUrl: `/onboarding?provider=google.com${email ? `&email=${encodeURIComponent(email)}` : ''}`,
        summary: googleLive
          ? 'Google One Tap 自動ログインおよび OAuth 連携がライブ稼働中です。Googleログインをスキップして送信元メール即時登録のみでの利用も可能です。'
          : '送信元メール即時登録および 6桁 OTP / Magic Link で Google ログイン不要のまま即時利用できます。',
      }
    case 'apple.com':
      return {
        hasNativeAutoLogin: false,
        canSilentBrowserAutoLogin: false,
        nativeMechanism: 'Sign in with Apple OIDC (明示タップ必須・サイレント自動ログイン非対応) + iOS/macOS OTP AutoFill / Magic Link',
        oauthConfiguredLive: appleLive,
        recommendedFlow: appleLive ? 'apple_oauth_or_magic_link' : 'email_direct_with_otp_autofill',
        loginUrl: appleLive ? '/auth/apple/login?next=hub_web' : null,
        directRegisterUrl: '/hub/api/register-email',
        otpUrl: `/onboarding?provider=apple.com${email ? `&email=${encodeURIComponent(email)}` : ''}`,
        summary: appleLive
          ? 'Apple は仕様上サイレント自動ログイン非対応のため、Sign in with Apple または iCloud メール即時登録・ワンタップ Magic Link で連携します。'
          : 'Apple / iCloud は OAuth 未設定（Apple Developer $99 不要）でも、送信元メール即時登録＋iOS/macOS 標準のワンタイムコード自動補完・Magic Link で自動ログイン同等に利用できます。',
      }
    case 'github.com':
      return {
        hasNativeAutoLogin: true,
        canSilentBrowserAutoLogin: githubLive,
        nativeMechanism: 'GitHub OAuth 自動リダイレクト (承認済みセッション時) + GitHub OAuth Device Flow',
        oauthConfiguredLive: githubLive,
        recommendedFlow: githubLive ? 'github_oauth_auto_redirect' : 'email_direct_plus_device_flow',
        loginUrl: githubLive ? '/auth/github/login?next=hub_web' : null,
        directRegisterUrl: '/hub/api/register-email',
        otpUrl: `/onboarding?provider=github.com${email ? `&email=${encodeURIComponent(email)}` : ''}`,
        summary: githubLive
          ? 'GitHub ログイン済みブラウザなら承認後は操作なしで自動リダイレクトログイン可能です。メール即時登録のみでも開始できます。'
          : '現在 GitHub OAuth App シークレット未確定のため、送信元メール即時登録＋CLI/APK の GitHub Device Flow / Edge MCP クラウドディスパッチで Google不要のまま連携します。',
      }
    case 'facebook.com':
      return {
        hasNativeAutoLogin: true,
        canSilentBrowserAutoLogin: metaLive,
        nativeMechanism: 'Meta (Facebook) OAuth 2.0 自動リダイレクト (承認済みセッション時)',
        oauthConfiguredLive: metaLive,
        recommendedFlow: metaLive ? 'meta_oauth_auto_redirect' : 'email_direct_plus_webhook',
        loginUrl: metaLive ? '/auth/meta/login?next=hub_web' : null,
        directRegisterUrl: '/hub/api/register-email',
        otpUrl: `/onboarding?provider=facebook.com${email ? `&email=${encodeURIComponent(email)}` : ''}`,
        summary: metaLive
          ? 'Meta ログイン済みなら OAuth 自動リダイレクトで連携可能です。送信元メール即時登録でもそのまま利用できます。'
          : 'Meta OAuth App 未設定のため、送信元メール即時登録＋ワンタップ Magic Link と Meta Webhook 連携で Google不要のまま稼働します。',
      }
    case 'microsoft.com':
      return {
        hasNativeAutoLogin: true,
        canSilentBrowserAutoLogin: false,
        nativeMechanism: 'Microsoft Entra ID / OIDC (prompt=none サイレントSSO対応・要アプリ登録) + メール即時登録',
        oauthConfiguredLive: false,
        recommendedFlow: 'email_direct_or_magic_link',
        loginUrl: null,
        directRegisterUrl: '/hub/api/register-email',
        otpUrl: `/onboarding?provider=email${email ? `&email=${encodeURIComponent(email)}` : ''}`,
        summary: 'Microsoft アカウントは Entra OIDC 対応ですが未設定のため、送信元メール即時登録＋Magic Link で Google不要のまま即時セッション発行します。',
      }
    case 'gc2223.com':
      return {
        hasNativeAutoLogin: true,
        canSilentBrowserAutoLogin: true,
        nativeMechanism: 'GC2223 署名済み Cookie (gc_hub_session) + HMAC Bridge Key パスワードレス自動認証',
        oauthConfiguredLive: true,
        recommendedFlow: 'gc2223_native_direct',
        loginUrl: '/hub',
        directRegisterUrl: '/hub/api/register-email',
        otpUrl: `/onboarding?provider=email${email ? `&email=${encodeURIComponent(email)}` : ''}`,
        summary: '@gc2223.com ネイティブアカウントです。署名済み Cookie / Bearer Bridge Key で完全自動ログイン＆全メールワーカー直結が可能です。',
      }
    case 'yahoo.com':
    case 'email':
    default:
      return {
        hasNativeAutoLogin: false,
        canSilentBrowserAutoLogin: false,
        nativeMechanism: '汎用メール即時登録 (Cookie 30日自動維持) + ワンタップ Magic Link / 6桁OTP',
        oauthConfiguredLive: true,
        recommendedFlow: 'email_direct',
        loginUrl: null,
        directRegisterUrl: '/hub/api/register-email',
        otpUrl: `/onboarding?provider=email${email ? `&email=${encodeURIComponent(email)}` : ''}`,
        summary: '外部 OAuth 自動ログインに依存せず、送信元メール登録だけで 30日間の署名済み自動ログイン Cookie と専用 @gc2223.com テナントを即時発行します。',
      }
  }
}

function buildWorkflowsForProvider(
  provider: AccountProviderId,
  domain: string,
  tenantHint: string
): WorkflowOrchestrationSpec[] {
  const baseWorkflows: WorkflowOrchestrationSpec[] = [
    {
      id: 'mail_worker_bridge',
      title: '専用 @gc2223.com メールワーカー＆OTP自動抽出連携',
      category: 'mail',
      description: 'info@ / agy@ / 個人専用 @gc2223.com メールワーカーへ接続し、受信・OTP抽出・リアルタイムWebSocket通知を自動化します。',
      mcpTool: 'mcp_inspect_session_context',
      mcpArgs: {},
      mailWorker: tenantHint || '*@gc2223.com',
      requiresOAuth: false,
      readyWithoutGoogle: true,
      monthlyCostUsd: 0,
    },
    {
      id: 'standalone_local_cli',
      title: 'AntiGravity Hub 内蔵ローカルCLI & VFS ワークスペース',
      category: 'cli',
      description: 'Googleログインや外部クラウド契約なしで単体稼働する CLI と永続 VFS ファイル空間を即時起動します。',
      mcpTool: 'orchestrate_operation',
      mcpArgs: { playbook: 'system_health_check', emailDomain: domain, provider },
      playbook: 'system_health_check',
      mailWorker: 'agy@gc2223.com',
      requiresOAuth: false,
      readyWithoutGoogle: true,
      monthlyCostUsd: 0,
    },
  ]

  switch (provider) {
    case 'google.com':
      return [
        {
          id: 'google_ecosystem_autoconnect',
          title: 'Google Workspace (Drive / Sheets) & GCP 無料枠 自動検出連携',
          category: 'workspace',
          description: '任意で Google OAuth / One Tap 連携すると、Drive・GCP プロジェクト・無料 API を一括自動検出し Tier 0〜2 構成を確立します。',
          mcpTool: 'auto_connect_ecosystem',
          mcpArgs: {},
          mailWorker: 'agy@gc2223.com',
          requiresOAuth: true,
          readyWithoutGoogle: false,
          monthlyCostUsd: 0,
        },
        {
          id: 'gcp_free_bootstrap',
          title: 'GCP 無料枠プロジェクト自動ブートストラップ (未作成時 Tier 0 維持)',
          category: 'cloud',
          description: 'GCP プロジェクト 0 件でも自動で無料プロジェクト作成を試行し、未同意なら月額 $0 の Tier 0 管理モードへ安全フォールバックします。',
          mcpTool: 'gcp_bootstrap_free_project',
          mcpArgs: { enableWorkspaceApis: true },
          requiresOAuth: true,
          readyWithoutGoogle: false,
          monthlyCostUsd: 0,
        },
        ...baseWorkflows,
      ]
    case 'apple.com':
      return [
        {
          id: 'icloud_mail_relay_orchestration',
          title: 'iCloud Mail / Hide My Email ↔ gc2223 メールワーカー自動中継',
          category: 'mail',
          description: 'iCloud アドレス（@icloud.com / @me.com / 非公開メール含む）を送信元登録し、info@・agy@・専用 @gc2223.com 受信箱と自動同期します。',
          mcpTool: 'orchestrate_operation',
          mcpArgs: { playbook: 'domain_icloud_workflow', emailDomain: domain, provider },
          playbook: 'domain_icloud_workflow',
          mailWorker: 'hub@gc2223.com',
          requiresOAuth: false,
          readyWithoutGoogle: true,
          monthlyCostUsd: 0,
        },
        {
          id: 'apple_shortcut_webhook_bridge',
          title: 'iOS / macOS ショートカット Webhook 自動実行ブリッジ',
          category: 'webhook',
          description: 'iPhone / Mac のショートカットアプリから https://gc2223.com/webhook/apple-shortcut および /mcp へ直接タスク投入できます。',
          mcpTool: 'detect_account_workflows',
          mcpArgs: { emailDomain: domain, provider },
          mailWorker: 'agy@gc2223.com',
          requiresOAuth: false,
          readyWithoutGoogle: true,
          monthlyCostUsd: 0,
        },
        ...baseWorkflows,
      ]
    case 'github.com':
      return [
        {
          id: 'github_cloud_actions_orchestration',
          title: 'GitHub Actions クラウド CI/CD & Edge デプロイ自律連携',
          category: 'cloud',
          description: 'gc2223.com/mcp から GitHub Actions (deploy_edge / terraform_engine / build_apk) の実行状態取得・ディスパッチをオーケストレーションします。',
          mcpTool: 'cloud_list_workflow_runs',
          mcpArgs: { limit: 5 },
          playbook: 'sync_and_deploy_mcp',
          mailWorker: 'scp-mcp@gc2223.com',
          requiresOAuth: false,
          readyWithoutGoogle: true,
          monthlyCostUsd: 0,
        },
        {
          id: 'github_repo_ecosystem_scan',
          title: 'GitHub リポジトリ自動検出 (Device Flow / Scoped Token)',
          category: 'mcp',
          description: 'GitHub トークン連携時に更新リポジトリ・ワークフローを自動検出し、Google ログインなしで開発パイプラインを構築します。',
          mcpTool: 'auto_connect_ecosystem',
          mcpArgs: {},
          requiresOAuth: true,
          readyWithoutGoogle: true,
          monthlyCostUsd: 0,
        },
        ...baseWorkflows,
      ]
    case 'facebook.com':
      return [
        {
          id: 'meta_webhook_orchestration',
          title: 'Meta (Facebook / Instagram / WhatsApp) Webhook & 通知連携',
          category: 'webhook',
          description: 'https://gc2223.com/webhook/meta エンドポイントとメールワーカー (info@ / agy@) を接続し、問い合わせ・SNS通知を一元処理します。',
          mcpTool: 'orchestrate_operation',
          mcpArgs: { playbook: 'domain_meta_workflow', emailDomain: domain, provider },
          playbook: 'domain_meta_workflow',
          mailWorker: 'info@gc2223.com',
          requiresOAuth: false,
          readyWithoutGoogle: true,
          monthlyCostUsd: 0,
        },
        ...baseWorkflows,
      ]
    case 'microsoft.com':
      return [
        {
          id: 'm365_webhook_mail_orchestration',
          title: 'Outlook / Microsoft 365 & Power Automate Webhook 連携',
          category: 'webhook',
          description: 'Power Automate から https://gc2223.com/webhook/m365 およびメールワーカーへ自動連携し、見積書・案件通知を自動化します。',
          mcpTool: 'orchestrate_operation',
          mcpArgs: { playbook: 'domain_email_workflow', emailDomain: domain, provider },
          playbook: 'domain_email_workflow',
          mailWorker: 'info@gc2223.com',
          requiresOAuth: false,
          readyWithoutGoogle: true,
          monthlyCostUsd: 0,
        },
        ...baseWorkflows,
      ]
    default:
      return [
        {
          id: 'universal_email_orchestration',
          title: '汎用メール起点オーケストレーション (資料請求・見積・MCP直結)',
          category: 'mail',
          description: '独自ドメイン・キャリアメール・Yahoo 等あらゆるメールアドレスから Googleログイン不要でメールワーカー＆Edge MCP へ直結します。',
          mcpTool: 'orchestrate_operation',
          mcpArgs: { playbook: 'domain_email_workflow', emailDomain: domain, provider },
          playbook: 'domain_email_workflow',
          mailWorker: 'info@gc2223.com',
          requiresOAuth: false,
          readyWithoutGoogle: true,
          monthlyCostUsd: 0,
        },
        ...baseWorkflows,
      ]
  }
}

function selectMailWorkersForProvider(provider: AccountProviderId): MailWorkerSpec[] {
  const wantedIds = new Set(['contact-info', 'agy-task-worker', 'hub-register-worker', 'tenant-catchall-worker'])
  if (provider === 'github.com' || provider === 'gc2223.com') {
    wantedIds.add('node-scp-mcp-worker')
    wantedIds.add('node-ollama-worker')
  }
  return MAIL_WORKER_CATALOG.filter((w) => wantedIds.has(w.id))
}

export async function detectAccountProfile(
  rawEmailOrDomain: string,
  env?: Partial<Bindings>,
  opts?: { resolveMx?: boolean; fetchImpl?: typeof fetch; tenantHint?: string }
): Promise<DetectedAccountProfile> {
  const input = String(rawEmailOrDomain || '').trim().toLowerCase()
  const isFullEmail = input.includes('@')
  const email = isFullEmail ? input : ''
  const domain = isFullEmail ? input.split('@').slice(1).join('@').trim() : input.replace(/^@/, '')

  let provider: AccountProviderId = 'email'
  let providerLabel = '汎用メール / 独自ドメイン'
  let ecosystem = 'Universal Email & Edge MCP'
  let detectedVia: 'domain_rule' | 'dns_mx' | 'fallback' = 'fallback'
  let mxHosts: string[] = []

  const directRule = domain ? matchDomainRule(domain) : null
  if (directRule) {
    provider = directRule.provider
    providerLabel = directRule.providerLabel
    ecosystem = directRule.ecosystem
    detectedVia = 'domain_rule'
  } else if (domain && opts?.resolveMx !== false) {
    mxHosts = await lookupMxHosts(domain, opts?.fetchImpl || fetch)
    const mxMatched = classifyProviderFromMx(mxHosts)
    if (mxMatched) {
      provider = mxMatched.provider
      providerLabel = mxMatched.providerLabel
      ecosystem = mxMatched.ecosystem
      detectedVia = 'dns_mx'
    }
  }

  return {
    email,
    domain,
    provider,
    providerLabel,
    ecosystem,
    detectedVia,
    mxHosts,
    googleLoginRequired: false,
    autoLogin: buildAutoLoginCapability(provider, email, env),
    workflows: buildWorkflowsForProvider(provider, domain, opts?.tenantHint || ''),
    connectedMailWorkers: selectMailWorkersForProvider(provider),
  }
}

export function buildAutoLoginMatrix(env?: Partial<Bindings>) {
  const samples: Array<{ key: string; label: string; sampleDomains: string[]; provider: AccountProviderId }> = [
    { key: 'google', label: 'Google / Gmail / Google Workspace', sampleDomains: ['gmail.com', 'googlemail.com', 'Workspace独自ドメイン(MX自動検出)'], provider: 'google.com' },
    { key: 'icloud', label: 'Apple / iCloud / Hide My Email', sampleDomains: ['icloud.com', 'me.com', 'mac.com', 'privaterelay.appleid.com'], provider: 'apple.com' },
    { key: 'github', label: 'GitHub', sampleDomains: ['users.noreply.github.com', 'github.com'], provider: 'github.com' },
    { key: 'meta', label: 'Meta (Facebook / Instagram / WhatsApp)', sampleDomains: ['facebook.com', 'fb.com', 'meta.com', 'instagram.com'], provider: 'facebook.com' },
    { key: 'microsoft', label: 'Microsoft / Outlook / M365', sampleDomains: ['outlook.com', 'hotmail.com', 'live.com', 'M365独自ドメイン(MX自動検出)'], provider: 'microsoft.com' },
    { key: 'gc2223', label: 'GC2223 ネイティブ (@gc2223.com)', sampleDomains: ['gc2223.com'], provider: 'gc2223.com' },
    { key: 'universal', label: 'Yahoo! / キャリア / その他独自ドメイン', sampleDomains: ['yahoo.co.jp', '独自企業ドメイン全般'], provider: 'email' },
  ]
  return samples.map((s) => ({
    key: s.key,
    label: s.label,
    provider: s.provider,
    sampleDomains: s.sampleDomains,
    ...buildAutoLoginCapability(s.provider, '', env),
  }))
}
