import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {
  handleRequest,
  deriveVirtualAliasFromSub,
  assertSafeExternalUrl,
  redactSensitiveText,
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

  // 1. Initialize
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

  // 2. Reject mismatched alias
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

  // 3. Tool delegation when X-Scoped-GitHub-Token omitted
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

test("GET /v1/setup/termux-bridge and termux_run_preset serve canonical Termux bridge config and relay", async () => {
  const cfgRes = await handleRequest(new Request("https://gc2223.com/v1/client-config"));
  const cfg = await cfgRes.json();
  assert.equal(cfg.termuxBridge.defaultLocalUrl, "http://127.0.0.1:8787");
  assert.ok(cfg.termuxBridge.presets.includes("health_check"));
  assert.ok(cfg.termuxBridge.presets.includes("wrangler_deploy"));
  assert.ok(cfg.termuxBridge.presets.includes("backup_all"));
  assert.ok(cfg.termuxBridge.presets.includes("ollama_status"));

  const setupRes = await handleRequest(new Request("https://gc2223.com/v1/setup/termux-bridge"));
  assert.equal(setupRes.status, 200);
  const scriptText = await setupRes.text();
  assert.ok(scriptText.includes("bin/antigravity"));
  assert.ok(scriptText.includes("health_check"));
  assert.ok(scriptText.includes("backup_all"));

  // Delegate to APK when no tunnel URL is configured (also supports legacy tf_plan alias)
  const delegateRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Virtual-Alias": "u-abcdef123456@gc2223.com" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "t-1",
        method: "tools/call",
        params: { name: "termux_run_preset", arguments: { preset: "tf_plan" } },
      }),
    })
  );
  const delegateJson = await delegateRes.json();
  assert.equal(delegateJson.result.isError, false);
  assert.ok(delegateJson.result.content[0].text.includes("DELEGATE_TO_APK"));
  assert.ok(delegateJson.result.content[0].text.includes("terraform_plan"));

  // Ephemeral tunnel relay when X-Termux-Bridge-Url is provided
  let relayedAuth = "";
  const mockBridgeFetch = async (url, init) => {
    relayedAuth = init.headers.Authorization || "";
    assert.equal(url, "https://termux-tunnel.gc2223.com/run");
    return new Response(JSON.stringify({ ok: true, exitCode: 0, stdout: "OK" }), { status: 200 });
  };
  const relayRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Virtual-Alias": "u-abcdef123456@gc2223.com",
        "X-Termux-Bridge-Url": "https://termux-tunnel.gc2223.com",
        "X-Termux-Bridge-Token": "secret_local_bridge_token",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "t-2",
        method: "tools/call",
        params: { name: "termux_run_preset", arguments: { preset: "health_check" } },
      }),
    }),
    {},
    mockBridgeFetch
  );
  const relayJson = await relayRes.json();
  assert.equal(relayJson.result.isError, false);
  assert.equal(relayedAuth, "Bearer secret_local_bridge_token");
});

test("POST /mcp orchestrate_operation resolves Japanese intent and executes multi-step pipelines", async () => {
  // 1. Natural language prompt -> DELEGATE_PIPELINE_TO_APK (no tunnel)
  const planRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Virtual-Alias": "u-abcdef123456@gc2223.com" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "op-1",
        method: "tools/call",
        params: {
          name: "orchestrate_operation",
          arguments: { prompt: "最新を同期して MCP をデプロイして" },
        },
      }),
    })
  );
  const planJson = await planRes.json();
  assert.equal(planJson.result.isError, false);
  const plan = JSON.parse(planJson.result.content[0].text);
  assert.equal(plan.action, "DELEGATE_PIPELINE_TO_APK");
  assert.equal(plan.playbookId, "sync_and_deploy_mcp");
  assert.deepEqual(plan.steps.map((s) => s.preset), ["git_pull", "wrangler_deploy", "cloudflare_status"]);

  // 2. Multi-step tunnel relay executes all steps sequentially
  const executedPresets = [];
  const mockRelayFetch = async (url, init) => {
    const body = JSON.parse(init.body);
    executedPresets.push(body.preset);
    return new Response(JSON.stringify({ ok: true, exitCode: 0, stdout: `done:${body.preset}` }), { status: 200 });
  };
  const runRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Virtual-Alias": "u-abcdef123456@gc2223.com",
        "X-Termux-Bridge-Url": "https://termux-tunnel.gc2223.com",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "op-2",
        method: "tools/call",
        params: {
          name: "orchestrate_operation",
          arguments: { playbook: "full_backup" },
        },
      }),
    }),
    {},
    mockRelayFetch
  );
  const runJson = await runRes.json();
  assert.equal(runJson.result.isError, false);
  const runOut = JSON.parse(runJson.result.content[0].text);
  assert.equal(runOut.mode, "RELAY_EXECUTED");
  assert.equal(runOut.ok, true);
  assert.deepEqual(executedPresets, ["git_pull", "backup_all"]);

  // 3. Playbooks resource is discoverable via resources/read
  const resRead = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Virtual-Alias": "u-abcdef123456@gc2223.com" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "op-3",
        method: "resources/read",
        params: { uri: "mcp://gc2223.com/operations/playbooks" },
      }),
    })
  );
  const resJson = await resRead.json();
  assert.ok(resJson.result.contents[0].text.includes("sync_and_update_apk"));
});

test("POST /mcp terraform_deploy_solution delegates zero-cost solution and exposes multi-provider catalog", async () => {
  const solRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Virtual-Alias": "u-abcdef123456@gc2223.com" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "tf-1",
        method: "tools/call",
        params: {
          name: "terraform_deploy_solution",
          arguments: {
            action: "plan",
            id: "free_crm_sheet",
            type: "workspace",
            provider: "google_workspace",
            description: "Zero-cost CRM on Google Sheets + Apps Script",
            code: "function doGet() { return ContentService.createTextOutput('OK'); }",
          },
        },
      }),
    })
  );
  const solJson = await solRes.json();
  assert.equal(solJson.result.isError, false);
  const plan = JSON.parse(solJson.result.content[0].text);
  assert.equal(plan.action, "DELEGATE_SOLUTION_TO_APK");
  assert.equal(plan.zeroCostGuard, true);
  assert.equal(plan.payload.type, "workspace");
  assert.equal(plan.payload.max_monthly_usd, 0);

  const catalogRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Virtual-Alias": "u-abcdef123456@gc2223.com" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "tf-2",
        method: "resources/read",
        params: { uri: "mcp://gc2223.com/providers/zero-cost-catalog" },
      }),
    })
  );
  const catalogJson = await catalogRes.json();
  const catalogText = catalogJson.result.contents[0].text;
  assert.ok(catalogText.includes("google_workspace"));
  assert.ok(catalogText.includes("supabase_neon_turso"));
  assert.ok(catalogText.includes("04_solution_engine.tf"));
});

test("POST /mcp auto_connect_ecosystem, gcp_enable_service_apis, and workspace_list_drive_files run server-side with ephemeral X-Google-Access-Token", async () => {
  const seenUrls = [];
  const mockGoogleFetch = async (url, init) => {
    seenUrls.push(`${init?.method || "GET"} ${url}`);
    assert.equal(init?.headers?.Authorization, "Bearer ya29.ephemeral_test_google_token_1234567890");
    if (url.includes("/oauth2/v3/userinfo")) {
      return new Response(
        JSON.stringify({ sub: "112233445566", email: "17crown2223@gmail.com", name: "Mituru" }),
        { status: 200 }
      );
    }
    if (url.includes("/v1/organizations:search")) {
      return new Response(
        JSON.stringify({ organizations: [{ name: "organizations/1001", displayName: "gc2223.com" }] }),
        { status: 200 }
      );
    }
    if (url.includes("/v1/projects?")) {
      return new Response(
        JSON.stringify({
          projects: [
            { projectId: "other-proj", name: "Other", projectNumber: "1", lifecycleState: "ACTIVE" },
            { projectId: "antigravity-513415", name: "AntiGravity Commander", projectNumber: "2", lifecycleState: "ACTIVE" },
          ],
        }),
        { status: 200 }
      );
    }
    if (url.includes("/v1/billingAccounts")) {
      return new Response(
        JSON.stringify({ billingAccounts: [{ name: "billingAccounts/AAA-BBB", displayName: "Zero Guard Billing", open: true }] }),
        { status: 200 }
      );
    }
    if (url.includes("/secrets?")) {
      return new Response(
        JSON.stringify({
          secrets: [
            { name: "projects/antigravity-513415/secrets/cf-api-token" },
            { name: "projects/antigravity-513415/secrets/gh-token" },
          ],
        }),
        { status: 200 }
      );
    }
    if (url.includes("/services?filter=state")) {
      return new Response(
        JSON.stringify({
          services: [
            { name: "projects/2/services/run.googleapis.com", config: { name: "run.googleapis.com" } },
            { name: "projects/2/services/secretmanager.googleapis.com", config: { name: "secretmanager.googleapis.com" } },
          ],
        }),
        { status: 200 }
      );
    }
    if (url.includes("/drive/v3/files")) {
      return new Response(
        JSON.stringify({
          files: [{ id: "file-1", name: "見積書テンプレ.gsheet", mimeType: "application/vnd.google-apps.spreadsheet", modifiedTime: "2026-11-23T00:00:00Z" }],
        }),
        { status: 200 }
      );
    }
    if (url.includes("/services:batchEnable")) {
      return new Response(JSON.stringify({ name: "operations/enable-1", done: true }), { status: 200 });
    }
    return new Response("Not Found", { status: 404 });
  };

  // 1. Server-side auto_connect_ecosystem
  const autoRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Virtual-Alias": "u-abcdef123456@gc2223.com",
        "X-Google-Access-Token": "ya29.ephemeral_test_google_token_1234567890",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "ac-1",
        method: "tools/call",
        params: { name: "auto_connect_ecosystem", arguments: {} },
      }),
    }),
    {},
    mockGoogleFetch
  );
  assert.equal(autoRes.status, 200);
  const autoJson = await autoRes.json();
  assert.equal(autoJson.result.isError, false);
  const autoPayload = JSON.parse(autoJson.result.content[0].text);
  assert.equal(autoPayload.mode, "SERVER_AUTOCONNECTED");
  assert.equal(autoPayload.user.email, "17crown2223@gmail.com");
  assert.equal(autoPayload.selectedProjectId, "antigravity-513415");
  assert.equal(autoPayload.projects.length, 2);
  assert.equal(autoPayload.organizations.length, 1);
  assert.deepEqual(autoPayload.vaultSecrets, ["cf-api-token", "gh-token"]);
  assert.ok(autoPayload.enabledApis.includes("run.googleapis.com"));
  assert.equal(autoPayload.workspaceDrive.connected, true);
  assert.equal(autoPayload.workspaceDrive.fileCount, 1);
  assert.equal(JSON.stringify(autoPayload).includes("ya29.ephemeral_test_google_token"), false);

  // 2. Server-side gcp_enable_service_apis
  const enableRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Virtual-Alias": "u-abcdef123456@gc2223.com",
        "X-Google-Access-Token": "ya29.ephemeral_test_google_token_1234567890",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "ac-2",
        method: "tools/call",
        params: {
          name: "gcp_enable_service_apis",
          arguments: { projectId: "antigravity-513415", apis: ["run.googleapis.com", "firebase.googleapis.com"] },
        },
      }),
    }),
    {},
    mockGoogleFetch
  );
  const enableJson = await enableRes.json();
  assert.equal(enableJson.result.isError, false);
  const enablePayload = JSON.parse(enableJson.result.content[0].text);
  assert.equal(enablePayload.mode, "SERVER_AUTOCONNECTED");
  assert.equal(enablePayload.projectId, "antigravity-513415");

  // 3. Server-side workspace_list_drive_files
  const driveRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Virtual-Alias": "u-abcdef123456@gc2223.com",
        "X-Google-Access-Token": "ya29.ephemeral_test_google_token_1234567890",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "ac-3",
        method: "tools/call",
        params: { name: "workspace_list_drive_files", arguments: { pageSize: 5 } },
      }),
    }),
    {},
    mockGoogleFetch
  );
  const driveJson = await driveRes.json();
  assert.equal(driveJson.result.isError, false);
  const drivePayload = JSON.parse(driveJson.result.content[0].text);
  assert.equal(drivePayload.mode, "SERVER_AUTOCONNECTED");
  assert.equal(drivePayload.count, 1);

  // 4. Backward compatibility: gcp_discover_resources without token still delegates to APK
  const delRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Virtual-Alias": "u-abcdef123456@gc2223.com",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "ac-4",
        method: "tools/call",
        params: { name: "gcp_discover_resources", arguments: {} },
      }),
    })
  );
  const delJson = await delRes.json();
  assert.equal(delJson.result.isError, false);
  assert.ok(delJson.result.content[0].text.includes("DELEGATE_TO_APK"));
});

test("POST /mcp dispatches cloud-deploy-edge.yml and cloud-terraform-engine.yml directly on GitHub Actions without Termux", async () => {
  const dispatchedCalls = [];
  const mockGhFetch = async (url, init) => {
    assert.equal(init.headers.Authorization, "Bearer ghp_test_cloud_dispatch_token_123456");
    if (init.method === "POST" && url.includes("/dispatches")) {
      dispatchedCalls.push({ url, body: JSON.parse(init.body) });
      return new Response(null, { status: 204 });
    }
    if (init.method === "GET" && url.includes("/runs")) {
      return new Response(
        JSON.stringify({
          workflow_runs: [
            {
              id: 99001,
              name: "Cloud Deploy Edge",
              event: "workflow_dispatch",
              status: "completed",
              conclusion: "success",
              head_sha: "c453e621234567890",
              created_at: "2026-11-23T22:00:00Z",
              updated_at: "2026-11-23T22:01:00Z",
              html_url: "https://github.com/17crown1901mituru/gc2223-workspace/actions/runs/99001",
            },
          ],
        }),
        { status: 200 }
      );
    }
    return new Response("Not Found", { status: 404 });
  };

  const cloudEnv = {
    GITHUB_DISPATCH_TOKEN: "ghp_test_cloud_dispatch_token_123456",
    DEFAULT_GITHUB_REPO: "17crown1901mituru/gc2223-workspace",
  };

  // 1. orchestrate_operation (sync_and_deploy_mcp) -> GitHub Actions cloud-deploy-edge.yml (no Termux!)
  const opRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Virtual-Alias": "u-abcdef123456@gc2223.com" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "cloud-1",
        method: "tools/call",
        params: { name: "orchestrate_operation", arguments: { prompt: "MCP と flareworker をクラウドデプロイして" } },
      }),
    }),
    cloudEnv,
    mockGhFetch
  );
  const opJson = await opRes.json();
  assert.equal(opJson.result.isError, false);
  const opOut = JSON.parse(opJson.result.content[0].text);
  assert.equal(opOut.mode, "CLOUD_ACTIONS_DISPATCHED");
  assert.equal(opOut.termuxRequired, false);
  assert.equal(opOut.workflow, "cloud-deploy-edge.yml");

  // 2. terraform_deploy_solution -> GitHub Actions cloud-terraform-engine.yml with base64 code & $0 guard
  const tfRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Virtual-Alias": "u-abcdef123456@gc2223.com" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "cloud-2",
        method: "tools/call",
        params: {
          name: "terraform_deploy_solution",
          arguments: {
            action: "apply",
            id: "zero_cost_lp",
            type: "cloudflare",
            provider: "cloudflare_edge",
            description: "Zero cost landing page",
            code: "export default { fetch: () => new Response('OK') }",
          },
        },
      }),
    }),
    cloudEnv,
    mockGhFetch
  );
  const tfJson = await tfRes.json();
  assert.equal(tfJson.result.isError, false);
  const tfOut = JSON.parse(tfJson.result.content[0].text);
  assert.equal(tfOut.mode, "CLOUD_ACTIONS_DISPATCHED");
  assert.equal(tfOut.termuxRequired, false);
  assert.equal(tfOut.zeroCostGuard, true);
  assert.equal(tfOut.workflow, "cloud-terraform-engine.yml");
  assert.equal(dispatchedCalls[1].body.inputs.solution_id, "zero_cost_lp");
  assert.equal(dispatchedCalls[1].body.inputs.commit_manifest, "true");
  assert.equal(
    Buffer.from(dispatchedCalls[1].body.inputs.code_b64, "base64").toString("utf8"),
    "export default { fetch: () => new Response('OK') }"
  );

  // 3. cloud_run_workflow + cloud_list_workflow_runs
  const runRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Virtual-Alias": "u-abcdef123456@gc2223.com" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "cloud-3",
        method: "tools/call",
        params: { name: "cloud_run_workflow", arguments: { workflow: "deploy_edge", target: "mcp" } },
      }),
    }),
    cloudEnv,
    mockGhFetch
  );
  const runOut = JSON.parse((await runRes.json()).result.content[0].text);
  assert.equal(runOut.mode, "CLOUD_ACTIONS_DISPATCHED");
  assert.equal(runOut.inputs.target, "mcp");

  const listRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Virtual-Alias": "u-abcdef123456@gc2223.com" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "cloud-4",
        method: "tools/call",
        params: { name: "cloud_list_workflow_runs", arguments: { workflow: "deploy_edge", limit: 3 } },
      }),
    }),
    cloudEnv,
    mockGhFetch
  );
  const listOut = JSON.parse((await listRes.json()).result.content[0].text);
  assert.equal(listOut.mode, "CLOUD_ACTIONS_STATUS");
  assert.equal(listOut.runs[0].conclusion, "success");
});

test("POST /mcp automatically relays to workers.dev on upstream HTTP 525 with loop and SSRF guards", async () => {
  const seenCalls = [];
  const mockFetch = async (url, init = {}) => {
    seenCalls.push({ url: String(url), headers: init.headers || {} });
    if (String(url).startsWith("https://api.github.com/")) {
      return new Response("error code: 525\n", { status: 525 });
    }
    if (String(url) === "https://antigravity-stateless-mcp.example-acct.workers.dev/mcp") {
      assert.equal(init.headers["X-MCP-Relay-Hop"], "1");
      assert.equal(init.headers["X-Virtual-Alias"], "u-abcdef123456@gc2223.com");
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: "relay-525-1",
          result: {
            isError: false,
            content: [{ type: "text", text: JSON.stringify({ ok: true, mode: "CLOUD_ACTIONS_STATUS", count: 1 }) }],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  // 1. Custom domain 525 -> auto-relays once to workers.dev and succeeds
  const okRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Virtual-Alias": "u-abcdef123456@gc2223.com",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "relay-525-1",
        method: "tools/call",
        params: { name: "cloud_list_workflow_runs", arguments: { limit: 1 } },
      }),
    }),
    {
      GITHUB_DISPATCH_TOKEN: "gho_test_token",
      DEFAULT_GITHUB_REPO: "17crown1901mituru/gc2223-workspace",
      MCP_WORKERS_DEV_URL: "https://antigravity-stateless-mcp.example-acct.workers.dev",
    },
    mockFetch
  );
  assert.equal(okRes.status, 200);
  assert.equal(okRes.headers.get("X-MCP-Relayed"), "workers.dev");
  const okJson = await okRes.json();
  assert.equal(okJson.result.isError, false);
  assert.equal(seenCalls.length, 2);

  // 2. Loop guard: X-MCP-Relay-Hop=1 does NOT relay again
  seenCalls.length = 0;
  const loopRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Virtual-Alias": "u-abcdef123456@gc2223.com",
        "X-MCP-Relay-Hop": "1",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "relay-525-loop",
        method: "tools/call",
        params: { name: "cloud_list_workflow_runs", arguments: { limit: 1 } },
      }),
    }),
    {
      GITHUB_DISPATCH_TOKEN: "gho_test_token",
      DEFAULT_GITHUB_REPO: "17crown1901mituru/gc2223-workspace",
      MCP_WORKERS_DEV_URL: "https://antigravity-stateless-mcp.example-acct.workers.dev",
    },
    mockFetch
  );
  const loopJson = await loopRes.json();
  assert.equal(loopJson.result.isError, true);
  assert.equal(seenCalls.length, 1);

  // 3. SSRF guard: non-workers.dev URL is never called
  seenCalls.length = 0;
  const ssrfRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Virtual-Alias": "u-abcdef123456@gc2223.com",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "relay-525-ssrf",
        method: "tools/call",
        params: { name: "cloud_list_workflow_runs", arguments: { limit: 1 } },
      }),
    }),
    {
      GITHUB_DISPATCH_TOKEN: "gho_test_token",
      DEFAULT_GITHUB_REPO: "17crown1901mituru/gc2223-workspace",
      MCP_WORKERS_DEV_URL: "https://evil.example.com",
    },
    mockFetch
  );
  const ssrfJson = await ssrfRes.json();
  assert.equal(ssrfJson.result.isError, true);
  assert.equal(seenCalls.length, 1);
});

test("POST /mcp supports named <account>@gc2223.com tenant aliases, Tier-0 zero-GCP auto-connect, GitHub-only auto-connect, and gcp_bootstrap_free_project", async () => {
  // 1. Named tenant alias accepted; reserved admin alias rejected; mismatched JWT email rejected
  const reservedRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Virtual-Alias": "admin@gc2223.com" },
      body: JSON.stringify({ jsonrpc: "2.0", id: "res-1", method: "ping", params: {} }),
    })
  );
  assert.equal(reservedRes.status, 400);

  const aliceJwt = makeUnsignedTestJwt({
    sub: "9988776655443322",
    iss: "https://accounts.google.com",
    exp: Math.floor(Date.now() / 1000) + 3600,
    email: "alice@gmail.com",
  });
  const spoofRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Virtual-Alias": "bob@gc2223.com",
        "X-Google-Id-Token": aliceJwt,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: "spoof-1", method: "ping", params: {} }),
    })
  );
  assert.equal(spoofRes.status, 403);

  const validTenantRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Virtual-Alias": "alice@gc2223.com",
        "X-Google-Id-Token": aliceJwt,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: "ok-tenant-1", method: "initialize", params: {} }),
    })
  );
  assert.equal(validTenantRes.status, 200);
  const validTenantJson = await validTenantRes.json();
  assert.equal(validTenantJson.result.statelessMeta.virtualAlias, "alice@gc2223.com");
  assert.equal(validTenantJson.result.statelessMeta.authLevel, "id-token-verified");

  // 2. Plain Google account with 0 GCP projects -> auto Tier 0 Managed Zero-Start
  const mockZeroGcpFetch = async (url) => {
    const u = String(url);
    if (u.includes("oauth2/v3/userinfo")) {
      return new Response(JSON.stringify({ email: "alice@gmail.com", name: "Alice", sub: "9988776655443322" }), { status: 200 });
    }
    if (u.includes("organizations:search")) {
      return new Response(JSON.stringify({ organizations: [] }), { status: 200 });
    }
    if (u.includes("/v1/projects")) {
      return new Response(JSON.stringify({ projects: [] }), { status: 200 });
    }
    if (u.includes("billingAccounts")) {
      return new Response(JSON.stringify({ billingAccounts: [] }), { status: 200 });
    }
    if (u.includes("drive/v3/files")) {
      return new Response(JSON.stringify({ files: [{ id: "f1", name: "Sheet1", mimeType: "application/vnd.google-apps.spreadsheet" }] }), { status: 200 });
    }
    if (u.includes("v3/projects")) {
      return new Response(JSON.stringify({ error: { message: "User has not accepted Google Cloud Terms of Service." } }), { status: 403 });
    }
    return new Response("{}", { status: 404 });
  };

  const tier0Res = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Virtual-Alias": "alice@gc2223.com",
        "X-Google-Access-Token": "ya29.plain-google-only-token",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "tier0-1",
        method: "tools/call",
        params: { name: "auto_connect_ecosystem", arguments: {} },
      }),
    }),
    {},
    mockZeroGcpFetch
  );
  const tier0Out = JSON.parse((await tier0Res.json()).result.content[0].text);
  assert.equal(tier0Out.ok, true);
  assert.equal(tier0Out.provisioningTier, "TIER_0_MANAGED_ZERO_START");
  assert.equal(tier0Out.gcpRequired, false);
  assert.equal(tier0Out.tenantAlias, "alice@gc2223.com");
  assert.equal(tier0Out.workspaceDrive.connected, true);
  assert.equal(tier0Out.autoProvisioningPlan.bootstrapTool, "gcp_bootstrap_free_project");

  // 3. gcp_bootstrap_free_project gracefully falls back to Tier 0 if GCP ToS not accepted
  const tosFallbackRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Virtual-Alias": "alice@gc2223.com",
        "X-Google-Access-Token": "ya29.plain-google-only-token",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "boot-tos",
        method: "tools/call",
        params: { name: "gcp_bootstrap_free_project", arguments: {} },
      }),
    }),
    {},
    mockZeroGcpFetch
  );
  const tosOut = JSON.parse((await tosFallbackRes.json()).result.content[0].text);
  assert.equal(tosOut.ok, true);
  assert.equal(tosOut.status, "TOS_REQUIRED_FALLBACK_TIER_0");
  assert.equal(tosOut.fallbackMode, "TIER_0_MANAGED_ZERO_START");
  assert.equal(tosOut.gcpRequired, false);

  // 4. gcp_bootstrap_free_project succeeds when GCP ToS accepted
  const mockBootstrapOkFetch = async (url) => {
    const u = String(url);
    if (u.includes("v3/projects")) {
      return new Response(JSON.stringify({ name: "operations/cp.12345" }), { status: 200 });
    }
    if (u.includes("services:batchEnable")) {
      return new Response(JSON.stringify({ name: "operations/en.12345" }), { status: 200 });
    }
    return new Response("{}", { status: 404 });
  };
  const bootOkRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Virtual-Alias": "alice@gc2223.com",
        "X-Google-Access-Token": "ya29.tos-accepted-token",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "boot-ok",
        method: "tools/call",
        params: { name: "gcp_bootstrap_free_project", arguments: { projectId: "gc2223-alice-free1" } },
      }),
    }),
    {},
    mockBootstrapOkFetch
  );
  const bootOkOut = JSON.parse((await bootOkRes.json()).result.content[0].text);
  assert.equal(bootOkOut.ok, true);
  assert.equal(bootOkOut.status, "GCP_FREE_PROJECT_BOOTSTRAPPED");
  assert.equal(bootOkOut.projectId, "gc2223-alice-free1");
  assert.equal(bootOkOut.workspaceApiEnable.ok, true);

  // 5. GitHub-only auto_connect_ecosystem works without Google token
  const mockGhOnlyFetch = async (url) => {
    const u = String(url);
    if (u === "https://api.github.com/user") {
      return new Response(JSON.stringify({ login: "dev-taro", name: "Taro", email: "taro@example.com" }), { status: 200 });
    }
    if (u.startsWith("https://api.github.com/user/repos")) {
      return new Response(JSON.stringify([{ full_name: "dev-taro/my-app", private: true, default_branch: "main" }]), { status: 200 });
    }
    return new Response("{}", { status: 404 });
  };
  const ghOnlyRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Virtual-Alias": "taro@gc2223.com",
        "X-Scoped-GitHub-Token": "gho_dev_taro_token",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "gh-only-1",
        method: "tools/call",
        params: { name: "auto_connect_ecosystem", arguments: {} },
      }),
    }),
    {},
    mockGhOnlyFetch
  );
  const ghOnlyOut = JSON.parse((await ghOnlyRes.json()).result.content[0].text);
  assert.equal(ghOnlyOut.ok, true);
  assert.equal(ghOnlyOut.provisioningTier, "TIER_0_MANAGED_ZERO_START");
  assert.equal(ghOnlyOut.tenantAlias, "taro@gc2223.com");
  assert.equal(ghOnlyOut.github.connected, true);
  assert.equal(ghOnlyOut.github.login, "dev-taro");
  assert.equal(ghOnlyOut.github.repoCount, 1);
});

test("POST /mcp antigravity_hub_release_info and build_antigravity_hub playbook integrate with GitHub Releases & Actions", async () => {
  const seenCalls = [];
  const mockReleaseFetch = async (url, init = {}) => {
    const u = String(url);
    seenCalls.push({ url: u, method: init.method || "GET" });
    if (u.includes("/releases/tags/antigravity-hub-latest")) {
      return new Response(
        JSON.stringify({
          tag_name: "antigravity-hub-latest",
          name: "AntiGravity Hub Latest (v1.0.99)",
          html_url: "https://github.com/17crown1901mituru/gc2223-workspace/releases/tag/antigravity-hub-latest",
          published_at: "2026-11-24T08:30:00Z",
          target_commitish: "abcdef1234567890",
          assets: [
            {
              name: "antigravity-hub-latest.apk",
              size: 24500000,
              download_count: 3,
              updated_at: "2026-11-24T08:30:00Z",
              browser_download_url:
                "https://github.com/17crown1901mituru/gc2223-workspace/releases/download/antigravity-hub-latest/antigravity-hub-latest.apk",
              content_type: "application/vnd.android.package-archive",
            },
            {
              name: "antigravity-hub-manifest.json",
              size: 620,
              download_count: 1,
              updated_at: "2026-11-24T08:30:00Z",
              browser_download_url:
                "https://github.com/17crown1901mituru/gc2223-workspace/releases/download/antigravity-hub-latest/antigravity-hub-manifest.json",
              content_type: "application/json",
            },
          ],
        }),
        { status: 200 }
      );
    }
    if (u.includes("/actions/workflows/orchestra-antigravity-apk.yml/runs")) {
      return new Response(
        JSON.stringify({
          workflow_runs: [
            {
              id: 990011,
              run_number: 99,
              status: "completed",
              conclusion: "success",
              event: "push",
              head_sha: "abcdef1234567890",
              created_at: "2026-11-24T08:25:00Z",
              updated_at: "2026-11-24T08:30:00Z",
              html_url: "https://github.com/17crown1901mituru/gc2223-workspace/actions/runs/990011",
            },
          ],
        }),
        { status: 200 }
      );
    }
    if (u.includes("/actions/workflows/orchestra-antigravity-apk.yml/dispatches")) {
      return new Response(null, { status: 204 });
    }
    return new Response("{}", { status: 404 });
  };

  // 1. Fetch AntiGravity Hub release info
  const relRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Virtual-Alias": "u-112233445566@gc2223.com",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "hub-rel-1",
        method: "tools/call",
        params: { name: "antigravity_hub_release_info", arguments: {} },
      }),
    }),
    { GITHUB_DISPATCH_TOKEN: "gho_test_dispatch_token" },
    mockReleaseFetch
  );
  assert.equal(relRes.status, 200);
  const relOut = JSON.parse((await relRes.json()).result.content[0].text);
  assert.equal(relOut.ok, true);
  assert.equal(relOut.releaseAvailable, true);
  assert.equal(relOut.release.tag, "antigravity-hub-latest");
  assert.equal(relOut.release.apkAsset.name, "antigravity-hub-latest.apk");
  assert.equal(relOut.recentBuilds.length, 1);
  assert.equal(relOut.recentBuilds[0].conclusion, "success");

  // 2. Dispatch build_antigravity_hub via Japanese prompt without Termux
  const buildRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Virtual-Alias": "u-112233445566@gc2223.com",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "hub-build-1",
        method: "tools/call",
        params: {
          name: "orchestrate_operation",
          arguments: { prompt: "AntiGravity Hub 最新版を生成して" },
        },
      }),
    }),
    { GITHUB_DISPATCH_TOKEN: "gho_test_dispatch_token" },
    mockReleaseFetch
  );
  assert.equal(buildRes.status, 200);
  const buildOut = JSON.parse((await buildRes.json()).result.content[0].text);
  assert.equal(buildOut.ok, true);
  assert.equal(buildOut.mode, "CLOUD_ACTIONS_DISPATCHED");
  assert.equal(buildOut.playbookId, "build_antigravity_hub");
  assert.equal(buildOut.workflow, "orchestra-antigravity-apk.yml");
  assert.equal(seenCalls.some((c) => c.method === "POST" && c.url.includes("orchestra-antigravity-apk.yml/dispatches")), true);
});

test("termux_run_preset supports agw_status preset and agw alias for OrchestraAntiGravity bridge", async () => {
  const res = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Virtual-Alias": "u-112233445566@gc2223.com",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "agw-preset-1",
        method: "tools/call",
        params: {
          name: "termux_run_preset",
          arguments: { preset: "agw" },
        },
      }),
    })
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.result.isError, false);
  const delegation = JSON.parse(body.result.content[0].text);
  assert.equal(delegation.action, "DELEGATE_TO_APK");
  assert.equal(delegation.validatedArgs.preset, "agw_status");

  const setupRes = await handleRequest(new Request("https://gc2223.com/v1/setup/termux-bridge"));
  assert.equal(setupRes.status, 200);
  const setupScript = await setupRes.text();
  assert.ok(setupScript.includes("bin/agw"));
  assert.ok(setupScript.includes("agw_status"));
});

test("POST /mcp detect_account_workflows and auto_connect_ecosystem orchestrate iCloud/GitHub/Meta/Google domains without forcing Google login", async () => {
  // 1. iCloud email passed to detect_account_workflows -> strips local part (Zero-PII) and detects Apple/iCloud workflows
  const icloudRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Virtual-Alias": "hanako@gc2223.com",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "dom-icloud",
        method: "tools/call",
        params: {
          name: "detect_account_workflows",
          arguments: { emailDomain: "secret.hanako@icloud.com" },
        },
      }),
    })
  );
  assert.equal(icloudRes.status, 200);
  const icloudJson = await icloudRes.json();
  assert.equal(icloudJson.result.isError, false);
  const icloudText = icloudJson.result.content[0].text;
  assert.equal(icloudText.includes("secret.hanako"), false, "Must strip PII local part");
  const icloudOut = JSON.parse(icloudText);
  assert.equal(icloudOut.provider, "apple.com");
  assert.equal(icloudOut.domain, "icloud.com");
  assert.equal(icloudOut.googleLoginRequired, false);
  assert.equal(icloudOut.hasNativeAutoLogin, false);
  assert.equal(icloudOut.recommendedPlaybook, "domain_icloud_workflow");

  // 2. auto_connect_ecosystem works for Meta domain with ZERO OAuth tokens (no forced Google login)
  const metaRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Virtual-Alias": "taro@gc2223.com",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "dom-meta",
        method: "tools/call",
        params: {
          name: "auto_connect_ecosystem",
          arguments: { emailDomain: "meta.com" },
        },
      }),
    })
  );
  assert.equal(metaRes.status, 200);
  const metaJson = await metaRes.json();
  assert.equal(metaJson.result.isError, false);
  const metaOut = JSON.parse(metaJson.result.content[0].text);
  assert.equal(metaOut.ok, true);
  assert.equal(metaOut.mode, "TIER_0_DOMAIN_ORCHESTRATION");
  assert.equal(metaOut.googleLoginRequired, false);
  assert.equal(metaOut.domainProfile.provider, "facebook.com");
  assert.equal(metaOut.domainProfile.recommendedPlaybook, "domain_meta_workflow");

  // 3. orchestrate_operation resolves playbook automatically from emailDomain=icloud.com
  const orchRes = await handleRequest(
    new Request("https://gc2223.com/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Virtual-Alias": "hanako@gc2223.com",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "dom-orch",
        method: "tools/call",
        params: {
          name: "orchestrate_operation",
          arguments: { emailDomain: "icloud.com" },
        },
      }),
    })
  );
  assert.equal(orchRes.status, 200);
  const orchOut = JSON.parse((await orchRes.json()).result.content[0].text);
  assert.equal(orchOut.playbookId, "domain_icloud_workflow");
  assert.equal(orchOut.googleLoginRequired, false);
  assert.equal(orchOut.domainProfile.provider, "apple.com");
});



