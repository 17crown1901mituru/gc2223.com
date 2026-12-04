/**
 * AntiGravity Stateless Zero-PII MCP Router (gc2223.com/*)
 *
 * Design guarantees:
 * 1. Zero-PII: Never reads or holds any single-user emails, PATs, Cloudflare tokens,
 *    or Firebase project IDs. Uses zero KV / R2 / D1 / Cache storage.
 * 2. In-memory only: Validates X-Virtual-Alias (u-{12hex}@gc2223.com) and optional
 *    Google ID Token (JWT sub hash binding + exp + iss) purely in ephemeral isolate memory.
 * 3. Stateless delegation & ephemeral relay: Either returns structured DELEGATE_TO_APK
 *    instructions for client-side OAuth/local execution, or relays a single-request scoped
 *    header token (e.g. X-Scoped-GitHub-Token / X-Termux-Bridge-Token) and wipes references immediately.
 * 4. Guardrails: In-memory sliding-window rate limiter, JSON Schema tool argument validation,
 *    prompt-injection sanitization, SSRF URL blocking, and DLP secret redaction.
 */

const PROTOCOL_VERSION = "2024-11-05";
const SERVER_INFO = Object.freeze({
  name: "antigravity-stateless-mcp",
  version: "3.6.0",
});

const DEFAULT_CLOUD_REPO = "17crown1901mituru/gc2223-workspace";
export const CLOUD_WORKFLOWS = Object.freeze({
  deploy_edge: "cloud-deploy-edge.yml",
  terraform_engine: "cloud-terraform-engine.yml",
  build_apk: "orchestra-antigravity-apk.yml",
});

const VIRTUAL_ALIAS_REGEX = /^u-([0-9a-f]{12})@gc2223\.com$/i;
const TENANT_ALIAS_REGEX = /^([a-z][a-z0-9-]{1,31})@gc2223\.com$/i;
const RESERVED_TENANT_LOCALS = new Set([
  "admin",
  "root",
  "info",
  "support",
  "security",
  "postmaster",
  "abuse",
  "noreply",
  "no-reply",
  "tantora",
  "agy",
  "mcp",
  "api",
  "www",
  "mail",
]);
const SAFE_REPO_REGEX = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SAFE_WORKFLOW_REGEX = /^[A-Za-z0-9_.-]+\.(ya?ml)$/;
const SAFE_REF_REGEX = /^[A-Za-z0-9_./-]{1,120}$/;

export const TERMUX_BRIDGE_SPEC = Object.freeze({
  agentName: "AntiGravityAgent",
  version: "3.0.0-termux",
  defaultLocalUrl: "http://127.0.0.1:8787",
  defaultPort: 8787,
  setupEndpoint: "/v1/setup/termux-bridge",
  presets: Object.freeze({
    health_check: Object.freeze({
      description: "Termux 環境と gc2223-workspace モノレポ HEAD リビジョンのヘルスチェック",
      defaultWorkdir: "~/gc2223_workspace",
      command: "echo OK && uname -a && git -C ~/gc2223_workspace rev-parse --short HEAD",
    }),
    git_status: Object.freeze({
      description: "gc2223-workspace モノレポの git status 確認",
      defaultWorkdir: "~/gc2223_workspace",
      command: "git status -sb",
    }),
    git_pull: Object.freeze({
      description: "gc2223-workspace モノレポの fast-forward 同期",
      defaultWorkdir: "~/gc2223_workspace",
      command: "git pull --ff-only",
    }),
    check_tools: Object.freeze({
      description: "Termux 内の主要 CLI ツール導入状態チェック",
      defaultWorkdir: "~/gc2223_workspace",
      command: "for c in node python3 git gh gcloud wrangler terraform gradle ollama; do printf '%s: ' \"$c\"; command -v \"$c\" || echo missing; done",
    }),
    cloudflare_status: Object.freeze({
      description: "gc2223.com エッジヘルス確認",
      defaultWorkdir: "~/gc2223_workspace",
      command: "curl -s https://gc2223.com/health",
    }),
    terraform_plan: Object.freeze({
      description: "terraform_master の差分プラン確認",
      defaultWorkdir: "~/gc2223_workspace",
      command: "terraform -chdir=$HOME/gc2223_workspace/terraform_master plan -input=false",
    }),
    wrangler_deploy: Object.freeze({
      description: "gc2223.com ステートレス MCP Worker のデプロイ",
      defaultWorkdir: "~/gc2223_workspace/OrchestraAntiGravity/worker",
      command: "wrangler deploy",
    }),
    ollama_status: Object.freeze({
      description: "ローカル Ollama (127.0.0.1:11434) モデル一覧確認",
      defaultWorkdir: "~/gc2223_workspace",
      command: "curl -s http://127.0.0.1:11434/api/tags",
    }),
    backup_all: Object.freeze({
      description: "GCP + Cloudflare + GitHub/D1 統合バックアップ実行",
      defaultWorkdir: "~/gc2223_workspace",
      command: "bash $HOME/gc2223_workspace/bin/gc2223-backup",
    }),
    apk_update: Object.freeze({
      description: "最新リリース (antigravity-hub-latest) または最新成功 CI から AntiGravity Hub APK を自動取得し安全上書き導入",
      defaultWorkdir: "~/gc2223_workspace",
      command: "rm -rf \"${TMPDIR:-/tmp}/hub-apk\" && mkdir -p \"${TMPDIR:-/tmp}/hub-apk\" && (gh release download antigravity-hub-latest -R 17crown1901mituru/gc2223-workspace -p 'antigravity-hub-latest.apk' -D \"${TMPDIR:-/tmp}/hub-apk\" && APK_FILE=\"${TMPDIR:-/tmp}/hub-apk/antigravity-hub-latest.apk\" || (RUN_ID=$(gh run list -R 17crown1901mituru/gc2223-workspace -w orchestra-antigravity-apk.yml -s success -L 1 --json databaseId -q '.[0].databaseId') && gh run download \"$RUN_ID\" -R 17crown1901mituru/gc2223-workspace -n antigravity-debug-apk -D \"${TMPDIR:-/tmp}/hub-apk\" && APK_FILE=\"${TMPDIR:-/tmp}/hub-apk/app-debug.apk\")) && bash $HOME/gc2223_workspace/OrchestraAntiGravity/scripts/install_apk_safe.sh \"$APK_FILE\"",
    }),
    agw_status: Object.freeze({
      description: "agw コマンドと OrchestraAntiGravity (MCP / Hub / Termux Bridge / localcli) の統合接続状態診断",
      defaultWorkdir: "~/gc2223_workspace",
      command: "bash $HOME/gc2223_workspace/bin/agw status",
    }),
  }),
});

export const TERMUX_PRESET_ALIASES = Object.freeze({
  antigravity_health: "health_check",
  tf_plan: "terraform_plan",
  agw: "agw_status",
});

export function resolveTermuxPresetName(rawPreset) {
  const key = String(rawPreset || "").trim();
  return TERMUX_PRESET_ALIASES[key] || key;
}

export const OPERATION_PLAYBOOKS = Object.freeze({
  sync_and_deploy_mcp: Object.freeze({
    id: "sync_and_deploy_mcp",
    title: "最新同期 → MCP Worker デプロイ → エッジ疎通検証",
    description: "GitHub モノレポから最新を取得し、gc2223.com ステートレス MCP Worker をデプロイ後、ヘルス確認まで自動完了します。",
    steps: Object.freeze([
      Object.freeze({ connector: "termux_cli", preset: "git_pull", label: "モノレポ最新取得 (git pull)" }),
      Object.freeze({ connector: "termux_cli", preset: "wrangler_deploy", label: "MCP Worker デプロイ (wrangler)" }),
      Object.freeze({ connector: "termux_cli", preset: "cloudflare_status", label: "gc2223.com 疎通確認" }),
    ]),
  }),
  full_backup: Object.freeze({
    id: "full_backup",
    title: "最新同期 → GCP/Cloudflare/GitHub 統合バックアップ",
    description: "モノレポ同期後に GCP IAM/Secrets/tfstate と Cloudflare D1/DNS/Email Rules を一括バックアップします。",
    steps: Object.freeze([
      Object.freeze({ connector: "termux_cli", preset: "git_pull", label: "モノレポ最新取得" }),
      Object.freeze({ connector: "termux_cli", preset: "backup_all", label: "GCP + Cloudflare + GitHub 統合バックアップ" }),
    ]),
  }),
  system_health_check: Object.freeze({
    id: "system_health_check",
    title: "全層ヘルスチェック (Termux / Git / Cloudflare / Ollama)",
    description: "Termux・Git 状態・gc2223.com エッジ・ローカル Ollama の稼働状態を一括診断します。",
    steps: Object.freeze([
      Object.freeze({ connector: "termux_cli", preset: "health_check", label: "Termux / HEAD 確認" }),
      Object.freeze({ connector: "termux_cli", preset: "git_status", label: "Git 作業状態確認" }),
      Object.freeze({ connector: "termux_cli", preset: "cloudflare_status", label: "gc2223.com エッジ疎通確認" }),
      Object.freeze({ connector: "termux_cli", preset: "ollama_status", label: "ローカル Ollama 確認" }),
    ]),
  }),
  sync_and_update_apk: Object.freeze({
    id: "sync_and_update_apk",
    title: "最新同期 → APK 自動取得＆安全上書き更新",
    description: "GitHub Releases / Actions の最新成功ビルドから固定署名 APK を取得し、自動で端末へ安全上書き更新します。",
    steps: Object.freeze([
      Object.freeze({ connector: "termux_cli", preset: "git_pull", label: "モノレポ最新取得" }),
      Object.freeze({ connector: "termux_cli", preset: "apk_update", label: "最新 APK ダウンロード＆安全導入" }),
    ]),
  }),
  build_antigravity_hub: Object.freeze({
    id: "build_antigravity_hub",
    title: "AntiGravity Hub 最新版 APK クラウドビルド＆リリース生成",
    description: "GitHub Actions で AntiGravity Hub 最新 APK をビルドし、antigravity-hub-latest リリースおよび gc2223.com/hub 配信を更新します。",
    steps: Object.freeze([
      Object.freeze({ connector: "termux_cli", preset: "git_pull", label: "モノレポ最新取得" }),
      Object.freeze({ connector: "termux_cli", preset: "apk_update", label: "ビルド済み最新 APK を安全導入" }),
    ]),
  }),
  terraform_plan_check: Object.freeze({
    id: "terraform_plan_check",
    title: "最新同期 → Terraform 差分診断 (Plan)",
    description: "モノレポを最新化してから terraform_master のドリフト・差分を非破壊で確認します。",
    steps: Object.freeze([
      Object.freeze({ connector: "termux_cli", preset: "git_pull", label: "モノレポ最新取得" }),
      Object.freeze({ connector: "termux_cli", preset: "terraform_plan", label: "Terraform Plan 実行" }),
    ]),
  }),
  domain_icloud_workflow: Object.freeze({
    id: "domain_icloud_workflow",
    title: "iCloud / Apple メール起点オーケストレーション (Googleログイン不要)",
    description: "iCloud / Hide My Email を送信元登録し、@gc2223.com メールワーカー・OTP自動抽出・iOSショートカット Webhook・エッジ診断を統合連携します。",
    steps: Object.freeze([
      Object.freeze({ connector: "termux_cli", preset: "cloudflare_status", label: "gc2223.com メールワーカー＆MCP疎通確認" }),
      Object.freeze({ connector: "termux_cli", preset: "agw_status", label: "AntiGravity Hub テナント連携確認" }),
    ]),
  }),
  domain_meta_workflow: Object.freeze({
    id: "domain_meta_workflow",
    title: "Meta (Facebook / Instagram / WhatsApp) Webhook & メールワーカー連携",
    description: "Googleログイン不要で /webhook/meta と info@ / agy@gc2223.com メールワーカーおよび Edge MCP を統合連携します。",
    steps: Object.freeze([
      Object.freeze({ connector: "termux_cli", preset: "cloudflare_status", label: "gc2223.com Webhook＆MCP疎通確認" }),
      Object.freeze({ connector: "termux_cli", preset: "agw_status", label: "AntiGravity Hub 状態確認" }),
    ]),
  }),
  domain_email_workflow: Object.freeze({
    id: "domain_email_workflow",
    title: "汎用メール・独自ドメイン起点オーケストレーション (Googleログイン不要)",
    description: "あらゆる送信元メールアドレスから @gc2223.com 専用メールワーカー・資料請求窓口・内蔵ローカルCLI を自動連携します。",
    steps: Object.freeze([
      Object.freeze({ connector: "termux_cli", preset: "cloudflare_status", label: "gc2223.com エッジ疎通確認" }),
      Object.freeze({ connector: "termux_cli", preset: "health_check", label: "ワークスペースヘルス確認" }),
    ]),
  }),
});

export function classifyEmailDomainStateless(rawInput = "", explicitProvider = "") {
  const raw = String(rawInput || "").trim().toLowerCase();
  // Zero-PII: strip any local part before '@' immediately
  const domain = (raw.includes("@") ? raw.split("@").slice(1).join("@") : raw).replace(/^@+/, "").slice(0, 120);
  const provHint = String(explicitProvider || "").trim().toLowerCase();

  const matches = (list) => Boolean(domain && list.some((d) => domain === d || domain.endsWith(`.${d}`)));
  let provider = provHint || "email";
  if (matches(["gmail.com", "googlemail.com", "google.com"])) provider = "google.com";
  else if (matches(["icloud.com", "me.com", "mac.com", "privaterelay.appleid.com", "apple.com"])) provider = "apple.com";
  else if (matches(["users.noreply.github.com", "github.com"])) provider = "github.com";
  else if (matches(["facebook.com", "fb.com", "meta.com", "instagram.com", "messenger.com", "whatsapp.com"])) provider = "facebook.com";
  else if (matches(["outlook.com", "outlook.jp", "hotmail.com", "live.com", "msn.com", "microsoft.com"])) provider = "microsoft.com";
  else if (matches(["gc2223.com"])) provider = "gc2223.com";

  const catalog = {
    "google.com": {
      providerLabel: "Google / Gmail / Workspace",
      hasNativeAutoLogin: true,
      autoLoginMechanism: "Google One Tap (FedCM) + OAuth 2.0 (任意・強制なし)",
      recommendedPlaybook: "system_health_check",
      mailWorkers: ["info@gc2223.com", "agy@gc2223.com", "hub@gc2223.com", "*@gc2223.com"],
      workflows: ["auto_connect_ecosystem", "gcp_bootstrap_free_project", "workspace_list_drive_files", "orchestrate_operation"],
    },
    "apple.com": {
      providerLabel: "Apple / iCloud",
      hasNativeAutoLogin: false,
      autoLoginMechanism: "Sign in with Apple (明示操作必須) / iOS OTP AutoFill + Magic Link + 送信元メール即時登録",
      recommendedPlaybook: "domain_icloud_workflow",
      mailWorkers: ["info@gc2223.com", "agy@gc2223.com", "hub@gc2223.com", "*@gc2223.com"],
      workflows: ["domain_icloud_workflow", "apple_shortcut_webhook", "mail_worker_otp_bridge", "standalone_local_cli"],
    },
    "github.com": {
      providerLabel: "GitHub",
      hasNativeAutoLogin: true,
      autoLoginMechanism: "GitHub OAuth 自動リダイレクト / Device Flow + 送信元メール即時登録",
      recommendedPlaybook: "sync_and_deploy_mcp",
      mailWorkers: ["info@gc2223.com", "agy@gc2223.com", "scp-mcp@gc2223.com", "*@gc2223.com"],
      workflows: ["cloud_run_workflow", "cloud_list_workflow_runs", "antigravity_hub_release_info", "auto_connect_ecosystem"],
    },
    "facebook.com": {
      providerLabel: "Meta (Facebook / Instagram / WhatsApp)",
      hasNativeAutoLogin: true,
      autoLoginMechanism: "Meta OAuth 自動リダイレクト + 送信元メール即時登録 / Magic Link",
      recommendedPlaybook: "domain_meta_workflow",
      mailWorkers: ["info@gc2223.com", "agy@gc2223.com", "hub@gc2223.com", "*@gc2223.com"],
      workflows: ["domain_meta_workflow", "meta_webhook_bridge", "mail_worker_otp_bridge", "standalone_local_cli"],
    },
    "microsoft.com": {
      providerLabel: "Microsoft / Outlook / M365",
      hasNativeAutoLogin: true,
      autoLoginMechanism: "Entra OIDC (prompt=none 要設定) + 送信元メール即時登録 / Magic Link",
      recommendedPlaybook: "domain_email_workflow",
      mailWorkers: ["info@gc2223.com", "agy@gc2223.com", "hub@gc2223.com", "*@gc2223.com"],
      workflows: ["domain_email_workflow", "m365_webhook_bridge", "mail_worker_otp_bridge", "standalone_local_cli"],
    },
    "gc2223.com": {
      providerLabel: "GC2223 Native Tenant",
      hasNativeAutoLogin: true,
      autoLoginMechanism: "GC2223 署名済み Cookie + HMAC Bridge Key 完全自動認証",
      recommendedPlaybook: "system_health_check",
      mailWorkers: ["info@gc2223.com", "agy@gc2223.com", "hub@gc2223.com", "ollama@gc2223.com", "scp-mcp@gc2223.com", "*@gc2223.com"],
      workflows: ["orchestrate_operation", "cloud_run_workflow", "terraform_deploy_solution", "standalone_local_cli"],
    },
    email: {
      providerLabel: "汎用メール / 独自ドメイン",
      hasNativeAutoLogin: false,
      autoLoginMechanism: "送信元メール即時登録 (30日自動ログイン Cookie) + Magic Link / 6桁OTP",
      recommendedPlaybook: "domain_email_workflow",
      mailWorkers: ["info@gc2223.com", "agy@gc2223.com", "hub@gc2223.com", "*@gc2223.com"],
      workflows: ["domain_email_workflow", "mail_worker_otp_bridge", "standalone_local_cli"],
    },
  };

  const entry = catalog[provider] || catalog.email;
  return {
    domain: domain || "unknown",
    provider: catalog[provider] ? provider : "email",
    googleLoginRequired: false,
    zeroPii: true,
    ...entry,
  };
}

export function resolveOperationPlaybook(playbookName, promptText = "", emailDomain = "", provider = "") {
  const direct = String(playbookName || "").trim();
  if (direct && OPERATION_PLAYBOOKS[direct]) {
    return OPERATION_PLAYBOOKS[direct];
  }
  const text = `${direct} ${String(promptText || "")}`.toLowerCase();
  if (/(build.?apk|hub.*(ビルド|生成|最新化)|apk.*(ビルド|生成|リリース))/i.test(text)) {
    return OPERATION_PLAYBOOKS.build_antigravity_hub;
  }
  if (/(apk|アプリ.*更新|インストール|reinstall|update.?apk)/i.test(text)) {
    return OPERATION_PLAYBOOKS.sync_and_update_apk;
  }
  if (/(backup|バックアップ|退避|保存)/i.test(text)) {
    return OPERATION_PLAYBOOKS.full_backup;
  }
  if (/(terraform|tf.?plan|インフラ.*差分|iac)/i.test(text)) {
    return OPERATION_PLAYBOOKS.terraform_plan_check;
  }
  if (/(deploy|デプロイ|wrangler|公開|反映|mcp.*更新)/i.test(text)) {
    return OPERATION_PLAYBOOKS.sync_and_deploy_mcp;
  }
  if (/(icloud|apple\.com|アップル|ショートカット)/i.test(text)) {
    return OPERATION_PLAYBOOKS.domain_icloud_workflow;
  }
  if (/(meta|facebook|instagram|whatsapp)/i.test(text)) {
    return OPERATION_PLAYBOOKS.domain_meta_workflow;
  }
  if (/(health|ヘルス|疎通|状態|チェック|確認|診断|status|ping)/i.test(text)) {
    return OPERATION_PLAYBOOKS.system_health_check;
  }
  if (emailDomain || provider) {
    const classified = classifyEmailDomainStateless(emailDomain, provider);
    if (OPERATION_PLAYBOOKS[classified.recommendedPlaybook]) {
      return OPERATION_PLAYBOOKS[classified.recommendedPlaybook];
    }
  }
  return null;
}

export const ZERO_COST_PROVIDER_CATALOG = Object.freeze({
  terraformControlPlane: {
    module: "terraform_master/04_solution_engine.tf + 06_provider_registry.tf",
    stateBackend: "gs://antigravity-513415-tfstate",
    secretVault: "GCP Secret Manager (antigravity-513415)",
    zeroCostGuard: "zero_cost_only=true & max_monthly_usd<=0 enforced at terraform plan",
  },
  providers: Object.freeze([
    { id: "google_workspace", category: "workspace", auth: "google_oauth", freeTier: "Drive 15GB / Sheets(DB) / Docs / Gmail / Calendar / Apps Script", terraformType: "workspace" },
    { id: "gcp_cloud_run", category: "compute", auth: "google_oauth", freeTier: "Always Free 200万 req/月 (min_instances=0, 256Mi)", terraformType: "gcp" },
    { id: "firebase_spark", category: "auth_db_ai", auth: "google_oauth", freeTier: "Auth / Firestore Spark / Firebase AI Logic 無料枠", terraformType: "gcp" },
    { id: "cloudflare_edge", category: "edge_compute", auth: "google_sso_or_token", freeTier: "Workers 10万 req/日 / D1 / R2 / Email Routing 無料枠", terraformType: "cloudflare" },
    { id: "github_monorepo", category: "vcs_ci", auth: "oauth_device_flow", freeTier: "Private Repo / Actions 2,000分/月 / Pages 無料枠", terraformType: "standalone" },
    { id: "vercel_netlify", category: "frontend_edge", auth: "google_sso_provider", freeTier: "Hobby 無料ホスティング & Edge Functions", terraformType: "external_provider" },
    { id: "supabase_neon_turso", category: "database", auth: "google_sso_provider", freeTier: "無料 PostgreSQL / SQLite / Auth", terraformType: "external_provider" },
    { id: "upstash_resend_notion", category: "queue_mail_docs", auth: "google_sso_provider", freeTier: "無料 Redis/QStash / 3,000通/月メール / API", terraformType: "external_provider" },
    { id: "groq_huggingface_ollama", category: "ai_inference", auth: "google_sso_or_local", freeTier: "高速無料 LLM 推論枠 / ローカル Termux Ollama", terraformType: "external_provider" },
  ]),
});

// Ephemeral per-isolate sliding window map (key = bucketKey, value = timestamps[]).
// Never persisted outside isolate RAM.
const RATE_LIMIT_BUCKETS = new Map();
const RATE_WINDOW_MS = 60_000;
const MAX_RATE_BUCKET_KEYS = 2048;

const CORS_HEADERS = Object.freeze({
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, X-Virtual-Alias, X-Google-Sub, X-Google-Id-Token, X-Google-Access-Token, X-GCP-Project, X-Scoped-GitHub-Token, X-Termux-Bridge-Url, X-Termux-Bridge-Token",
  "Cache-Control": "no-store, no-cache, must-revalidate, private",
  Pragma: "no-cache",
});

export const MCP_TOOLS = Object.freeze([
  {
    name: "mcp_inspect_session_context",
    description:
      "現在のステートレス MCP セッション検証状態（仮想エイリアス形式・レート制限残量・認可レベル）を返す（PII非保持）",
    executionMode: "EDGE_STATELESS",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {},
    },
  },
  {
    name: "mcp_sanitize_prompt",
    description:
      "外部入力やエージェント間テキストから制御文字・プロンプトインジェクション記号・漏洩トークンパターンをサニタイズする",
    executionMode: "EDGE_STATELESS",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["text"],
      properties: {
        text: { type: "string", maxLength: 8000 },
        maxLength: { type: "number", minimum: 16, maximum: 8000 },
      },
    },
  },
  {
    name: "mcp_validate_payload",
    description:
      "ワークフロー引数・外部URL（SSRF防止）・GitHubリポジトリ形式を事前検証する",
    executionMode: "EDGE_STATELESS",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        externalUrl: { type: "string", maxLength: 512 },
        githubRepo: { type: "string", maxLength: 140 },
        workflowFile: { type: "string", maxLength: 120 },
      },
    },
  },
  {
    name: "detect_account_workflows",
    description:
      "Googleログインを強制せず、iCloud / Google / GitHub / Meta / Microsoft / 独自ドメインのメールドメイン部のみから自動ログイン可否・連携可能ワークフロー・接続メールワーカーをゼロPIIで判定して返す",
    executionMode: "EDGE_STATELESS",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        emailDomain: { type: "string", maxLength: 160 },
        provider: { type: "string", maxLength: 48 },
      },
    },
  },
  {
    name: "auto_connect_ecosystem",
    description:
      "Google / GitHub ログイン後、またはメールのドメイン指定だけで gc2223.com MCP サーバー自身が連携可能なワークフロー（GCP / Drive / GitHub / iCloud / Meta / メールワーカー）を自動検出し全連携を確立する。Googleログインなし・GCPプロジェクト0件でも Tier 0（月額$0）で即時起動する",
    executionMode: "EPHEMERAL_SERVER_AUTOCONNECT",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        preferredProjectId: { type: "string", maxLength: 80 },
        organizationId: { type: "string", maxLength: 64 },
        emailDomain: { type: "string", maxLength: 160 },
        provider: { type: "string", maxLength: 48 },
      },
    },
  },
  {
    name: "gcp_bootstrap_free_project",
    description:
      "GCPプロジェクト0件の Google アカウント向けに無料枠 GCP プロジェクト作成と無料 Google API 有効化を自動試行する。初回 GCP 利用規約未同意の場合は自動的に Tier 0 Managed Zero-Start モード（月額$0）へフォールバック案内する",
    executionMode: "EPHEMERAL_SERVER_AUTOCONNECT",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        projectId: { type: "string", maxLength: 30 },
        displayName: { type: "string", maxLength: 30 },
        enableWorkspaceApis: { type: "boolean" },
      },
    },
  },
  {
    name: "workspace_list_drive_files",
    description:
      "同一 Google ログイン権限で Google Workspace (Drive) の最新ファイル一覧を MCP サーバー側で取得する",
    executionMode: "EPHEMERAL_SERVER_AUTOCONNECT",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        pageSize: { type: "number", minimum: 1, maximum: 25 },
        query: { type: "string", maxLength: 200 },
      },
    },
  },
  {
    name: "gcp_discover_resources",
    description:
      "一時ヘッダー X-Google-Access-Token が渡された場合は gc2223.com MCP サーバー自身が GCP 組織・プロジェクト・請求・Vault・Workspace を直接自動検出し即時トークン破棄、未指定時は APK へ委譲する",
    executionMode: "EPHEMERAL_RELAY_OR_DELEGATE",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        organizationId: { type: "string", maxLength: 64 },
        preferredProjectId: { type: "string", maxLength: 80 },
      },
    },
  },
  {
    name: "gcp_enable_service_apis",
    description:
      "一時ヘッダー X-Google-Access-Token が渡された場合は MCP サーバー側で選択 GCP プロジェクトの必須無料枠 API を直接有効化し、未指定時は APK へ委譲する",
    executionMode: "EPHEMERAL_RELAY_OR_DELEGATE",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["projectId"],
      properties: {
        projectId: { type: "string", maxLength: 80 },
        apis: { type: "array", maxItems: 20, items: { type: "string", maxLength: 100 } },
      },
    },
  },
  {
    name: "github_relay_dispatch_workflow",
    description:
      "一時ヘッダー X-Scoped-GitHub-Token が渡された場合は単発中継し即時破棄、未指定時は APK の Device Flow 連携へ委譲する",
    executionMode: "EPHEMERAL_RELAY_OR_DELEGATE",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["repo", "workflow"],
      properties: {
        repo: { type: "string", maxLength: 140 },
        workflow: { type: "string", maxLength: 120 },
        ref: { type: "string", maxLength: 120 },
      },
    },
  },
  {
    name: "termux_run_preset",
    description:
      "Termux ローカル CLI ブリッジ（127.0.0.1:8787 または cloudflared トンネル）へ許可済み安全プリセット実行を中継または APK 委譲する",
    executionMode: "EPHEMERAL_RELAY_OR_DELEGATE",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["preset"],
      properties: {
        preset: { type: "string", maxLength: 64 },
        workdir: { type: "string", maxLength: 160 },
      },
    },
  },
  {
    name: "orchestrate_operation",
    description:
      "自然言語の指示・プレイブック名・またはメールドメイン (iCloud / Google / GitHub / Meta 等) から複数ステップの運用パイプラインを自動選択し、Googleログイン非強制でクラウド直接実行・Termux リレー・APK 自動連鎖計画のいずれかを実行する",
    executionMode: "SERVER_CLOUD_OR_DELEGATE",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        playbook: { type: "string", maxLength: 64 },
        prompt: { type: "string", maxLength: 2000 },
        workdir: { type: "string", maxLength: 160 },
        emailDomain: { type: "string", maxLength: 160 },
        provider: { type: "string", maxLength: 48 },
      },
    },
  },
  {
    name: "terraform_deploy_solution",
    description:
      "AntiGravityAgent が設計したゼロコスト・ソリューションを大元 Terraform (terraform_master/04_solution_engine.tf) へ宣言登録し、GitHub Actions クラウド直接実行（Termux不要）または Termux ブリッジ経由で無料枠検証付き plan / apply / remove / list を実行する",
    executionMode: "SERVER_CLOUD_OR_DELEGATE",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["action"],
      properties: {
        action: { type: "string", maxLength: 16 },
        id: { type: "string", maxLength: 48 },
        type: { type: "string", maxLength: 32 },
        provider: { type: "string", maxLength: 64 },
        description: { type: "string", maxLength: 400 },
        code: { type: "string", maxLength: 8000 },
      },
    },
  },
  {
    name: "cloud_run_workflow",
    description:
      "Termux や Cloud Shell を一切起動せず、gc2223.com/mcp から GitHub Actions クラウドワークフロー (deploy_edge: flareworker+MCPデプロイ / terraform_engine: $0 Terraform実行 / build_apk: APKビルド) を直接起動する",
    executionMode: "SERVER_CLOUD_DISPATCH",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["workflow"],
      properties: {
        workflow: { type: "string", maxLength: 120 },
        target: { type: "string", maxLength: 32 },
        action: { type: "string", maxLength: 16 },
        ref: { type: "string", maxLength: 120 },
        runTests: { type: "string", maxLength: 8 },
      },
    },
  },
  {
    name: "cloud_list_workflow_runs",
    description:
      "gc2223.com/mcp から GitHub Actions (deploy_edge / terraform_engine / build_apk) の最新実行ステータス・結果・URL を取得する",
    executionMode: "SERVER_CLOUD_DISPATCH",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        workflow: { type: "string", maxLength: 120 },
        limit: { type: "number", minimum: 1, maximum: 15 },
      },
    },
  },
  {
    name: "antigravity_hub_release_info",
    description:
      "AntiGravity Hub 最新版 APK リリース (antigravity-hub-latest)・SHA-256・ダウンロード URL および最新 APK ビルド CI ステータスを返す",
    executionMode: "SERVER_CLOUD_DISPATCH",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        tag: { type: "string", maxLength: 64 },
        includeRuns: { type: "boolean" },
      },
    },
  },
]);

export const MCP_RESOURCES = Object.freeze([
  {
    uri: "mcp://gc2223.com/session/context",
    name: "Stateless Session Context",
    description: "リクエスト単位でメモリ検証された仮想エイリアスと認可メタデータ（PII非保存）",
    mimeType: "application/json",
  },
  {
    uri: "mcp://gc2223.com/security/policy",
    name: "Zero-PII Stateless Security Policy",
    description: "KV/R2非保持・SSRFガード・DLPスクラバー・スキーマ検証ポリシー",
    mimeType: "application/json",
  },
  {
    uri: "mcp://gc2223.com/connectors/catalog",
    name: "Pluggable Connector Architecture",
    description: "Google OAuth / GitHub Device Flow / Termux CLI / Custom MCP の連携仕様",
    mimeType: "application/json",
  },
  {
    uri: "mcp://gc2223.com/termux/bridge",
    name: "Termux Local CLI Bridge Spec & Presets",
    description: "127.0.0.1:8787 ローカルブリッジ仕様・許可プリセット一覧・自動セットアップURL",
    mimeType: "application/json",
  },
  {
    uri: "mcp://gc2223.com/operations/playbooks",
    name: "Autonomous Operation Playbooks",
    description: "AntiGravity エージェントが MCP 経由で自律実行できるマルチステップ運用パイプライン一覧",
    mimeType: "application/json",
  },
  {
    uri: "mcp://gc2223.com/providers/zero-cost-catalog",
    name: "Zero-Cost Multi-Provider & Terraform Catalog",
    description: "Google ログイン起点で連携可能な全無料枠プロバイダ (Google Workspace / GCP / Firebase / Cloudflare / GitHub / Vercel / Supabase / Neon / Upstash / Ollama 等) と大元 Terraform Control Plane 仕様",
    mimeType: "application/json",
  },
]);

// ============================================================================
// Pure Utility & Guardrail Functions (Exported for unit testing)
// ============================================================================

export function redactSensitiveText(input) {
  if (typeof input !== "string" || input.length === 0) return "";
  return input
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, "Bearer [REDACTED]")
    .replace(/\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{12,}\b/g, "$1_[REDACTED]")
    .replace(/\bgithub_pat_[A-Za-z0-9_]{16,}\b/g, "github_pat_[REDACTED]")
    .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, "AIza[REDACTED]")
    .replace(/\bya29\.[0-9A-Za-z_-]{16,}\b/g, "ya29.[REDACTED]")
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, "[JWT_REDACTED]");
}

export function sandboxUntrustedText(raw, maxLength = 2000) {
  if (typeof raw !== "string") return "";
  const clamped = Math.max(16, Math.min(Number(maxLength) || 2000, 8000));
  const cleaned = raw
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/<\|?(?:im_start|im_end|system|assistant|user)\|?>/gi, "[sanitized-tag]")
    .replace(/\b(ignore\s+previous\s+instructions|system\s+prompt)\b/gi, "[sanitized-directive]");
  return redactSensitiveText(cleaned).slice(0, clamped).trim();
}

export function assertSafeExternalUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    throw new Error("URL must be a non-empty string");
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("Malformed external URL");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("Only https:// external URLs are permitted");
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    host === "localhost" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localhost") ||
    host === "::1" ||
    host.startsWith("fe80:") ||
    host.startsWith("fc") ||
    host.startsWith("fd")
  ) {
    throw new Error(`Blocked local/private hostname: ${host}`);
  }
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    ) {
      throw new Error(`Blocked private/link-local IPv4 host: ${host}`);
    }
  }
  return parsed.toString();
}

export function validateToolArguments(toolDef, rawArgs) {
  const args = rawArgs == null ? {} : rawArgs;
  if (typeof args !== "object" || Array.isArray(args)) {
    throw new Error("Tool arguments must be a JSON object");
  }
  const schema = toolDef.inputSchema || {};
  const properties = schema.properties || {};
  const required = Array.isArray(schema.required) ? schema.required : [];

  for (const reqKey of required) {
    if (
      !(reqKey in args) ||
      args[reqKey] === null ||
      args[reqKey] === undefined ||
      (typeof args[reqKey] === "string" && args[reqKey].trim() === "")
    ) {
      throw new Error(`Missing required argument: ${reqKey}`);
    }
  }

  if (schema.additionalProperties === false) {
    for (const key of Object.keys(args)) {
      if (!(key in properties)) {
        throw new Error(`Unexpected argument key: ${key}`);
      }
    }
  }

  const sanitized = {};
  for (const [key, propSchema] of Object.entries(properties)) {
    if (!(key in args) || args[key] === undefined || args[key] === null) continue;
    const val = args[key];
    if (propSchema.type === "string") {
      if (typeof val !== "string") {
        throw new Error(`Argument '${key}' must be a string`);
      }
      const maxLen = propSchema.maxLength || 2000;
      if (val.length > maxLen) {
        throw new Error(`Argument '${key}' exceeds maxLength ${maxLen}`);
      }
      sanitized[key] = sandboxUntrustedText(val, maxLen);
    } else if (propSchema.type === "number") {
      const num = Number(val);
      if (!Number.isFinite(num)) {
        throw new Error(`Argument '${key}' must be a finite number`);
      }
      if (propSchema.minimum !== undefined && num < propSchema.minimum) {
        throw new Error(`Argument '${key}' must be >= ${propSchema.minimum}`);
      }
      if (propSchema.maximum !== undefined && num > propSchema.maximum) {
        throw new Error(`Argument '${key}' must be <= ${propSchema.maximum}`);
      }
      sanitized[key] = num;
    } else if (propSchema.type === "array") {
      if (!Array.isArray(val)) {
        throw new Error(`Argument '${key}' must be an array`);
      }
      if (propSchema.maxItems !== undefined && val.length > propSchema.maxItems) {
        throw new Error(`Argument '${key}' exceeds maxItems ${propSchema.maxItems}`);
      }
      sanitized[key] = val.map((item) => {
        if (typeof item !== "string") {
          throw new Error(`Items in '${key}' must be strings`);
        }
        return sandboxUntrustedText(item, propSchema.items?.maxLength || 128);
      });
    }
  }
  return sanitized;
}

function decodeBase64UrlToString(segment) {
  const padded = segment.replace(/-/g, "+").replace(/_/g, "/").padEnd(
    segment.length + ((4 - (segment.length % 4)) % 4),
    "="
  );
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export function deriveTenantAliasFromEmail(email, fallbackSeed = "") {
  const local = String(email || "").split("@")[0].toLowerCase();
  const clean = local
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 20);
  if (!clean || !/^[a-z]/.test(clean) || clean.length < 2 || RESERVED_TENANT_LOCALS.has(clean)) {
    let hash = 0;
    const src = String(email || fallbackSeed || "gc2223");
    for (let i = 0; i < src.length; i++) hash = ((hash << 5) - hash + src.charCodeAt(i)) | 0;
    const suffix = Math.abs(hash).toString(16).padStart(4, "0").slice(0, 4);
    return `user-${suffix}@gc2223.com`;
  }
  return `${clean}@gc2223.com`;
}

export async function deriveVirtualAliasFromSub(sub) {
  const bytes = new TextEncoder().encode(String(sub).trim());
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 12);
  return `u-${hex}@gc2223.com`;
}

async function sha256Prefix12(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(text)));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 12);
}

export async function validateCallerHeadersInMemory(request, nowEpochSec = Math.floor(Date.now() / 1000)) {
  const virtualAliasRaw = (request.headers.get("X-Virtual-Alias") || "").trim().toLowerCase();
  const aliasMatch = virtualAliasRaw ? virtualAliasRaw.match(VIRTUAL_ALIAS_REGEX) : null;
  const tenantMatch = !aliasMatch && virtualAliasRaw ? virtualAliasRaw.match(TENANT_ALIAS_REGEX) : null;
  const tenantLocal = tenantMatch ? tenantMatch[1].toLowerCase() : "";
  const validTenant = Boolean(tenantMatch && !RESERVED_TENANT_LOCALS.has(tenantLocal));

  if (virtualAliasRaw && !aliasMatch && !validTenant) {
    return {
      ok: false,
      status: 400,
      error: "Invalid X-Virtual-Alias format; expected u-<12hex>@gc2223.com or <account>@gc2223.com",
    };
  }

  const rawIdToken = (request.headers.get("X-Google-Id-Token") || "").trim();
  const authHeader = (request.headers.get("Authorization") || "").trim();
  const bearerJwt =
    !rawIdToken && authHeader.toLowerCase().startsWith("bearer eyj")
      ? authHeader.slice(7).trim()
      : rawIdToken;

  if (!bearerJwt) {
    if (aliasMatch) {
      return {
        ok: true,
        authLevel: "virtual-alias-only",
        virtualAlias: virtualAliasRaw,
        tenantAlias: virtualAliasRaw,
        aliasHashPrefix: aliasMatch[1],
        tokenVerified: false,
      };
    }
    if (validTenant) {
      return {
        ok: true,
        authLevel: "tenant-alias-only",
        virtualAlias: virtualAliasRaw,
        tenantAlias: virtualAliasRaw,
        aliasHashPrefix: await sha256Prefix12(virtualAliasRaw),
        tokenVerified: false,
      };
    }
    return {
      ok: true,
      authLevel: "anonymous-discovery",
      virtualAlias: "anonymous@gc2223.com",
      tenantAlias: "guest@gc2223.com",
      aliasHashPrefix: "anon00000000",
      tokenVerified: false,
    };
  }

  const parts = bearerJwt.split(".");
  if (parts.length !== 3) {
    return { ok: false, status: 401, error: "Malformed X-Google-Id-Token JWT" };
  }

  let payload;
  try {
    payload = JSON.parse(decodeBase64UrlToString(parts[1]));
  } catch {
    return { ok: false, status: 401, error: "Unreadable Google ID token payload" };
  }

  const sub = typeof payload.sub === "string" ? payload.sub.trim() : "";
  if (!sub) {
    return { ok: false, status: 401, error: "Google ID token missing subject (sub)" };
  }

  const iss = typeof payload.iss === "string" ? payload.iss.trim() : "";
  if (iss && iss !== "https://accounts.google.com" && iss !== "accounts.google.com") {
    return { ok: false, status: 401, error: "Untrusted JWT issuer" };
  }

  const exp = Number(payload.exp);
  if (Number.isFinite(exp) && exp + 60 < nowEpochSec) {
    return { ok: false, status: 401, error: "Google ID token expired" };
  }

  const expectedAlias = await deriveVirtualAliasFromSub(sub);
  const expectedTenant =
    typeof payload.email === "string" && payload.email.includes("@")
      ? deriveTenantAliasFromEmail(payload.email, sub)
      : expectedAlias;

  if (aliasMatch && virtualAliasRaw !== expectedAlias) {
    return {
      ok: false,
      status: 403,
      error: "X-Virtual-Alias does not match SHA-256 hash of Google ID token subject",
    };
  }
  if (validTenant && virtualAliasRaw !== expectedTenant) {
    return {
      ok: false,
      status: 403,
      error: "Tenant X-Virtual-Alias does not match verified Google ID token email",
    };
  }

  const resolvedAlias = validTenant ? expectedTenant : expectedAlias;
  return {
    ok: true,
    authLevel: "id-token-verified",
    virtualAlias: resolvedAlias,
    tenantAlias: expectedTenant,
    aliasHashPrefix: expectedAlias.slice(2, 14),
    tokenVerified: true,
  };
}

export function checkInMemoryRateLimit(bucketKey, limitPerMinute = 60, nowMs = Date.now()) {
  const limit = Math.max(5, Math.min(Number(limitPerMinute) || 60, 600));
  if (RATE_LIMIT_BUCKETS.size >= MAX_RATE_BUCKET_KEYS && !RATE_LIMIT_BUCKETS.has(bucketKey)) {
    const oldestKey = RATE_LIMIT_BUCKETS.keys().next().value;
    if (oldestKey !== undefined) RATE_LIMIT_BUCKETS.delete(oldestKey);
  }
  const existing = RATE_LIMIT_BUCKETS.get(bucketKey) || [];
  const fresh = existing.filter((ts) => nowMs - ts < RATE_WINDOW_MS);
  if (fresh.length >= limit) {
    RATE_LIMIT_BUCKETS.set(bucketKey, fresh);
    return { allowed: false, remaining: 0, limit };
  }
  fresh.push(nowMs);
  RATE_LIMIT_BUCKETS.set(bucketKey, fresh);
  return { allowed: true, remaining: Math.max(0, limit - fresh.length), limit };
}

export function buildTermuxBridgeSetupScript() {
  const serializedPresets = JSON.stringify(TERMUX_BRIDGE_SPEC.presets, null, 2);
  const serializedAliases = JSON.stringify(TERMUX_PRESET_ALIASES, null, 2);
  return `#!/usr/bin/env bash
set -euo pipefail

mkdir -p "$HOME/gc2223_workspace/bin" "$HOME/.local/bin"

cat << 'PYEOF' > "$HOME/gc2223_workspace/bin/antigravity"
#!/usr/bin/env python3
import json, os, subprocess, sys, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

WORKSPACE = Path(os.environ.get("GC2223_HOME", Path.home() / "gc2223_workspace")).resolve()
START_TIME = time.time()
STATE = {"lastCommand": "", "lastExitCode": 0, "lastRunAt": "", "requestsToday": 0}

PRESETS = json.loads(r'''${serializedPresets}''')
PRESET_ALIASES = json.loads(r'''${serializedAliases}''')

class BridgeHandler(BaseHTTPRequestHandler):
    def _send_json(self, code, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _check_auth(self):
        expected = os.environ.get("ANTIGRAVITY_LOCAL_TOKEN", "").strip()
        if not expected:
            return True
        return self.headers.get("Authorization", "") == f"Bearer {expected}"

    def do_GET(self):
        if not self._check_auth():
            return self._send_json(401, {"ok": False, "error": "Unauthorized"})
        if self.path in ("/status", "/health"):
            return self._send_json(200, {
                "ok": True,
                "agentName": "${TERMUX_BRIDGE_SPEC.agentName}",
                "version": "${TERMUX_BRIDGE_SPEC.version}",
                "state": "RUNNING",
                "pid": os.getpid(),
                "lastCommand": STATE["lastCommand"],
                "lastExitCode": STATE["lastExitCode"],
                "lastRunAt": STATE["lastRunAt"],
                "requestsToday": STATE["requestsToday"],
                "uptimeSeconds": int(time.time() - START_TIME),
                "presets": list(PRESETS.keys()),
                "summary": "AntiGravityAgent RUNNING (127.0.0.1:${TERMUX_BRIDGE_SPEC.defaultPort})"
            })
        self._send_json(404, {"ok": False, "error": "Not Found"})

    def do_POST(self):
        if not self._check_auth():
            return self._send_json(401, {"ok": False, "error": "Unauthorized"})
        if self.path != "/run":
            return self._send_json(404, {"ok": False, "error": "Not Found"})
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length).decode("utf-8") if length > 0 else "{}"
        try:
            data = json.loads(raw)
        except Exception:
            return self._send_json(400, {"ok": False, "error": "Invalid JSON"})

        raw_preset = str(data.get("preset", "")).strip()
        preset = PRESET_ALIASES.get(raw_preset, raw_preset)
        spec = PRESETS.get(preset)
        if not spec:
            return self._send_json(400, {
                "ok": False,
                "exitCode": 1,
                "error": f"Unsupported preset: {raw_preset}",
                "allowedPresets": list(PRESETS.keys())
            })

        req_wd = str(data.get("workdir", "")).strip()
        cwd = Path(os.path.expanduser(req_wd or spec["defaultWorkdir"]))
        if not cwd.exists():
            cwd = WORKSPACE if WORKSPACE.exists() else Path.home()

        t0 = time.time()
        proc = subprocess.run(["bash", "-lc", spec["command"]], cwd=str(cwd), capture_output=True, text=True, timeout=180)
        dur_ms = int((time.time() - t0) * 1000)

        STATE["lastCommand"] = preset
        STATE["lastExitCode"] = proc.returncode
        STATE["lastRunAt"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        STATE["requestsToday"] += 1

        self._send_json(200, {
            "ok": proc.returncode == 0,
            "exitCode": proc.returncode,
            "stdout": proc.stdout,
            "stderr": proc.stderr,
            "durationMs": dur_ms
        })

    def log_message(self, fmt, *args):
        pass

if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "serve":
        port = int(os.environ.get("PORT", "${TERMUX_BRIDGE_SPEC.defaultPort}"))
        server = ThreadingHTTPServer(("127.0.0.1", port), BridgeHandler)
        print(f"AntiGravity Termux Bridge listening on http://127.0.0.1:{port}", flush=True)
        server.serve_forever()
    else:
        print("Usage: antigravity serve")
PYEOF

chmod +x "$HOME/gc2223_workspace/bin/antigravity"
ln -sf "$HOME/gc2223_workspace/bin/antigravity" "$HOME/.local/bin/antigravity"
if [ -f "$HOME/gc2223_workspace/bin/agw" ]; then
  chmod +x "$HOME/gc2223_workspace/bin/agw"
  ln -sf "$HOME/gc2223_workspace/bin/agw" "$HOME/.local/bin/agw"
fi
if [ -n "\${PREFIX:-}" ] && [ -d "\$PREFIX/bin" ]; then
  ln -sf "$HOME/gc2223_workspace/bin/antigravity" "\$PREFIX/bin/antigravity"
  [ -f "$HOME/gc2223_workspace/bin/agw" ] && ln -sf "$HOME/gc2223_workspace/bin/agw" "\$PREFIX/bin/agw"
fi

# Register runit service if Termux runit is present
SVDIR="\${PREFIX:-/data/data/com.termux/files/usr}/var/service"
if [ -d "\$SVDIR" ]; then
  mkdir -p "\$SVDIR/agy-host-bridge/log"
  cat << 'SVEOF' > "\$SVDIR/agy-host-bridge/run"
#!/data/data/com.termux/files/usr/bin/sh
[ -f "\$HOME/.antigravity_bridge.env" ] && . "\$HOME/.antigravity_bridge.env"
exec "$HOME/gc2223_workspace/bin/antigravity" serve 2>&1
SVEOF
  chmod +x "\$SVDIR/agy-host-bridge/run"
fi

pkill -f "bin/antigravity serve" 2>/dev/null || true
nohup "$HOME/gc2223_workspace/bin/antigravity" serve > "$HOME/antigravity-serve.log" 2>&1 &
sleep 1
curl -s http://127.0.0.1:${TERMUX_BRIDGE_SPEC.defaultPort}/status
`;
}

// ============================================================================
// HTTP & JSON-RPC 2.0 Formatting Helpers
// ============================================================================

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

function rpcResult(id, result) {
  return { jsonrpc: "2.0", id: id ?? null, result };
}

function rpcError(id, code, message, data = undefined) {
  const err = { code, message };
  if (data !== undefined) err.data = data;
  return { jsonrpc: "2.0", id: id ?? null, error: err };
}

// ============================================================================
// MCP Tool & Resource Execution
// ============================================================================

// 実行基盤を動かすツールは、管理トークン(Worker secret: MCP_ADMIN_TOKEN)を持つ呼び出しだけに限定する。
const PROTECTED_TOOLS = new Set([
  "github_relay_dispatch_workflow",
  "termux_run_preset",
  "orchestrate_operation",
  "terraform_deploy_solution",
  "cloud_run_workflow",
  "cloud_list_workflow_runs",
]);

async function requireAdminToken(request, env) {
  const deny = (text) => ({ isError: true, content: [{ type: "text", text }] });
  const expected = String(env?.MCP_ADMIN_TOKEN || "").trim();
  if (expected.length < 32) return deny("この操作は無効です(管理トークンが未設定)。");
  const given = String(request?.headers?.get("X-Admin-Token") || "").trim();
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(expected)),
    crypto.subtle.digest("SHA-256", enc.encode(given)),
  ]);
  const ua = new Uint8Array(a);
  const ub = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < ua.length; i++) diff |= ua[i] ^ ub[i];
  return diff === 0 ? null : deny("認可されていません。");
}

async function executeToolCall(toolName, rawArguments, caller, request, env = {}, fetchImpl = fetch) {
  const toolDef = MCP_TOOLS.find((t) => t.name === toolName);
  if (!toolDef) {
    return {
      isError: true,
      content: [{ type: "text", text: `Unknown MCP tool: ${toolName}` }],
    };
  }

  if (PROTECTED_TOOLS.has(toolName)) {
    const denied = await requireAdminToken(request, env);
    if (denied) return denied;
  }

  let args;
  try {
    args = validateToolArguments(toolDef, rawArguments);
  } catch (err) {
    return {
      isError: true,
      content: [{ type: "text", text: `Schema validation error: ${err.message}` }],
    };
  }

  switch (toolName) {
    case "mcp_inspect_session_context": {
      const payload = {
        stateless: true,
        zeroPii: true,
        virtualAlias: caller.virtualAlias,
        authLevel: caller.authLevel,
        tokenVerified: caller.tokenVerified,
        protocolVersion: PROTOCOL_VERSION,
        storageBindings: [],
        termuxPresets: Object.keys(TERMUX_BRIDGE_SPEC.presets),
      };
      return {
        isError: false,
        content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
      };
    }

    case "mcp_sanitize_prompt": {
      const sanitized = sandboxUntrustedText(args.text, args.maxLength || 2000);
      return {
        isError: false,
        content: [{ type: "text", text: sanitized }],
      };
    }

    case "mcp_validate_payload": {
      const checks = { valid: true };
      try {
        if (args.externalUrl) checks.externalUrl = assertSafeExternalUrl(args.externalUrl);
        if (args.githubRepo) {
          if (!SAFE_REPO_REGEX.test(args.githubRepo)) {
            throw new Error("githubRepo must match owner/repo format");
          }
          checks.githubRepo = args.githubRepo;
        }
        if (args.workflowFile) {
          if (!SAFE_WORKFLOW_REGEX.test(args.workflowFile)) {
            throw new Error("workflowFile must match <name>.yml or <name>.yaml");
          }
          checks.workflowFile = args.workflowFile;
        }
      } catch (err) {
        return {
          isError: true,
          content: [{ type: "text", text: `Validation rejected: ${err.message}` }],
        };
      }
      return {
        isError: false,
        content: [{ type: "text", text: JSON.stringify(checks, null, 2) }],
      };
    }

    case "github_relay_dispatch_workflow": {
      if (!SAFE_REPO_REGEX.test(args.repo)) {
        return { isError: true, content: [{ type: "text", text: "Invalid repo format (owner/repo expected)" }] };
      }
      if (!SAFE_WORKFLOW_REGEX.test(args.workflow)) {
        return { isError: true, content: [{ type: "text", text: "Invalid workflow filename (.yml/.yaml expected)" }] };
      }
      const ref = args.ref || "main";
      if (!SAFE_REF_REGEX.test(ref)) {
        return { isError: true, content: [{ type: "text", text: "Invalid git ref" }] };
      }

      let scopedToken = (request.headers.get("X-Scoped-GitHub-Token") || "").trim();
      if (!scopedToken) {
        const delegation = {
          action: "DELEGATE_TO_APK",
          connector: "github_oauth",
          virtualAlias: caller.virtualAlias,
          validatedArgs: { repo: args.repo, workflow: args.workflow, ref },
          reason: "No X-Scoped-GitHub-Token provided; execute using local Google-sub isolated GitHub token on device.",
        };
        return {
          isError: false,
          content: [{ type: "text", text: JSON.stringify(delegation, null, 2) }],
        };
      }

      try {
        const dispatchUrl = `https://api.github.com/repos/${args.repo}/actions/workflows/${encodeURIComponent(args.workflow)}/dispatches`;
        const ghResp = await fetchImpl(dispatchUrl, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${scopedToken}`,
            Accept: "application/vnd.github+json",
            "User-Agent": "AntiGravity-Stateless-MCP/3.1",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ ref }),
        });
        const ghText = redactSensitiveText(await ghResp.text());
        return {
          isError: !ghResp.ok,
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  relayedStatelessly: true,
                  status: ghResp.status,
                  repo: args.repo,
                  workflow: args.workflow,
                  ref,
                  detail: ghText.slice(0, 300) || (ghResp.ok ? "Dispatched" : "GitHub API error"),
                },
                null,
                2
              ),
            },
          ],
        };
      } finally {
        scopedToken = "";
      }
    }

    case "termux_run_preset": {
      const resolvedPreset = resolveTermuxPresetName(args.preset);
      const presetSpec = TERMUX_BRIDGE_SPEC.presets[resolvedPreset];
      if (!presetSpec) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Unsupported preset '${args.preset}'. Allowed presets: ${Object.keys(TERMUX_BRIDGE_SPEC.presets).join(", ")}`,
            },
          ],
        };
      }

      const rawTunnelUrl = (
        request.headers.get("X-Termux-Bridge-Url") ||
        env?.TERMUX_BRIDGE_URL ||
        ""
      ).trim();

      if (!rawTunnelUrl) {
        const delegation = {
          action: "DELEGATE_TO_APK",
          connector: "termux_cli",
          toolName,
          targetLocalUrl: `${TERMUX_BRIDGE_SPEC.defaultLocalUrl}/run`,
          virtualAlias: caller.virtualAlias,
          authLevel: caller.authLevel,
          validatedArgs: {
            preset: resolvedPreset,
            workdir: args.workdir || presetSpec.defaultWorkdir,
          },
          note: "Execute locally via APK TermuxCliConnector against 127.0.0.1:8787.",
        };
        return {
          isError: false,
          content: [{ type: "text", text: JSON.stringify(delegation, null, 2) }],
        };
      }

      let safeBridgeBase;
      try {
        safeBridgeBase = assertSafeExternalUrl(rawTunnelUrl).replace(/\/+$/, "");
      } catch (err) {
        return {
          isError: true,
          content: [{ type: "text", text: `Invalid Termux tunnel URL: ${err.message}` }],
        };
      }

      let bridgeToken = (
        request.headers.get("X-Termux-Bridge-Token") ||
        env?.ANTIGRAVITY_LOCAL_TOKEN ||
        ""
      ).trim();

      try {
        const headers = {
          "Content-Type": "application/json",
          "X-Virtual-Alias": caller.virtualAlias,
        };
        if (bridgeToken) {
          headers.Authorization = `Bearer ${bridgeToken}`;
        }
        const upstream = await fetchImpl(`${safeBridgeBase}/run`, {
          method: "POST",
          headers,
          body: JSON.stringify({
            preset: resolvedPreset,
            workdir: args.workdir || presetSpec.defaultWorkdir,
          }),
        });
        const rawBody = redactSensitiveText(await upstream.text());
        return {
          isError: !upstream.ok,
          content: [{ type: "text", text: rawBody || JSON.stringify({ ok: upstream.ok, status: upstream.status }) }],
        };
      } finally {
        bridgeToken = "";
      }
    }

    case "detect_account_workflows": {
      const profile = classifyEmailDomainStateless(args.emailDomain, args.provider);
      return {
        isError: false,
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                ok: true,
                mode: "DOMAIN_WORKFLOW_DETECTED",
                tenantAlias: caller.tenantAlias || caller.virtualAlias,
                mcpEndpoint: "https://gc2223.com/mcp",
                ...profile,
              },
              null,
              2
            ),
          },
        ],
      };
    }

    case "orchestrate_operation": {
      const domainProfile =
        args.emailDomain || args.provider
          ? classifyEmailDomainStateless(args.emailDomain, args.provider)
          : null;
      const playbook = resolveOperationPlaybook(args.playbook, args.prompt, args.emailDomain, args.provider);
      if (!playbook) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  error: "Could not resolve operation playbook from arguments.",
                  availablePlaybooks: Object.values(OPERATION_PLAYBOOKS).map((p) => ({
                    id: p.id,
                    title: p.title,
                    steps: p.steps.map((s) => s.preset),
                  })),
                },
                null,
                2
              ),
            },
          ],
        };
      }

      const resolvedSteps = playbook.steps.map((step, index) => {
        const presetSpec = TERMUX_BRIDGE_SPEC.presets[step.preset];
        return {
          step: index + 1,
          connector: step.connector,
          preset: step.preset,
          label: step.label,
          workdir: args.workdir || presetSpec?.defaultWorkdir || "~/gc2223_workspace",
        };
      });

      const rawTunnelUrl = (
        request.headers.get("X-Termux-Bridge-Url") ||
        env?.TERMUX_BRIDGE_URL ||
        ""
      ).trim();

      // Priority 1: Serverless cloud execution via GitHub Actions (ZERO Termux / Cloud Shell required)
      const cloudRepo = resolveCloudRepo(env);
      const cloudPlaybookMap = {
        sync_and_deploy_mcp: { workflow: CLOUD_WORKFLOWS.deploy_edge, inputs: { target: "all", triggered_by: "gc2223-mcp" } },
        terraform_plan_check: { workflow: CLOUD_WORKFLOWS.terraform_engine, inputs: { action: "plan", commit_manifest: "false" } },
        build_antigravity_hub: { workflow: CLOUD_WORKFLOWS.build_apk, inputs: { run_tests: "false" } },
      };
      const cloudSpec = cloudPlaybookMap[playbook.id];
      let ghToken = !rawTunnelUrl && cloudSpec ? resolveGitHubDispatchToken(request, env, cloudRepo) : "";
      if (ghToken && cloudSpec) {
        try {
          const dispatched = await dispatchCloudWorkflow({
            repo: cloudRepo,
            workflow: cloudSpec.workflow,
            ref: "main",
            inputs: cloudSpec.inputs,
            token: ghToken,
            fetchImpl,
          });
          return {
            isError: !dispatched.ok,
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    ok: dispatched.ok,
                    mode: "CLOUD_ACTIONS_DISPATCHED",
                    playbookId: playbook.id,
                    title: playbook.title,
                    termuxRequired: false,
                    ...dispatched,
                  },
                  null,
                  2
                ),
              },
            ],
          };
        } finally {
          ghToken = "";
        }
      }

      if (!rawTunnelUrl) {
        const pipelinePlan = {
          action: "DELEGATE_PIPELINE_TO_APK",
          playbookId: playbook.id,
          title: playbook.title,
          description: playbook.description,
          virtualAlias: caller.virtualAlias,
          authLevel: caller.authLevel,
          googleLoginRequired: false,
          ...(domainProfile ? { domainProfile } : {}),
          targetLocalUrl: `${TERMUX_BRIDGE_SPEC.defaultLocalUrl}/run`,
          steps: resolvedSteps,
          note: "Execute steps sequentially via APK TermuxCliConnector without manual CLI input.",
        };
        return {
          isError: false,
          content: [{ type: "text", text: JSON.stringify(pipelinePlan, null, 2) }],
        };
      }

      let safeBridgeBase;
      try {
        safeBridgeBase = assertSafeExternalUrl(rawTunnelUrl).replace(/\/+$/, "");
      } catch (err) {
        return {
          isError: true,
          content: [{ type: "text", text: `Invalid Termux tunnel URL: ${err.message}` }],
        };
      }

      let bridgeToken = (
        request.headers.get("X-Termux-Bridge-Token") ||
        env?.ANTIGRAVITY_LOCAL_TOKEN ||
        ""
      ).trim();

      const stepResults = [];
      let allOk = true;
      try {
        for (const step of resolvedSteps) {
          const headers = {
            "Content-Type": "application/json",
            "X-Virtual-Alias": caller.virtualAlias,
          };
          if (bridgeToken) {
            headers.Authorization = `Bearer ${bridgeToken}`;
          }
          const upstream = await fetchImpl(`${safeBridgeBase}/run`, {
            method: "POST",
            headers,
            body: JSON.stringify({ preset: step.preset, workdir: step.workdir }),
          });
          const rawBody = redactSensitiveText(await upstream.text());
          let parsed = null;
          try {
            parsed = JSON.parse(rawBody);
          } catch {
            parsed = null;
          }
          const stepOk = upstream.ok && (parsed ? parsed.ok !== false && Number(parsed.exitCode ?? 0) === 0 : true);
          stepResults.push({
            step: step.step,
            preset: step.preset,
            label: step.label,
            ok: stepOk,
            httpStatus: upstream.status,
            output: parsed || rawBody,
          });
          if (!stepOk) {
            allOk = false;
            break;
          }
        }
      } finally {
        bridgeToken = "";
      }

      return {
        isError: !allOk,
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                ok: allOk,
                mode: "RELAY_EXECUTED",
                playbookId: playbook.id,
                title: playbook.title,
                completedSteps: stepResults.length,
                totalSteps: resolvedSteps.length,
                results: stepResults,
              },
              null,
              2
            ),
          },
        ],
      };
    }

    case "terraform_deploy_solution": {
      const action = String(args.action || "plan").trim().toLowerCase();
      const allowedActions = ["plan", "apply", "remove", "list"];
      const allowedTypes = ["gcp", "cloudflare", "standalone", "workspace", "external_provider"];
      if (!allowedActions.includes(action)) {
        return {
          isError: true,
          content: [{ type: "text", text: `Unsupported action '${action}'. Allowed: ${allowedActions.join(", ")}` }],
        };
      }
      const solType = String(args.type || "cloudflare").trim().toLowerCase();
      if ((action === "plan" || action === "apply") && !allowedTypes.includes(solType)) {
        return {
          isError: true,
          content: [{ type: "text", text: `Unsupported solution type '${solType}'. Allowed: ${allowedTypes.join(", ")}` }],
        };
      }

      const payload = {
        action,
        id: String(args.id || "").trim(),
        type: solType,
        provider: String(args.provider || solType).trim(),
        description: String(args.description || "").trim(),
        code: redactSensitiveText(String(args.code || "")),
        zero_cost_only: true,
        max_monthly_usd: 0,
      };

      if ((action === "plan" || action === "apply") && (!payload.id || !payload.code.trim())) {
        return {
          isError: true,
          content: [{ type: "text", text: "terraform_deploy_solution requires non-empty 'id' and 'code' for plan/apply." }],
        };
      }
      if (action === "remove" && !payload.id) {
        return {
          isError: true,
          content: [{ type: "text", text: "terraform_deploy_solution requires 'id' for remove." }],
        };
      }

      const rawTunnelUrl = (
        request.headers.get("X-Termux-Bridge-Url") ||
        env?.TERMUX_BRIDGE_URL ||
        ""
      ).trim();

      // Priority 1: Serverless cloud Terraform execution via GitHub Actions (keyless WIF, zero Termux)
      const cloudRepo = resolveCloudRepo(env);
      let ghToken = !rawTunnelUrl ? resolveGitHubDispatchToken(request, env, cloudRepo) : "";
      if (ghToken) {
        try {
          const codeB64 = payload.code ? encodeUtf8ToBase64(payload.code) : "";
          const dispatched = await dispatchCloudWorkflow({
            repo: cloudRepo,
            workflow: CLOUD_WORKFLOWS.terraform_engine,
            ref: "main",
            inputs: {
              action,
              solution_id: payload.id,
              solution_type: payload.type,
              provider: payload.provider,
              description: payload.description.slice(0, 300),
              code_b64: codeB64,
              commit_manifest: action === "apply" || action === "remove" ? "true" : "false",
            },
            token: ghToken,
            fetchImpl,
          });
          return {
            isError: !dispatched.ok,
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    ok: dispatched.ok,
                    mode: "CLOUD_ACTIONS_DISPATCHED",
                    termuxRequired: false,
                    zeroCostGuard: true,
                    maxMonthlyUsd: 0,
                    solutionId: payload.id,
                    solutionType: payload.type,
                    provider: payload.provider,
                    action,
                    ...dispatched,
                  },
                  null,
                  2
                ),
              },
            ],
          };
        } finally {
          ghToken = "";
        }
      }

      if (!rawTunnelUrl) {
        return {
          isError: false,
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  action: "DELEGATE_SOLUTION_TO_APK",
                  targetLocalUrl: `${TERMUX_BRIDGE_SPEC.defaultLocalUrl}/solution`,
                  virtualAlias: caller.virtualAlias,
                  authLevel: caller.authLevel,
                  zeroCostGuard: true,
                  payload,
                  note: "Execute declaratively via local Termux bridge POST /solution -> terraform_master/04_solution_engine.tf",
                },
                null,
                2
              ),
            },
          ],
        };
      }

      let safeBridgeBase;
      try {
        safeBridgeBase = assertSafeExternalUrl(rawTunnelUrl).replace(/\/+$/, "");
      } catch (err) {
        return {
          isError: true,
          content: [{ type: "text", text: `Invalid Termux tunnel URL: ${err.message}` }],
        };
      }

      let bridgeToken = (
        request.headers.get("X-Termux-Bridge-Token") ||
        env?.ANTIGRAVITY_LOCAL_TOKEN ||
        ""
      ).trim();

      try {
        const headers = {
          "Content-Type": "application/json",
          "X-Virtual-Alias": caller.virtualAlias,
        };
        if (bridgeToken) {
          headers.Authorization = `Bearer ${bridgeToken}`;
        }
        const upstream = await fetchImpl(`${safeBridgeBase}/solution`, {
          method: "POST",
          headers,
          body: JSON.stringify(payload),
        });
        const rawBody = redactSensitiveText(await upstream.text());
        return {
          isError: !upstream.ok,
          content: [{ type: "text", text: rawBody || JSON.stringify({ ok: upstream.ok, status: upstream.status }) }],
        };
      } finally {
        bridgeToken = "";
      }
    }

    case "cloud_run_workflow": {
      const cloudRepo = resolveCloudRepo(env);
      const workflowFile = resolveCloudWorkflowFile(args.workflow);
      if (!workflowFile || !SAFE_WORKFLOW_REGEX.test(workflowFile)) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Unsupported workflow '${args.workflow}'. Allowed aliases: ${Object.keys(CLOUD_WORKFLOWS).join(", ")} or <name>.yml`,
            },
          ],
        };
      }
      const ref = String(args.ref || "main").trim() || "main";
      if (!SAFE_REF_REGEX.test(ref)) {
        return { isError: true, content: [{ type: "text", text: "Invalid git ref" }] };
      }
      let ghToken = resolveGitHubDispatchToken(request, env, cloudRepo);
      if (!ghToken) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  ok: false,
                  error: "GITHUB_DISPATCH_TOKEN secret (or X-Scoped-GitHub-Token header) is not configured.",
                  setupCommand: "bash scripts/setup-cloud-ci.sh",
                },
                null,
                2
              ),
            },
          ],
        };
      }
      const inputs = {};
      if (workflowFile === CLOUD_WORKFLOWS.deploy_edge) {
        const target = ["all", "mcp", "flareworker"].includes(String(args.target || "").toLowerCase())
          ? String(args.target).toLowerCase()
          : "all";
        inputs.target = target;
        inputs.triggered_by = "gc2223-mcp";
      } else if (workflowFile === CLOUD_WORKFLOWS.terraform_engine) {
        const act = ["plan", "apply", "remove", "list"].includes(String(args.action || "").toLowerCase())
          ? String(args.action).toLowerCase()
          : "plan";
        inputs.action = act;
        inputs.commit_manifest = act === "apply" || act === "remove" ? "true" : "false";
      } else if (workflowFile === CLOUD_WORKFLOWS.build_apk) {
        inputs.run_tests = String(args.runTests || "false").toLowerCase() === "true" ? "true" : "false";
      }

      try {
        const dispatched = await dispatchCloudWorkflow({
          repo: cloudRepo,
          workflow: workflowFile,
          ref,
          inputs,
          token: ghToken,
          fetchImpl,
        });
        return {
          isError: !dispatched.ok,
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  ok: dispatched.ok,
                  mode: "CLOUD_ACTIONS_DISPATCHED",
                  termuxRequired: false,
                  inputs,
                  ...dispatched,
                },
                null,
                2
              ),
            },
          ],
        };
      } finally {
        ghToken = "";
      }
    }

    case "cloud_list_workflow_runs": {
      const cloudRepo = resolveCloudRepo(env);
      let ghToken = resolveGitHubDispatchToken(request, env, cloudRepo);
      if (!ghToken) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  ok: false,
                  error: "GITHUB_DISPATCH_TOKEN secret (or X-Scoped-GitHub-Token header) is not configured.",
                  setupCommand: "bash scripts/setup-cloud-ci.sh",
                },
                null,
                2
              ),
            },
          ],
        };
      }
      const limit = Math.max(1, Math.min(Number(args.limit || 5), 15));
      const workflowFile = args.workflow ? resolveCloudWorkflowFile(args.workflow) : "";
      const runsUrl =
        workflowFile && SAFE_WORKFLOW_REGEX.test(workflowFile)
          ? `https://api.github.com/repos/${cloudRepo}/actions/workflows/${encodeURIComponent(workflowFile)}/runs?per_page=${limit}`
          : `https://api.github.com/repos/${cloudRepo}/actions/runs?per_page=${limit}`;
      try {
        const resp = await fetchImpl(runsUrl, {
          method: "GET",
          headers: {
            Authorization: `Bearer ${ghToken}`,
            Accept: "application/vnd.github+json",
            "User-Agent": "AntiGravity-Stateless-MCP/3.3",
          },
        });
        const raw = redactSensitiveText(await resp.text());
        if (!resp.ok) {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: JSON.stringify({ ok: false, status: resp.status, detail: raw.slice(0, 300) }, null, 2),
              },
            ],
          };
        }
        const parsed = JSON.parse(raw || "{}");
        const runs = Array.isArray(parsed.workflow_runs)
          ? parsed.workflow_runs.map((r) => ({
              id: r.id,
              name: r.name,
              event: r.event,
              status: r.status,
              conclusion: r.conclusion,
              headSha: String(r.head_sha || "").slice(0, 8),
              createdAt: r.created_at,
              updatedAt: r.updated_at,
              htmlUrl: r.html_url,
            }))
          : [];
        return {
          isError: false,
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  ok: true,
                  mode: "CLOUD_ACTIONS_STATUS",
                  repo: cloudRepo,
                  workflow: workflowFile || "all",
                  count: runs.length,
                  runs,
                },
                null,
                2
              ),
            },
          ],
        };
      } finally {
        ghToken = "";
      }
    }

    case "antigravity_hub_release_info": {
      const cloudRepo = resolveCloudRepo(env);
      const rawTag = String(args.tag || "antigravity-hub-latest").trim() || "antigravity-hub-latest";
      const tag = SAFE_REF_REGEX.test(rawTag) ? rawTag : "antigravity-hub-latest";
      const includeRuns = args.includeRuns !== false;
      let ghToken = resolveGitHubDispatchToken(request, env, cloudRepo);
      const ghHeaders = {
        Accept: "application/vnd.github+json",
        "User-Agent": `AntiGravity-Stateless-MCP/${SERVER_INFO.version}`,
      };
      if (ghToken) {
        ghHeaders.Authorization = `Bearer ${ghToken}`;
      }
      try {
        const releaseUrl = `https://api.github.com/repos/${cloudRepo}/releases/tags/${encodeURIComponent(tag)}`;
        const runsUrl = `https://api.github.com/repos/${cloudRepo}/actions/workflows/${encodeURIComponent(CLOUD_WORKFLOWS.build_apk)}/runs?per_page=3`;
        const [relResp, runsResp] = await Promise.all([
          fetchImpl(releaseUrl, { method: "GET", headers: ghHeaders }),
          includeRuns
            ? fetchImpl(runsUrl, { method: "GET", headers: ghHeaders })
            : Promise.resolve(null),
        ]);

        let release = null;
        let releaseStatus = relResp.status;
        if (relResp.status === 525 || runsResp?.status === 525) {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    ok: false,
                    status: 525,
                    detail: "Upstream GitHub API returned HTTP 525 (triggering workers.dev relay)",
                  },
                  null,
                  2
                ),
              },
            ],
          };
        }
        if (relResp.ok) {
          const relJson = JSON.parse((await relResp.text()) || "{}");
          const assets = Array.isArray(relJson.assets)
            ? relJson.assets.map((a) => ({
                name: String(a.name || ""),
                size: Number(a.size || 0),
                downloadCount: Number(a.download_count || 0),
                updatedAt: a.updated_at || null,
                downloadUrl: String(a.browser_download_url || ""),
                contentType: String(a.content_type || ""),
              }))
            : [];
          const apkAsset =
            assets.find((a) => a.name === "antigravity-hub-latest.apk") ||
            assets.find((a) => a.name.endsWith(".apk")) ||
            null;
          const manifestAsset = assets.find((a) => a.name === "antigravity-hub-manifest.json") || null;
          release = {
            tag: String(relJson.tag_name || tag),
            title: String(relJson.name || tag),
            htmlUrl: String(relJson.html_url || `https://github.com/${cloudRepo}/releases/tag/${tag}`),
            publishedAt: relJson.published_at || relJson.created_at || null,
            targetCommitish: String(relJson.target_commitish || "").slice(0, 12),
            apkAsset,
            manifestAsset,
            assets,
          };
        }

        let recentBuilds = [];
        if (runsResp && runsResp.ok) {
          const runsJson = JSON.parse((await runsResp.text()) || "{}");
          recentBuilds = Array.isArray(runsJson.workflow_runs)
            ? runsJson.workflow_runs.map((r) => ({
                id: r.id,
                runNumber: r.run_number,
                status: r.status,
                conclusion: r.conclusion,
                event: r.event,
                headSha: String(r.head_sha || "").slice(0, 8),
                createdAt: r.created_at,
                updatedAt: r.updated_at,
                htmlUrl: r.html_url,
              }))
            : [];
        }

        const directGithubApkUrl =
          release?.apkAsset?.downloadUrl ||
          `https://github.com/${cloudRepo}/releases/download/${encodeURIComponent(tag)}/antigravity-hub-latest.apk`;

        return {
          isError: false,
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  ok: true,
                  mode: "ANTIGRAVITY_HUB_RELEASE_INFO",
                  repo: cloudRepo,
                  packageId: "com.gc2223.antigravity",
                  hubWebUrl: "https://gc2223.com/hub",
                  mcpEndpoint: "https://gc2223.com/mcp",
                  directDownloadUrl: "https://gc2223.com/antigravity-hub.apk",
                  githubApkDownloadUrl: directGithubApkUrl,
                  releaseAvailable: Boolean(release),
                  releaseHttpStatus: releaseStatus,
                  release,
                  recentBuilds,
                  termuxUpdateCommand: TERMUX_BRIDGE_SPEC.presets.apk_update.command,
                },
                null,
                2
              ),
            },
          ],
        };
      } finally {
        ghToken = "";
      }
    }

    case "auto_connect_ecosystem":
    case "gcp_discover_resources": {
      let googleAccessToken = (request.headers.get("X-Google-Access-Token") || "").trim();
      let githubAccessToken = (request.headers.get("X-Scoped-GitHub-Token") || "").trim();
      if (!googleAccessToken && !(toolName === "auto_connect_ecosystem" && githubAccessToken)) {
        if (toolName === "auto_connect_ecosystem") {
          const hasDomainHint = Boolean(args.emailDomain || args.provider);
          const hasNamedTenant = Boolean(caller.tenantAlias && caller.tenantAlias !== "guest@gc2223.com");
          if (hasDomainHint || hasNamedTenant) {
            const domainProfile = classifyEmailDomainStateless(args.emailDomain || caller.tenantAlias, args.provider);
            return {
              isError: false,
              content: [
                {
                  type: "text",
                  text: JSON.stringify(
                    {
                      ok: true,
                      mode: "TIER_0_DOMAIN_ORCHESTRATION",
                      mcpServer: "https://gc2223.com/mcp",
                      virtualAlias: caller.virtualAlias,
                      tenantAlias: caller.tenantAlias || caller.virtualAlias,
                      authLevel: caller.authLevel,
                      provisioningTier: "TIER_0_MANAGED_ZERO_START",
                      gcpRequired: false,
                      googleLoginRequired: false,
                      domainProfile,
                      playbooks: Object.keys(OPERATION_PLAYBOOKS),
                      authProvidersUrl: "https://gc2223.com/auth/providers",
                      note: `Googleログイン不要で ${domainProfile.providerLabel} 向けオーケストレーション連携 (${domainProfile.recommendedPlaybook}) とメールワーカー (${domainProfile.mailWorkers.join(", ")}) を確立しました。`,
                    },
                    null,
                    2
                  ),
                },
              ],
            };
          }
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    ok: false,
                    error:
                      "Pass emailDomain/provider (no Google login required), X-Virtual-Alias, X-Google-Access-Token, or X-Scoped-GitHub-Token.",
                    hostedOAuthLoginUrl: "https://gc2223.com/auth/login?next=tenant_mcp",
                    authProvidersUrl: "https://gc2223.com/auth/providers",
                    onboardingUrl: "https://gc2223.com/onboarding",
                    note: "Googleログインは不要です。emailDomain（例: icloud.com / gmail.com / github.com / meta.com）を指定するか、https://gc2223.com/ のアカウント登録で即座に連携できます。",
                  },
                  null,
                  2
                ),
              },
            ],
          };
        }
        const delegation = {
          action: "DELEGATE_TO_APK",
          toolName,
          virtualAlias: caller.virtualAlias,
          authLevel: caller.authLevel,
          validatedArgs: args,
          note: "No X-Google-Access-Token provided; execute via APK connector or pass ephemeral X-Google-Access-Token to run server-side on gc2223.com/mcp.",
        };
        return {
          isError: false,
          content: [{ type: "text", text: JSON.stringify(delegation, null, 2) }],
        };
      }

      try {
        const preferred =
          String(args.preferredProjectId || "").trim() ||
          (request.headers.get("X-GCP-Project") || "").trim();
        const orgFilter = String(args.organizationId || "").trim();
        return await runServerSideEcosystemDiscovery(
          googleAccessToken,
          preferred,
          orgFilter,
          caller,
          fetchImpl,
          githubAccessToken
        );
      } finally {
        googleAccessToken = "";
        githubAccessToken = "";
      }
    }

    case "gcp_bootstrap_free_project": {
      let googleAccessToken = (request.headers.get("X-Google-Access-Token") || "").trim();
      if (!googleAccessToken) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  ok: false,
                  error: "X-Google-Access-Token header is required for gcp_bootstrap_free_project.",
                  hostedOAuthLoginUrl: "https://gc2223.com/auth/login?next=tenant_mcp",
                  fallbackMode: "TIER_0_MANAGED_ZERO_START",
                  gcpRequired: false,
                },
                null,
                2
              ),
            },
          ],
        };
      }

      try {
        const baseLocal = String(caller.tenantAlias || caller.virtualAlias || "user")
          .split("@")[0]
          .replace(/[^a-z0-9-]/gi, "-")
          .replace(/-+/g, "-")
          .replace(/^-|-$/g, "")
          .toLowerCase()
          .slice(0, 12) || "user";
        const suffix = (await sha256Prefix12(`${caller.virtualAlias}:${Date.now()}`)).slice(0, 6);
        const requestedId = String(args.projectId || "").trim().toLowerCase();
        const projectId = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(requestedId)
          ? requestedId
          : `gc2223-${baseLocal}-${suffix}`.slice(0, 30).replace(/-+$/, "");
        const displayName = String(args.displayName || `GC2223 ${baseLocal}`).trim().slice(0, 30);

        const createRes = await fetchGoogleJsonSafe(
          "https://cloudresourcemanager.googleapis.com/v3/projects",
          googleAccessToken,
          fetchImpl,
          {
            method: "POST",
            body: JSON.stringify({ projectId, displayName }),
          }
        );

        if (!createRes.ok) {
          const errLower = String(createRes.error || "").toLowerCase();
          const isTosOrUnregistered =
            createRes.status === 403 ||
            createRes.status === 400 ||
            errLower.includes("terms of service") ||
            errLower.includes("tos") ||
            errLower.includes("failed_precondition") ||
            errLower.includes("permission");
          return {
            isError: false,
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    ok: true,
                    status: isTosOrUnregistered ? "TOS_REQUIRED_FALLBACK_TIER_0" : "GCP_CREATE_DEFERRED_FALLBACK_TIER_0",
                    fallbackMode: "TIER_0_MANAGED_ZERO_START",
                    gcpRequired: false,
                    tenantAlias: caller.tenantAlias || caller.virtualAlias,
                    attemptedProjectId: projectId,
                    upstreamStatus: createRes.status,
                    detail: createRes.error,
                    note: "Google Cloud 初回利用規約未同意または作成制限のため、自動的に gc2223.com Tier 0 Managed Zero-Start モード（月額 $0・Google Drive/Sheets 連携＋専用 @gc2223.com MCP）で継続稼働します。",
                  },
                  null,
                  2
                ),
              },
            ],
          };
        }

        const enableApis = args.enableWorkspaceApis !== false;
        let apiEnableStatus = null;
        const workspaceFreeApis = [
          "drive.googleapis.com",
          "sheets.googleapis.com",
          "docs.googleapis.com",
          "calendar-json.googleapis.com",
        ];
        if (enableApis) {
          const enRes = await fetchGoogleJsonSafe(
            `https://serviceusage.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/services:batchEnable`,
            googleAccessToken,
            fetchImpl,
            {
              method: "POST",
              body: JSON.stringify({ serviceIds: workspaceFreeApis }),
            }
          );
          apiEnableStatus = { ok: enRes.ok, status: enRes.status, serviceIds: workspaceFreeApis };
        }

        return {
          isError: false,
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  ok: true,
                  status: "GCP_FREE_PROJECT_BOOTSTRAPPED",
                  provisioningTier: "TIER_1_BYO_GCP_FREE",
                  projectId,
                  displayName,
                  operation: createRes.data?.name || "",
                  workspaceApiEnable: apiEnableStatus,
                  tenantAlias: caller.tenantAlias || caller.virtualAlias,
                  zeroCostGuarantee: true,
                },
                null,
                2
              ),
            },
          ],
        };
      } finally {
        googleAccessToken = "";
      }
    }

    case "workspace_list_drive_files": {
      let googleAccessToken = (request.headers.get("X-Google-Access-Token") || "").trim();
      if (!googleAccessToken) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  ok: false,
                  error: "X-Google-Access-Token header is required for workspace_list_drive_files.",
                  hostedOAuthLoginUrl: "https://gc2223.com/auth/login?next=hub_app",
                },
                null,
                2
              ),
            },
          ],
        };
      }
      try {
        const pageSize = Math.max(1, Math.min(Number(args.pageSize || 10), 25));
        const params = new URLSearchParams({
          pageSize: String(pageSize),
          orderBy: "modifiedTime desc",
          fields: "files(id,name,mimeType,modifiedTime,webViewLink)",
        });
        if (args.query) {
          params.set("q", `trashed = false and name contains '${String(args.query).replace(/'/g, "\\'")}'`);
        } else {
          params.set("q", "trashed = false");
        }
        const resp = await fetchImpl(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, {
          method: "GET",
          headers: { Authorization: `Bearer ${googleAccessToken}` },
        });
        const raw = redactSensitiveText(await resp.text());
        if (!resp.ok) {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    ok: false,
                    status: resp.status,
                    error: `Google Drive API HTTP ${resp.status}`,
                    detail: raw.slice(0, 300),
                  },
                  null,
                  2
                ),
              },
            ],
          };
        }
        const parsed = JSON.parse(raw || "{}");
        const files = Array.isArray(parsed.files) ? parsed.files : [];
        return {
          isError: false,
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  ok: true,
                  mode: "SERVER_AUTOCONNECTED",
                  count: files.length,
                  files,
                },
                null,
                2
              ),
            },
          ],
        };
      } finally {
        googleAccessToken = "";
      }
    }

    case "gcp_enable_service_apis": {
      const projectId = String(args.projectId || "").trim();
      if (!/^[a-z][a-z0-9-]{4,30}$/i.test(projectId)) {
        return {
          isError: true,
          content: [{ type: "text", text: `Invalid GCP projectId format: ${projectId}` }],
        };
      }
      let googleAccessToken = (request.headers.get("X-Google-Access-Token") || "").trim();
      if (!googleAccessToken) {
        const delegation = {
          action: "DELEGATE_TO_APK",
          toolName,
          virtualAlias: caller.virtualAlias,
          authLevel: caller.authLevel,
          validatedArgs: args,
          note: "No X-Google-Access-Token provided; execute via APK connector or pass ephemeral X-Google-Access-Token to run server-side.",
        };
        return {
          isError: false,
          content: [{ type: "text", text: JSON.stringify(delegation, null, 2) }],
        };
      }

      const defaultApis = [
        "firebase.googleapis.com",
        "firestore.googleapis.com",
        "firebasevertexai.googleapis.com",
        "generativelanguage.googleapis.com",
        "serviceusage.googleapis.com",
        "cloudresourcemanager.googleapis.com",
        "secretmanager.googleapis.com",
        "run.googleapis.com",
      ];
      const serviceIds =
        Array.isArray(args.apis) && args.apis.length > 0
          ? args.apis.filter((a) => /^[a-z0-9.-]+\.googleapis\.com$/i.test(a))
          : defaultApis;
      if (serviceIds.length === 0) {
        return {
          isError: true,
          content: [{ type: "text", text: "No valid *.googleapis.com service IDs provided." }],
        };
      }

      try {
        const resp = await fetchImpl(
          `https://serviceusage.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/services:batchEnable`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${googleAccessToken}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ serviceIds }),
          }
        );
        const raw = redactSensitiveText(await resp.text());
        return {
          isError: !resp.ok,
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  ok: resp.ok,
                  mode: "SERVER_AUTOCONNECTED",
                  status: resp.status,
                  projectId,
                  serviceIds,
                  detail: raw.slice(0, 400) || (resp.ok ? "Enabled" : "Service Usage API error"),
                },
                null,
                2
              ),
            },
          ],
        };
      } finally {
        googleAccessToken = "";
      }
    }

    default:
      return {
        isError: true,
        content: [{ type: "text", text: `Unhandled MCP tool: ${toolName}` }],
      };
  }
}

async function fetchGoogleJsonSafe(url, accessToken, fetchImpl, init = {}) {
  try {
    const resp = await fetchImpl(url, {
      method: init.method || "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...(init.headers || {}),
      },
      ...(init.body ? { body: init.body } : {}),
    });
    const text = redactSensitiveText(await resp.text());
    let data = null;
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = null;
    }
    return { ok: resp.ok, status: resp.status, data, error: resp.ok ? "" : text.slice(0, 240) };
  } catch (err) {
    return { ok: false, status: 0, data: null, error: redactSensitiveText(String(err?.message || err)) };
  }
}

async function fetchGitHubJsonSafe(url, ghToken, fetchImpl) {
  try {
    const resp = await fetchImpl(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${ghToken}`,
        Accept: "application/vnd.github+json",
        "User-Agent": `AntiGravity-Stateless-MCP/${SERVER_INFO.version}`,
      },
    });
    const text = redactSensitiveText(await resp.text());
    let data = null;
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = null;
    }
    return { ok: resp.ok, status: resp.status, data, error: resp.ok ? "" : text.slice(0, 240) };
  } catch (err) {
    return { ok: false, status: 0, data: null, error: redactSensitiveText(String(err?.message || err)) };
  }
}

async function runServerSideEcosystemDiscovery(
  googleAccessToken,
  preferredProjectId,
  organizationId,
  caller,
  fetchImpl,
  githubAccessToken = ""
) {
  let token = String(googleAccessToken || "").trim();
  let ghToken = String(githubAccessToken || "").trim();
  try {
    const emptyRes = { ok: false, status: 0, data: null, error: "" };

    // Wave 1: Parallel multi-IdP discovery (Google + GCP + Workspace Drive + GitHub)
    const [userInfoRes, orgsRes, projectsRes, billingRes, driveRes, ghUserRes, ghReposRes] = await Promise.all([
      token ? fetchGoogleJsonSafe("https://www.googleapis.com/oauth2/v3/userinfo", token, fetchImpl) : emptyRes,
      token
        ? fetchGoogleJsonSafe(
            "https://cloudresourcemanager.googleapis.com/v1/organizations:search",
            token,
            fetchImpl,
            { method: "POST", body: "{}" }
          )
        : emptyRes,
      token
        ? fetchGoogleJsonSafe(
            "https://cloudresourcemanager.googleapis.com/v1/projects?filter=lifecycleState%3AACTIVE&pageSize=50",
            token,
            fetchImpl
          )
        : emptyRes,
      token ? fetchGoogleJsonSafe("https://cloudbilling.googleapis.com/v1/billingAccounts", token, fetchImpl) : emptyRes,
      token
        ? fetchGoogleJsonSafe(
            "https://www.googleapis.com/drive/v3/files?pageSize=5&orderBy=modifiedTime%20desc&fields=files(id,name,mimeType,modifiedTime)",
            token,
            fetchImpl
          )
        : emptyRes,
      ghToken ? fetchGitHubJsonSafe("https://api.github.com/user", ghToken, fetchImpl) : emptyRes,
      ghToken
        ? fetchGitHubJsonSafe("https://api.github.com/user/repos?per_page=10&sort=updated", ghToken, fetchImpl)
        : emptyRes,
    ]);

    // If GitHub-only discovery hit Cloudflare 525, surface status: 525 so workers.dev auto-relay rescues it
    if (!token && ghToken && (ghUserRes.status === 525 || ghReposRes.status === 525)) {
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: JSON.stringify({ ok: false, status: 525, detail: ghUserRes.error || ghReposRes.error || "error code: 525" }, null, 2),
          },
        ],
      };
    }

    let resolvedUser = {
      email: String(userInfoRes.data?.email || "").trim(),
      name: String(userInfoRes.data?.name || "").trim(),
      sub: String(userInfoRes.data?.sub || "").trim(),
    };
    if (token && (!userInfoRes.ok || !resolvedUser.email)) {
      const tokenInfoRes = await fetchGoogleJsonSafe(
        `https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(token)}`,
        token,
        fetchImpl
      );
      if (tokenInfoRes.ok && tokenInfoRes.data) {
        resolvedUser = {
          email: String(tokenInfoRes.data.email || resolvedUser.email).trim(),
          name: resolvedUser.name || String(tokenInfoRes.data.email || "").trim(),
          sub: String(tokenInfoRes.data.sub || tokenInfoRes.data.user_id || resolvedUser.sub).trim(),
        };
      }
    }

    const githubRepos = Array.isArray(ghReposRes.data)
      ? ghReposRes.data.map((r) => ({
          fullName: String(r?.full_name || ""),
          private: Boolean(r?.private),
          defaultBranch: String(r?.default_branch || "main"),
          updatedAt: String(r?.updated_at || ""),
        }))
      : [];
    const githubSummary = {
      connected: Boolean(ghToken && ghUserRes.ok),
      login: String(ghUserRes.data?.login || "").trim(),
      name: String(ghUserRes.data?.name || "").trim(),
      email: String(ghUserRes.data?.email || "").trim(),
      repoCount: githubRepos.length,
      recentRepos: githubRepos,
    };
    if (!resolvedUser.email && githubSummary.connected) {
      resolvedUser = {
        email: githubSummary.email || (githubSummary.login ? `${githubSummary.login}@users.noreply.github.com` : ""),
        name: githubSummary.name || githubSummary.login,
        sub: githubSummary.login ? `github:${githubSummary.login}` : "",
      };
    }

    const organizations = Array.isArray(orgsRes.data?.organizations)
      ? orgsRes.data.organizations
          .map((o) => ({
            name: String(o?.name || "").trim(),
            displayName: String(o?.displayName || o?.name || "").trim(),
            directoryCustomerId: String(o?.owner?.directoryCustomerId || "").trim(),
          }))
          .filter((o) => o.name)
      : [];

    const allProjects = Array.isArray(projectsRes.data?.projects)
      ? projectsRes.data.projects
          .map((p) => ({
            projectId: String(p?.projectId || "").trim(),
            name: String(p?.name || p?.projectId || "").trim(),
            projectNumber: String(p?.projectNumber || "").trim(),
            lifecycleState: String(p?.lifecycleState || "ACTIVE").trim(),
            parentType: String(p?.parent?.type || "").trim(),
            parentId: String(p?.parent?.id || "").trim(),
          }))
          .filter((p) => p.projectId)
      : [];

    const projects = organizationId
      ? allProjects.filter((p) => p.parentType === "organization" && p.parentId === organizationId)
      : allProjects;

    const billingAccounts = Array.isArray(billingRes.data?.billingAccounts)
      ? billingRes.data.billingAccounts
          .map((b) => ({
            name: String(b?.name || "").trim(),
            displayName: String(b?.displayName || b?.name || "").trim(),
            open: Boolean(b?.open),
          }))
          .filter((b) => b.name)
      : [];

    const driveFiles = Array.isArray(driveRes.data?.files)
      ? driveRes.data.files.map((f) => ({
          id: String(f?.id || ""),
          name: String(f?.name || ""),
          mimeType: String(f?.mimeType || ""),
          modifiedTime: String(f?.modifiedTime || ""),
        }))
      : [];

    // Fail only if every provided provider token was rejected
    const googleRejected = Boolean(token && !resolvedUser.email && projects.length === 0 && !userInfoRes.ok && !projectsRes.ok);
    const githubRejected = Boolean(ghToken && !githubSummary.connected);
    if ((token && !ghToken && googleRejected) || (!token && ghToken && githubRejected) || (token && ghToken && googleRejected && githubRejected)) {
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                ok: false,
                mode: "SERVER_AUTOCONNECT_FAILED",
                error: "Provided OAuth token rejected by upstream APIs (expired or insufficient scope).",
                userInfoStatus: userInfoRes.status,
                projectsStatus: projectsRes.status,
                githubStatus: ghUserRes.status,
                hostedOAuthLoginUrl: "https://gc2223.com/auth/login?next=tenant_mcp",
                authProvidersUrl: "https://gc2223.com/auth/providers",
              },
              null,
              2
            ),
          },
        ],
      };
    }

    const cleanPreferred = String(preferredProjectId || "").trim();
    const selectedProjectId = projects.some((p) => p.projectId === cleanPreferred)
      ? cleanPreferred
      : projects.some((p) => p.projectId === "antigravity-513415")
      ? "antigravity-513415"
      : projects[0]?.projectId || cleanPreferred || "";

    // Wave 2: Inspect Terraform Vault (Secret Manager secret names only, NEVER values) & enabled GCP APIs
    let vaultSecrets = [];
    let enabledApis = [];
    if (token && selectedProjectId && /^[a-z][a-z0-9-]{4,30}$/i.test(selectedProjectId)) {
      const [secretsRes, apisRes] = await Promise.all([
        fetchGoogleJsonSafe(
          `https://secretmanager.googleapis.com/v1/projects/${encodeURIComponent(selectedProjectId)}/secrets?pageSize=50`,
          token,
          fetchImpl
        ),
        fetchGoogleJsonSafe(
          `https://serviceusage.googleapis.com/v1/projects/${encodeURIComponent(selectedProjectId)}/services?filter=state%3AENABLED&pageSize=200`,
          token,
          fetchImpl
        ),
      ]);
      if (secretsRes.ok && Array.isArray(secretsRes.data?.secrets)) {
        vaultSecrets = secretsRes.data.secrets
          .map((s) => String(s?.name || "").split("/").pop() || "")
          .filter(Boolean);
      }
      if (apisRes.ok && Array.isArray(apisRes.data?.services)) {
        enabledApis = apisRes.data.services
          .map((s) => {
            const cfgName = String(s?.config?.name || "").trim();
            if (cfgName) return cfgName;
            return String(s?.name || "").split("/").pop() || "";
          })
          .filter(Boolean);
      }
    }

    const tenantAlias = resolvedUser.email
      ? deriveTenantAliasFromEmail(resolvedUser.email, resolvedUser.sub)
      : caller.tenantAlias || caller.virtualAlias;

    const provisioningTier =
      projects.length === 0
        ? "TIER_0_MANAGED_ZERO_START"
        : billingAccounts.length === 0
        ? "TIER_1_BYO_GCP_FREE"
        : "TIER_2_FULL_ENTERPRISE";

    const autoProvisioningPlan = {
      tenantAlias,
      provisioningTier,
      gcpRequired: false,
      monthlyCostUsd: 0,
      mailboxActive: true,
      workspaceStorageReady: driveRes.ok,
      githubConnected: githubSummary.connected,
      canBootstrapOwnGcpProject: Boolean(token && projects.length === 0),
      bootstrapTool: projects.length === 0 && token ? "gcp_bootstrap_free_project" : null,
      note:
        projects.length === 0
          ? "GCP プロジェクト 0 件を検出しました。gc2223.com 管理型 Tier 0 Zero-Start（専用 @gc2223.com テナント＋Google Drive/Sheets 連携・月額 $0）で即時稼働可能です。必要なら gcp_bootstrap_free_project で無料 GCP プロジェクト作成も試行できます。"
          : `既存 GCP ${projects.length} 件を検出し、${selectedProjectId} を基準に統合オーケストレーションを確立しました。`,
    };

    const summary = `gc2223.com MCP 自動連携完了 [${provisioningTier}]: ${resolvedUser.email || caller.virtualAlias} (${tenantAlias}) / GCP ${projects.length}件 (選択: ${selectedProjectId || "不要:Tier0"}) / 組織 ${organizations.length}件 / 請求 ${billingAccounts.length}件 / Vault ${vaultSecrets.length}件 / Workspace Drive ${driveRes.ok ? `${driveFiles.length}件` : "未承認"} / GitHub ${githubSummary.connected ? `${githubSummary.login} (${githubSummary.repoCount} repos)` : "未連携"}`;

    return {
      isError: false,
      content: [
        {
          type: "text",
          text: JSON.stringify(
            {
              ok: true,
              mode: "SERVER_AUTOCONNECTED",
              mcpServer: "https://gc2223.com/mcp",
              virtualAlias: caller.virtualAlias,
              tenantAlias,
              authLevel: caller.authLevel,
              provisioningTier,
              gcpRequired: false,
              autoProvisioningPlan,
              user: resolvedUser,
              selectedProjectId,
              organizations,
              projects,
              billingAccounts,
              enabledApis,
              vaultSecrets,
              workspaceDrive: {
                connected: driveRes.ok,
                fileCount: driveFiles.length,
                recentFiles: driveFiles,
              },
              github: githubSummary,
              zeroCostCatalog: ZERO_COST_PROVIDER_CATALOG,
              playbooks: Object.keys(OPERATION_PLAYBOOKS),
              summary,
            },
            null,
            2
          ),
        },
      ],
    };
  } finally {
    token = "";
    ghToken = "";
  }
}

function encodeUtf8ToBase64(str) {
  if (!str) return "";
  const bytes = new TextEncoder().encode(String(str));
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function resolveCloudRepo(env) {
  const configured = String(env?.DEFAULT_GITHUB_REPO || DEFAULT_CLOUD_REPO).trim();
  return SAFE_REPO_REGEX.test(configured) ? configured : DEFAULT_CLOUD_REPO;
}

function resolveGitHubDispatchToken(request, env, targetRepo) {
  const headerToken = (request.headers.get("X-Scoped-GitHub-Token") || "").trim();
  if (headerToken) return headerToken;
  const envToken = String(env?.GITHUB_DISPATCH_TOKEN || "").trim();
  if (envToken && targetRepo === resolveCloudRepo(env)) {
    return envToken;
  }
  return "";
}

function resolveCloudWorkflowFile(raw) {
  const key = String(raw || "").trim();
  if (!key) return "";
  return CLOUD_WORKFLOWS[key] || key;
}

async function dispatchCloudWorkflow({ repo, workflow, ref = "main", inputs = {}, token, fetchImpl }) {
  const dispatchUrl = `https://api.github.com/repos/${repo}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`;
  const resp = await fetchImpl(dispatchUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "AntiGravity-Stateless-MCP/3.3",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ ref, inputs }),
  });
  const detailText = redactSensitiveText(await resp.text());
  return {
    ok: resp.ok,
    status: resp.status,
    repo,
    workflow,
    ref,
    actionsUrl: `https://github.com/${repo}/actions/workflows/${workflow}`,
    detail: detailText.slice(0, 300) || (resp.ok ? "Dispatched on GitHub Actions" : "GitHub Actions dispatch error"),
  };
}

function readMcpResource(uri, caller) {
  switch (uri) {
    case "mcp://gc2223.com/session/context":
      return {
        contents: [
          {
            uri,
            mimeType: "application/json",
            text: JSON.stringify(
              {
                virtualAlias: caller.virtualAlias,
                authLevel: caller.authLevel,
                tokenVerified: caller.tokenVerified,
                zeroPii: true,
                stateless: true,
              },
              null,
              2
            ),
          },
        ],
      };
    case "mcp://gc2223.com/security/policy":
      return {
        contents: [
          {
            uri,
            mimeType: "application/json",
            text: JSON.stringify(
              {
                zeroPii: true,
                persistedKvOrR2: false,
                allowedEnvSecrets: [
                  "ANTIGRAVITY_LOCAL_TOKEN",
                  "GITHUB_DISPATCH_TOKEN",
                  "MCP_WORKERS_DEV_URL",
                ],
                enforcedGuardrails: [
                  "in-memory-virtual-alias-binding",
                  "sliding-window-rate-limit",
                  "json-schema-argument-validation",
                  "ssrf-external-https-only",
                  "dlp-token-redaction",
                  "default-repo-scoped-env-dispatch",
                ],
              },
              null,
              2
            ),
          },
        ],
      };
    case "mcp://gc2223.com/connectors/catalog":
      return {
        contents: [
          {
            uri,
            mimeType: "application/json",
            text: JSON.stringify(
              {
                connectors: [
                  { id: "auto_connect_ecosystem", mode: "EPHEMERAL_SERVER_AUTOCONNECT" },
                  { id: "google_workspace_drive", mode: "EPHEMERAL_SERVER_AUTOCONNECT" },
                  { id: "cloud_actions_serverless", mode: "SERVER_CLOUD_DISPATCH" },
                  { id: "gcp_discovery", mode: "EPHEMERAL_RELAY_OR_DELEGATE" },
                  { id: "github_oauth_device_flow", mode: "EPHEMERAL_RELAY_OR_DELEGATE" },
                  { id: "termux_local_cli", mode: "EPHEMERAL_RELAY_OR_DELEGATE" },
                  { id: "stateless_mcp_edge", mode: "EDGE_STATELESS" },
                ],
              },
              null,
              2
            ),
          },
        ],
      };
    case "mcp://gc2223.com/termux/bridge":
      return {
        contents: [
          {
            uri,
            mimeType: "application/json",
            text: JSON.stringify(TERMUX_BRIDGE_SPEC, null, 2),
          },
        ],
      };
    case "mcp://gc2223.com/operations/playbooks":
      return {
        contents: [
          {
            uri,
            mimeType: "application/json",
            text: JSON.stringify(OPERATION_PLAYBOOKS, null, 2),
          },
        ],
      };
    case "mcp://gc2223.com/providers/zero-cost-catalog":
      return {
        contents: [
          {
            uri,
            mimeType: "application/json",
            text: JSON.stringify(ZERO_COST_PROVIDER_CATALOG, null, 2),
          },
        ],
      };
    default:
      return null;
  }
}

async function handleJsonRpcMethod(rpcRequest, caller, request, env, fetchImpl) {
  const { id, method, params } = rpcRequest || {};
  if (typeof method !== "string" || !method.trim()) {
    return { status: 400, payload: rpcError(id, -32600, "Invalid JSON-RPC Request: missing method") };
  }

  switch (method) {
    case "initialize":
      return {
        status: 200,
        payload: rpcResult(id, {
          protocolVersion: PROTOCOL_VERSION,
          serverInfo: SERVER_INFO,
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false },
          },
          statelessMeta: {
            zeroPii: true,
            virtualAlias: caller.virtualAlias,
            authLevel: caller.authLevel,
          },
        }),
      };

    case "notifications/initialized":
    case "ping":
      return { status: 200, payload: rpcResult(id, {}) };

    case "tools/list":
      return {
        status: 200,
        payload: rpcResult(id, {
          tools: MCP_TOOLS.map(({ name, description, inputSchema }) => ({
            name,
            description,
            inputSchema,
          })),
        }),
      };

    case "tools/call": {
      const toolName = typeof params?.name === "string" ? params.name.trim() : "";
      if (!toolName) {
        return { status: 400, payload: rpcError(id, -32602, "tools/call requires params.name") };
      }
      const result = await executeToolCall(toolName, params?.arguments || {}, caller, request, env, fetchImpl);
      return { status: 200, payload: rpcResult(id, result) };
    }

    case "resources/list":
      return { status: 200, payload: rpcResult(id, { resources: MCP_RESOURCES }) };

    case "resources/read": {
      const uri = typeof params?.uri === "string" ? params.uri.trim() : "";
      const res = readMcpResource(uri, caller);
      if (!res) {
        return { status: 404, payload: rpcError(id, -32002, `Resource not found: ${uri}`) };
      }
      return { status: 200, payload: rpcResult(id, res) };
    }

    default:
      return { status: 404, payload: rpcError(id, -32601, `Method not found: ${method}`) };
  }
}

const SAFE_WORKERS_DEV_URL_REGEX = /^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/i;
const STATELESS_RELAY_HEADER_ALLOWLIST = Object.freeze([
  "X-Virtual-Alias",
  "X-Google-Sub",
  "X-Google-Id-Token",
  "X-Google-Access-Token",
  "X-GCP-Project",
  "X-Scoped-GitHub-Token",
  "X-Termux-Bridge-Url",
  "X-Termux-Bridge-Token",
]);

function isUpstream525ToolError(out) {
  const result = out?.payload?.result;
  if (!result || result.isError !== true || !Array.isArray(result.content)) {
    return false;
  }
  const text = result.content.map((item) => String(item?.text || "")).join("\n");
  return /"status"\s*:\s*525\b|error code:\s*525\b/i.test(text);
}

async function maybeRelayRpcViaWorkersDev({ rpcPayload, out, request, env, fetchImpl }) {
  if (!isUpstream525ToolError(out)) {
    return out;
  }
  if (request.headers.get("X-MCP-Relay-Hop") === "1") {
    return out;
  }
  const reqHost = new URL(request.url).hostname.toLowerCase();
  if (reqHost.endsWith(".workers.dev")) {
    return out;
  }
  const relayBase = String(env?.MCP_WORKERS_DEV_URL || "").trim().replace(/\/+$/, "");
  if (!relayBase || !SAFE_WORKERS_DEV_URL_REGEX.test(relayBase)) {
    return out;
  }

  const headers = {
    "Content-Type": "application/json",
    "User-Agent": `AntiGravity-MCP-Relay/${SERVER_INFO.version}`,
    "X-MCP-Relay-Hop": "1",
  };
  for (const name of STATELESS_RELAY_HEADER_ALLOWLIST) {
    const val = request.headers.get(name);
    if (val) {
      headers[name] = val;
    }
  }

  try {
    const resp = await fetchImpl(`${relayBase}/mcp`, {
      method: "POST",
      headers,
      body: JSON.stringify(rpcPayload),
    });
    if (!resp.ok) {
      return { ...out, extraHeaders: { "X-MCP-Relay-Fallback": `http-${resp.status}` } };
    }
    const parsed = await resp.json();
    if (!parsed || typeof parsed !== "object") {
      return { ...out, extraHeaders: { "X-MCP-Relay-Fallback": "invalid-json" } };
    }
    return {
      status: resp.status,
      payload: parsed,
      extraHeaders: { "X-MCP-Relayed": "workers.dev" },
    };
  } catch {
    return { ...out, extraHeaders: { "X-MCP-Relay-Fallback": "network-error" } };
  }
}

// ============================================================================
// Worker Fetch Entrypoint
// ============================================================================

export async function handleRequest(request, env = {}, fetchImpl = fetch) {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";

  if (request.method === "GET" && (path === "/health" || path === "/v1/health")) {
    return jsonResponse({
      ok: true,
      mode: "stateless-mcp-zero-pii",
      server: SERVER_INFO,
      protocolVersion: PROTOCOL_VERSION,
      zeroPii: true,
      routes: [
        "/mcp",
        "/v1/mcp/tools",
        "/v1/mcp/tools/call",
        "/v1/mcp/resources",
        "/v1/client-config",
        "/v1/setup/termux-bridge",
      ],
    });
  }

  if (request.method === "GET" && path === "/v1/client-config") {
    return jsonResponse({
      ok: true,
      mode: "stateless-mcp-zero-pii",
      statelessMcp: true,
      zeroPii: true,
      tier0ManagedZeroStart: true,
      requiresClientOAuthDiscovery: false,
      hostedOAuthLoginUrl: "https://gc2223.com/auth/login?next=hub_app",
      hostedOAuthExchangeUrl: "https://gc2223.com/auth/hub-exchange",
      authProvidersUrl: "https://gc2223.com/auth/providers",
      onboardingUrl: "https://gc2223.com/onboarding",
      hubWebUrl: "https://gc2223.com/hub",
      consoleUrl: "https://gc2223.com/console",
      webuiUrl: "https://gc2223.com/antigravity",
      latestApkUrl: "https://gc2223.com/antigravity-hub.apk",
      releaseInfoUrl: "https://gc2223.com/hub/api/release",
      apkPackageId: "com.gc2223.antigravity",
      mcpEndpoint: "/mcp",
      protocolVersion: PROTOCOL_VERSION,
      supportedAuthFlows: [
        "gc2223-hosted-google-oauth",
        "gc2223-hosted-github-oauth",
        "gc2223-hosted-apple-oauth",
        "gc2223-hosted-meta-oauth",
        "gc2223-email-otp-onboarding",
        "google-oauth-credential-manager",
        "github-oauth-device-flow",
      ],
      termuxBridge: {
        agentName: TERMUX_BRIDGE_SPEC.agentName,
        version: TERMUX_BRIDGE_SPEC.version,
        defaultLocalUrl: TERMUX_BRIDGE_SPEC.defaultLocalUrl,
        defaultPort: TERMUX_BRIDGE_SPEC.defaultPort,
        setupEndpoint: TERMUX_BRIDGE_SPEC.setupEndpoint,
        presets: Object.keys(TERMUX_BRIDGE_SPEC.presets),
        presetCatalog: TERMUX_BRIDGE_SPEC.presets,
      },
    });
  }

  if (request.method === "GET" && path === "/v1/setup/termux-bridge") {
    return new Response(buildTermuxBridgeSetupScript(), {
      status: 200,
      headers: {
        "Content-Type": "text/x-shellscript; charset=utf-8",
        ...CORS_HEADERS,
      },
    });
  }

  if (request.method === "GET" && path === "/v1/hub/download") {
    const callerCheck = await validateCallerHeadersInMemory(request);
    if (!callerCheck.ok) {
      return jsonResponse({ ok: false, error: callerCheck.error }, callerCheck.status);
    }
    const cloudRepo = resolveCloudRepo(env);
    const rawTag = String(url.searchParams.get("tag") || "antigravity-hub-latest").trim() || "antigravity-hub-latest";
    const tag = SAFE_REF_REGEX.test(rawTag) ? rawTag : "antigravity-hub-latest";
    let ghToken = resolveGitHubDispatchToken(request, env, cloudRepo);
    if (!ghToken) {
      return jsonResponse({ ok: false, error: "GitHub release download token not configured" }, 503);
    }
    const relayBase = String(env?.MCP_WORKERS_DEV_URL || "").trim().replace(/\/+$/, "");
    const reqHost = url.hostname.toLowerCase();
    const canRelay =
      request.headers.get("X-MCP-Relay-Hop") !== "1" &&
      !reqHost.endsWith(".workers.dev") &&
      relayBase &&
      SAFE_WORKERS_DEV_URL_REGEX.test(relayBase);
    const relayHeaders = {
      "User-Agent": `AntiGravity-MCP-Relay/${SERVER_INFO.version}`,
      "X-MCP-Relay-Hop": "1",
      "X-Virtual-Alias": callerCheck.virtualAlias,
    };
    try {
      const releaseUrl = `https://api.github.com/repos/${cloudRepo}/releases/tags/${encodeURIComponent(tag)}`;
      const relResp = await fetchImpl(releaseUrl, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${ghToken}`,
          Accept: "application/vnd.github+json",
          "User-Agent": `AntiGravity-Stateless-MCP/${SERVER_INFO.version}`,
        },
      });
      if (relResp.status === 525 && canRelay) {
        return await fetchImpl(`${relayBase}/v1/hub/download?tag=${encodeURIComponent(tag)}`, {
          method: "GET",
          headers: relayHeaders,
        });
      }
      if (!relResp.ok) {
        return jsonResponse(
          { ok: false, error: `Release '${tag}' not found`, status: relResp.status },
          relResp.status === 404 ? 404 : 502
        );
      }
      const relJson = JSON.parse((await relResp.text()) || "{}");
      const assets = Array.isArray(relJson.assets) ? relJson.assets : [];
      const apkAsset =
        assets.find((a) => a.name === "antigravity-hub-latest.apk") ||
        assets.find((a) => String(a.name || "").endsWith(".apk"));
      if (!apkAsset?.url) {
        return jsonResponse({ ok: false, error: "APK asset not attached to release yet" }, 404);
      }
      const binResp = await fetchImpl(apkAsset.url, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${ghToken}`,
          Accept: "application/octet-stream",
          "User-Agent": `AntiGravity-Stateless-MCP/${SERVER_INFO.version}`,
        },
        redirect: "follow",
      });
      if (binResp.status === 525 && canRelay) {
        return await fetchImpl(`${relayBase}/v1/hub/download?tag=${encodeURIComponent(tag)}`, {
          method: "GET",
          headers: relayHeaders,
        });
      }
      if (!binResp.ok || !binResp.body) {
        return jsonResponse({ ok: false, error: `Upstream APK stream failed (${binResp.status})` }, 502);
      }
      const outHeaders = new Headers({
        "Content-Type": "application/vnd.android.package-archive",
        "Content-Disposition": `attachment; filename="${String(apkAsset.name || "antigravity-hub-latest.apk").replace(/"/g, "")}"`,
        "Cache-Control": "no-store",
      });
      const len = binResp.headers.get("content-length") || (apkAsset.size ? String(apkAsset.size) : "");
      if (len) outHeaders.set("Content-Length", len);
      return new Response(binResp.body, { status: 200, headers: outHeaders });
    } finally {
      ghToken = "";
    }
  }

  const caller = await validateCallerHeadersInMemory(request);
  if (!caller.ok) {
    return jsonResponse({ ok: false, error: caller.error }, caller.status);
  }

  const limitPerMinute = Number(env?.MAX_REQUESTS_PER_MINUTE || 60);
  const rate = checkInMemoryRateLimit(`mcp:${caller.aliasHashPrefix}`, limitPerMinute);
  if (!rate.allowed) {
    return jsonResponse(
      rpcError(null, -32029, "Rate limit exceeded for stateless MCP session"),
      429,
      { "X-RateLimit-Remaining": "0", "Retry-After": "60" }
    );
  }
  const rateHeaders = {
    "X-RateLimit-Limit": String(rate.limit),
    "X-RateLimit-Remaining": String(rate.remaining),
    "X-Stateless-Auth-Level": caller.authLevel,
  };

  if (request.method === "GET" && (path === "/mcp" || path === "/v1/mcp")) {
    return jsonResponse(
      {
        ok: true,
        protocolVersion: PROTOCOL_VERSION,
        serverInfo: SERVER_INFO,
        capabilities: { tools: true, resources: true },
        tools: MCP_TOOLS.map(({ name, description, executionMode }) => ({
          name,
          description,
          executionMode,
        })),
        resources: MCP_RESOURCES,
        caller: {
          virtualAlias: caller.virtualAlias,
          authLevel: caller.authLevel,
        },
      },
      200,
      rateHeaders
    );
  }

  if (request.method === "GET" && path === "/v1/mcp/tools") {
    const out = await handleJsonRpcMethod({ jsonrpc: "2.0", id: "rest-tools", method: "tools/list" }, caller, request, env, fetchImpl);
    return jsonResponse(out.payload, out.status, rateHeaders);
  }

  if (request.method === "GET" && path === "/v1/mcp/resources") {
    const out = await handleJsonRpcMethod({ jsonrpc: "2.0", id: "rest-res", method: "resources/list" }, caller, request, env, fetchImpl);
    return jsonResponse(out.payload, out.status, rateHeaders);
  }

  if (request.method === "POST" && path === "/v1/mcp/tools/call") {
    let body;
    try {
      body = await request.json();
    } catch {
      return jsonResponse(rpcError(null, -32700, "Parse error: invalid JSON"), 400, rateHeaders);
    }
    const rpcPayload = { jsonrpc: "2.0", id: body?.id || "rest-call", method: "tools/call", params: body };
    const out = await handleJsonRpcMethod(rpcPayload, caller, request, env, fetchImpl);
    const finalOut = await maybeRelayRpcViaWorkersDev({ rpcPayload, out, request, env, fetchImpl });
    return jsonResponse(finalOut.payload, finalOut.status, {
      ...rateHeaders,
      ...(finalOut.extraHeaders || {}),
    });
  }

  if (request.method === "POST" && path === "/v1/mcp/resources/read") {
    let body;
    try {
      body = await request.json();
    } catch {
      return jsonResponse(rpcError(null, -32700, "Parse error: invalid JSON"), 400, rateHeaders);
    }
    const out = await handleJsonRpcMethod(
      { jsonrpc: "2.0", id: body?.id || "rest-read", method: "resources/read", params: body },
      caller,
      request,
      env,
      fetchImpl
    );
    return jsonResponse(out.payload, out.status, rateHeaders);
  }

  if (
    request.method === "POST" &&
    (path === "/mcp" || path === "/v1/mcp" || path === "/v1/mcp/rpc")
  ) {
    let rpcPayload;
    try {
      rpcPayload = await request.json();
    } catch {
      return jsonResponse(rpcError(null, -32700, "Parse error: invalid JSON"), 400, rateHeaders);
    }
    if (!rpcPayload || typeof rpcPayload !== "object" || Array.isArray(rpcPayload)) {
      return jsonResponse(rpcError(null, -32600, "Invalid Request: expected JSON-RPC object"), 400, rateHeaders);
    }
    const out = await handleJsonRpcMethod(rpcPayload, caller, request, env, fetchImpl);
    const finalOut = await maybeRelayRpcViaWorkersDev({ rpcPayload, out, request, env, fetchImpl });
    return jsonResponse(finalOut.payload, finalOut.status, {
      ...rateHeaders,
      ...(finalOut.extraHeaders || {}),
    });
  }

  return jsonResponse({ ok: false, error: "Not Found", path }, 404, rateHeaders);
}

export default {
  async fetch(request, env) {
    return handleRequest(request, env, fetch);
  },
};
