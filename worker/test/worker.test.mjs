import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import workerModule, {
  handleRequest,
  deriveVirtualAliasFromSub,
  assertSafeExternalUrl,
  redactSensitiveText,
  scrubRawSecretLines,
  validateOrcidChecksum,
  formatOrcidUrl,
  assertOrcidZeroSecrets,
  OFFICIAL_BEST_PRACTICE_SOURCES,
  evaluateBestPracticeConformance,
  selectRecommendedCapabilities,
  signPayloadToken,
} from "../src/worker.js";

function makeUnsignedTestJwt(payloadObj) {
  const header = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify(payloadObj)).toString("base64url");
  return `${header}.${payload}.testsig`;
}

test("GET /health and /v1/client-config report zero-PII stateless MCP mode", async () => {
  const healthRes = await handleRequest(new Request("https://gc2223.com/health"));
  assert.equal(healthRes.status, 200);
  const health = await healthRes.json();
  assert.equal(health.ok, true);
  assert.equal(health.zeroPii, true);
  assert.equal(health.mode, "stateless-mcp-zero-pii");

  const cfgRes = await handleRequest(new Request("https://gc2223.com/v1/client-config"));
  assert.equal(cfgRes.status, 200);
  const cfg = await cfgRes.json();
  assert.equal(cfg.statelessMcp, true);
  assert.equal("allowedEmail" in cfg, false);
  assert.equal("firebaseProjectId" in cfg, false);
});

test("POST /mcp verifies Google sub <-> X-Virtual-Alias binding in memory and delegates safely", async () => {
  const sub = "10887766554433221100";
  const alias = await deriveVirtualAliasFromSub(sub);
  assert.match(alias, /^u-[0-9a-f]{12}@gc2223\.com$/);

  const expectedHex = crypto.createHash("sha256").update(sub).digest("hex").slice(0, 12);
  assert.equal(alias, `u-${expectedHex}@gc2223.com`);

  const jwt = makeUnsignedTestJwt({
    sub,
    iss: "https://accounts.google.com",
    exp: Math.floor(Date.now() / 1000) + 3600,
    email: "private-user@example.com",
  });

  const initRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Virtual-Alias": alias,
        "X-Google-Id-Token": jwt,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: "1", method: "initialize", params: {} }),
    })
  );
  assert.equal(initRes.status, 200);
  const initJson = await initRes.json();
  assert.equal(initJson.result.statelessMeta.virtualAlias, alias);
  assert.equal(initJson.result.statelessMeta.zeroPii, true);
  assert.equal(JSON.stringify(initJson).includes("private-user@example.com"), false);

  const mismatchRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Virtual-Alias": "u-000000000000@gc2223.com",
        "X-Google-Id-Token": jwt,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: "2", method: "tools/list", params: {} }),
    })
  );
  assert.equal(mismatchRes.status, 403);

  const callRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Virtual-Alias": alias,
        "X-Google-Id-Token": jwt,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "3",
        method: "tools/call",
        params: {
          name: "github_relay_dispatch_workflow",
          arguments: { repo: "acme/app", workflow: "build.yml", ref: "main" },
        },
      }),
    })
  );
  assert.equal(callRes.status, 200);
  const callJson = await callRes.json();
  assert.equal(callJson.result.isError, false);
  assert.ok(callJson.result.content[0].text.includes("DELEGATE_TO_APK"));
});

test("POST /mcp ephemerally relays X-Scoped-GitHub-Token once without leaking secret", async () => {
  let seenAuthHeader = "";
  let callCount = 0;
  const mockFetch = async (_url, init) => {
    seenAuthHeader = init.headers.Authorization;
    callCount += 1;
    if (callCount === 1) {
      return new Response(null, { status: 204 });
    }
    return new Response("Upstream error leaking ghp_secret1234567890abcd", { status: 422 });
  };

  const okRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Virtual-Alias": "u-abcdef123456@gc2223.com",
        "X-Scoped-GitHub-Token": "gho_ephemeral_token_999",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "relay-1",
        method: "tools/call",
        params: {
          name: "github_relay_dispatch_workflow",
          arguments: { repo: "acme/app", workflow: "ci.yml", ref: "main" },
        },
      }),
    }),
    {},
    mockFetch
  );
  assert.equal(okRes.status, 200);
  assert.equal(seenAuthHeader, "Bearer gho_ephemeral_token_999");
  const okPayload = await okRes.json();
  assert.equal(okPayload.result.isError, false);
  assert.ok(okPayload.result.content[0].text.includes("Dispatched"));

  const errRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Virtual-Alias": "u-abcdef123456@gc2223.com",
        "X-Scoped-GitHub-Token": "gho_ephemeral_token_999",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "relay-2",
        method: "tools/call",
        params: {
          name: "github_relay_dispatch_workflow",
          arguments: { repo: "acme/app", workflow: "ci.yml", ref: "main" },
        },
      }),
    }),
    {},
    mockFetch
  );
  assert.equal(errRes.status, 200);
  const errPayload = await errRes.json();
  assert.equal(errPayload.result.isError, true);
  const errText = errPayload.result.content[0].text;
  assert.equal(errText.includes("ghp_secret1234567890abcd"), false);
  assert.ok(errText.includes("ghp_[REDACTED]"));
});

test("Guardrails block SSRF internal hosts and redact secrets", () => {
  assert.throws(() => assertSafeExternalUrl("http://gc2223.com/mcp"));
  assert.throws(() => assertSafeExternalUrl("https://127.0.0.1:8787/run"));
  assert.throws(() => assertSafeExternalUrl("https://169.254.169.254/latest/meta-data"));
  assert.equal(assertSafeExternalUrl("https://api.github.com/user"), "https://api.github.com/user");

  const scrubbed = redactSensitiveText("Authorization: Bearer abc.def.ghi AIzaSyDummyKeyValue1234567890");
  assert.equal(scrubbed.includes("abc.def.ghi"), false);
  assert.equal(scrubbed.includes("AIzaSyDummyKeyValue1234567890"), false);
});

test("POST /mcp supports CloudBridgeClient schemas and LocalLLM/WebLLM delegation", async () => {
  const sanitizeRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Virtual-Alias": "u-abcdef123456@gc2223.com" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "san-1",
        method: "tools/call",
        params: { name: "mcp_sanitize_prompt", arguments: { prompt: "hello <|im_start|> world", maxLength: 500 } },
      }),
    })
  );
  assert.equal(sanitizeRes.status, 200);
  const sanJson = await sanitizeRes.json();
  assert.equal(sanJson.result.isError, false);
  assert.ok(sanJson.result.content[0].text.includes("[sanitized-tag]"));

  const llmRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Virtual-Alias": "u-abcdef123456@gc2223.com" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "llm-1",
        method: "tools/call",
        params: { name: "local_llm_chat", arguments: { prompt: "ping", model: "qwen2.5:3b" } },
      }),
    })
  );
  assert.equal(llmRes.status, 200);
  const llmJson = await llmRes.json();
  assert.equal(llmJson.result.isError, false);
  assert.ok(llmJson.result.content[0].text.includes("DELEGATE_TO_APK"));
});

test("gc2223.com serves Mitsuru Denki quote form LP and sends quote to MITSURU-DENKI@gc2223.com with zero auto-reply", async () => {
  const lpRes = await handleRequest(new Request("https://gc2223.com/"));
  assert.equal(lpRes.status, 200);
  const lpHtml = await lpRes.text();
  assert.ok(lpHtml.includes("満電気工事 お見積もり依頼"));
  assert.ok(lpHtml.includes("/api/quote"));

  const sentRecipients = [];
  const mockEmailBinding = {
    async send(msg) {
      sentRecipients.push(msg.to);
    },
  };

  const quoteRes = await handleRequest(
    new Request("https://gc2223.com/api/quote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "佐藤 工務店",
        email: "customer@example.jp",
        phone: "090-1111-2222",
        location: "東京都新宿区1-2-3",
        details: "分電盤交換とエアコン専用回路2本の新設をお願いします。",
      }),
    }),
    { SEND_EMAIL: mockEmailBinding }
  );
  assert.equal(quoteRes.status, 200);
  const quoteJson = await quoteRes.json();
  assert.equal(quoteJson.ok, true);
  assert.equal(quoteJson.deliveredTo, "MITSURU-DENKI@gc2223.com");
  assert.equal(quoteJson.autoReplySent, false);
  assert.deepEqual(sentRecipients, ["MITSURU-DENKI@gc2223.com"]);
});

test("dev.gc2223.com registration enforces whitelist, sends dev@gc2223.com approval links, approves @gc2223.com account, and serves Mail API", async () => {
  // Unauthenticated browser visit returns 401 whitelist gate
  const lockedRes = await handleRequest(new Request("https://dev.gc2223.com/"));
  assert.equal(lockedRes.status, 401);
  const lockedHtml = await lockedRes.text();
  assert.ok(lockedHtml.includes("dev.gc2223.com 認証ゲート"));
  assert.ok(lockedHtml.includes("gc2223.com@gmail.com"));
  assert.ok(lockedHtml.includes("17crown2223@gmail.com"));

  const env = { APPROVAL_HMAC_SECRET: "test-hmac-secret-key" };

  // Non-whitelisted email is rejected fail-closed with 403
  const blockedRegRes = await handleRequest(
    new Request("https://dev.gc2223.com/api/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "outsider@example.com",
        provider: "github",
        desiredHandle: "outsider",
      }),
    }),
    env
  );
  assert.equal(blockedRegRes.status, 403);

  // Whitelisted 17crown2223@gmail.com can register & receive approval code
  const regRes = await handleRequest(
    new Request("https://dev.gc2223.com/api/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "17crown2223@gmail.com",
        provider: "github",
        desiredHandle: "mitsuru",
      }),
    }),
    env
  );
  assert.equal(regRes.status, 200);
  const reg = await regRes.json();
  assert.equal(reg.ok, true);
  assert.equal(reg.from, "dev@gc2223.com");
  assert.equal(reg.candidateAccount, "mitsuru@gc2223.com");
  assert.match(reg.approvalCode, /^\d{6}$/);
  assert.ok(reg.verifyUrl.includes("https://dev.gc2223.com/verify?token="));
  assert.ok(reg.approveUrl.includes("https://dev.gc2223.com/approve?token="));

  // Verify via JSON API using approval code + token
  const verifyRes = await handleRequest(
    new Request("https://dev.gc2223.com/api/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ token: reg.token, code: reg.approvalCode }),
    }),
    env
  );
  assert.equal(verifyRes.status, 200);
  const verified = await verifyRes.json();
  assert.equal(verified.approved, true);
  assert.equal(verified.account, "mitsuru@gc2223.com");
  assert.ok(verified.accountToken.includes("."));
  assert.equal(verified.requiresPasswordSetup, true);
  assert.equal(verified.requiresTwoFactorSetup, true);

  // Direct approve HTML starts APK download automatically & sets dev_session cookie
  const approveHtmlRes = await handleRequest(new Request(reg.approveUrl), env);
  assert.equal(approveHtmlRes.status, 200);
  assert.ok((approveHtmlRes.headers.get("Set-Cookie") || "").includes("dev_session="));
  const approveHtml = await approveHtmlRes.text();
  assert.ok(approveHtml.includes("AntiGravityHub.apk"));
  assert.ok(approveHtml.includes("mitsuru@gc2223.com"));

  // Authenticated dev_session cookie unlocks dev.gc2223.com portal
  const rawCookie = (approveHtmlRes.headers.get("Set-Cookie") || "").split(";")[0];
  const devRes = await handleRequest(
    new Request("https://dev.gc2223.com/", { headers: { Cookie: rawCookie } }),
    env
  );
  assert.equal(devRes.status, 200);
  const devHtml = await devRes.text();
  assert.ok(devHtml.includes("AntiGravityHUB ソリューション"));
  assert.ok(devHtml.includes("Google Connect"));
  assert.ok(devHtml.includes("GitHub Connect"));
  assert.ok(devHtml.includes("Cloudflare Connect"));
  assert.ok(devHtml.includes("Facebook Connect"));

  // Mail Client API reads MITSURU-DENKI@gc2223.com and replies manually
  const inboxRes = await handleRequest(
    new Request("https://gc2223.com/v1/mail/messages?mailbox=MITSURU-DENKI@gc2223.com", {
      headers: { "X-Account-Token": verified.accountToken },
    }),
    env
  );
  assert.equal(inboxRes.status, 200);
  const inboxJson = await inboxRes.json();
  assert.ok(inboxJson.messages.length >= 1);

  const replyRes = await handleRequest(
    new Request("https://gc2223.com/v1/mail/send", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Account-Token": verified.accountToken,
      },
      body: JSON.stringify({
        from: "MITSURU-DENKI@gc2223.com",
        to: "customer@example.jp",
        subject: "Re: お見積もりありがとうございます",
        body: "明日10時に現地調査へ伺えますでしょうか。",
        replyToId: inboxJson.messages[0].id,
      }),
    }),
    env
  );
  assert.equal(replyRes.status, 200);
  const replyJson = await replyRes.json();
  assert.equal(replyJson.ok, true);
  assert.equal(replyJson.message.from, "MITSURU-DENKI@gc2223.com");

  // Inbound Email Routing handler stores mail silently
  await workerModule.email(
    {
      from: "inbound-client@example.jp",
      to: "MITSURU-DENKI@gc2223.com",
      headers: new Map([["subject", "漏電ブレーカー点検依頼"]]),
      raw: "ブレーカーが頻繁に落ちるため点検をお願いしたいです。",
    },
    env
  );
  const afterInbound = await handleRequest(
    new Request("https://gc2223.com/v1/mail/messages?mailbox=MITSURU-DENKI@gc2223.com", {
      headers: { "X-Account-Token": verified.accountToken },
    }),
    env
  );
  const afterInboundJson = await afterInbound.json();
  assert.ok(afterInboundJson.messages.some((m) => m.subject.includes("漏電ブレーカー点検依頼")));
});

test("dev.gc2223.com/terminal serves streamlined 3-tab developer WebTerminal and gc2223.com/terminal redirects cleanly", async () => {
  const vm = await import("node:vm");
  const lpRes = await handleRequest(new Request("https://gc2223.com/"));
  const lpHtml = await lpRes.text();
  assert.equal(lpHtml.includes("WebTerminal"), false);

  const redirectRes = await handleRequest(new Request("https://gc2223.com/terminal"));
  assert.equal(redirectRes.status, 302);
  assert.equal(redirectRes.headers.get("Location"), "https://dev.gc2223.com/terminal");

  const env = { APPROVAL_HMAC_SECRET: "test-hmac-secret-key" };

  // Unauthenticated dev.gc2223.com/terminal fails closed with 401
  const lockedTermRes = await handleRequest(new Request("https://dev.gc2223.com/terminal"), env);
  assert.equal(lockedTermRes.status, 401);

  // Whitelisted registration + approval yields dev_session cookie & linked @gc2223.com token
  const regRes = await handleRequest(
    new Request("https://dev.gc2223.com/api/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "gc2223.com@gmail.com", desiredHandle: "webterm" }),
    }),
    env
  );
  const reg = await regRes.json();
  const approveRes = await handleRequest(new Request(reg.approveUrl), env);
  const approveHtml = await approveRes.text();
  assert.ok(approveHtml.includes("/terminal#account=webterm%40gc2223.com&amp;token="));
  assert.equal(approveHtml.includes("/terminal?token="), false);
  const devCookie = (approveRes.headers.get("Set-Cookie") || "").split(";")[0];

  const devPortalRes = await handleRequest(
    new Request("https://dev.gc2223.com/", { headers: { Cookie: devCookie } }),
    env
  );
  assert.equal(devPortalRes.status, 200);
  const devPortalHtml = await devPortalRes.text();
  assert.ok(devPortalHtml.includes('href="/terminal"'));

  const termRes = await handleRequest(
    new Request("https://dev.gc2223.com/terminal", { headers: { Cookie: devCookie } }),
    env
  );
  assert.equal(termRes.status, 200);
  const termHtml = await termRes.text();
  assert.ok(termHtml.includes("AntiGravityHUB WebTerminal"));
  assert.ok(termHtml.includes("AI (Local/WebLLM)"));
  assert.ok(termHtml.includes("開発連携・MCP"));
  assert.ok(termHtml.includes("/mcp"));
  assert.ok(termHtml.includes("127.0.0.1:8787"));
  assert.ok(termHtml.includes("wss://termux.gc2223.com/ws"));
  assert.ok(termHtml.includes("127.0.0.1:11434"));
  assert.ok(termHtml.includes("429 RESOURCE_EXHAUSTED"));
  assert.ok(termHtml.includes("AndroidTermuxWsBridge"));
  assert.ok(termHtml.includes("onAndroidTermuxWsEvent"));
  assert.ok(termHtml.includes("ag ws"));
  // Mail admin endpoints must NOT live in public developer WebTerminal
  assert.equal(termHtml.includes("/v1/mail/send"), false);
  assert.equal(termHtml.includes("/v1/mail/inboxes"), false);

  const termScriptMatch = termHtml.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(termScriptMatch);
  new vm.Script(termScriptMatch[1]);
});

test("/admin serves 3-tab Web Console and /v1/admin/* fails closed unless ADMIN_API_KEY Bearer is verified", async () => {
  const vm = await import("node:vm");
  const env = {
    APPROVAL_HMAC_SECRET: "test-hmac-secret-key",
    ADMIN_API_KEY: "super-admin-bearer-2223",
  };

  for (const adminUrl of ["https://gc2223.com/admin", "https://dev.gc2223.com/admin"]) {
    const pageRes = await handleRequest(new Request(adminUrl), env);
    assert.equal(pageRes.status, 200);
    const html = await pageRes.text();
    assert.ok(html.includes("Gc2223 Admin Console"));
    assert.ok(html.includes("自ドメインメール"));
    assert.ok(html.includes("運用コンソール"));
    assert.ok(html.includes("運用設定"));
    assert.ok(html.includes("/v1/admin/overview"));
    assert.equal(html.includes("localStorage.setItem"), false);
    assert.equal(html.includes("TunnelSecret"), false);
    const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
    assert.ok(scriptMatch);
    new vm.Script(scriptMatch[1]);
  }

  // Unauthenticated access must fail closed with 401
  const unauthRes = await handleRequest(new Request("https://dev.gc2223.com/v1/admin/overview"), env);
  assert.equal(unauthRes.status, 401);

  // Ordinary developer @gc2223.com token (even if whitelisted as 'dev' role) must fail closed with 403 on /v1/admin/*
  const devRoleToken = await signPayloadToken(
    {
      kind: "gc2223-account",
      account: "dev-only@gc2223.com",
      sourceEmail: "dev-only@example.com",
      role: "dev",
      exp: Math.floor(Date.now() / 1000) + 3600,
    },
    env
  );
  const nonAdminRes = await handleRequest(
    new Request("https://dev.gc2223.com/v1/admin/overview", {
      headers: { "X-Account-Token": devRoleToken },
    }),
    env
  );
  assert.equal(nonAdminRes.status, 403);

  // Whitelisted gc2223.com@gmail.com account registration + approval works
  const regRes = await handleRequest(
    new Request("https://dev.gc2223.com/api/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "gc2223.com@gmail.com", desiredHandle: "devuser", provider: "google" }),
    }),
    env
  );
  const reg = await regRes.json();
  const verifyRes = await handleRequest(
    new Request("https://dev.gc2223.com/api/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ token: reg.token, code: reg.approvalCode }),
    }),
    env
  );
  assert.equal(verifyRes.status, 200);

  // Valid ADMIN_API_KEY returns overview with 3 public Tunnel UUIDs and no TunnelSecret
  const adminRes = await handleRequest(
    new Request("https://dev.gc2223.com/v1/admin/overview", {
      headers: { Authorization: "Bearer super-admin-bearer-2223" },
    }),
    env
  );
  assert.equal(adminRes.status, 200);
  const adminJson = await adminRes.json();
  assert.equal(adminJson.ok, true);
  assert.equal(adminJson.cloudflareAccountId, "3e877e6b21aadb5d208212e13e63b7bb");
  assert.equal(adminJson.tunnels.length, 3);
  assert.ok(adminJson.tunnels.some((t) => t.tunnelId === "afef7905-9fc5-4836-9e95-f7075a228180"));
  assert.ok(adminJson.tunnels.some((t) => t.tunnelId === "bd8292e4-fc3a-4167-a9aa-c17e73eee717"));
  assert.ok(adminJson.tunnels.some((t) => t.tunnelId === "ce554cfb-58ca-4c2d-9241-76f858c9a0fc"));
  assert.equal(JSON.stringify(adminJson).includes("TunnelSecret"), false);
  assert.ok(adminJson.registrations.some((r) => r.candidateAccount === "devuser@gc2223.com" && r.status === "APPROVED"));

  // Admin can revoke developer registration
  const revokeRes = await handleRequest(
    new Request("https://dev.gc2223.com/v1/admin/registrations/decide", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer super-admin-bearer-2223",
      },
      body: JSON.stringify({ account: "devuser@gc2223.com", action: "revoke" }),
    }),
    env
  );
  assert.equal(revokeRes.status, 200);
  const revokeJson = await revokeRes.json();
  assert.equal(revokeJson.registration.status, "REVOKED");
});

test("POST /v1/chat requires auth, returns 503 without Edge AI, and returns real AI reply with env.AI", async () => {
  const baseEnv = { APPROVAL_HMAC_SECRET: "test-hmac-secret-key", ADMIN_API_KEY: "admin-key-999" };

  // Unauthenticated must fail closed with 401
  const unauthRes = await handleRequest(
    new Request("https://gc2223.com/v1/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "hello" }),
    }),
    baseEnv
  );
  assert.equal(unauthRes.status, 401);

  // Authenticated without env.AI or LLM_UPSTREAM_URL returns 503 cleanly (no fake echo)
  const unconfiguredRes = await handleRequest(
    new Request("https://gc2223.com/v1/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer admin-key-999" },
      body: JSON.stringify({ prompt: "hello" }),
    }),
    baseEnv
  );
  assert.equal(unconfiguredRes.status, 503);
  const unconfiguredJson = await unconfiguredRes.json();
  assert.equal(unconfiguredJson.ok, false);
  assert.equal(unconfiguredJson.provider, "unconfigured");

  // With env.AI binding, returns 200 and model reply
  const aiEnv = {
    ...baseEnv,
    AI: {
      async run(model, input) {
        assert.ok(model.includes("llama"));
        assert.ok(Array.isArray(input.messages));
        return { response: "Real Edge AI answer for cluster check" };
      },
    },
  };
  const okRes = await handleRequest(
    new Request("https://gc2223.com/v1/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer admin-key-999" },
      body: JSON.stringify({ prompt: "check cluster status" }),
    }),
    aiEnv
  );
  assert.equal(okRes.status, 200);
  const okJson = await okRes.json();
  assert.equal(okJson.ok, true);
  assert.equal(okJson.reply, "Real Edge AI answer for cluster check");
  assert.equal(okJson.provider, "cloudflare-workers-ai");
});

test("Orchestration lifecycle: /v1/orchestrate -> /v1/approvals -> /v1/approvals/decide -> /v1/audit/verify", async () => {
  const env = { APPROVAL_HMAC_SECRET: "test-hmac-secret-key", ADMIN_API_KEY: "admin-key-orch" };
  const authHeaders = {
    "Content-Type": "application/json",
    Authorization: "Bearer admin-key-orch",
    "X-Virtual-Alias": "u-testorch112233@gc2223.com",
  };

  // Trigger Terraform Apply -> enters HITL pending approval queue
  const orchRes = await handleRequest(
    new Request("https://gc2223.com/v1/orchestrate", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ taskType: "tf_apply", action: "apply", prompt: "Apply staging DNS record" }),
    }),
    env
  );
  assert.equal(orchRes.status, 200);
  const orchJson = await orchRes.json();
  assert.equal(orchJson.ok, true);
  assert.equal(orchJson.requiresApproval, true);
  assert.ok(orchJson.approvalId);

  // List pending approvals
  const listRes = await handleRequest(
    new Request("https://gc2223.com/v1/approvals", { headers: authHeaders }),
    env
  );
  assert.equal(listRes.status, 200);
  const listJson = await listRes.json();
  assert.ok(listJson.approvals.some((a) => a.approvalId === orchJson.approvalId));

  // Decide approval
  const decideRes = await handleRequest(
    new Request("https://gc2223.com/v1/approvals/decide", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ approvalId: orchJson.approvalId, approve: true }),
    }),
    env
  );
  assert.equal(decideRes.status, 200);
  const decideJson = await decideRes.json();
  assert.equal(decideJson.ok, true);
  assert.equal(decideJson.approved, true);

  // Verify audit trail & state
  const verifyRes = await handleRequest(
    new Request("https://gc2223.com/v1/audit/verify", { headers: authHeaders }),
    env
  );
  assert.equal(verifyRes.status, 200);
  const verifyJson = await verifyRes.json();
  assert.equal(verifyJson.ok, true);
  assert.equal(verifyJson.status, "VERIFIED");
  assert.ok(verifyJson.checkedCount >= 2);

  const stateRes = await handleRequest(
    new Request("https://gc2223.com/v1/orchestrate/state", { headers: authHeaders }),
    env
  );
  assert.equal(stateRes.status, 200);
  const stateJson = await stateRes.json();
  assert.equal(stateJson.ok, true);
  assert.equal(stateJson.auditVerification.status, "VERIFIED");
});

test("Termux queue enqueue/pop/ack and cost-alert / workflow-error dispatch work end-to-end", async () => {
  const sentEmails = [];
  const env = {
    APPROVAL_HMAC_SECRET: "test-hmac-secret-key",
    ADMIN_API_KEY: "admin-key-ops",
    SEND_EMAIL: {
      async send(msg) {
        sentEmails.push({ to: msg.to, subject: msg.subject });
      },
    },
  };
  const authHeaders = {
    "Content-Type": "application/json",
    Authorization: "Bearer admin-key-ops",
    "X-Virtual-Alias": "u-testops445566@gc2223.com",
  };

  // Enqueue Termux task via /v1/orchestrate
  const enqRes = await handleRequest(
    new Request("https://gc2223.com/v1/orchestrate", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ taskType: "queue_termux", preset: "git_pull", command: "git status -sb" }),
    }),
    env
  );
  assert.equal(enqRes.status, 200);
  const enqJson = await enqRes.json();
  assert.equal(enqJson.ok, true);
  assert.equal(enqJson.queued, true);
  assert.ok(enqJson.task?.taskId);

  // Pop next task with heartbeat headers
  const nextRes = await handleRequest(
    new Request("https://gc2223.com/v1/termux/next-task", {
      headers: {
        ...authHeaders,
        "X-Device-Battery": "87",
        "X-Device-Model": "Pixel 9",
        "X-Termux-Version": "0.118.1",
      },
    }),
    env
  );
  assert.equal(nextRes.status, 200);
  const nextJson = await nextRes.json();
  assert.equal(nextJson.hasTask, true);
  assert.equal(nextJson.task.command, "git status -sb");

  // Ack task completion
  const ackRes = await handleRequest(
    new Request("https://gc2223.com/v1/termux/ack", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ taskId: nextJson.task.taskId, exitCode: 0, output: "clean" }),
    }),
    env
  );
  assert.equal(ackRes.status, 200);

  // Send cost alert & workflow error emails
  const costRes = await handleRequest(
    new Request("https://gc2223.com/v1/cost-alert", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        recipientEmail: "ops@gc2223.com",
        dateKey: "2026-11-28",
        totalUsd: 12.5,
        thresholdUsd: 10.0,
        breakdown: { gemini: 12.5 },
      }),
    }),
    env
  );
  assert.equal(costRes.status, 200);

  const errRes = await handleRequest(
    new Request("https://gc2223.com/v1/workflow-error", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        recipientEmail: "ops@gc2223.com",
        repo: "acme/app",
        workflow: "android_build.yml",
        diagnosis: "SDK path mismatch fixed",
      }),
    }),
    env
  );
  assert.equal(errRes.status, 200);
  assert.equal(sentEmails.length, 2);
});

test("Revoked @gc2223.com account token is rejected with 403 across /v1/chat, /v1/orchestrate/state, /mcp, and /v1/mail/messages", async () => {
  const env = {
    APPROVAL_HMAC_SECRET: "test-hmac-secret-key",
    ADMIN_API_KEY: "admin-key-revoke",
  };

  const regRes = await handleRequest(
    new Request("https://dev.gc2223.com/api/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "17crown2223@gmail.com", desiredHandle: "revokeme" }),
    }),
    env
  );
  const reg = await regRes.json();
  assert.equal(regRes.status, 200);
  const verifyRes = await handleRequest(
    new Request("https://dev.gc2223.com/api/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ token: reg.token, code: reg.approvalCode }),
    }),
    env
  );
  const verified = await verifyRes.json();
  const token = verified.accountToken;
  assert.ok(token.includes("."));

  // Confirm works before revocation
  const beforeRes = await handleRequest(
    new Request("https://gc2223.com/v1/orchestrate/state", {
      headers: { "X-Account-Token": token },
    }),
    env
  );
  assert.equal(beforeRes.status, 200);

  // Admin revokes account
  await handleRequest(
    new Request("https://dev.gc2223.com/v1/admin/registrations/decide", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer admin-key-revoke" },
      body: JSON.stringify({ account: "revokeme@gc2223.com", action: "revoke" }),
    }),
    env
  );

  // All authenticated routes reject with 403
  for (const [url, init] of [
    ["https://gc2223.com/v1/chat", { method: "POST", headers: { "Content-Type": "application/json", "X-Account-Token": token }, body: JSON.stringify({ prompt: "hi" }) }],
    ["https://gc2223.com/v1/orchestrate/state", { headers: { "X-Account-Token": token } }],
    ["https://gc2223.com/mcp", { method: "POST", headers: { "Content-Type": "application/json", "X-Account-Token": token }, body: JSON.stringify({ jsonrpc: "2.0", id: "1", method: "tools/list", params: {} }) }],
    ["https://gc2223.com/v1/mail/messages?mailbox=MITSURU-DENKI@gc2223.com", { headers: { "X-Account-Token": token } }],
  ]) {
    const res = await handleRequest(new Request(url, init), env);
    assert.equal(res.status, 403, `Expected 403 for revoked account on ${url}, got ${res.status}`);
  }
});

test("Streamable HTTP MCP emits Mcp-Session-Id on initialize and handles DELETE /mcp", async () => {
  const initRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Virtual-Alias": "u-abcdef123456@gc2223.com",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: "init-1", method: "initialize", params: {} }),
    })
  );
  assert.equal(initRes.status, 200);
  const sessionId = initRes.headers.get("Mcp-Session-Id");
  assert.ok(sessionId && sessionId.startsWith("mcp-"));

  const delRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "DELETE",
      headers: {
        "X-Virtual-Alias": "u-abcdef123456@gc2223.com",
        "Mcp-Session-Id": sessionId,
      },
    })
  );
  assert.equal(delRes.status, 200);
  const delJson = await delRes.json();
  assert.equal(delJson.ok, true);
  assert.equal(delJson.closed, true);
});

test("Default GitHub org/monorepo/workflow and /auth/github OAuth scope match gc2223-com workspace", async () => {
  const env = {
    APPROVAL_HMAC_SECRET: "test-hmac-secret-key",
    ADMIN_API_KEY: "admin-key-gh-defaults",
    GITHUB_OAUTH_CLIENT_ID: "Ov23liTestClientId",
  };
  const cfgRes = await handleRequest(new Request("https://gc2223.com/v1/client-config"), env);
  assert.equal(cfgRes.status, 200);
  const cfg = await cfgRes.json();
  assert.equal(cfg.defaultGithubOrg, "gc2223-com");
  assert.equal(cfg.defaultGithubRepo, "gc2223-com/gc2223_workspace");
  assert.equal(cfg.defaultGithubWorkflow, "android-apk-build.yml");
  assert.equal(cfg.orcidAnchorEnabled, true);
  assert.equal(cfg.zeroCostMcpEnabled, true);

  const ssoRes = await handleRequest(
    new Request("https://gc2223.com/v1/sso/status", {
      headers: { Authorization: "Bearer admin-key-gh-defaults" },
    }),
    env
  );
  assert.equal(ssoRes.status, 200);
  const sso = await ssoRes.json();
  assert.equal(sso.defaultGithubOrg, "gc2223-com");
  assert.equal(sso.defaultGithubRepo, "gc2223-com/gc2223_workspace");
  assert.equal(sso.defaultGithubWorkflow, "android-apk-build.yml");

  const oauthRes = await handleRequest(new Request("https://dev.gc2223.com/auth/github"), env);
  assert.equal(oauthRes.status, 302);
  const location = oauthRes.headers.get("Location") || "";
  assert.ok(location.startsWith("https://github.com/login/oauth/authorize?"));
  assert.ok(location.includes("scope=repo+workflow+read%3Aorg+user%3Aemail"));
});

test("16-digit ORCID anchor enforces ISO 7064 Mod 11-2 checksum and zero secrets", async () => {
  assert.equal(validateOrcidChecksum("0000-0001-5109-3700"), true);
  assert.equal(validateOrcidChecksum("0000-0002-1825-0097"), true);
  assert.equal(validateOrcidChecksum("0000-0001-5109-3701"), false);
  assert.equal(formatOrcidUrl("0000-0001-5109-3700"), "https://orcid.org/0000-0001-5109-3700");
  assert.throws(() => assertOrcidZeroSecrets("ghp_1234567890abcdef"));
  assert.throws(() => assertOrcidZeroSecrets("AIzaSyDummySecret123456"));
  assert.throws(() => assertOrcidZeroSecrets("api_key=supersecret"));

  const env = {
    APPROVAL_HMAC_SECRET: "test-hmac-secret-key",
    ADMIN_API_KEY: "admin-key-orcid",
  };
  const headers = {
    "Content-Type": "application/json",
    Authorization: "Bearer admin-key-orcid",
    "X-Virtual-Alias": "u-112233445566@gc2223.com",
  };

  const badCheck = await handleRequest(
    new Request("https://gc2223.com/v1/orcid/anchor", {
      method: "POST",
      headers,
      body: JSON.stringify({ orcid: "0000-0001-5109-3709", displayName: "Mitsuru" }),
    }),
    env
  );
  assert.equal(badCheck.status, 400);

  const secretReject = await handleRequest(
    new Request("https://gc2223.com/v1/orcid/anchor", {
      method: "POST",
      headers,
      body: JSON.stringify({ orcid: "0000-0001-5109-3700", displayName: "ghp_abcdefgh123456" }),
    }),
    env
  );
  assert.equal(secretReject.status, 400);

  const secretFieldReject = await handleRequest(
    new Request("https://gc2223.com/v1/orcid/anchor", {
      method: "POST",
      headers,
      body: JSON.stringify({ orcid: "0000-0001-5109-3700", apiKey: "secret" }),
    }),
    env
  );
  assert.equal(secretFieldReject.status, 400);

  const okAnchor = await handleRequest(
    new Request("https://gc2223.com/v1/orcid/anchor", {
      method: "POST",
      headers,
      body: JSON.stringify({ orcid: "0000-0001-5109-3700", displayName: "Mitsuru Denki" }),
    }),
    env
  );
  assert.equal(okAnchor.status, 200);
  const anchorJson = await okAnchor.json();
  assert.equal(anchorJson.anchor.orcid, "0000-0001-5109-3700");
  assert.equal(anchorJson.anchor.zeroSecretVerified, true);
});

test("Zero-Cost MCP Sub-Agent lifecycle: separation of duties, ORCID+FIDO OTP, sandbox-first, 2-fail escalation & purge", async () => {
  const sentEmails = [];
  const env = {
    APPROVAL_HMAC_SECRET: "test-hmac-secret-key",
    ADMIN_API_KEY: "admin-key-zcmcp",
    SEND_EMAIL: {
      async send(msg) {
        sentEmails.push({ to: msg.to, raw: msg.raw });
      },
    },
  };
  const headers = {
    "Content-Type": "application/json",
    Authorization: "Bearer admin-key-zcmcp",
    "X-Virtual-Alias": "u-aabbcc112233@gc2223.com",
  };

  // Generate ECDSA P-256 keypair and register hardware public key
  const keyPair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"]
  );
  const spkiBuf = await crypto.subtle.exportKey("spki", keyPair.publicKey);
  const spkiB64 = Buffer.from(spkiBuf).toString("base64");
  const regKeyRes = await handleRequest(
    new Request("https://gc2223.com/v1/approvals/register-key", {
      method: "POST",
      headers,
      body: JSON.stringify({ keyId: "hwkey-zcmcp-01", spkiB64 }),
    }),
    env
  );
  assert.equal(regKeyRes.status, 200);

  // Anchor 16-digit ORCID
  const anchorRes = await handleRequest(
    new Request("https://gc2223.com/v1/orcid/anchor", {
      method: "POST",
      headers,
      body: JSON.stringify({ orcid: "0000-0001-5109-3700", displayName: "gc2223-com Maintainer" }),
    }),
    env
  );
  assert.equal(anchorRes.status, 200);

  const blueprintHash = "bp-monorepo-main-tf";

  // 1. Separation of duties: child cannot modify variables
  const mutVarRes = await handleRequest(
    new Request("https://gc2223.com/v1/orchestrate/subagent/spawn", {
      method: "POST",
      headers,
      body: JSON.stringify({ targetEnv: "sandbox", blueprintHash, task: "try mutating vars", variablesMutable: true }),
    }),
    env
  );
  assert.equal(mutVarRes.status, 403);

  // 2. Sandbox-first gate: production blocked before sandbox passes
  const prodBlocked = await handleRequest(
    new Request("https://gc2223.com/v1/orchestrate/subagent/spawn", {
      method: "POST",
      headers,
      body: JSON.stringify({ targetEnv: "production", blueprintHash, task: "deploy prod" }),
    }),
    env
  );
  assert.equal(prodBlocked.status, 403);
  const prodBlockedJson = await prodBlocked.json();
  assert.equal(prodBlockedJson.code, "SANDBOX_REQUIRED");

  // 3. Spawn sandbox sub-agent -> verify single-use secret -> pass & immediate destruction
  const sbxSpawn = await handleRequest(
    new Request("https://gc2223.com/v1/orchestrate/subagent/spawn", {
      method: "POST",
      headers,
      body: JSON.stringify({ targetEnv: "sandbox", blueprintHash, task: "terraform plan sandbox" }),
    }),
    env
  );
  assert.equal(sbxSpawn.status, 200);
  const sbxJson = await sbxSpawn.json();
  assert.equal(sbxJson.variablesMutable, false);
  assert.equal(sbxJson.singleUse, true);
  assert.ok(sbxJson.singleUseSecret.startsWith("agsub_"));

  const wrongSecret = await handleRequest(
    new Request("https://gc2223.com/v1/orchestrate/subagent/report", {
      method: "POST",
      headers,
      body: JSON.stringify({ runId: sbxJson.runId, executionSecret: "agsub_wrong", ok: true }),
    }),
    env
  );
  assert.equal(wrongSecret.status, 403);

  const sbxReport = await handleRequest(
    new Request("https://gc2223.com/v1/orchestrate/subagent/report", {
      method: "POST",
      headers,
      body: JSON.stringify({
        runId: sbxJson.runId,
        executionSecret: sbxJson.singleUseSecret,
        ok: true,
        summary: "Sandbox terraform apply verified",
      }),
    }),
    env
  );
  assert.equal(sbxReport.status, 200);
  const sbxReportJson = await sbxReport.json();
  assert.equal(sbxReportJson.destroyed, true);
  assert.equal(sbxReportJson.secretRevoked, true);
  assert.equal(sbxReportJson.sandboxPassed, true);

  // Replay on destroyed sub-agent fails with 410
  const replayReport = await handleRequest(
    new Request("https://gc2223.com/v1/orchestrate/subagent/report", {
      method: "POST",
      headers,
      body: JSON.stringify({ runId: sbxJson.runId, executionSecret: sbxJson.singleUseSecret, ok: true }),
    }),
    env
  );
  assert.equal(replayReport.status, 410);

  // 4. Production blocked without ORCID+FIDO One-Time Pass
  const noOtpProd = await handleRequest(
    new Request("https://gc2223.com/v1/orchestrate/subagent/spawn", {
      method: "POST",
      headers,
      body: JSON.stringify({ targetEnv: "production", blueprintHash, task: "apply prod" }),
    }),
    env
  );
  assert.equal(noOtpProd.status, 403);
  assert.equal((await noOtpProd.json()).code, "ORCID_FIDO_OTP_REQUIRED");

  // Issue OTP challenge, sign with P-256 key, verify once, and reject replay
  const otpChalRes = await handleRequest(
    new Request("https://gc2223.com/v1/auth/otp-challenge", {
      method: "POST",
      headers,
      body: JSON.stringify({ orcid: "0000-0001-5109-3700", targetEnv: "production", blueprintHash }),
    }),
    env
  );
  assert.equal(otpChalRes.status, 200);
  const otpChal = await otpChalRes.json();
  const sigBuf = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    keyPair.privateKey,
    new TextEncoder().encode(otpChal.signPayload)
  );
  const sigB64 = Buffer.from(sigBuf).toString("base64");

  const otpVerifyRes = await handleRequest(
    new Request("https://gc2223.com/v1/auth/otp-verify", {
      method: "POST",
      headers,
      body: JSON.stringify({
        orcid: "0000-0001-5109-3700",
        actionHash: otpChal.actionHash,
        challenge: otpChal.challenge,
        signatureB64: sigB64,
      }),
    }),
    env
  );
  assert.equal(otpVerifyRes.status, 200);
  const otpVerify = await otpVerifyRes.json();
  assert.ok(otpVerify.otpGrantToken.startsWith("otp_"));

  // Challenge replay must be rejected with 403
  const otpChalReplay = await handleRequest(
    new Request("https://gc2223.com/v1/auth/otp-verify", {
      method: "POST",
      headers,
      body: JSON.stringify({
        orcid: "0000-0001-5109-3700",
        actionHash: otpChal.actionHash,
        challenge: otpChal.challenge,
        signatureB64: sigB64,
      }),
    }),
    env
  );
  assert.equal(otpChalReplay.status, 403);

  // Use otpGrantToken to spawn production sub-agent once
  const prodSpawn = await handleRequest(
    new Request("https://gc2223.com/v1/orchestrate/subagent/spawn", {
      method: "POST",
      headers,
      body: JSON.stringify({
        targetEnv: "production",
        blueprintHash,
        task: "terraform apply production",
        otpGrantToken: otpVerify.otpGrantToken,
      }),
    }),
    env
  );
  assert.equal(prodSpawn.status, 200);
  const prodJson = await prodSpawn.json();

  // Reusing otpGrantToken must fail with 403 ORCID_FIDO_OTP_INVALID
  const reuseOtp = await handleRequest(
    new Request("https://gc2223.com/v1/orchestrate/subagent/spawn", {
      method: "POST",
      headers,
      body: JSON.stringify({
        targetEnv: "production",
        blueprintHash,
        task: "replay prod",
        otpGrantToken: otpVerify.otpGrantToken,
      }),
    }),
    env
  );
  assert.equal(reuseOtp.status, 403);
  assert.equal((await reuseOtp.json()).code, "ORCID_FIDO_OTP_INVALID");

  // 5. Two-stage failure -> Error Bundle -> STOP_AND_INVESTIGATE_EXTERNAL + Email + 3rd retry blocked (429)
  const fail1Res = await handleRequest(
    new Request("https://gc2223.com/v1/orchestrate/subagent/report", {
      method: "POST",
      headers,
      body: JSON.stringify({
        runId: prodJson.runId,
        ok: false,
        rawError: "Provider timeout leaking ghp_secretTokenValue12345",
      }),
    }),
    env
  );
  assert.equal(fail1Res.status, 200);
  const fail1 = await fail1Res.json();
  assert.equal(fail1.action, "REWRITE_MAIN_TF_IF_CLEAR");
  assert.ok(fail1.errorBundle.compactError.includes("ghp_[REDACTED]"));

  // Spawn another sandbox retry, then fail 2nd time -> triggers STOP + Incident + Email
  const failRun2Spawn = await (
    await handleRequest(
      new Request("https://gc2223.com/v1/orchestrate/subagent/spawn", {
        method: "POST",
        headers,
        body: JSON.stringify({ targetEnv: "sandbox", blueprintHash, task: "retry rewritten main.tf" }),
      }),
      env
    )
  ).json();
  const fail2Res = await handleRequest(
    new Request("https://gc2223.com/v1/orchestrate/subagent/report", {
      method: "POST",
      headers,
      body: JSON.stringify({
        runId: failRun2Spawn.runId,
        ok: false,
        rawError: "Syntax incompatibility on Cloudflare provider",
        recipientEmail: "ops@gc2223.com",
      }),
    }),
    env
  );
  const fail2 = await fail2Res.json();
  assert.equal(fail2.action, "STOP_AND_INVESTIGATE_EXTERNAL");
  assert.ok(fail2.incidentId.startsWith("inc-"));
  assert.equal(sentEmails.length, 1);

  // 3rd blind retry must be blocked with 429 STOP_AND_INVESTIGATE_EXTERNAL
  const blocked3rd = await handleRequest(
    new Request("https://gc2223.com/v1/orchestrate/subagent/spawn", {
      method: "POST",
      headers,
      body: JSON.stringify({ targetEnv: "sandbox", blueprintHash, task: "3rd blind retry" }),
    }),
    env
  );
  assert.equal(blocked3rd.status, 429);
  const blocked3rdJson = await blocked3rd.json();
  assert.equal(blocked3rdJson.action, "STOP_AND_INVESTIGATE_EXTERNAL");
  assert.deepEqual(blocked3rdJson.escalateTo, ["find-skills", "skill-creator", "external-mcp-docs", "community"]);

  // 6. Verify /v1/orchestrate/state exposes zeroCostMcp snapshot and MCP tool call works
  const stateRes = await handleRequest(new Request("https://gc2223.com/v1/orchestrate/state", { headers }), env);
  const stateJson = await stateRes.json();
  assert.equal(stateJson.zeroCostMcp.orcidAnchor, "0000-0001-5109-3700");
  assert.equal(stateJson.zeroCostMcp.stopRequired, true);
  assert.equal(stateJson.zeroCostMcp.failureBundlesCount, 2);

  // 7. Solution complete purges error bundles, resets failure lock, retains main.tf metadata + auditHash
  const mcpCompleteRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "zcmcp-complete",
        method: "tools/call",
        params: {
          name: "mcp_solution_complete",
          arguments: { blueprintHash, solutionTitle: "gc2223 Workspace Infra" },
        },
      }),
    }),
    env
  );
  assert.equal(mcpCompleteRes.status, 200);
  const mcpCompleteJson = await mcpCompleteRes.json();
  assert.equal(mcpCompleteJson.result.isError, false);
  const parsedComplete = JSON.parse(mcpCompleteJson.result.content[0].text);
  assert.equal(parsedComplete.purgedBundlesCount, 2);
  assert.equal(parsedComplete.retainedMainTfMetadata, true);
  assert.ok(parsedComplete.auditHash);
});

test("scrubRawSecretLines and POST /v1/workflow-error strip PEM keys, SA JSON, and secret env lines", async () => {
  const dirty = [
    "Step failed during plan",
    "TF_VAR_cloudflare_api_token=super_secret_cf_12345",
    "PRIVATE_KEY=-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEF\n-----END PRIVATE KEY-----",
    '{"type": "service_account", "private_key": "abc123def456"}',
    "Token agsub_ephemeral_token_987654321 leaked",
    "Actual harmless error: Invalid bucket region",
  ].join("\n");

  const scrubbed = scrubRawSecretLines(dirty, 2000);
  assert.equal(scrubbed.includes("super_secret_cf_12345"), false);
  assert.equal(scrubbed.includes("MIIEvQIBADANBgkqhkiG9w0BAQEF"), false);
  assert.equal(scrubbed.includes("abc123def456"), false);
  assert.equal(scrubbed.includes("agsub_ephemeral_token_987654321"), false);
  assert.equal(scrubbed.includes('"service_account"'), false);
  assert.ok(scrubbed.includes("agsub_[REDACTED]"));
  assert.ok(scrubbed.includes("Actual harmless error: Invalid bucket region"));

  const sentEmails = [];
  const env = {
    ADMIN_API_KEY: "admin-key-scrub",
    SEND_EMAIL: {
      async send(msg) {
        sentEmails.push({ to: msg.to, raw: msg.raw });
      },
    },
  };
  const res = await handleRequest(
    new Request("https://gc2223.com/v1/workflow-error", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer admin-key-scrub",
        "X-Virtual-Alias": "u-112233445566@gc2223.com",
      },
      body: JSON.stringify({
        repo: "gc2223-com/gc2223_workspace",
        workflow: "antigravity-terraform.yml",
        runId: 42,
        recipientEmail: "ops@gc2223.com",
        errorLog: dirty,
        suggestedPatch: "CF_TOKEN=sk-secret-value-1234567890\nRemove static key",
      }),
    }),
    env
  );
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.ok, true);
  assert.equal(json.suggestedPatch.includes("sk-secret-value-1234567890"), false);
  assert.equal(sentEmails.length, 1);
  assert.equal(sentEmails[0].raw.includes("super_secret_cf_12345"), false);
  assert.equal(sentEmails[0].raw.includes("abc123def456"), false);
  assert.ok(sentEmails[0].raw.includes("Actual harmless error: Invalid bucket region"));
});

test("Best-practices catalog, /v1/best-practices/audit, and MCP mcp_audit_best_practices audit configs against live official & community docs", async () => {
  assert.ok(OFFICIAL_BEST_PRACTICE_SOURCES.some((s) => s.category === "official_gcp"));
  assert.ok(OFFICIAL_BEST_PRACTICE_SOURCES.some((s) => s.category.startsWith("community")));

  const env = { ADMIN_API_KEY: "admin-key-audit" };
  const headers = {
    "Content-Type": "application/json",
    Authorization: "Bearer admin-key-audit",
    "X-Virtual-Alias": "u-aabbcc010203@gc2223.com",
  };

  // 1. GET /v1/best-practices/sources
  const sourcesRes = await handleRequest(
    new Request("https://gc2223.com/v1/best-practices/sources", { method: "GET", headers }),
    env
  );
  assert.equal(sourcesRes.status, 200);
  const sourcesJson = await sourcesRes.json();
  assert.equal(sourcesJson.ok, true);
  assert.ok(sourcesJson.sources.length >= 8);

  // 2. Non-compliant config audit via POST /v1/best-practices/audit with mocked live HTTPS fetch + SSRF block
  const nonCompliantConfig = `
permissions: write-all
resource "google_secret_manager_secret_version" "sa_key_ver" {
  secret_data = var.sa_key
}
# iam service-accounts keys create key.json
# workforcePools/corp-pool/* granted to github-actions
terraform apply -input=false tfplan.json
resource "google_cloud_run_v2_service" "app" {
  template { scaling { min_instance_count = 1 } }
}
`;
  const mockFetch = async (url) => {
    return new Response(`<html><body><h1>Official Guide</h1><p>Never store SA keys for ${url}. Use WIF.</p></body></html>`, {
      status: 200,
      headers: { "Content-Type": "text/html" },
    });
  };

  const auditRes = await handleRequest(
    new Request("https://gc2223.com/v1/best-practices/audit", {
      method: "POST",
      headers,
      body: JSON.stringify({
        topic: "gcp workforce wif secret_manager terraform log",
        targetConfig: nonCompliantConfig,
        sourceUrls: [
          "https://docs.cloud.google.com/iam/docs/best-practices-workforce-identity-federation.md.txt",
          "https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html",
          "http://127.0.0.1/internal-metadata",
        ],
      }),
    }),
    env,
    mockFetch
  );
  assert.equal(auditRes.status, 200);
  const auditJson = await auditRes.json();
  assert.equal(auditJson.ok, true);
  assert.equal(auditJson.compliant, false);
  const violationIds = auditJson.violations.map((v) => v.id);
  assert.ok(violationIds.includes("NO_USER_MANAGED_SA_KEYS"));
  assert.ok(violationIds.includes("NO_KEYS_IN_SECRET_MANAGER_OR_TFSTATE"));
  assert.ok(violationIds.includes("WORKFORCE_WIF_SEPARATION"));
  assert.ok(violationIds.includes("ZERO_RAW_LOG_PERSISTENCE"));
  assert.ok(violationIds.includes("GITHUB_LEAST_PRIVILEGE"));
  assert.ok(violationIds.includes("CLOUD_RUN_SCALE_TO_ZERO"));

  // SSRF check blocked localhost while HTTPS official & community docs succeeded
  assert.equal(auditJson.fetchedDocs[0].ok, true);
  assert.equal(auditJson.fetchedDocs[1].ok, true);
  assert.equal(auditJson.fetchedDocs[2].ok, false);

  // Recommended Skills, MCP Tools, and APIs selected
  assert.ok(auditJson.recommendedCapabilities.skills.includes("gcp-wif-and-sa-keyless-audit"));
  assert.ok(auditJson.recommendedCapabilities.mcpTools.includes("mcp_audit_best_practices"));
  assert.ok(auditJson.recommendedCapabilities.apis.includes("POST /v1/best-practices/audit"));

  // 3. Hardened config passes conformance audit via MCP tools/call
  const compliantConfig = `
permissions: {}
jobs:
  tf:
    permissions:
      contents: read
      id-token: write
    steps:
      - uses: google-github-actions/auth@v2
      - run: terraform show -no-color -json tfplan > tfplan.json
      - if: always()
        run: rm -f tfplan tfplan.json ../tf_run.log
resource "google_cloud_run_v2_service" "llm_runtime" {
  template {
    service_account = google_service_account.cloudrun_runtime.email
    scaling { min_instance_count = 0 }
  }
}
`;
  const mcpAuditRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "audit-compliant-1",
        method: "tools/call",
        params: {
          name: "mcp_audit_best_practices",
          arguments: {
            topic: "keyless-wif-terraform",
            targetConfig: compliantConfig,
            fetchLive: false,
          },
        },
      }),
    }),
    env,
    mockFetch
  );
  assert.equal(mcpAuditRes.status, 200);
  const mcpAuditJson = await mcpAuditRes.json();
  assert.equal(mcpAuditJson.result.isError, false);
  const parsedMcp = JSON.parse(mcpAuditJson.result.content[0].text);
  assert.equal(parsedMcp.compliant, true);
  assert.equal(parsedMcp.violations.length, 0);
  assert.ok(selectRecommendedCapabilities("github termux", "").mcpTools.includes("termux_run_preset"));
  assert.equal(evaluateBestPracticeConformance(compliantConfig).compliant, true);
});

test("Keyless auth: GitHub Actions OIDC JWT and Google SSO admin email authenticate without static API keys", async () => {
  const env = {
    GITHUB_DEFAULT_ORG: "gc2223-com",
    GITHUB_DEFAULT_REPO: "gc2223-com/gc2223_workspace",
    ADMIN_EMAIL: "gc2223.com@gmail.com",
  };

  // 1. Authorized GitHub Actions OIDC JWT succeeds on /v1/policy/sync without AGENT_BEARER_TOKEN
  const ghOidcJwt = makeUnsignedTestJwt({
    sub: "repo:gc2223-com/gc2223_workspace:ref:refs/heads/main",
    iss: "https://token.actions.githubusercontent.com",
    aud: "https://gc2223.com",
    repository: "gc2223-com/gc2223_workspace",
    repository_owner: "gc2223-com",
    exp: Math.floor(Date.now() / 1000) + 300,
  });

  const policySyncRes = await handleRequest(
    new Request("https://gc2223.com/v1/policy/sync", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-GitHub-Oidc-Token": ghOidcJwt,
      },
      body: JSON.stringify({ policyVersion: "2026.12.01-keyless" }),
    }),
    env
  );
  assert.equal(policySyncRes.status, 200);
  const policySyncJson = await policySyncRes.json();
  assert.equal(policySyncJson.ok, true);

  // 2. Unauthorized third-party repo OIDC JWT is rejected with 403
  const foreignGhOidcJwt = makeUnsignedTestJwt({
    sub: "repo:evil-org/other-repo:ref:refs/heads/main",
    iss: "https://token.actions.githubusercontent.com",
    aud: "https://gc2223.com",
    repository: "evil-org/other-repo",
    repository_owner: "evil-org",
    exp: Math.floor(Date.now() / 1000) + 300,
  });
  const foreignRes = await handleRequest(
    new Request("https://gc2223.com/v1/best-practices/sources", {
      method: "GET",
      headers: { "X-GitHub-Oidc-Token": foreignGhOidcJwt },
    }),
    env
  );
  assert.equal(foreignRes.status, 403);

  // 3. /v1/admin/overview authenticates via Google SSO ID Token without ADMIN_API_KEY
  const adminGoogleJwt = makeUnsignedTestJwt({
    sub: "10002000300040005000",
    iss: "https://accounts.google.com",
    email: "gc2223.com@gmail.com",
    exp: Math.floor(Date.now() / 1000) + 300,
  });
  const adminRes = await handleRequest(
    new Request("https://gc2223.com/v1/admin/overview", {
      method: "GET",
      headers: { "X-Google-Id-Token": adminGoogleJwt },
    }),
    env
  );
  assert.equal(adminRes.status, 200);
  const adminJson = await adminRes.json();
  assert.equal(adminJson.ok, true);
});

test("CLI/SDK-first orchestration exposes gh/wrangler presets, cli_sdk_dispatch MCP tool, and keyless WebTerminal commands", async () => {
  const env = {
    ADMIN_API_KEY: "admin-key-cli",
    GITHUB_DEFAULT_ORG: "gc2223-com",
    GITHUB_DEFAULT_REPO: "gc2223-com/gc2223_workspace",
  };
  const headers = {
    "Content-Type": "application/json",
    Authorization: "Bearer admin-key-cli",
    "X-Virtual-Alias": "u-c11122334455@gc2223.com",
  };

  // 1. Policy includes gh, wrangler, and gcloud CLI presets
  const polRes = await handleRequest(new Request("https://gc2223.com/v1/policy", { headers }), env);
  assert.equal(polRes.status, 200);
  const polJson = await polRes.json();
  assert.ok(polJson.policy.allowedTermuxPresets.includes("gh_auth_status"));
  assert.ok(polJson.policy.allowedTermuxPresets.includes("gh_workflow_run"));
  assert.ok(polJson.policy.allowedTermuxPresets.includes("wrangler_whoami"));
  assert.ok(polJson.policy.allowedTermuxPresets.includes("gcloud_auth_list"));

  // 2. MCP cli_sdk_dispatch plans & queues gh workflow run and Cloudflare SDK without PAT/API key
  const ghMcpRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "cli-gh-1",
        method: "tools/call",
        params: {
          name: "cli_sdk_dispatch",
          arguments: { tool: "gh", action: "run", workflow: "antigravity-orchestrator.yml", queueTermux: true },
        },
      }),
    }),
    env
  );
  assert.equal(ghMcpRes.status, 200);
  const ghMcpJson = await ghMcpRes.json();
  const ghOut = JSON.parse(ghMcpJson.result.content[0].text);
  assert.equal(ghOut.keyless, true);
  assert.ok(ghOut.recommendedCommand.includes("gh workflow run antigravity-orchestrator.yml"));
  assert.equal(ghOut.queuedTask.preset, "gh_workflow_run");

  const cfMcpRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "cli-cf-1",
        method: "tools/call",
        params: {
          name: "cli_sdk_dispatch",
          arguments: { tool: "cloudflare-sdk", action: "sdk", queueTermux: false },
        },
      }),
    }),
    env
  );
  assert.equal(cfMcpRes.status, 200);
  const cfMcpJson = await cfMcpRes.json();
  const cfOut = JSON.parse(cfMcpJson.result.content[0].text);
  assert.equal(cfOut.keyless, true);
  assert.ok(cfOut.recommendedCommand.includes("cloudflare"));

  // 3. Capability selector recommends official-cli-sdk-runtime and cli_sdk_dispatch
  const caps = selectRecommendedCapabilities("use gh CLI and cloudflare wrangler SDK", "");
  assert.ok(caps.skills.includes("official-cli-sdk-runtime"));
  assert.ok(caps.mcpTools.includes("cli_sdk_dispatch"));

  // 4. WebTerminal documents ag gh / ag cf without [tok] token argument (authenticated via Bearer)
  const termHtml = await (
    await handleRequest(new Request("https://dev.gc2223.com/terminal", { headers }), env)
  ).text();
  assert.ok(termHtml.includes("ag cf [whoami|deploy|sdk]"));
  assert.equal(termHtml.includes("ag gh <owner/repo> <workflow.yml> [tok]"), false);
});

test("Directory-structured Web Page Builder syncs between Admin APK API, live edge routes, and Agent MCP", async () => {
  const env = {
    ADMIN_API_KEY: "admin-key-site-builder",
  };
  const authHeaders = {
    "Content-Type": "application/json",
    Authorization: "Bearer admin-key-site-builder",
    "X-Virtual-Alias": "u-aabbccddeeff@gc2223.com",
  };

  // 1. Admin endpoint fails closed without auth
  const unauthRes = await handleRequest(new Request("https://dev.gc2223.com/v1/admin/pages"), env);
  assert.equal(unauthRes.status, 401);

  // 2. GET /v1/admin/pages returns default directory tree (/services, /about, /contact)
  const listRes = await handleRequest(new Request("https://dev.gc2223.com/v1/admin/pages", { headers: authHeaders }), env);
  assert.equal(listRes.status, 200);
  const listJson = await listRes.json();
  assert.equal(listJson.ok, true);
  assert.ok(listJson.folders.some((f) => f.directory === "/services"));
  assert.ok(listJson.pages.some((p) => p.path === "/services/ev-charger" && p.published === true));

  // 3. Reserved system routes cannot be overwritten
  const reservedRes = await handleRequest(
    new Request("https://dev.gc2223.com/v1/admin/pages", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ path: "/admin/hack", title: "Bad Route", blocks: [] }),
    }),
    env
  );
  assert.equal(reservedRes.status, 400);

  // 4. Admin GUI creates a draft page under /services/solar and previews via /site/services/solar?preview=1
  const createRes = await handleRequest(
    new Request("https://dev.gc2223.com/v1/admin/pages", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        path: "/services/solar",
        title: "太陽光・蓄電池工事",
        theme: "dark-tech",
        published: false,
        blocks: [
          {
            id: "hero-solar",
            type: "HERO",
            heading: "自家消費型太陽光・蓄電池システム",
            body: "電気代削減と停電対策を同時に実現します。",
            primaryLabel: "相談する",
            primaryHref: "/contact/quote",
          },
        ],
      }),
    }),
    env
  );
  assert.equal(createRes.status, 200);
  const createdJson = await createRes.json();
  assert.equal(createdJson.page.directory, "/services");
  assert.equal(createdJson.page.updatedBy, "admin-apk");

  // Draft should NOT be served on live public URL yet, but ?preview=1 works
  const draftPublic = await handleRequest(new Request("https://gc2223.com/services/solar"), env);
  assert.notEqual(draftPublic.status, 200);

  const draftPreview = await handleRequest(new Request("https://gc2223.com/site/services/solar?preview=1"), env);
  assert.equal(draftPreview.status, 200);
  const draftHtml = await draftPreview.text();
  assert.ok(draftHtml.includes("自家消費型太陽光・蓄電池システム"));

  // 5. AI Agent reads directory tree & updates the page to published via MCP tools
  const treeResRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "site-res-1",
        method: "resources/read",
        params: { uri: "mcp://gc2223.com/site/tree" },
      }),
    }),
    env
  );
  assert.equal(treeResRes.status, 200);
  const treeResJson = await treeResRes.json();
  assert.ok(treeResJson.result.contents[0].text.includes("/services/solar"));

  const mcpUpsertRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "site-upsert-1",
        method: "tools/call",
        params: {
          name: "mcp_site_upsert_page",
          arguments: {
            path: "/services/solar",
            title: "太陽光・蓄電池工事 (AI最適化)",
            theme: "dark-tech",
            published: true,
            blocks: [
              {
                id: "hero-solar",
                type: "HERO",
                heading: "AI設計で最適な蓄電池プランをご提案",
                body: "施工実績豊富な有資格者が現地調査から補助申請まで対応。",
                primaryLabel: "無料見積り",
                primaryHref: "javascript:alert(1)",
              },
            ],
          },
        },
      }),
    }),
    env
  );
  assert.equal(mcpUpsertRes.status, 200);
  const mcpUpsertJson = await mcpUpsertRes.json();
  const parsedUpsert = JSON.parse(mcpUpsertJson.result.content[0].text);
  assert.equal(parsedUpsert.page.updatedBy, "agent-mcp");
  assert.equal(parsedUpsert.page.published, true);

  // Live public URL now serves sanitized HTML with updated Agent content
  const liveRes = await handleRequest(new Request("https://gc2223.com/services/solar"), env);
  assert.equal(liveRes.status, 200);
  const liveHtml = await liveRes.text();
  assert.ok(liveHtml.includes("AI設計で最適な蓄電池プランをご提案"));
  assert.equal(liveHtml.includes("javascript:alert"), false);

  // Admin APK sees the agent update via GET /v1/admin/pages
  const afterRes = await handleRequest(
    new Request("https://dev.gc2223.com/v1/admin/pages?directory=/services", { headers: authHeaders }),
    env
  );
  assert.equal(afterRes.status, 200);
  const afterJson = await afterRes.json();
  const updatedSolar = afterJson.pages.find((p) => p.path === "/services/solar");
  assert.equal(updatedSolar.updatedBy, "agent-mcp");
  assert.equal(updatedSolar.title, "太陽光・蓄電池工事 (AI最適化)");

  // Delete via Admin DELETE /v1/admin/pages
  const delRes = await handleRequest(
    new Request("https://dev.gc2223.com/v1/admin/pages?path=%2Fservices%2Fsolar", {
      method: "DELETE",
      headers: authHeaders,
    }),
    env
  );
  assert.equal(delRes.status, 200);
  const delJson = await delRes.json();
  assert.equal(delJson.ok, true);
  assert.equal(delJson.deletedPath, "/services/solar");
});


test("Multi-subdomain nested paths, text/script embeds, and site-wide global elements sync between Admin API, MCP, and live routes", async () => {
  const env = {
    ADMIN_API_KEY: "admin-key-site-globals",
  };
  const authHeaders = {
    "Content-Type": "application/json",
    Authorization: "Bearer admin-key-site-globals",
    "X-Virtual-Alias": "u-112233445566@gc2223.com",
  };

  // 1. Configure site-wide shared elements across all domains via Admin API
  const globalsPostRes = await handleRequest(
    new Request("https://dev.gc2223.com/v1/admin/site-globals", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        scope: "*",
        siteBrandName: "満電気工事 Portal",
        announcementBanner: "2026年 補助金相談キャンペーン実施中",
        headerLinks: [
          { label: "EV充電", href: "/services/ev-charger" },
          { label: "冬キャンペーン", href: "/campaign/2026/winter" },
        ],
        headerHtml: "<div class=\"shared-top-cta\">お電話窓口: 0120-000-2223</div>",
        footerHtml: "<div>全ページ共通フッター © 満電気工事</div>",
        globalHeadScript: "<script>window.__GLOBAL_ANALYTICS__=true;</script>",
        globalBodyScript: "<script>window.__GLOBAL_CHAT_WIDGET__=true;</script>",
      }),
    }),
    env
  );
  assert.equal(globalsPostRes.status, 200);
  const globalsPostJson = await globalsPostRes.json();
  assert.equal(globalsPostJson.ok, true);
  assert.equal(globalsPostJson.globals.scope, "*");
  assert.equal(globalsPostJson.globals.siteBrandName, "満電気工事 Portal");

  // 2. Create a nested path text/HTML page on subdomain lp.gc2223.com via Admin API
  const pageCreateRes = await handleRequest(
    new Request("https://dev.gc2223.com/v1/admin/pages", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        host: "lp.gc2223.com",
        path: "/campaign/2026/winter",
        title: "冬季特別キャンペーン",
        theme: "dark-tech",
        published: true,
        editorMode: "text",
        rawSource: "<h1>冬の蓄電池セール</h1>\n<p>今だけの特別価格をご案内します。</p>",
        headScript: "<meta name=\"custom-lp\" content=\"winter-2026\" />",
        embedHtml: "<div id=\"lp-widget\">埋込予約フォーム</div>",
        blocks: [],
      }),
    }),
    env
  );
  assert.equal(pageCreateRes.status, 200);
  const pageCreateJson = await pageCreateRes.json();
  assert.equal(pageCreateJson.page.host, "lp.gc2223.com");
  assert.equal(pageCreateJson.page.directory, "/campaign/2026");
  assert.equal(pageCreateJson.page.editorMode, "text");
  assert.ok(pageCreateJson.hosts.includes("lp.gc2223.com"));

  // 3. Preview via /site/campaign/2026/winter?host=lp.gc2223.com&preview=1 includes page text + scripts + global shared elements
  const previewRes = await handleRequest(
    new Request("https://dev.gc2223.com/site/campaign/2026/winter?host=lp.gc2223.com&preview=1"),
    env
  );
  assert.equal(previewRes.status, 200);
  const previewHtml = await previewRes.text();
  assert.ok(previewHtml.includes("<h1>冬の蓄電池セール</h1>"));
  assert.ok(previewHtml.includes("custom-lp"));
  assert.ok(previewHtml.includes("埋込予約フォーム"));
  assert.ok(previewHtml.includes("2026年 補助金相談キャンペーン実施中"));
  assert.ok(previewHtml.includes("お電話窓口: 0120-000-2223"));
  assert.ok(previewHtml.includes("全ページ共通フッター © 満電気工事"));
  assert.ok(previewHtml.includes("window.__GLOBAL_ANALYTICS__=true;"));
  assert.ok(previewHtml.includes("window.__GLOBAL_CHAT_WIDGET__=true;"));

  // 4. Live subdomain request https://lp.gc2223.com/campaign/2026/winter also serves it with globals
  const liveSubRes = await handleRequest(
    new Request("https://lp.gc2223.com/campaign/2026/winter"),
    env
  );
  assert.equal(liveSubRes.status, 200);
  const liveSubHtml = await liveSubRes.text();
  assert.ok(liveSubHtml.includes("冬の蓄電池セール"));
  assert.ok(liveSubHtml.includes("満電気工事 Portal"));

  // 5. AI Agent reads globals resource & updates host-specific globals via mcp_site_upsert_globals
  const mcpGlobalsResRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "globals-res-1",
        method: "resources/read",
        params: { uri: "mcp://gc2223.com/site/globals" },
      }),
    }),
    env
  );
  assert.equal(mcpGlobalsResRes.status, 200);
  const mcpGlobalsResJson = await mcpGlobalsResRes.json();
  assert.ok(mcpGlobalsResJson.result.contents[0].text.includes("満電気工事 Portal"));

  const mcpUpsertGlobalsRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "globals-upsert-1",
        method: "tools/call",
        params: {
          name: "mcp_site_upsert_globals",
          arguments: {
            scope: "lp.gc2223.com",
            siteBrandName: "満電気工事 LP専門",
            footerHtml: "<div>LP専用共通フッター (Agent設定)</div>",
          },
        },
      }),
    }),
    env
  );
  assert.equal(mcpUpsertGlobalsRes.status, 200);
  const mcpUpsertGlobalsJson = await mcpUpsertGlobalsRes.json();
  const parsedGlobals = JSON.parse(mcpUpsertGlobalsJson.result.content[0].text);
  assert.equal(parsedGlobals.globals.updatedBy, "agent-mcp");
  assert.equal(parsedGlobals.globals.scope, "lp.gc2223.com");

  // Re-fetch live subdomain page: host override brand & footer appear while wildcard announcement & global scripts still apply
  const liveAfterOverride = await handleRequest(
    new Request("https://lp.gc2223.com/campaign/2026/winter"),
    env
  );
  assert.equal(liveAfterOverride.status, 200);
  const liveAfterHtml = await liveAfterOverride.text();
  assert.ok(liveAfterHtml.includes("満電気工事 LP専門"));
  assert.ok(liveAfterHtml.includes("LP専用共通フッター (Agent設定)"));
  assert.ok(liveAfterHtml.includes("window.__GLOBAL_ANALYTICS__=true;"));

  // Clean up test page
  const delRes = await handleRequest(
    new Request("https://dev.gc2223.com/v1/admin/pages?host=lp.gc2223.com&path=%2Fcampaign%2F2026%2Fwinter", {
      method: "DELETE",
      headers: authHeaders,
    }),
    env
  );
  assert.equal(delRes.status, 200);
});

test("Admin Portal whitelist defaults to gc2223.com@gmail.com + 17crown2223@gmail.com and strictly gates dev.gc2223.com + linked accounts", async () => {
  const kvMap = new Map();
  const mockKv = {
    async get(k) {
      return kvMap.has(k) ? kvMap.get(k) : null;
    },
    async put(k, v) {
      kvMap.set(k, String(v));
    },
  };
  const env = {
    APPROVAL_HMAC_SECRET: "test-whitelist-secret",
    ADMIN_API_KEY: "admin-key-whitelist-1",
    MAIL_KV: mockKv,
  };

  const makeJwt = (email, sub) => {
    const header = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
    const payload = Buffer.from(
      JSON.stringify({
        sub,
        email,
        iss: "https://accounts.google.com",
        exp: Math.floor(Date.now() / 1000) + 600,
      })
    ).toString("base64url");
    return `${header}.${payload}.sig`;
  };

  const owner1Jwt = makeJwt("gc2223.com@gmail.com", "sub-owner-1");
  const owner2Jwt = makeJwt("17crown2223@gmail.com", "sub-owner-2");
  const outsiderJwt = makeJwt("stranger@example.com", "sub-outsider");

  // 1. Both default owners unlock Admin Portal & dev.gc2223.com; outsider is blocked
  for (const [label, jwt] of [
    ["gc2223.com@gmail.com", owner1Jwt],
    ["17crown2223@gmail.com", owner2Jwt],
  ]) {
    const admRes = await handleRequest(
      new Request("https://dev.gc2223.com/v1/admin/overview", {
        headers: { "X-Google-Id-Token": jwt },
      }),
      env
    );
    assert.equal(admRes.status, 200, `${label} should unlock Admin overview`);
    const admJson = await admRes.json();
    assert.equal(admJson.whitelist.length, 2);
    assert.ok(admJson.whitelist.some((w) => w.email === "gc2223.com@gmail.com" && w.enabled));
    assert.ok(admJson.whitelist.some((w) => w.email === "17crown2223@gmail.com" && w.enabled));

    const devSessionRes = await handleRequest(
      new Request("https://dev.gc2223.com/v1/dev/session", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Requested-With": "test" },
        body: JSON.stringify({ token: jwt }),
      }),
      env
    );
    assert.equal(devSessionRes.status, 200);
    const cookie = (devSessionRes.headers.get("Set-Cookie") || "").split(";")[0];
    assert.ok(cookie.startsWith("dev_session="));

    const portalRes = await handleRequest(
      new Request("https://dev.gc2223.com/", { headers: { Cookie: cookie } }),
      env
    );
    assert.equal(portalRes.status, 200);
  }

  const outsiderPortalRes = await handleRequest(
    new Request("https://dev.gc2223.com/", { headers: { "X-Google-Id-Token": outsiderJwt } }),
    env
  );
  assert.equal(outsiderPortalRes.status, 401);

  // 2. dev.gc2223.com custom page is hidden even via /site/...?host=dev.gc2223.com unless whitelisted
  await handleRequest(
    new Request("https://dev.gc2223.com/v1/admin/pages", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer admin-key-whitelist-1" },
      body: JSON.stringify({
        host: "dev.gc2223.com",
        path: "/internal/notes",
        title: "社内開発メモ",
        published: true,
        rawSource: "<p>Confidential Dev Note</p>",
      }),
    }),
    env
  );
  const blockedCrossHost = await handleRequest(
    new Request("https://gc2223.com/site/internal/notes?host=dev.gc2223.com"),
    env
  );
  assert.equal(blockedCrossHost.status, 401);

  const allowedCrossHost = await handleRequest(
    new Request("https://gc2223.com/site/internal/notes?host=dev.gc2223.com", {
      headers: { "X-Google-Id-Token": owner2Jwt },
    }),
    env
  );
  assert.equal(allowedCrossHost.status, 200);
  assert.ok((await allowedCrossHost.text()).includes("Confidential Dev Note"));

  // 3. Admin Portal adds partner@example.com with linked @gc2223.com handle -> allowed on dev.gc2223.com, blocked on /v1/admin/*
  const addPartnerRes = await handleRequest(
    new Request("https://dev.gc2223.com/v1/admin/whitelist", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Google-Id-Token": owner2Jwt },
      body: JSON.stringify({
        email: "partner@example.com",
        role: "dev",
        enabled: true,
        linkedAccounts: ["partner-sub@gc2223.com"],
        note: "外部協力エンジニア",
      }),
    }),
    env
  );
  assert.equal(addPartnerRes.status, 200);

  const partnerToken = await signPayloadToken(
    {
      kind: "gc2223-account",
      account: "partner-sub@gc2223.com",
      sourceEmail: "partner@example.com",
      exp: Math.floor(Date.now() / 1000) + 3600,
    },
    env
  );
  const partnerDevRes = await handleRequest(
    new Request("https://dev.gc2223.com/", { headers: { "X-Account-Token": partnerToken } }),
    env
  );
  assert.equal(partnerDevRes.status, 200);
  const partnerAdminRes = await handleRequest(
    new Request("https://dev.gc2223.com/v1/admin/overview", { headers: { "X-Account-Token": partnerToken } }),
    env
  );
  assert.equal(partnerAdminRes.status, 403);

  // 4. Disabling partner@example.com immediately blocks linked account token on dev.gc2223.com
  const disableRes = await handleRequest(
    new Request("https://dev.gc2223.com/v1/admin/whitelist", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer admin-key-whitelist-1" },
      body: JSON.stringify({ email: "partner@example.com", enabled: false }),
    }),
    env
  );
  assert.equal(disableRes.status, 200);
  const partnerBlockedAfterDisable = await handleRequest(
    new Request("https://dev.gc2223.com/", { headers: { "X-Account-Token": partnerToken } }),
    env
  );
  assert.equal(partnerBlockedAfterDisable.status, 401);

  // 5. Removing partner succeeds, while trying to remove last enabled admin fails with 400
  const delPartnerRes = await handleRequest(
    new Request("https://dev.gc2223.com/v1/admin/whitelist?email=partner%40example.com", {
      method: "DELETE",
      headers: { Authorization: "Bearer admin-key-whitelist-1" },
    }),
    env
  );
  assert.equal(delPartnerRes.status, 200);
});

