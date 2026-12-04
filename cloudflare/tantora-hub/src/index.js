import HEAL from "./heal/main.js.txt";

const TOOLS = { heal: HEAL };
// ツールごとに必要な許可（自分回復を配信する時は self_heal を足す）
const TOOL_SCOPE = { heal: "throw_heal" };
const ALL_SCOPES = ["throw_heal", "self_heal"];
const SCOPE_ALIAS = {
  throw_heal: "throw_heal", "他人回復": "throw_heal",
  self_heal: "self_heal", "自分回復": "self_heal",
  all: "all", "全部": "all",
};
const ACTOR_EMAIL = "tantora@gc2223.com";
const ADMIN_EMAIL = "17crown2223@gmail.com";
const FIXED_IDS = new Set(["20132090", "19943089", "8326647"]);

function verifyTantoraOrigin(request) {
  const headers = [request.headers.get("Origin"), request.headers.get("Referer")].filter(Boolean);
  for (const raw of headers) {
    try {
      const parsed = new URL(raw);
      if (parsed.protocol !== "https:") continue;
      const host = parsed.hostname.toLowerCase();
      if (host === "tantora.jp" || host.endsWith(".tantora.jp")) {
        return { allowed: true, origin: parsed.origin };
      }
    } catch (_) {}
  }
  return { allowed: false, origin: "" };
}

// KVの値 → 許可の集合。旧形式 "true" と "*" は全許可
function parseScopes(v) {
  if (!v) return new Set();
  if (v === "true" || v === "*") return new Set(ALL_SCOPES);
  return new Set(v.split(",").map((s) => s.trim()).filter((s) => ALL_SCOPES.includes(s)));
}
function serializeScopes(set) {
  return set.size === ALL_SCOPES.length ? "*" : [...set].join(",");
}

async function safeEqual(a, b) {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ]);
  const u = new Uint8Array(x), v = new Uint8Array(y);
  let d = 0;
  for (let i = 0; i < u.length; i++) d |= u[i] ^ v[i];
  return d === 0;
}

// ---- 自前のメール解析 ----
function b64ToBytes(s) {
  const bin = atob(s.replace(/\s+/g, ""));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function qpToBytes(s) {
  s = s.replace(/=\r?\n/g, "");
  const out = [];
  const enc = new TextEncoder();
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "=" && /^[0-9A-Fa-f]{2}$/.test(s.slice(i + 1, i + 3))) {
      out.push(parseInt(s.slice(i + 1, i + 3), 16));
      i += 2;
    } else if (s.charCodeAt(i) < 128) {
      out.push(s.charCodeAt(i));
    } else {
      out.push(...enc.encode(c));
    }
  }
  return new Uint8Array(out);
}
function decodeBytes(bytes, charset) {
  try { return new TextDecoder(charset || "utf-8").decode(bytes); }
  catch (_) { return new TextDecoder("utf-8").decode(bytes); }
}
// 件名のエンコード（=?UTF-8?B?...?=）を戻す
function decodeWords(s) {
  s = s.replace(/\?=\s+=\?/g, "?==?");
  return s.replace(/=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g, (_, cs, e, t) => {
    try {
      const bytes = e.toLowerCase() === "b" ? b64ToBytes(t) : qpToBytes(t.replace(/_/g, " "));
      return decodeBytes(bytes, cs);
    } catch (_) { return t; }
  });
}
function splitHead(s) {
  const m = s.match(/\r?\n\r?\n/);
  if (!m) return [s, ""];
  return [s.slice(0, m.index), s.slice(m.index + m[0].length)];
}
function parseHeaders(h) {
  const out = {};
  for (const line of h.replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
    const k = line.indexOf(":");
    if (k > 0) out[line.slice(0, k).trim().toLowerCase()] = line.slice(k + 1).trim();
  }
  return out;
}
function decodeBody(body, enc, ct) {
  enc = (enc || "").toLowerCase();
  const cs = (ct.match(/charset="?([^";\s]+)"?/i) || [])[1] || "utf-8";
  let bytes;
  if (enc === "base64") bytes = b64ToBytes(body);
  else if (enc === "quoted-printable") bytes = qpToBytes(body);
  else bytes = new TextEncoder().encode(body);
  return decodeBytes(bytes, cs);
}
function collectTexts(raw, depth, acc) {
  if (depth > 5 || acc.length > 20) return acc;
  const [head, body] = splitHead(raw);
  const h = parseHeaders(head);
  const ct = h["content-type"] || "text/plain";
  const type = ct.split(";")[0].trim().toLowerCase();
  if (type.startsWith("multipart/")) {
    const b = ct.match(/boundary="?([^";]+)"?/i);
    if (!b) return acc;
    for (const seg of body.split("--" + b[1]).slice(1)) {
      if (seg.startsWith("--")) break;
      collectTexts(seg.replace(/^\r?\n/, ""), depth + 1, acc);
    }
  } else if (type === "text/plain" || type === "text/html") {
    try { acc.push(decodeBody(body, h["content-transfer-encoding"], ct)); } catch (_) {}
  }
  return acc;
}
// 本文からユーザーページURLのIDを集める
function extractIds(text) {
  const t = text.replace(/&amp;/gi, "&").replace(/%3D/gi, "=").replace(/%3F/gi, "?");
  const ids = new Set();
  const re = /tantora\.jp\/player[^\s"'<>]*?[?&]other_id=(\d{1,12})/gi;
  let m;
  while ((m = re.exec(t))) ids.add(m[1]);
  return [...ids].slice(0, 20);
}

export default {
  async fetch(request, env, ctx) {
    const u = new URL(request.url);
    if (u.pathname === "/ping") {
      return new Response("ok", { headers: { "X-Actor-Email": ACTOR_EMAIL } });
    }

    const { allowed, origin } = verifyTantoraOrigin(request);
    if (!allowed) {
      return new Response('console.error("[tantora-hub] Forbidden: non-whitelisted origin");', {
        status: 403,
        headers: { "content-type": "application/javascript; charset=utf-8", "cache-control": "no-store" }
      });
    }

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "access-control-allow-origin": origin,
          "access-control-allow-methods": "GET, POST, OPTIONS",
          "access-control-allow-headers": "Content-Type",
          "vary": "Origin, Referer",
        },
      });
    }

    const m = u.pathname.match(/^\/([a-z0-9_-]+)\/main\.js$/);
    if (m && TOOLS[m[1]]) {
      const id = u.searchParams.get("id") || "";
      if (!/^\d{1,12}$/.test(id)) {
        return new Response('console.error("[tantora-hub] Invalid player id");', {
          status: 400,
          headers: { "content-type": "application/javascript", "access-control-allow-origin": origin, "vary": "Origin, Referer" }
        });
      }

      const scope = TOOL_SCOPE[m[1]];
      let permitted = FIXED_IDS.has(id);
      if (!permitted && env.WHITELIST_KV && typeof env.WHITELIST_KV.get === "function") {
        permitted = parseScopes(await env.WHITELIST_KV.get(id)).has(scope);
      }

      if (!permitted) {
        return new Response('console.error("[tantora-hub] Unauthorized player id");', {
          status: 403,
          headers: { "content-type": "application/javascript", "access-control-allow-origin": origin, "vary": "Origin, Referer" }
        });
      }

      return new Response(`window.__SELF="${id}";\n` + TOOLS[m[1]], {
        headers: {
          "content-type": "application/javascript; charset=utf-8",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
          "access-control-allow-origin": origin,
          "vary": "Origin, Referer",
          "X-Actor-Email": ACTOR_EMAIL,
        },
      });
    }
    return new Response("Not found", { status: 404 });
  },

  // 件名: 「合言葉 ADD|DEL 他人回復|自分回復|全部」 本文: ユーザーページURL（複数可）
  async email(message, env, ctx) {
    if (!message.from.toLowerCase().includes(ADMIN_EMAIL)) {
      message.setReject("Unauthorized sender");
      return;
    }
    if (!env.ADMIN_PASS || !env.WHITELIST_KV || message.rawSize > 1000000) return;

    const subject = decodeWords(message.headers.get("subject") || "").normalize("NFKC").trim();
    const [pass, act, sc] = subject.split(/\s+/);
    if (!pass || !(await safeEqual(pass, env.ADMIN_PASS.normalize("NFKC")))) {
      console.log("[tantora-hub] bad passphrase");
      return;
    }
    const action = { add: "ADD", del: "DEL", "追加": "ADD", "削除": "DEL" }[(act || "").toLowerCase()];
    const scope = SCOPE_ALIAS[(sc || "").toLowerCase()];
    if (!action || !scope) {
      console.log("[tantora-hub] bad subject:", act, sc);
      return;
    }

    const raw = await new Response(message.raw).text();
    const ids = extractIds(collectTexts(raw, 0, []).join("\n"));
    if (!ids.length) {
      console.log("[tantora-hub] no player url in body");
      return;
    }

    const targets = scope === "all" ? ALL_SCOPES : [scope];
    for (const id of ids) {
      const set = parseScopes(await env.WHITELIST_KV.get(id));
      for (const t of targets) action === "ADD" ? set.add(t) : set.delete(t);
      if (set.size === 0) await env.WHITELIST_KV.delete(id);
      else await env.WHITELIST_KV.put(id, serializeScopes(set));
    }
    console.log("[tantora-hub]", action, scope, ids.join(","));
  }
};
