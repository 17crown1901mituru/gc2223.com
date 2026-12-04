import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";

// Minimal in-memory D1 mock supporting onboarding_requests, agy_configs, agy_vfs, agy_tasks, inbound_emails
function createMockD1() {
  const onboarding = [];
  const configs = new Map();
  const vfs = new Map(); // `${user_email}::${filename}` -> { user_email, filename, content, updated_at }
  const tasks = [];
  const inbound = [];
  const legacyEmails = [];
  let taskIdSeq = 1;

  function makeStmt(sql) {
    const s = String(sql || "").trim();
    const bindParams = [];
    const stmt = {
      bind(...args) {
        bindParams.push(...args);
        return stmt;
      },
      async run() {
        const lower = s.toLowerCase();
        if (lower.startsWith("create table") || lower.startsWith("alter table")) {
          return { success: true, meta: {} };
        }
        if (lower.startsWith("insert into onboarding_requests")) {
          const [request_id, provider, external_email, gc_alias_email, sa_account_id, ...rest] = bindParams;
          if (lower.includes("'email-direct-registered'")) {
            onboarding.push({
              request_id,
              provider,
              external_email,
              gc_alias_email,
              sa_account_id,
              otp_hash: "email-direct-registered",
              status: "verified",
              expires_at: rest[0],
              created_at: rest[1],
            });
          } else {
            const [otp_hash, expires_at, created_at] = rest;
            onboarding.push({
              request_id,
              provider,
              external_email,
              gc_alias_email,
              sa_account_id,
              otp_hash,
              status: "pending",
              expires_at,
              created_at,
            });
          }
          return { success: true, meta: {} };
        }
        if (lower.startsWith("update onboarding_requests set status = 'verified'")) {
          const [requestId] = bindParams;
          const row = onboarding.find((r) => r.request_id === requestId);
          if (row) row.status = "verified";
          return { success: true, meta: {} };
        }
        if (lower.startsWith("insert or replace into agy_configs")) {
          configs.set(bindParams[0], bindParams[1]);
          return { success: true, meta: {} };
        }
        if (lower.startsWith("delete from agy_configs")) {
          configs.delete(bindParams[0]);
          return { success: true, meta: {} };
        }
        if (lower.startsWith("insert into agy_vfs")) {
          const [user_email, filename, content] = bindParams;
          vfs.set(`${user_email}::${filename}`, {
            user_email,
            filename,
            content,
            updated_at: new Date().toISOString(),
          });
          return { success: true, meta: {} };
        }
        if (lower.startsWith("delete from agy_vfs")) {
          const [user_email, filename] = bindParams;
          vfs.delete(`${user_email}::${filename}`);
          return { success: true, meta: {} };
        }
        if (lower.startsWith("insert into agy_tasks")) {
          const [user_email, mode, prompt, output, status] = bindParams;
          const id = taskIdSeq++;
          tasks.push({ id, user_email, mode, prompt, output: output || "", status: status || "done", updated_at: new Date().toISOString() });
          return { success: true, meta: { last_row_id: id } };
        }
        if (lower.startsWith("insert into inbound_emails")) {
          inbound.push([...bindParams]);
          return { success: true, meta: {} };
        }
        if (lower.startsWith("insert into emails")) {
          legacyEmails.push([...bindParams]);
          return { success: true, meta: {} };
        }
        return { success: true, meta: {} };
      },
      async first() {
        const lower = s.toLowerCase();
        if (lower.includes("from onboarding_requests")) {
          if (lower.includes("where request_id = ?")) {
            return onboarding.find((r) => r.request_id === bindParams[0] && r.status === "pending") || null;
          }
          if (lower.includes("lower(external_email) = ? or lower(gc_alias_email) = ?")) {
            const e = String(bindParams[0] || "").toLowerCase();
            const a = String(bindParams[1] || "").toLowerCase();
            const matches = onboarding.filter(
              (r) =>
                (r.status === "verified" || r.status === "provisioned") &&
                (r.external_email.toLowerCase() === e || r.gc_alias_email.toLowerCase() === a)
            );
            return matches[matches.length - 1] || null;
          }
          if (lower.includes("lower(gc_alias_email) = ?")) {
            const a = String(bindParams[0] || "").toLowerCase();
            return onboarding.find((r) => r.gc_alias_email.toLowerCase() === a && (r.status === "verified" || r.status === "provisioned")) || null;
          }
          if (lower.includes("lower(external_email) = ?")) {
            const e = String(bindParams[0] || "").toLowerCase();
            return onboarding.find((r) => r.external_email.toLowerCase() === e && (r.status === "verified" || r.status === "provisioned")) || null;
          }
        }
        if (lower.includes("from agy_configs")) {
          const v = configs.get(bindParams[0]);
          return v !== undefined ? { value: v } : null;
        }
        if (lower.includes("from agy_vfs") && lower.includes("count(*)")) {
          const owner = bindParams[0];
          const rows = [...vfs.values()].filter((r) => r.user_email === owner);
          return { cnt: rows.length, bytes: rows.reduce((a, b) => a + b.content.length, 0) };
        }
        if (lower.includes("from agy_vfs") && lower.includes("filename = ?")) {
          const row = vfs.get(`${bindParams[0]}::${bindParams[1]}`);
          return row ? { ...row } : null;
        }
        return null;
      },
      async all() {
        const lower = s.toLowerCase();
        if (lower.includes("from agy_vfs")) {
          const owner = bindParams[0];
          const results = [...vfs.values()]
            .filter((r) => r.user_email === owner)
            .sort((a, b) => a.filename.localeCompare(b.filename))
            .map((r) => ({ filename: r.filename, content: r.content, size: r.content.length, updated_at: r.updated_at }));
          return { results };
        }
        if (lower.includes("from agy_tasks")) {
          const owner = bindParams[0];
          const results = tasks.filter((t) => t.user_email === owner).reverse();
          return { results };
        }
        if (lower.includes("from inbound_emails") && lower.includes("group by")) {
          const map = new Map();
          for (const row of inbound) {
            const addr = String(row[1] || "").toLowerCase().trim();
            if (!addr) continue;
            map.set(addr, (map.get(addr) || 0) + 1);
          }
          return { results: [...map.entries()].map(([address, cnt]) => ({ address, cnt, latest_at: new Date().toISOString() })) };
        }
        if (lower.includes("from emails") && lower.includes("group by")) {
          const map = new Map();
          for (const row of legacyEmails) {
            const addr = String(row[1] || "").toLowerCase().trim();
            if (!addr) continue;
            map.set(addr, (map.get(addr) || 0) + 1);
          }
          return { results: [...map.entries()].map(([address, cnt]) => ({ address, cnt, latest_at: new Date().toISOString() })) };
        }
        return { results: [] };
      },
    };
    return stmt;
  }

  return {
    _state: { onboarding, configs, vfs, tasks, inbound, legacyEmails },
    prepare: makeStmt,
    async batch(stmts) {
      const out = [];
      for (const st of stmts) out.push(await st.run());
      return out;
    },
  };
}

function createEnv(db) {
  return {
    DB: db,
    SESSION_SECRET: "test-session-secret-0123456789abcdef",
    MCP_PROXY_TOKEN: "test-proxy-token-0123456789abcdef",
    GOOGLE_CLIENT_ID: "test-google-client-id",
    GOOGLE_CLIENT_SECRET: "test-google-client-secret",
    CF_API_TOKEN: "",
    RESEND_API_KEY: "",
    ANTIGRAVITY_MCP: {
      async fetch(req) {
        const url = new URL(req.url);
        if (url.pathname === "/health") {
          return Response.json({ ok: true, version: "3.6.0", service: "antigravity-stateless-mcp" });
        }
        if (url.pathname === "/v1/hub/download") {
          return new Response("MOCK_APK_BYTES", {
            status: 200,
            headers: { "Content-Type": "application/vnd.android.package-archive" },
          });
        }
        if (url.pathname === "/mcp") {
          return Response.json({
            jsonrpc: "2.0",
            id: "1",
            result: {
              content: [{ type: "text", text: JSON.stringify({ virtualAlias: req.headers.get("X-Virtual-Alias") }) }],
            },
          });
        }
        return Response.json({ ok: true });
      },
    },
  };
}

const bundlePath = process.env.FLAREWORKER_BUNDLE_PATH;

test("Email registration immediately grants Hub WebUI session, standalone Local CLI, and APK download without Google login", async (t) => {
  if (!bundlePath) {
    t.skip("FLAREWORKER_BUNDLE_PATH not set");
    return;
  }
  const mod = await import(pathToFileURL(path.resolve(bundlePath)).href);
  const worker = mod.default;
  const db = createMockD1();
  const env = createEnv(db);
  const ctx = { waitUntil() {} };

  // 1. Register sender email directly (NO Google OAuth)
  const regRes = await worker.fetch(
    new Request("https://gc2223.com/hub/api/register-email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ senderEmail: "hanako@example.com", desiredAlias: "hanako" }),
    }),
    env,
    ctx
  );
  assert.equal(regRes.status, 200);
  const regJson = await regRes.json();
  assert.equal(regJson.ok, true);
  assert.equal(regJson.email, "hanako@example.com");
  assert.equal(regJson.tenantAlias, "hanako@gc2223.com");
  assert.equal(regJson.googleLoginRequired, false);
  assert.ok(regJson.bridgeKey);
  assert.ok(regJson.exchangeCode.startsWith("hub_"));

  const setCookie = regRes.headers.get("Set-Cookie") || "";
  assert.ok(setCookie.includes("gc_hub_session="), "Must set gc_hub_session signed cookie immediately");
  const cookieHeader = setCookie.split(";")[0];

  // 2. Access /hub WebUI using the email-registered cookie (NO Google redirect!)
  const hubRes = await worker.fetch(
    new Request("https://gc2223.com/hub", {
      headers: { Cookie: cookieHeader },
    }),
    env,
    ctx
  );
  assert.equal(hubRes.status, 200);
  const hubHtml = await hubRes.text();
  assert.ok(hubHtml.includes("hanako@gc2223.com"));
  assert.ok(hubHtml.includes("hanako@example.com"));
  assert.ok(hubHtml.includes("ローカルCLI (単体動作)"));

  // 3. Download APK directly with email-registered session (NO Google login redirect!)
  const apkRes = await worker.fetch(
    new Request("https://gc2223.com/hub/download/latest.apk", {
      headers: { Cookie: cookieHeader },
    }),
    env,
    ctx
  );
  assert.equal(apkRes.status, 200);
  assert.equal(await apkRes.text(), "MOCK_APK_BYTES");

  // 4. Unauthenticated APK download redirects to /hub?register=1 (NOT /auth/login!)
  const unauthApkRes = await worker.fetch(
    new Request("https://gc2223.com/hub/download/latest.apk"),
    env,
    ctx
  );
  assert.equal(unauthApkRes.status, 302);
  assert.ok((unauthApkRes.headers.get("Location") || "").startsWith("/hub?register=1"));

  // 5. Execute standalone Local CLI commands (write, cat, ls, grep, json, sha256) with ZERO external workflows
  const execCli = async (command, authHeaders) => {
    const r = await worker.fetch(
      new Request("https://gc2223.com/hub/api/cli/exec", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({ command }),
      }),
      env,
      ctx
    );
    return r.json();
  };

  const wRes = await execCli("write plan.txt Zero Workflow Local CLI", { Cookie: cookieHeader });
  assert.equal(wRes.ok, true);
  assert.equal(wRes.tenantAlias, "hanako@gc2223.com");

  const cRes = await execCli("cat plan.txt", { Authorization: `Bearer ${regJson.bridgeKey}` });
  assert.equal(cRes.ok, true);
  assert.equal(cRes.output, "Zero Workflow Local CLI");

  const gRes = await execCli("grep Workflow", { Authorization: `Bearer ${regJson.bridgeKey}` });
  assert.equal(gRes.ok, true);
  assert.ok(gRes.output.includes("plan.txt:1: Zero Workflow Local CLI"));

  const whoRes = await execCli("whoami", { Cookie: cookieHeader });
  assert.equal(whoRes.ok, true);
  assert.ok(whoRes.output.includes("hanako@example.com"));
  assert.ok(whoRes.output.includes("hanako@gc2223.com"));

  // 6. APK exchange code works without Google accessToken
  const exRes = await worker.fetch(
    new Request("https://gc2223.com/auth/hub-exchange", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: regJson.exchangeCode }),
    }),
    env,
    ctx
  );
  assert.equal(exRes.status, 200);
  const exJson = await exRes.json();
  assert.equal(exJson.ok, true);
  assert.equal(exJson.email, "hanako@example.com");
  assert.equal(exJson.tenantAlias, "hanako@gc2223.com");
  assert.equal(exJson.provider, "email");
  assert.equal(exJson.accessToken, "");
});

test("OTP onboarding (/api/onboarding/verify) also issues gc_hub_session cookie directly without Google login", async (t) => {
  if (!bundlePath) {
    t.skip("FLAREWORKER_BUNDLE_PATH not set");
    return;
  }
  const mod = await import(pathToFileURL(path.resolve(bundlePath)).href);
  const worker = mod.default;
  const db = createMockD1();
  const env = createEnv(db);
  const ctx = { waitUntil() {} };

  const startRes = await worker.fetch(
    new Request("https://gc2223.com/api/onboarding/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "email", email: "ken@example.com" }),
    }),
    env,
    ctx
  );
  assert.equal(startRes.status, 200);
  const startJson = await startRes.json();
  assert.equal(startJson.ok, true);
  assert.equal(startJson.gc_alias_email, "ken@gc2223.com");

  // Extract OTP recorded into D1 inbound_emails
  const otpCode = db._state.inbound[0]?.[6];
  assert.ok(otpCode && otpCode.length === 6);

  const verifyRes = await worker.fetch(
    new Request("https://gc2223.com/api/onboarding/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ request_id: startJson.request_id, otp: otpCode }),
    }),
    env,
    ctx
  );
  assert.equal(verifyRes.status, 200);
  const verifySetCookie = verifyRes.headers.get("Set-Cookie") || "";
  assert.ok(verifySetCookie.includes("gc_hub_session="), "OTP verification must set gc_hub_session cookie");
  assert.equal(verifyRes.headers.get("X-Hub-Session-Init"), null, "Internal header must be stripped");

  const verifyJson = await verifyRes.json();
  assert.equal(verifyJson.ok, true);
  assert.equal(verifyJson.google_login_required, false);
  assert.equal(verifyJson.gc_alias_email, "ken@gc2223.com");
});

test("Domain detection, auto-login matrix, portal contact registration, and mail worker connections work without forcing Google login", async (t) => {
  if (!bundlePath) {
    t.skip("FLAREWORKER_BUNDLE_PATH not set");
    return;
  }
  const mod = await import(pathToFileURL(path.resolve(bundlePath)).href);
  const worker = mod.default;
  const db = createMockD1();
  const broadcasts = [];
  const env = {
    ...createEnv(db),
    MAIL_HUB: {
      idFromName: () => "global",
      get: () => ({
        async fetch(_url, init) {
          broadcasts.push(JSON.parse(init.body));
          return new Response("ok");
        },
      }),
    },
  };
  const ctx = { waitUntil(p) { return p; } };

  // 1. Detect iCloud / GitHub / Meta / Google domains without Google login
  for (const [email, expectedProvider, expectedNativeAuto] of [
    ["alice@icloud.com", "apple.com", false],
    ["dev@users.noreply.github.com", "github.com", true],
    ["ops@meta.com", "facebook.com", true],
    ["user@gmail.com", "google.com", true],
  ]) {
    const detRes = await worker.fetch(
      new Request(`https://gc2223.com/api/identity/detect?email=${encodeURIComponent(email)}&mx=0`),
      env,
      ctx
    );
    assert.equal(detRes.status, 200);
    const detJson = await detRes.json();
    assert.equal(detJson.ok, true);
    assert.equal(detJson.googleLoginRequired, false);
    assert.equal(detJson.profile.provider, expectedProvider);
    assert.equal(detJson.profile.autoLogin.hasNativeAutoLogin, expectedNativeAuto);
    assert.ok(detJson.profile.workflows.length >= 2);
  }

  // 2. Portal homepage (/) includes account registration, auto-login matrix, and mail worker connection UI without forcing Google login
  const homeRes = await worker.fetch(new Request("https://gc2223.com/"), env, ctx);
  assert.equal(homeRes.status, 200);
  const homeHtml = await homeRes.text();
  assert.ok(homeHtml.includes("Googleログイン不要"));
  assert.ok(homeHtml.includes("portalAccountEmail"));
  assert.ok(homeHtml.includes("/api/mail-workers"));
  assert.ok(homeHtml.includes("agy@gc2223.com"));

  // 3. POST /api/contact with iCloud email simultaneously registers @gc2223.com account, sets gc_hub_session cookie, connects mail workers, and orchestrates MCP
  const contactRes = await worker.fetch(
    new Request("https://gc2223.com/api/contact", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        company: "満テスト株式会社",
        name: "テスト太郎",
        email: "taro.icloud@icloud.com",
        phone: "090-1234-5678",
        address: "石川県金沢市テスト1-1",
        category: "業務案内・サービス資料の請求",
        message: "iCloudアカウントからワークフロー連携希望",
        registerAccount: true,
        desiredAlias: "taro-icloud",
        mailWorkers: ["info@gc2223.com", "agy@gc2223.com", "hub@gc2223.com", "ollama@gc2223.com", "tenant"],
        resolveMx: false,
      }),
    }),
    env,
    ctx
  );
  assert.equal(contactRes.status, 200);
  const contactCookie = contactRes.headers.get("Set-Cookie") || "";
  assert.ok(contactCookie.includes("gc_hub_session="), "Contact registration must issue gc_hub_session cookie");
  const contactJson = await contactRes.json();
  assert.equal(contactJson.ok, true);
  assert.equal(contactJson.googleLoginRequired, false);
  assert.equal(contactJson.domainProfile.provider, "apple.com");
  assert.equal(contactJson.account.registered, true);
  assert.equal(contactJson.account.tenantAlias, "taro-icloud@gc2223.com");
  assert.equal(contactJson.account.provider, "apple.com");
  const connectedAddrs = contactJson.connectedMailWorkers.map((w) => w.address);
  assert.ok(connectedAddrs.includes("info@gc2223.com"));
  assert.ok(connectedAddrs.includes("agy@gc2223.com"));
  assert.ok(connectedAddrs.includes("hub@gc2223.com"));
  assert.ok(connectedAddrs.includes("ollama@gc2223.com"));
  assert.ok(connectedAddrs.includes("taro-icloud@gc2223.com"));
  assert.ok(broadcasts.length >= 5, "MAIL_HUB must broadcast to realtime WebSocket subscribers");
  assert.ok(db._state.legacyEmails.length >= 2, "emails table must be synced for info@ and ollama@");

  // 4. GET /api/mail-workers reflects delivered counts across connected workers
  const mwRes = await worker.fetch(new Request("https://gc2223.com/api/mail-workers"), env, ctx);
  assert.equal(mwRes.status, 200);
  const mwJson = await mwRes.json();
  assert.equal(mwJson.ok, true);
  const infoWorker = mwJson.workers.find((w) => w.address === "info@gc2223.com");
  const agyWorker = mwJson.workers.find((w) => w.address === "agy@gc2223.com");
  assert.ok(infoWorker && infoWorker.messageCount >= 1);
  assert.ok(agyWorker && agyWorker.messageCount >= 1);

  // 5. POST /api/identity/orchestrate executes domain workflow without Google login
  const orchRes = await worker.fetch(
    new Request("https://gc2223.com/api/identity/orchestrate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "dev@users.noreply.github.com",
        workflowId: "github_cloud_actions_orchestration",
        resolveMx: false,
      }),
    }),
    env,
    ctx
  );
  assert.equal(orchRes.status, 200);
  const orchJson = await orchRes.json();
  assert.equal(orchJson.ok, true);
  assert.equal(orchJson.profile.provider, "github.com");
  assert.equal(orchJson.registration.provider, "github.com");
  assert.equal(orchJson.mailWorkerDispatched, "scp-mcp@gc2223.com");
});
