const ALLOWED_PROVIDERS = new Set(["email", "google.com", "github.com", "apple.com", "facebook.com", "microsoft.com", "yahoo.com", "gc2223.com"]);
const RESERVED_LOCALS = new Set([
  "tantora", "info", "admin", "root", "guest", "support", "security",
  "postmaster", "abuse", "noreply", "no-reply", "agy", "mcp", "api", "www", "mail",
]);
const DEFAULT_GUEST = {
  actor_email: "guest@gc2223.com",
  service_account: "runner-guest@ucp-jp-media-a76f.iam.gserviceaccount.com",
  tier: "guest-readonly",
  mcp_endpoint: "https://gc2223.com/mcp",
  is_guest: true,
};

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function generateTenantBridgeKey(aliasEmail, secret) {
  const normalized = String(aliasEmail || "").toLowerCase().trim();
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret || "gc2223_secret"),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(normalized));
  const hex = [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 24);
  return btoa(normalized).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") + "." + hex;
}

function sanitizeIdentifier(email) {
  const local = String(email || "").split("@")[0].toLowerCase();
  const clean = local.replace(/[^a-z0-9-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 20);
  if (!clean || !/^[a-z]/.test(clean) || clean.length < 2 || RESERVED_LOCALS.has(clean)) {
    let hash = 0;
    const src = String(email || "gc2223");
    for (let i = 0; i < src.length; i++) hash = ((hash << 5) - hash + src.charCodeAt(i)) | 0;
    const suffix = Math.abs(hash).toString(16).padStart(4, "0").slice(0, 4);
    return `user-${suffix}`;
  }
  return clean;
}

function getDb(env) {
  return env.DB || env.GC2223_DB || null;
}

async function ensureOnboardingTable(db) {
  if (!db) return;
  await db.prepare(
    `CREATE TABLE IF NOT EXISTS onboarding_requests (
      request_id TEXT PRIMARY KEY,
      provider TEXT,
      external_email TEXT,
      gc_alias_email TEXT,
      sa_account_id TEXT,
      otp_hash TEXT,
      status TEXT DEFAULT 'pending',
      expires_at TEXT,
      created_at TEXT
    )`
  ).run();
}

async function dispatchOtpMail(env, { to, gcAliasEmail, otp, provider, requestId }) {
  const subject = `[GC2223] 承認コード: ${otp} (${gcAliasEmail} 発行手続き)`;
  const bodyText =
    `プロバイダ (${provider}) での本人確認を受け付けました。\n\n` +
    `発行予定アカウント: ${gcAliasEmail}\n` +
    `承認コード: ${otp}\n` +
    `有効期限: 15分\n\n` +
    `以下のリンクをタップしてブラウザで開くと、自動的に承認が完了します:\nhttps://gc2223.com/onboarding?req=${requestId}&otp=${otp}\n\n（手動入力する場合は https://gc2223.com/onboarding で上記6桁を入力してください）`;

  const drivers = [];
  const db = getDb(env);

  // 1. 既存の ucp-mailbox (inbound_emails) にも記録し、/api/emails で即時確認可能にする
  if (db) {
    try {
      await db.prepare(
        `INSERT INTO inbound_emails (id, recipient, sender, subject, body_text, body_html, otp_code, status, received_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'unread', ?)`
      ).bind(
        crypto.randomUUID(),
        to,
        "info@gc2223.com",
        subject,
        bodyText,
        "",
        otp,
        new Date().toISOString()
      ).run();
      drivers.push("d1-mailbox");
    } catch (_) {}
  }

  // 2. Resend API キー設定時
  if (env.RESEND_API_KEY) {
    await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: "GlobalCommerce2223 <info@gc2223.com>",
        to: [to],
        bcc: ["info@gc2223.com"],
        subject,
        text: bodyText,
      }),
    }).catch(() => {});
    drivers.push("resend");
  } else {
    // 3. MailChannels トランザクション送信フォールバック
    await fetch("https://api.mailchannels.net/tx/v1/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        personalizations: [{ to: [{ email: to }], bcc: [{ email: "info@gc2223.com" }] }],
        from: { email: "info@gc2223.com", name: "GlobalCommerce2223 Gateway" },
        subject,
        content: [{ type: "text/plain", value: bodyText }],
      }),
    }).catch(() => {});
    drivers.push("mailchannels");
  }

  return drivers.join("+");
}

function renderOnboardingHtml() {
  return `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>GC2223 AntiGravity Hub MCP オンボーディング</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #0f172a; color: #f8fafc; display: flex; justify-content: center; padding: 2rem 1rem; margin: 0; }
    .card { background: #1e293b; border: 1px solid #334155; border-radius: 14px; max-width: 480px; width: 100%; padding: 1.75rem; }
    h1 { font-size: 1.2rem; margin: 0 0 0.5rem; }
    p { font-size: 0.85rem; color: #94a3b8; margin: 0 0 1rem; line-height: 1.5; }
    .badge { display: inline-block; font-size: 0.72rem; background: #0f766e; color: #ccfbf1; padding: 0.2rem 0.55rem; border-radius: 999px; margin-bottom: 0.75rem; font-weight: 600; }
    .oauth-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0.55rem; margin-bottom: 1.25rem; }
    .oauth-btn { display: block; text-align: center; text-decoration: none; padding: 0.6rem 0.7rem; border-radius: 8px; border: 1px solid #475569; background: #0f172a; color: #f8fafc; font-size: 0.85rem; font-weight: 600; }
    .oauth-btn:hover { background: #1e3a8a; border-color: #60a5fa; }
    .divider { text-align: center; font-size: 0.75rem; color: #64748b; margin: 0.9rem 0; }
    label { display: block; font-size: 0.8rem; margin-bottom: 0.35rem; color: #cbd5e1; }
    select, input, button { width: 100%; box-sizing: border-box; padding: 0.65rem 0.75rem; border-radius: 8px; border: 1px solid #475569; background: #0f172a; color: #fff; font-size: 0.92rem; margin-bottom: 0.9rem; }
    button { background: #2563eb; border: none; font-weight: 600; cursor: pointer; }
    button:hover { background: #1d4ed8; }
    .hidden { display: none; }
    pre { background: #020617; padding: 0.75rem; border-radius: 8px; font-size: 0.78rem; overflow-x: auto; color: #38bdf8; white-space: pre-wrap; word-break: break-all; }
  </style>
</head>
<body>
  <div class="card">
    <span class="badge">Googleログイン不要・送信元メール登録で即時利用 (月額 $0)</span>
    <h1>AntiGravity Hub メール登録 &amp; @gc2223.com 開始</h1>
    <p>送信元メールアドレスを登録した時点で専用 <code>@gc2223.com</code> アカウントとセッションが即時発行され、Google アカウントログインなしで AntiGravity Hub WebUI・内蔵ローカルCLI・APK をすぐ利用できます。</p>
    <div id="direct-register" style="margin-bottom:1.1rem;padding:0.9rem;border-radius:10px;background:#0b1224;border:1px solid #38bdf8;">
      <label>送信元メールアドレス（即座に Hub WebUI へログイン）</label>
      <input id="directEmail" type="email" placeholder="you@example.com または yourname@gc2223.com" required />
      <label>希望する @gc2223.com アカウント名（任意・空欄なら自動割当）</label>
      <input id="directAlias" type="text" placeholder="例: mituru (→ mituru@gc2223.com)" />
      <button onclick="registerEmailDirect()" style="background:#0ea5e9;color:#020617;margin-bottom:0.35rem;">送信元メールを登録して AntiGravity Hub を即時起動</button>
    </div>
    <div class="divider">―― または 6 桁 OTP 確認 / 任意外部プロバイダ連携 ――</div>
    <div id="step1">
      <label>登録方式</label>
      <select id="provider">
        <option value="email">送信元メールアドレス直接登録 (Google不要)</option>
        <option value="google.com">Google</option>
        <option value="github.com">GitHub</option>
        <option value="apple.com">Apple</option>
        <option value="facebook.com">Meta (Facebook)</option>
      </select>
      <label>登録メールアドレス</label>
      <input id="email" type="email" placeholder="you@example.com" required />
      <button onclick="startOnboarding()">info@gc2223.com から承認コードを送信</button>
    </div>
    <div id="step2" class="hidden">
      <label>発行予定 @gc2223.com テナント</label>
      <input id="aliasPreview" type="text" readonly />
      <label>メールに届いた 6 桁の承認コード（iOS / macOS / Android 自動補完対応）</label>
      <input id="otp" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="123456" />
      <button onclick="verifyOnboarding()">承認して @gc2223.com Hub セッションを起動</button>
    </div>
    <div id="afterActions" class="hidden" style="display:none;gap:0.5rem;margin-bottom:0.9rem;">
      <a class="oauth-btn" style="background:#0ea5e9;color:#020617;border:none;" href="/hub">🚀 AntiGravity Hub WebUI (/hub) を開く</a>
      <a id="apkDeepLink" class="oauth-btn" href="/hub">📱 AntiGravity Hub APK で開く</a>
    </div>
    <div class="divider">―― オプション外部連携ログイン (任意) ――</div>
    <div class="oauth-grid">
      <a class="oauth-btn" href="/auth/login?next=hub_web">Google 連携</a>
      <a class="oauth-btn" href="/auth/github/login?next=hub_web">GitHub 連携</a>
      <a class="oauth-btn" href="/auth/apple/login?next=hub_web">Apple 連携</a>
      <a class="oauth-btn" href="/auth/meta/login?next=hub_web">Meta 連携</a>
    </div>
    <pre id="log">未認証デフォルト: guest@gc2223.com (MCP: https://gc2223.com/mcp)</pre>
  </div>
  <script>
    let reqId = "";
    function showHubLaunchActions(data) {
      const box = document.getElementById("afterActions");
      const apkLink = document.getElementById("apkDeepLink");
      if (box) box.style.display = "grid";
      if (apkLink && data?.deep_link) apkLink.href = data.deep_link;
    }
    async function registerEmailDirect() {
      const senderEmail = document.getElementById("directEmail").value.trim();
      const desiredAlias = document.getElementById("directAlias").value.trim();
      const res = await fetch("/hub/api/register-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ senderEmail, desiredAlias })
      });
      const data = await res.json();
      document.getElementById("log").textContent = JSON.stringify(data, null, 2);
      if (data.ok) {
        showHubLaunchActions({ deep_link: data.deepLink });
        window.location.href = "/hub";
      }
    }
    async function startOnboarding() {
      const provider = document.getElementById("provider").value;
      const email = document.getElementById("email").value.trim();
      const res = await fetch("/api/onboarding/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider, email })
      });
      const data = await res.json();
      document.getElementById("log").textContent = JSON.stringify(data, null, 2);
      if (data.ok) {
        reqId = data.request_id;
        document.getElementById("aliasPreview").value = data.gc_alias_email;
        document.getElementById("step1").classList.add("hidden");
        document.getElementById("step2").classList.remove("hidden");
      }
    }
    async function verifyOnboarding() {
      const otp = document.getElementById("otp").value.trim();
      const res = await fetch("/api/onboarding/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ request_id: reqId, otp })
      });
      const data = await res.json();
      document.getElementById("log").textContent = JSON.stringify(data, null, 2);
      if (data.ok) {
        showHubLaunchActions(data);
      }
    }
    window.addEventListener("DOMContentLoaded", () => {
      const q = new URLSearchParams(location.search);
      const qProvider = q.get("provider");
      if (qProvider) {
        const sel = document.getElementById("provider");
        for (const opt of sel.options) {
          if (opt.value === qProvider) sel.value = qProvider;
        }
      }
      const qEmail = q.get("email");
      if (qEmail) {
        const dEl = document.getElementById("directEmail");
        const eEl = document.getElementById("email");
        if (dEl) dEl.value = qEmail;
        if (eEl) eEl.value = qEmail;
      }
      const qReq = q.get("req");
      const qOtp = q.get("otp");
      if (qReq && qOtp) {
        reqId = qReq;
        document.getElementById("step1").classList.add("hidden");
        document.getElementById("step2").classList.remove("hidden");
        document.getElementById("aliasPreview").value = "リンクから自動照合中...";
        document.getElementById("otp").value = qOtp;
        verifyOnboarding();
      }
    });
  </script>
</body>
</html>`;
}

export async function handleOnboardingHttp(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname;

  if (request.method === "GET" && (path === "/onboarding" || path === "/join")) {
    return new Response(renderOnboardingHtml(), {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
    });
  }

  if (request.method === "GET" && path === "/api/identity/resolve") {
    const id = (url.searchParams.get("id") || "").toLowerCase().replace(/[^a-z0-9-]/g, "");
    const extEmail = (url.searchParams.get("email") || "").toLowerCase().trim();
    if ((!id || id === "guest") && !extEmail) {
      return Response.json({ ok: true, ...DEFAULT_GUEST });
    }
    const db = getDb(env);
    if (db) {
      await ensureOnboardingTable(db);
      const row = extEmail
        ? await db.prepare(
            "SELECT gc_alias_email, sa_account_id, provider, status FROM onboarding_requests WHERE LOWER(external_email) = ? AND status IN ('verified', 'provisioned') ORDER BY created_at DESC LIMIT 1"
          ).bind(extEmail).first()
        : await db.prepare(
            "SELECT gc_alias_email, sa_account_id, provider, status FROM onboarding_requests WHERE (sa_account_id = ? OR LOWER(gc_alias_email) = ?) AND status IN ('verified', 'provisioned') ORDER BY created_at DESC LIMIT 1"
          ).bind(`runner-${id}`, `${id}@gc2223.com`).first();
      if (row) {
        return Response.json({
          ok: true,
          actor_email: row.gc_alias_email,
          provider: row.provider || "google.com",
          tier: row.status === "provisioned" ? "tier2-dedicated-sa" : "tier0-managed-zero-start",
          gcp_sa_provisioned: row.status === "provisioned",
          service_account: `${row.sa_account_id}@ucp-jp-media-a76f.iam.gserviceaccount.com`,
          mcp_endpoint: "https://gc2223.com/mcp",
          is_guest: false,
        });
      }
    }
    return Response.json({ ok: true, ...DEFAULT_GUEST });
  }

  if (request.method === "POST" && path === "/api/onboarding/start") {
    const body = await request.json().catch(() => ({}));
    const provider = String(body.provider || "email").trim().toLowerCase() || "email";
    const email = String(body.email || "").trim().toLowerCase();

    if (!ALLOWED_PROVIDERS.has(provider)) {
      return Response.json(
        {
          ok: false,
          error: "Provider must be email, google.com, github.com, apple.com, or facebook.com.",
        },
        { status: 403 }
      );
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return Response.json({ ok: false, error: "Valid email address is required." }, { status: 400 });
    }

    const cleanId = sanitizeIdentifier(email);
    const gcAliasEmail = `${cleanId}@gc2223.com`;
    const saAccountId = `runner-${cleanId}`;
    const otp = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
    const otpHash = await sha256Hex(otp);
    const requestId = crypto.randomUUID();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 15 * 60 * 1000).toISOString();

    const db = getDb(env);
    if (db) {
      await ensureOnboardingTable(db);
      const since = new Date(now.getTime() - 10 * 60 * 1000).toISOString();
      const recent = await db.prepare(
        "SELECT COUNT(*) AS n FROM onboarding_requests WHERE external_email = ? AND created_at > ?"
      ).bind(email, since).first();
      if ((recent?.n ?? 0) >= 3) {
        return Response.json({ ok: false, error: "短時間に何度も要求されました。しばらくしてからお試しください。" }, { status: 429 });
      }
      await db.prepare(
        `INSERT INTO onboarding_requests
         (request_id, provider, external_email, gc_alias_email, sa_account_id, otp_hash, status, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
      ).bind(requestId, provider, email, gcAliasEmail, saAccountId, otpHash, expiresAt, now.toISOString()).run();
    }

    const mailDriver = await dispatchOtpMail(env, { to: email, gcAliasEmail, otp, provider, requestId });

    return Response.json({
      ok: true,
      request_id: requestId,
      provider,
      tier: "tier0-managed-zero-start",
      gcp_required: false,
      gc_alias_email: gcAliasEmail,
      mcp_endpoint: "https://gc2223.com/mcp",
      mail_driver: mailDriver,
      expires_at: expiresAt,
    });
  }

  if (request.method === "POST" && path === "/api/onboarding/verify") {
    const body = await request.json().catch(() => ({}));
    const requestId = String(body.request_id || "").trim();
    const otp = String(body.otp || "").trim();
    const requestDedicatedSa = body.upgrade_dedicated_sa === true;

    const db = getDb(env);
    if (!db) {
      return Response.json({ ok: false, error: "D1 database binding is not configured." }, { status: 500 });
    }
    await ensureOnboardingTable(db);

    const row = await db.prepare(
      "SELECT * FROM onboarding_requests WHERE request_id = ? AND status = 'pending'"
    ).bind(requestId).first();

    if (!row) {
      return Response.json({ ok: false, error: "Invalid or already verified request_id." }, { status: 404 });
    }
    if (new Date(row.expires_at) < new Date()) {
      return Response.json({ ok: false, error: "OTP has expired." }, { status: 410 });
    }

    await db.prepare(
      "CREATE TABLE IF NOT EXISTS onboarding_attempts (request_id TEXT PRIMARY KEY, n INTEGER NOT NULL DEFAULT 0)"
    ).run();
    const att = await db.prepare("SELECT n FROM onboarding_attempts WHERE request_id = ?").bind(requestId).first();
    if ((att?.n ?? 0) >= 5) {
      return Response.json({ ok: false, error: "試行回数の上限に達しました。最初からやり直してください。" }, { status: 429 });
    }

    const inputHash = await sha256Hex(otp);
    if (inputHash !== row.otp_hash) {
      await db.prepare(
        "INSERT INTO onboarding_attempts (request_id, n) VALUES (?, 1) ON CONFLICT(request_id) DO UPDATE SET n = n + 1"
      ).bind(requestId).run();
      return Response.json({ ok: false, error: "OTP mismatch." }, { status: 401 });
    }

    await db.prepare(
      "UPDATE onboarding_requests SET status = 'verified' WHERE request_id = ?"
    ).bind(requestId).run();

    const secret = env?.MCP_PROXY_TOKEN || env?.SESSION_SECRET;
    if (!secret) {
      return Response.json({ ok: false, error: "Server secret is not configured." }, { status: 500 });
    }
    const mcpBridgeKey = await generateTenantBridgeKey(row.gc_alias_email, secret);
    const tenantKey = row.gc_alias_email.split("@")[0];
    const saEmail = `${row.sa_account_id}@ucp-jp-media-a76f.iam.gserviceaccount.com`;
    const exchangeCode = `hub_${crypto.randomUUID().replace(/-/g, "")}`;
    const deepLink = `antigravity://auth/callback?code=${encodeURIComponent(exchangeCode)}`;
    const sub = `email:${row.gc_alias_email}`;

    // APK 連携用のワンタイム交換コードを保存（Googleログイン不要で APK へそのままログイン可能）
    await db.prepare(
      `CREATE TABLE IF NOT EXISTS agy_configs (
        key TEXT PRIMARY KEY,
        value TEXT,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )`
    ).run().catch(() => {});
    await db.prepare(
      "INSERT OR REPLACE INTO agy_configs (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)"
    ).bind(
      `hub_code:${exchangeCode}`,
      JSON.stringify({
        email: row.external_email,
        sub,
        provider: row.provider || "email",
        role: "Tenant (Email Verified)",
        tier: "tier0-email-direct",
        tenantAlias: row.gc_alias_email,
        accessToken: "",
        idToken: "",
        githubAccessToken: "",
        bridgeKey: mcpBridgeKey,
        mcpUrl: "https://gc2223.com/mcp",
        expiresAt: Date.now() + 300_000,
      })
    ).run().catch(() => {});

    // Tier 0 Managed Zero-Start は GCP SA クォータを消費せず即稼働（SA 払い出しは明示的な昇格要求時のみ）
    if (requestDedicatedSa) {
      const tfCmd = `bash ~/gc2223_workspace/terraform_master/provision-tenant.sh "${tenantKey}" "${row.external_email}" "${row.provider}" "${row.gc_alias_email}"`;
      await db.prepare(
        "INSERT INTO agy_tasks (user_email, mode, prompt, status) VALUES ('17crown2223@gmail.com', 'bash', ?, 'pending')"
      ).bind(tfCmd).run().catch(() => {});
    }

    const hubSessionPayload = {
      email: row.external_email,
      sub,
      provider: row.provider || "email",
      role: "Tenant (Email Verified)",
      tier: "tier0-email-direct",
      tenantAlias: row.gc_alias_email,
      isAdmin: false,
    };

    return Response.json(
      {
        ok: true,
        status: "verified",
        tier: "tier0-email-direct",
        gcp_required: false,
        google_login_required: false,
        gcp_sa_consumed: 0,
        provider: row.provider || "email",
        sender_email: row.external_email,
        gc_alias_email: row.gc_alias_email,
        hub_web_url: "https://gc2223.com/hub",
        exchange_code: exchangeCode,
        deep_link: deepLink,
        mcp_endpoint: "https://gc2223.com/mcp",
        mcp_headers: {
          "X-Virtual-Alias": row.gc_alias_email,
        },
        mcp_bridge_key: mcpBridgeKey,
        dedicated_sa_candidate: saEmail,
        next_step:
          "Googleログインは不要です。そのまま https://gc2223.com/hub を開いて WebUI・内蔵ローカルCLI を利用できます。",
        message: "OTP verified. AntiGravity Hub WebUI session is active immediately without Google login.",
      },
      {
        headers: {
          "X-Hub-Session-Init": JSON.stringify(hubSessionPayload),
        },
      }
    );
  }

  return null;
}