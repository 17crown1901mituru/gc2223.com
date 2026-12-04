import * as fs from 'fs/promises';
import * as path from 'path';
import * as os from 'os';
import * as readline from 'readline/promises';
import { spawn } from 'child_process';

const WORKSPACE_DIR = path.join(os.homedir(), 'gc2223_workspace');
const TF_MASTER_DIR = path.join(WORKSPACE_DIR, 'terraform_master');
const TFVARS_PATH = path.join(TF_MASTER_DIR, 'agent_solutions.auto.tfvars.json');
const AGENT_DIR = path.join(WORKSPACE_DIR, 'domain_agent');
const CACHE_DIR = path.join(AGENT_DIR, '.cache');
const AUTH_VAULT_PATH = path.join(AGENT_DIR, 'auth_vault.json');

const GLOBAL_LANG_HEADER = 'en-US,en;q=0.9';
const STEALTH_UA_GLOBAL =
  'Mozilla/5.0 (Linux; Android 15; Global) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

interface AuthEntry {
  cookie?: string;
  bearer?: string;
  username?: string;
  updatedAt: string;
}

interface Proposal {
  id: string;
  title: string;
  type: 'cloudflare' | 'gcp' | 'standalone';
  summary: string;
}

// ==========================================
// 0. 認証 Vault 管理 (勝手な削除から復元)
// ==========================================
async function loadAuthVault(): Promise<Record<string, AuthEntry>> {
  try {
    return JSON.parse(await fs.readFile(AUTH_VAULT_PATH, 'utf-8'));
  } catch {
    return {};
  }
}

// ==========================================
// 1. リアルタイムCLI実行ヘルパー
// ==========================================
function runLiveCommand(cmd: string, args: string[], cwd?: string): Promise<number> {
  return new Promise((resolve, reject) => {
    console.log(`\n💻 [実行コマンド] ${cmd} ${args.join(' ')}`);
    console.log('----------------------------------------------------------');
    const child = spawn(cmd, args, {
      cwd: cwd || process.cwd(),
      stdio: 'inherit',
      env: {
        ...process.env,
        LANG: 'en_US.UTF-8',
        LC_ALL: 'en_US.UTF-8',
        FORCE_COLOR: '1',
      },
    });

    child.on('error', (err) => reject(err));
    child.on('close', (code) => {
      console.log('----------------------------------------------------------');
      resolve(code ?? 0);
    });
  });
}

// ==========================================
// 2. Gemini CLI 直結呼び出し (ストリーミング出力)
// ==========================================
function askGeminiCli(prompt: string, showLiveOutput = true): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn('gemini', ['-p', ''], {
      stdio: ['pipe', 'pipe', 'inherit'],
      env: { ...process.env, NO_COLOR: '1' },
    });

    let fullText = '';
    child.stdout.on('data', (chunk: Buffer) => {
      const text = chunk.toString();
      fullText += text;
      if (showLiveOutput) {
        process.stdout.write(text);
      } else {
        process.stdout.write('.');
      }
    });

    child.on('error', (err) => reject(new Error(`gemini CLI 起動失敗: ${err.message}`)));
    child.on('close', (code) => {
      console.log('');
      if (code !== 0 && !fullText.trim()) {
        reject(new Error(`gemini CLI がコード ${code} で終了しました。`));
      } else {
        resolve(fullText);
      }
    });

    child.stdin.write(prompt);
    child.stdin.end();
  });
}

// ==========================================
// 3. プロトコル自動解決 (プロトコル入力不要 & English/Global統一)
// ==========================================
async function resolveCanonicalUrl(rawInput: string): Promise<{ targetUrl: string; isWildcard: boolean }> {
  const isWildcard = /\*+$/.test(rawInput);
  const bareHostAndPath = rawInput
    .trim()
    .replace(/^[a-zA-Z]+:\/\//, '')
    .replace(/\/?\*+$/, '')
    .replace(/\/+$/, '');

  if (/^(localhost|127\.0\.0\.1|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(bareHostAndPath)) {
    return { targetUrl: `http://${bareHostAndPath}`, isWildcard };
  }

  const httpsCandidate = `https://${bareHostAndPath}`;
  try {
    process.stdout.write(`🔎 URLを正規化中 (${bareHostAndPath})... `);
    const res = await fetch(httpsCandidate, {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(5000),
      headers: {
        'User-Agent': STEALTH_UA_GLOBAL,
        'Accept-Language': GLOBAL_LANG_HEADER,
      },
    });
    const u = new URL(res.url);
    if (u.searchParams.has('hl')) u.searchParams.set('hl', 'en');
    if (u.searchParams.has('lang')) u.searchParams.set('lang', 'en');
    const canonical = u.href.replace(/\/+$/, '');
    console.log(`-> ${canonical}`);
    return { targetUrl: canonical, isWildcard };
  } catch {
    const httpFallback = `http://${bareHostAndPath}`;
    console.log(`-> (HTTPへ切替) ${httpFallback}`);
    return { targetUrl: httpFallback, isWildcard };
  }
}

// ==========================================
// 4. sitefetch の出力をパス階層ディレクトリごとの .md に分解する関数
// ==========================================
async function ensureDirSafe(dirPath: string, domainRootDir: string): Promise<void> {
  const rel = path.relative(domainRootDir, dirPath);
  if (!rel || rel.startsWith('..')) {
    await fs.mkdir(dirPath, { recursive: true });
    return;
  }
  const parts = rel.split(path.sep);
  let curr = domainRootDir;
  for (const part of parts) {
    curr = path.join(curr, part);
    const conflictingMd = `${curr}.md`;
    try {
      const st = await fs.stat(conflictingMd);
      if (st.isFile()) {
        const content = await fs.readFile(conflictingMd, 'utf-8');
        await fs.unlink(conflictingMd);
        await fs.mkdir(curr, { recursive: true });
        await fs.writeFile(path.join(curr, 'index.md'), content, 'utf-8');
      }
    } catch {}
    await fs.mkdir(curr, { recursive: true });
  }
}

async function resolveTargetMdPath(urlObj: URL, domainRootDir: string): Promise<string> {
  const segments = urlObj.pathname
    .split('/')
    .filter(Boolean)
    .map((s) => s.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80));

  if (segments.length === 0) {
    await fs.mkdir(domainRootDir, { recursive: true });
    return path.join(domainRootDir, 'index.md');
  }

  const parentDir = path.join(domainRootDir, ...segments.slice(0, -1));
  const leafName = segments[segments.length - 1];
  await ensureDirSafe(parentDir, domainRootDir);

  const sameNameDirPath = path.join(parentDir, leafName);
  try {
    const stat = await fs.stat(sameNameDirPath);
    if (stat.isDirectory()) {
      return path.join(sameNameDirPath, 'index.md');
    }
  } catch {}

  return path.join(parentDir, `${leafName}.md`);
}

async function unpackSitefetchToDirectories(
  rawSitefetchContent: string,
  domainRootDir: string,
  fallbackUrl: string
): Promise<{ relPath: string; snippet: string }[]> {
  const savedFiles: { relPath: string; snippet: string }[] = [];
  const pageRegex = /<page>([\s\S]*?)<\/page>/g;
  let match;

  while ((match = pageRegex.exec(rawSitefetchContent)) !== null) {
    const block = match[1];
    const urlMatch = block.match(/<url>([\s\S]*?)<\/url>/);
    const titleMatch = block.match(/<title>([\s\S]*?)<\/title>/);
    const contentMatch = block.match(/<content>([\s\S]*?)<\/content>/);

    const pageUrl = (urlMatch ? urlMatch[1] : fallbackUrl).trim();
    const title = (titleMatch ? titleMatch[1] : pageUrl).trim();
    const content = (contentMatch ? contentMatch[1] : block).trim();
    if (!content) continue;

    try {
      const u = new URL(pageUrl);
      // 非英語ローカルパスが混入していた場合は除外
      if (/\/(ja|jp|zh|zh-cn|zh-tw|ko|de|fr|es|pt|ru|it)(\/|$)/i.test(u.pathname)) continue;

      const filePath = await resolveTargetMdPath(u, domainRootDir);
      const md = `# ${title}\nURL: ${pageUrl}\n\n${content}\n`;
      await fs.writeFile(filePath, md, 'utf-8');

      const relPath = path.relative(domainRootDir, filePath);
      savedFiles.push({ relPath, snippet: md.slice(0, 600) });
      console.log(`  📄 展開 -> ${relPath}`);
    } catch {}
  }

  if (savedFiles.length === 0 && rawSitefetchContent.trim()) {
    const u = new URL(fallbackUrl);
    const filePath = await resolveTargetMdPath(u, domainRootDir);
    await fs.writeFile(filePath, rawSitefetchContent, 'utf-8');
    const relPath = path.relative(domainRootDir, filePath);
    savedFiles.push({ relPath, snippet: rawSitefetchContent.slice(0, 600) });
    console.log(`  📄 展開 -> ${relPath}`);
  }

  return savedFiles;
}

// ==========================================
// 5. Step 1: npx sitefetch 実行 -> 階層ディレクトリ展開 -> ZIP圧縮
// ==========================================
async function crawlWithNpxToDirsAndZip(
  rawInput: string,
  explicitLimit?: number
): Promise<{ domain: string; aiContext: string; zipPath: string; rootDir: string }> {
  const { targetUrl, isWildcard } = await resolveCanonicalUrl(rawInput);
  const u = new URL(targetUrl);
  const domain = u.hostname;
  const cleanPath = u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, '');

  const domainRootDir = path.join(CACHE_DIR, domain);
  // 古いファイルが混ざらないよう一旦対象ドメインディレクトリをクリーンにして再作成
  await fs.rm(domainRootDir, { recursive: true, force: true }).catch(() => {});
  await fs.mkdir(domainRootDir, { recursive: true });

  const tempBundlePath = path.join(CACHE_DIR, `_temp_${domain}.txt`);
  await fs.unlink(tempBundlePath).catch(() => {});

  const vault = await loadAuthVault();
  const activeCookie = vault[domain]?.cookie || process.env.SITE_COOKIE;
  const activeBearer = vault[domain]?.bearer || process.env.SITE_AUTH;

  if (isWildcard) {
    const matchPattern = cleanPath ? `${cleanPath}/**` : `**`;
    console.log(`\n⚡ [npx sitefetch ワイルドカード走査モード]`);
    console.log(`   🎯 起点URL      : ${targetUrl}`);
    console.log(
      `   🔍 下層パターン : -m "${matchPattern}" (並列数: 3 / 上限: ${explicitLimit ? `${explicitLimit} ページ` : 'なし・無制限'})`
    );

    // ★ 勝手な60ページ上限を撤廃。HTTP/2ストリーム切断を防ぐため concurrency は安全な 3 に設定
    const args = ['--yes', 'sitefetch', targetUrl, '-m', matchPattern, '--concurrency', '3', '-o', tempBundlePath];
    if (explicitLimit) {
      args.push('--limit', String(explicitLimit));
    }
    await runLiveCommand('npx', args);
  } else {
    console.log(`\n📄 [npx sitefetch 単一ページ取得モード]`);
    console.log(`   🎯 対象URL : ${targetUrl}`);

    const args = ['--yes', 'sitefetch', targetUrl, '--limit', '1', '-o', tempBundlePath];
    await runLiveCommand('npx', args);
  }

  let rawBundle = '';
  try {
    rawBundle = await fs.readFile(tempBundlePath, 'utf-8');
    await fs.unlink(tempBundlePath).catch(() => {});
  } catch {}

  if (!rawBundle.trim()) {
    console.log(`⚠️ sitefetch の出力が空だったため、Jina Reader (English/Global) で補完します...`);
    const headers: Record<string, string> = {
      'Accept-Language': GLOBAL_LANG_HEADER,
      'X-Locale': 'en-US',
      'X-Return-Format': 'markdown',
      'User-Agent': STEALTH_UA_GLOBAL,
    };
    if (activeCookie) headers['X-Set-Cookie'] = activeCookie;
    if (activeBearer) headers['X-Custom-Header'] = `Authorization: Bearer ${activeBearer}`;

    const res = await fetch(`https://r.jina.ai/${targetUrl}`, { headers });
    rawBundle = `<page><url>${targetUrl}</url><title>${domain}</title><content>${await res.text()}</content></page>`;
  }

  console.log(`\n📂 パス階層ごとにディレクトリと .md ファイルを展開中...`);
  const savedFiles = await unpackSitefetchToDirectories(rawBundle, domainRootDir, targetUrl);

  const zipPath = path.join(CACHE_DIR, `${domain}.zip`);
  await fs.unlink(zipPath).catch(() => {});

  console.log(`\n🗜️ 全 ${savedFiles.length} ファイルを ${domain}.zip に圧縮中...`);
  await runLiveCommand('zip', ['-r', '-q', zipPath, domain], CACHE_DIR);
  const zipStat = await fs.stat(zipPath).catch(() => null);
  const zipSizeKb = zipStat ? (zipStat.size / 1024).toFixed(1) : '?';

  console.log(`✅ 階層展開 & ZIP圧縮完了！`);
  console.log(`   📁 ディレクトリ : ${domainRootDir}/`);
  console.log(`   📦 ZIPファイル  : ${zipPath} (${zipSizeKb} KB / ${savedFiles.length} files)`);

  const treeList = savedFiles.map((f) => `- ${f.relPath}`).join('\n');
  const excerpts = savedFiles
    .slice(0, 40)
    .map((f) => `### File: ${f.relPath}\n${f.snippet}`)
    .join('\n\n');
  const aiContext = `# Crawled Domain: ${domain}${cleanPath}\n\n## File Tree (${savedFiles.length} files)\n${treeList}\n\n## Excerpts\n${excerpts}`;

  return { domain: `${domain}${cleanPath}`, aiContext, zipPath, rootDir: domainRootDir };
}

// ==========================================
// 6. Step 3: Terraform Master リアルタイム丸投げ
// ==========================================
async function deployToTerraformLive(id: string, type: string, code: string): Promise<void> {
  const safeId = id.replace(/[^a-z0-9_]/gi, '_').toLowerCase();
  let current: { agent_solutions: Record<string, { type: string; code: string }> } = {
    agent_solutions: {},
  };
  try {
    current = JSON.parse(await fs.readFile(TFVARS_PATH, 'utf-8'));
  } catch {}

  current.agent_solutions[safeId] = { type, code };
  await fs.writeFile(TFVARS_PATH, JSON.stringify(current, null, 2), 'utf-8');

  console.log(`\n📦 Terraform Master (${TFVARS_PATH}) に [${safeId}] (${type}) を投入しました。`);
  await runLiveCommand('terraform', [`-chdir=${TF_MASTER_DIR}`, 'apply', '-auto-approve', '-input=false']);
}

// ==========================================
// 7. メインパイプライン (余計な途中確認なしで直結)
// ==========================================
async function main() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  console.log('==========================================================');
  console.log('🤖 AntiGravity Pipeline [npx sitefetch -> 階層.md展開 & ZIP]');
  console.log('  - 単一ページ : cloud.google.com/blog');
  console.log('  - 下層無制限 : cloud.google.com/blog/*');
  console.log('  - 認証Vault  : ' + AUTH_VAULT_PATH);
  console.log('==========================================================');

  while (true) {
    const raw = (
      await rl.question('\n🌍 ドメイン/パスを入力 [例: cloud.google.com/blog/*] (終了: q) > ')
    ).trim();
    if (!raw || raw.toLowerCase() === 'q') break;

    const [urlInput, limitStr] = raw.split(/\s+/);
    const explicitLimit = limitStr && !isNaN(Number(limitStr)) ? Number(limitStr) : undefined;

    const { domain, aiContext, zipPath } = await crawlWithNpxToDirsAndZip(urlInput, explicitLimit);

    // ★ 勝手な (Y/n) 確認を廃止し、ZIP保存後そのまま Gemini CLI 分析へ直進
    console.log('\n🧠 ファイルツリーと内容からソリューション案を生成中...\n');
    const rawJson = await askGeminiCli(
      `Analyze this website's directory structure and markdown pages from "${domain}" and propose 3 software solutions in Japanese.
Output ONLY a raw, valid JSON array (no markdown fences):
[
  {"id": "snake_id", "title": "タイトル", "type": "cloudflare", "summary": "gc2223.comエッジUI/Worker案"},
  {"id": "snake_id", "title": "タイトル", "type": "gcp", "summary": "Cloud Runバックエンド/AI案"},
  {"id": "snake_id", "title": "タイトル", "type": "standalone", "summary": "GitHub Actions単体ビルド案"}
]

Website File Tree & Excerpts:
${aiContext.slice(0, 40000)}`,
      true
    );

    let proposals: Proposal[] = [];
    try {
      const jsonMatch = rawJson.match(/\[[\s\S]*\]/);
      if (!jsonMatch) throw new Error('JSON配列が見つかりませんでした');
      proposals = JSON.parse(jsonMatch[0]);
    } catch (e: any) {
      console.error(`❌ JSONパースエラー: ${e.message}`);
      console.log(`📦 走査結果のZIPアーカイブは以下に保存されています: ${zipPath}`);
      continue;
    }

    console.log('\n📋 【提案一覧】');
    proposals.forEach((p, i) =>
      console.log(`  [${i + 1}] (${p.type.toUpperCase()}) ${p.title} [id: ${p.id}]\n      ${p.summary}`)
    );

    const choice = (await rl.question('\n👉 デプロイする番号 (1-3, Enterでスキップ) > ')).trim();
    const selected = proposals[Number(choice) - 1];
    if (!selected) continue;

    process.stdout.write(`\n🛠️ Gemini CLI で [${selected.title}] のコードをリアルタイム生成中 `);
    const rawHtml = await askGeminiCli(
      `Create a complete, production-ready single-file HTML/JS application (using Tailwind CSS via CDN, English/Global UI) for:
Title: ${selected.title}
Summary: ${selected.summary}
Output ONLY raw HTML starting with <!DOCTYPE html> and ending with </html>. Do NOT wrap in markdown code fences.

Reference Content:
${aiContext.slice(0, 25000)}`,
      false
    );

    const htmlMatch = rawHtml.match(/<!DOCTYPE html>[\s\S]*<\/html>/i);
    const cleanHtml = htmlMatch ? htmlMatch[0] : rawHtml.replace(/```html|```/g, '').trim();

    await deployToTerraformLive(selected.id, selected.type, cleanHtml);
  }
  rl.close();
}

main().catch(console.error);