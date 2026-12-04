import { extractEmailAddress, initTables, registerEmailHubAccount } from "./core/context";
import { detectAccountProfile } from "./core/identityOrchestrator";

interface ParsedAttachment {
  filename: string;
  mimeType: string;
  sizeBytes: number;
  dataBase64: string;
}

interface ParseResult {
  text: string;
  html: string;
  attachments: ParsedAttachment[];
}

function decodeBytes(bytes: Uint8Array, charset: string): string {
  const cs = (charset || "utf-8").toLowerCase().trim();
  try {
    return new TextDecoder(cs).decode(bytes);
  } catch {
    return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  }
}

function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, "");
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function decodeBase64Text(str: string, charset: string): string {
  try {
    return decodeBytes(base64ToBytes(str), charset);
  } catch {
    return str;
  }
}

function decodeQuotedPrintable(str: string, charset: string): string {
  const unfolded = str.replace(/=\r?\n/g, "");
  const bytes: number[] = [];
  for (let i = 0; i < unfolded.length; i++) {
    if (unfolded[i] === "=" && /^[0-9A-Fa-f]{2}$/.test(unfolded.slice(i + 1, i + 3))) {
      bytes.push(parseInt(unfolded.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(unfolded.charCodeAt(i) & 0xff);
    }
  }
  return decodeBytes(new Uint8Array(bytes), charset);
}

function decodeMimeHeader(val: string): string {
  return val.replace(/=\?([^?]+)\?([BQbq])\?([^?]+)\?=/g, (_, cs, enc, data) => {
    return enc.toUpperCase() === "B"
      ? decodeBase64Text(data, cs)
      : decodeQuotedPrintable(data.replace(/_/g, " "), cs);
  });
}

function parseMimePart(rawPart: string): ParseResult {
  const splitIdx = rawPart.search(/\r?\n\r?\n/);
  if (splitIdx === -1) return { text: rawPart, html: "", attachments: [] };

  // 折り返されたMIMEヘッダ(改行+空白)を1行に展開してから解析
  const headerBlock = rawPart.slice(0, splitIdx).replace(/\r?\n[ \t]+/g, " ");
  const bodyBlock = rawPart.slice(splitIdx).replace(/^\r?\n\r?\n/, "");

  const ctLineMatch = headerBlock.match(/^Content-Type:\s*([^\r\n]+)/im);
  const ctFull = ctLineMatch ? ctLineMatch[1] : "text/plain";
  const contentType = ctFull.split(";")[0].toLowerCase().trim();
  const charsetMatch = ctFull.match(/charset=["']?([^"'\s;]+)["']?/i);
  const boundaryMatch = ctFull.match(/boundary=["']?([^"'\s;]+)["']?/i);

  const cteMatch = headerBlock.match(/^Content-Transfer-Encoding:\s*([^\r\n;]+)/im);
  const cdMatch = headerBlock.match(/^Content-Disposition:\s*([^\r\n;]+)/im);
  const filenameMatch =
    headerBlock.match(/filename\*=UTF-8''([^\r\n;]+)/i) ||
    headerBlock.match(/filename=["']?([^"'\r\n;]+)["']?/i) ||
    headerBlock.match(/name=["']?([^"'\r\n;]+)["']?/i);

  const charset = charsetMatch?.[1] || "utf-8";
  const encoding = (cteMatch?.[1] || "").toLowerCase().trim();
  const disposition = (cdMatch?.[1] || "").toLowerCase().trim();

  // Stage 1: マルチパートの再帰展開
  if (contentType.startsWith("multipart/") && boundaryMatch) {
    const boundary = boundaryMatch[1];
    const parts = bodyBlock.split("--" + boundary).slice(1);
    let text = "";
    let html = "";
    const attachments: ParsedAttachment[] = [];
    for (const p of parts) {
      if (p.startsWith("--")) break;
      const res = parseMimePart(p.replace(/^\r?\n/, ""));
      if (res.text && !text) text = res.text;
      if (res.html && !html) html = res.html;
      attachments.push(...res.attachments);
    }
    return { text, html, attachments };
  }

  // Stage 3a: 添付ファイル抽出
  const isAttachment =
    disposition === "attachment" ||
    (!!filenameMatch && !contentType.startsWith("text/plain") && !contentType.startsWith("text/html"));

  if (isAttachment) {
    let rawName = filenameMatch ? filenameMatch[1].trim() : "attachment.bin";
    try {
      rawName = decodeURIComponent(rawName);
    } catch {}
    const filename = decodeMimeHeader(rawName);

    const fileBytes =
      encoding === "base64" ? base64ToBytes(bodyBlock) : new TextEncoder().encode(bodyBlock);

    if (fileBytes.length > 0 && fileBytes.length <= 1_800_000) {
      return {
        text: "",
        html: "",
        attachments: [
          {
            filename,
            mimeType: contentType,
            sizeBytes: fileBytes.length,
            dataBase64: bytesToBase64(fileBytes),
          },
        ],
      };
    }
    return { text: "", html: "", attachments: [] };
  }

  // Stage 2: 本文デコードと HTML/テキスト整形
  let decoded = bodyBlock;
  if (encoding === "base64") {
    decoded = decodeBase64Text(bodyBlock, charset);
  } else if (encoding === "quoted-printable") {
    decoded = decodeQuotedPrintable(bodyBlock, charset);
  }

  if (contentType === "text/html") {
    const plainFallback = decoded
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/\s{2,}/g, "\n")
      .trim();
    return { text: plainFallback, html: decoded, attachments: [] };
  }

  return { text: decoded.trim(), html: "", attachments: [] };
}

function extractOtpCode(subject: string, body: string): string {
  const text = `${subject}\n${body}`;
  const m =
    text.match(/(?:認証コード|確認コード|ワンタイムパスワード|セキュリティコード|パスコード|verification code|security code|passcode|OTP|code)[^\dA-Z]{0,20}([0-9]{4,8}|G-[0-9]{6}|[0-9]{3}-[0-9]{3})/i) ||
    text.match(/(?:^|\s|【|\[|：|:)([0-9]{6})(?=[\s】\]。\.」』\)]|$)/);
  return m ? m[1] : "";
}

export async function handleInboundEmail(message: any, env: any, ctx: any) {
  try {
    const emailId = crypto.randomUUID();
    const recipient = message.to || "";
    const sender = message.from || "";
    const subject = decodeMimeHeader(message.headers.get("subject") || "(No Subject)");

    const rawText = await new Response(message.raw).text();
    const parsed = parseMimePart(rawText);
    const bodyText = (parsed.text || "(本文なし)").slice(0, 20000);
    const bodyHtml = (parsed.html || "").slice(0, 40000);
    const otpCode = extractOtpCode(subject, bodyText);
    const lowerTo = recipient.toLowerCase().trim();
    const initialStatus = (lowerTo === "agy@gc2223.com" || lowerTo.startsWith("agy+")) ? "pending" : "received";

    await initTables(env.DB).catch(() => {});

    await env.DB.prepare(
      "INSERT INTO inbound_emails (id, recipient, sender, subject, body_text, body_html, otp_code, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(emailId, recipient, sender, subject, bodyText, bodyHtml, otpCode, initialStatus).run();

    // 管理コンソール (/console/mail, /inbox, /node) の emails テーブルへも同期保存し全メールワーカーを統一接続
    await env.DB.prepare(
      "INSERT INTO emails (sender, recipient, subject, body) VALUES (?, ?, ?, ?)"
    ).bind(sender, lowerTo || recipient, subject, bodyText).run().catch(() => {});

    // 送信元メールから hub@ / register@ / join@ / signup@ / info@gc2223.com 宛に送信された場合、
    // ドメインを自動判別して送信元メールを即座に Hub テナント登録する（Googleログイン不要）
    if (["hub@gc2223.com", "register@gc2223.com", "join@gc2223.com", "signup@gc2223.com", "info@gc2223.com"].includes(lowerTo)) {
      const senderAddr = extractEmailAddress(sender).toLowerCase().trim();
      if (senderAddr && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(senderAddr) && !senderAddr.endsWith("@gc2223.com")) {
        const profile = await detectAccountProfile(senderAddr, env, { resolveMx: false }).catch(() => null);
        await registerEmailHubAccount(env.DB, {
          senderEmail: senderAddr,
          provider: profile?.provider || "email",
        }).catch(() => {});
      }
    }

    for (const att of parsed.attachments) {
      await env.DB.prepare(
        "INSERT INTO email_attachments (id, email_id, filename, mime_type, size_bytes, data_base64) VALUES (?, ?, ?, ?, ?, ?)"
      ).bind(crypto.randomUUID(), emailId, att.filename, att.mimeType, att.sizeBytes, att.dataBase64).run();
    }

    if (env.MAIL_HUB) {
      ctx?.waitUntil(
        env.MAIL_HUB.get(env.MAIL_HUB.idFromName("global")).fetch("https://hub/broadcast", {
          method: "POST",
          body: JSON.stringify({
            type: "new_mail",
            id: emailId,
            recipient,
            sender,
            subject,
            otp_code: otpCode
          })
        }).catch(() => {})
      );
    }
  } catch (fatalErr: any) {
    await env.DB.prepare(
      "INSERT INTO inbound_emails (id, recipient, sender, subject, body_text, status) VALUES (?, ?, ?, ?, ?, ?)"
    ).bind(
      crypto.randomUUID(),
      message.to || "unknown@gc2223.com",
      message.from || "unknown",
      "[Worker Error] " + (message.headers?.get("subject") || ""),
      String(fatalErr?.stack || fatalErr),
      "error"
    ).run();
  }
}