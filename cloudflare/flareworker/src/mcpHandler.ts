const TOOLS = [
  {
    name: "fetch_agy_tasks",
    description: "agy@gc2223.com に届いたタスク指示と添付ファイル一覧を取得する",
    inputSchema: {
      type: "object",
      properties: {
        status: { type: "string", description: "pending または done（デフォルト: pending）" }
      }
    }
  },
  {
    name: "mark_agy_task_done",
    description: "処理完了した agy@gc2223.com タスクのステータスを done に更新する",
    inputSchema: {
      type: "object",
      properties: {
        email_id: { type: "string", description: "メールID" }
      },
      required: ["email_id"]
    }
  },
  {
    name: "get_latest_otp",
    description: "*@gc2223.com に届いた最新の認証コード(OTP)を取得する",
    inputSchema: {
      type: "object",
      properties: {
        recipient: { type: "string", description: "宛先アドレス（省略時は全アドレス対象）" }
      }
    }
  },
  {
    name: "d1_query",
    description: "gc2223 D1 データベースに対して読み取り専用SQL（SELECT / PRAGMA / EXPLAIN）を実行する",
    inputSchema: {
      type: "object",
      properties: {
        sql: { type: "string", description: "読み取り専用SQL文" }
      },
      required: ["sql"]
    }
  },
  {
    name: "manage_shortlink",
    description: "D1 の短縮URL (shortlinks) を一覧取得または登録・更新する",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "upsert"], description: "list または upsert" },
        slug: { type: "string", description: "スラッグ（upsert時は必須）" },
        target_url: { type: "string", description: "転送先URL（upsert時は必須）" }
      },
      required: ["action"]
    }
  },
  {
    name: "system_status",
    description: "Cloudflare Workers MCP エッジの稼働状態・現在時刻(UTC)・D1テーブル一覧を取得する",
    inputSchema: {
      type: "object",
      properties: {}
    }
  },
  {
    name: "browser_use_v4_run",
    description: "Browser Use Cloud API V4 でステルスブラウザ操作を実行し結果を返す",
    inputSchema: {
      type: "object",
      properties: {
        task: { type: "string", description: "ブラウザに実行させる指示" },
        max_wait_sec: { type: "number", description: "最大待機秒数（デフォルト: 90）" }
      },
      required: ["task"]
    }
  },
  {
    name: "wp_ai_ability",
    description: "WordPress AI プラグインの Abilities REST API を実行する",
    inputSchema: {
      type: "object",
      properties: {
        wp_base_url: { type: "string", description: "WordPress サイトURL" },
        endpoint: { type: "string", description: "wp-json/ 以降のパス" },
        payload: { type: "object", description: "送信するJSONボディ" },
        authorization: { type: "string", description: "Authorization ヘッダ値（任意）" }
      },
      required: ["wp_base_url", "endpoint", "payload"]
    }
  }
];

async function executeTool(name: string, args: any, env: any): Promise<string> {
  if (name === "fetch_agy_tasks") {
    const status = args?.status || "pending";
    const { results } = await env.DB.prepare(
      "SELECT id, recipient, sender, subject, body_text, status, received_at FROM inbound_emails WHERE (LOWER(TRIM(recipient)) = 'agy@gc2223.com' OR LOWER(TRIM(recipient)) LIKE 'agy+%@gc2223.com') AND status = ? ORDER BY received_at DESC LIMIT 20"
    ).bind(status).all();
    return JSON.stringify(results, null, 2);
  }

  if (name === "mark_agy_task_done") {
    await env.DB.prepare("UPDATE inbound_emails SET status = 'done' WHERE id = ?").bind(args.email_id).run();
    return JSON.stringify({ ok: true, id: args.email_id, status: "done" });
  }

  if (name === "get_latest_otp") {
    const to = (args?.recipient || "").trim();
    const stmt = to
      ? env.DB.prepare("SELECT recipient, sender, subject, otp_code, received_at FROM inbound_emails WHERE LOWER(TRIM(recipient)) = LOWER(?) AND otp_code != '' ORDER BY received_at DESC LIMIT 1").bind(to)
      : env.DB.prepare("SELECT recipient, sender, subject, otp_code, received_at FROM inbound_emails WHERE otp_code != '' ORDER BY received_at DESC LIMIT 1");
    const row = await stmt.first();
    return row ? JSON.stringify(row, null, 2) : "No OTP found";
  }

  if (name === "d1_query") {
    const sql = String(args?.sql || "").trim();
    if (!/^(SELECT|PRAGMA|EXPLAIN)/i.test(sql)) {
      throw new Error("Only read-only queries (SELECT, PRAGMA, EXPLAIN) are permitted");
    }
    const { results } = await env.DB.prepare(sql).all();
    return JSON.stringify(results || [], null, 2);
  }

  if (name === "manage_shortlink") {
    const action = String(args?.action || "list");
    if (action === "upsert") {
      const slug = String(args?.slug || "").trim();
      const targetUrl = String(args?.target_url || "").trim();
      if (!slug || !targetUrl) throw new Error("slug and target_url are required for upsert");
      await env.DB.prepare("INSERT OR REPLACE INTO shortlinks (slug, target_url, clicks) VALUES (?, ?, 0)")
        .bind(slug, targetUrl)
        .run();
      return JSON.stringify({ ok: true, slug, target_url: targetUrl });
    }
    const { results } = await env.DB.prepare("SELECT slug, target_url, clicks FROM shortlinks ORDER BY slug ASC LIMIT 100").all();
    return JSON.stringify(results || [], null, 2);
  }

  if (name === "system_status") {
    const { results } = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all();
    return JSON.stringify({
      status: "ok",
      runtime: "cloudflare-workers",
      endpoint: "https://mcp.gc2223.com",
      utc: new Date().toISOString(),
      tables: (results || []).map((r: any) => r.name)
    }, null, 2);
  }

  if (name === "browser_use_v4_run") {
    const apiKey = env.BROWSER_USE_API_KEY;
    if (!apiKey) return "Error: BROWSER_USE_API_KEY secret is not configured in Cloudflare Worker";
    const headers = { "X-Browser-Use-API-Key": apiKey, "Content-Type": "application/json" };
    const createRes = await fetch("https://api.browser-use.com/api/v4/runs", {
      method: "POST",
      headers,
      body: JSON.stringify({ task: args.task, keepAlive: 120 })
    });
    const created: any = await createRes.json();
    if (!created.id) return JSON.stringify(created);

    const maxWait = Math.min(Number(args.max_wait_sec || 90), 180);
    const start = Date.now();
    while ((Date.now() - start) / 1000 < maxWait) {
      await new Promise((r) => setTimeout(r, 3000));
      const stRes = await fetch(`https://api.browser-use.com/api/v4/runs/${created.id}/status`, { headers });
      const st: any = await stRes.json();
      if (["finished", "failed", "stopped", "cancelled"].includes(st.status)) break;
    }

    const fullRes = await fetch(`https://api.browser-use.com/api/v4/runs/${created.id}`, { headers });
    const full: any = await fullRes.json();
    const browserId = full.browserId || full.browser_id;
    if (browserId) {
      await fetch(`https://api.browser-use.com/api/v4/browsers/${browserId}`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ action: "stop" })
      }).catch(() => {});
    }
    return JSON.stringify(full, null, 2);
  }

  if (name === "wp_ai_ability") {
    const url = `${args.wp_base_url.replace(/\/$/, "")}/wp-json/${args.endpoint.replace(/^\//, "")}`;
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (args.authorization) headers["Authorization"] = args.authorization;
    const res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(args.payload || {})
    });
    return await res.text();
  }

  return `Unknown tool: ${name}`;
}

export async function handleMcpRequest(c: any) {
  if (c.env.MCP_API_KEY) {
    const auth = c.req.header("Authorization") || "";
    if (auth !== `Bearer ${c.env.MCP_API_KEY}`) {
      return c.json({ error: "Unauthorized" }, 401);
    }
  }

  if (c.req.method === "GET") {
    return c.json({
      status: "ok",
      name: "gc2223-cloud-mcp",
      runtime: "cloudflare-workers",
      tools: TOOLS.map((t) => t.name)
    });
  }

  const body = await c.req.json().catch(() => null);
  if (!body || !body.method) {
    return c.json({ jsonrpc: "2.0", error: { code: -32600, message: "Invalid Request" }, id: null }, 400);
  }

  const { id, method, params } = body;
  if (method === "initialize") {
    return c.json({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "gc2223-cloud-mcp", version: "2.0.0" }
      }
    });
  }

  if (method === "notifications/initialized") {
    return c.body(null, 202);
  }

  if (method === "ping") {
    return c.json({ jsonrpc: "2.0", id, result: {} });
  }

  if (method === "tools/list") {
    return c.json({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
  }

  if (method === "tools/call") {
    try {
      const text = await executeTool(params?.name, params?.arguments || {}, c.env);
      return c.json({
        jsonrpc: "2.0",
        id,
        result: { content: [{ type: "text", text }] }
      });
    } catch (e: any) {
      return c.json({
        jsonrpc: "2.0",
        id,
        result: { isError: true, content: [{ type: "text", text: String(e?.message || e) }] }
      });
    }
  }

  return c.json({ jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } }, 404);
}