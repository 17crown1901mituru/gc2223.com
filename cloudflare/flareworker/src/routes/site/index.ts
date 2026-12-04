import { Hono } from 'hono'
import { Bindings, initTables } from '../../core/context'

/**
 * gc2223.com 公開サイト(工事部門 / ネットサービス部門 を分離)
 * - 旧 portal の "/" を置き換える。portalRoutes より前にマウントすること。
 * - 工事の問い合わせは /api/works-contact に限定し、アカウント登録・エージェント系
 *   メールワーカーへの配信・MX判定は一切行わない(目的外利用の防止)。
 * - 【要記入】の表示が残るうちは、法務ページを公開しないこと。
 */
export const siteRoutes = new Hono<{ Bindings: Bindings }>()
const app = siteRoutes

const TODO = (label: string) => `<span class="todo">【要記入:${label}】</span>`
const OP = {
  brand: '満電気工事',
  form: '個人事業主',
  owner: TODO('代表者の氏名'),
  address: TODO('所在地。非公開にする場合は「請求があれば遅滞なく開示します」と記載'),
  phone: TODO('電話番号。同上'),
  email: 'info@gc2223.com',
  invoice: TODO('適格請求書発行事業者の登録番号(T+13桁)'),
  area: '石川県金沢市・富山県および近郊',
  retention: TODO('保持期間。例:対応完了後1年'),
  court: TODO('管轄裁判所'),
}
const ENACTED = '2026年12月1日'

const CSS = `:root{--bg:#fff;--fg:#1a1a1a;--mut:#555;--line:#ddd;--acc:#0b5cab}@media(prefers-color-scheme:dark){:root{--bg:#121212;--fg:#eee;--mut:#aaa;--line:#333;--acc:#6db3ff}}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.8 system-ui,"Hiragino Sans","Noto Sans JP",sans-serif}header,main,footer{max-width:720px;margin:0 auto;padding:1rem}a{color:var(--acc)}h1{font-size:1.5rem}h2{font-size:1.15rem;margin-top:2rem}.card{border:1px solid var(--line);border-radius:8px;padding:1rem;margin:1rem 0}label{display:block;margin:.8rem 0 .2rem}input,select,textarea{width:100%;box-sizing:border-box;padding:.6rem;font:inherit;color:inherit;background:transparent;border:1px solid var(--line);border-radius:6px}input[type=checkbox]{width:auto}button{padding:.7rem 1.2rem;font:inherit;border:0;border-radius:6px;background:var(--acc);color:#fff;cursor:pointer}table{border-collapse:collapse;width:100%}th,td{border:1px solid var(--line);padding:.5rem;text-align:left;vertical-align:top}.todo{color:#c00;font-weight:700}.mut{color:var(--mut);font-size:.9rem}.hp{position:absolute;left:-9999px}`

function page(title: string, body: string): string {
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} | ${OP.brand}</title><style>${CSS}</style></head><body><header><a href="/">${OP.brand}</a></header><main>${body}</main><footer class="mut"><a href="/works">工事のお問い合わせ</a> ・ <a href="/net">ネットサービス</a> ・ <a href="/terms">利用規約</a> ・ <a href="/privacy">プライバシーポリシー</a> ・ <a href="/security">守秘方針</a> ・ <a href="/company">運営者情報(About)</a><br>© 2026 ${OP.brand}</footer></body></html>`
}

function send(c: any, html: string) {
  c.header('Cache-Control', 'public, max-age=300')
  c.header('X-Content-Type-Options', 'nosniff')
  c.header('Referrer-Policy', 'no-referrer')
  return c.html(html)
}

app.get('/', (c) =>
  send(c, page('トップ', `
<h1>${OP.brand}</h1>
<p>${OP.area}で、電気・通信設備の工事を行っています。あわせて、開発中のネットサービスを公開しています。</p>
<div class="card"><h2>電気・通信設備工事</h2><p>見積もり・資料請求・ご相談</p><a href="/works">工事のお問い合わせへ</a></div>
<div class="card"><h2>ネットサービス(AntiGravity Hub / MCP)</h2><p>開発中・試験提供のサービスです。</p><a href="/net">サービスの案内へ</a></div>`)))

app.get('/works', (c) =>
  send(c, page('工事のお問い合わせ', `
<h1>電気・通信設備工事のお問い合わせ</h1>
<p>一般電気設備工事、高所の点検、通信・ネットワーク、店舗の決済端末導入などのご相談を受け付けています。対応エリア:${OP.area}</p>
<p class="mut">このフォームの内容は、お問い合わせへの回答・見積もり・ご連絡のためだけに使います。アカウント登録やネットサービスへの連携は行いません。</p>
<form id="f">
<label>法人名・屋号(任意)<input name="company" maxlength="100"></label>
<label>お名前(必須)<input name="name" required maxlength="80"></label>
<label>メールアドレス(必須)<input name="email" type="email" required maxlength="200"></label>
<label>電話番号(必須)<input name="phone" type="tel" required maxlength="30"></label>
<label>郵便番号(任意)<input name="postal" maxlength="10"></label>
<label>ご住所・施工予定エリア(必須)<input name="address" required maxlength="200"></label>
<label>ご希望の項目(必須)<select name="category" required><option value="">選択してください</option><option>一般電気工事・高所作業のお見積もり相談</option><option>通信・ネットワーク・決済端末導入のご相談</option><option>業務案内・資料の請求</option><option>その他</option></select></label>
<label>ご相談内容(任意)<textarea name="message" rows="5" maxlength="3000"></textarea></label>
<div class="hp" aria-hidden="true"><label>website<input name="website" tabindex="-1" autocomplete="off"></label></div>
<label><input type="checkbox" name="consent" required> <a href="/privacy" target="_blank" rel="noopener">プライバシーポリシー</a>に同意して送信します</label>
<p><button type="submit">送信する</button></p>
<p id="st" role="status"></p>
</form>
<script>
document.getElementById('f').addEventListener('submit',async function(e){
  e.preventDefault();var f=e.target,st=document.getElementById('st'),d={};
  new FormData(f).forEach(function(v,k){d[k]=v});d.consent=f.consent.checked;
  st.textContent='送信中…';
  try{var r=await fetch('/api/works-contact',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(d)});
    var j=await r.json();
    if(j.ok){st.textContent='送信しました。内容を確認のうえ、ご連絡します。';f.reset()}
    else{st.textContent='送信できませんでした:'+(j.error||'入力内容をご確認ください')}
  }catch(_){st.textContent='通信に失敗しました。時間をおいてお試しください。'}
});
</script>`)))

app.get('/net', (c) =>
  send(c, page('ネットサービス', `
<h1>ネットサービス(AntiGravity Hub / MCP)</h1>
<p>${OP.brand}のネットサービス部門が開発している、エージェント向けの基盤です。<strong>開発中の試験提供</strong>であり、内容は予告なく変更・中断することがあります。</p>
<h2>現在の提供範囲</h2>
<ul>
<li>対象:個人・公開用途の利用者(無償)</li>
<li>機密情報、他人の個人情報、業務上の秘密は入力しないでください。</li>
<li>法人・自治体向けの提供は、現在行っていません。個別のご相談は <a href="mailto:${OP.email}">${OP.email}</a> へ。</li>
</ul>
<h2>関連文書</h2>
<ul><li><a href="/terms">利用規約</a></li><li><a href="/privacy">プライバシーポリシー</a></li><li><a href="/security">守秘方針</a></li></ul>
<p><a href="/net/signup"><strong>資料請求・利用登録(メールで本人確認 → アプリ配布)</strong></a></p>
<p class="mut"><a href="/hub">登録済みの方は Hub へ</a></p>`)))

app.get('/net/signup', (c) =>
  send(c, page('資料請求・利用登録', `
<h1>資料請求・利用登録</h1>
<p>メールアドレスだけで登録できます(電話・住所は不要)。メールに届く承認コードで本人確認をしたあと、アプリ(APK)をダウンロードできます。</p>
<ol class="mut"><li>メールアドレスを入力</li><li>承認コードを入力</li><li>APKをダウンロード</li><li>アプリから開発用ソリューションへ接続(準備中)</li></ol>
<div id="s1"><form id="f1">
<label>メールアドレス<input type="email" name="email" required maxlength="200" autocomplete="email"></label>
<label><input type="checkbox" name="consent" required> <a href="/terms" target="_blank" rel="noopener">利用規約</a>と<a href="/privacy" target="_blank" rel="noopener">プライバシーポリシー</a>に同意します</label>
<p><button type="submit">承認コードを送る</button></p></form></div>
<div id="s2" hidden><form id="f2">
<label>メールに届いた6桁の承認コード<input name="otp" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required></label>
<p><button type="submit">確認する</button></p></form></div>
<div id="s3" hidden>
<h2>登録が完了しました</h2>
<p><a href="/hub/download/latest.apk"><strong>アプリ(APK)をダウンロード</strong></a></p>
<p class="mut">Androidの設定で、提供元不明のアプリのインストール許可が必要です。ダウンロードは、このサイト(gc2223.com)からのみ行ってください。アプリからの接続先(開発用ソリューション)は、順次提供します。</p></div>
<p id="st" role="status"></p>
<script>
var rid='',st=document.getElementById('st');
function show(id){['s1','s2','s3'].forEach(function(x){document.getElementById(x).hidden=(x!==id)})}
async function post(u,b){var r=await fetch(u,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)});return r.json()}
document.getElementById('f1').addEventListener('submit',async function(e){
  e.preventDefault();var f=e.target;st.textContent='送信中…';
  try{var j=await post('/api/onboarding/start',{provider:'email',email:f.email.value.trim()});
    if(j.ok){rid=j.request_id;show('s2');st.textContent='承認コードをメールで送りました(15分以内に入力してください)。'}
    else{st.textContent='送信できませんでした:'+(j.error||'')}
  }catch(_){st.textContent='通信に失敗しました。時間をおいてお試しください。'}
});
document.getElementById('f2').addEventListener('submit',async function(e){
  e.preventDefault();var f=e.target;st.textContent='確認中…';
  try{var j=await post('/api/onboarding/verify',{request_id:rid,otp:f.otp.value.trim()});
    if(j.ok){show('s3');st.textContent=''}
    else{st.textContent='確認できませんでした:'+(j.error||'')}
  }catch(_){st.textContent='通信に失敗しました。時間をおいてお試しください。'}
});
</script>`)))

// メール所有の確認なしにアカウント・セッションを発行していた旧APIを停止する。
// 登録は /net/signup(メール承認)に一本化する。
const moved = (c: any) =>
  c.json({ ok: false, error: 'この登録方法は終了しました。/net/signup からメール承認で登録してください' }, 410)
app.post('/api/contact', moved)
app.post('/hub/api/register-email', moved)


app.get('/terms', (c) =>
  send(c, page('利用規約', `
<h1>ネットサービス利用規約</h1>
<p class="mut">制定日:${ENACTED} / 運営者:${OP.brand}(${OP.form})</p>
<h2>第1条(適用)</h2><p>本規約は、${OP.brand}が提供するAntiGravity Hub、MCPサーバーおよび関連するAPI(以下「本サービス」)の利用条件を定めます。電気・通信設備工事のお問い合わせには適用されません。</p>
<h2>第2条(定義)</h2><p>「連携先サービス」とは、利用者が本サービスと連携させる第三者のサービス(Google Cloud、Cloudflare、GitHubなど)をいいます。</p>
<h2>第3条(提供の性質)</h2><p>本サービスは無償の試験提供です。現状有姿で提供し、予告なく内容の変更・中断・終了を行うことがあります。</p>
<h2>第4条(連携と承認)</h2><p>連携先サービスへの連携および実行は、利用者自身の承認に基づいて行います。当方は、必要最小限の範囲で、短期間のみ有効なトークンを用いることを方針としています。利用者はいつでも連携を取り消せるものとします。</p>
<h2>第5条(利用者の責任)</h2><ul><li>自己が権限を有する範囲でのみ利用すること。</li><li>機密情報および第三者の個人情報を入力しないこと(第8条を除く)。</li><li>連携先サービスの規約を守ること。無料枠の拡大を目的とした複数アカウントの作成など、連携先の規約に反する利用をしないこと。</li></ul>
<h2>第6条(禁止事項)</h2><p>法令または公序良俗に反する行為、本サービスや第三者のシステムへの不正アクセス、運営の妨害、他人へのなりすましを禁止します。</p>
<h2>第7条(免責)</h2><p>当方は、当方に故意または重大な過失がある場合を除き、本サービスの利用により生じた損害について責任を負いません。連携先サービスの障害・課金・規約変更についても同様です。</p>
<h2>第8条(法人・自治体等)</h2><p>法人・自治体その他の組織が、機密情報や規制の対象となる情報を扱う用途で本サービスを利用するには、事前に当方との個別の契約が必要です。現在、そのような契約は締結していません。</p>
<h2>第9条(規約の変更)</h2><p>本規約を変更する場合は、本サイトに掲示します。重要な変更は、利用者に再度の同意をお願いすることがあります。</p>
<h2>第10条(準拠法・管轄)</h2><p>日本法を準拠法とします。紛争が生じた場合は、${OP.court}を第一審の専属的合意管轄裁判所とします。</p>`)))

app.get('/privacy', (c) =>
  send(c, page('プライバシーポリシー', `
<h1>プライバシーポリシー</h1>
<p class="mut">制定日:${ENACTED} / 事業者:${OP.brand}(${OP.form})</p>
<h2>1. 取得する情報</h2>
<ul>
<li><strong>工事のお問い合わせ</strong>:お名前、屋号、メールアドレス、電話番号、郵便番号・住所、ご相談内容</li>
<li><strong>ネットサービス</strong>:利用に必要な最小限の情報(メールアドレスなどの識別情報、承認と連携の記録)</li>
<li><strong>アクセス情報</strong>:通信の記録(IPアドレス等。配信基盤により自動的に記録されます)</li>
</ul>
<h2>2. 利用目的</h2>
<p>お問い合わせへの回答・見積もり・ご連絡、契約の履行、ネットサービスの提供・安全の確保のために利用します。<strong>目的を超えて利用しません。</strong>工事のお問い合わせの情報を、ネットサービスのアカウント登録や連携に使うことはありません。</p>
<h2>3. 第三者提供・委託</h2>
<p>法令に基づく場合を除き、本人の同意なく第三者に提供しません。サイトの運用のため、次の事業者に取扱いを委託しています。いずれも米国等の外国の事業者です。</p>
<ul><li>Cloudflare, Inc.(ホスティング、データベース、メール処理)</li><li>Resend(メール送信)</li></ul>
<h2>4. AIの利用</h2>
<p>工事のお問い合わせフォームの内容を、AIモデルの学習や外部のAIサービスへの入力に使用しません。ネットサービスで入力された内容を、当方がAIモデルの学習に使用することはありません。ただし、利用者が選んだ連携先サービス(無料枠のAIサービスなど)が、その規約に基づいて入力内容を利用する場合があります。</p>
<h2>5. 保持期間</h2><p>${OP.retention}</p>
<h2>6. 安全管理</h2><p>通信の暗号化、アクセス権限の限定などの措置を講じます。</p>
<h2>7. 開示・訂正・削除などの請求</h2><p>ご本人からの請求は、<a href="mailto:${OP.email}">${OP.email}</a> で受け付けます。ご本人確認のうえ、対応します。</p>
<h2>8. 改定</h2><p>本ポリシーを改定する場合は、本サイトに掲示します。</p>`)))

app.get('/security', (c) =>
  send(c, page('守秘方針', `
<h1>守秘方針</h1>
<p class="mut">制定日:${ENACTED}</p>
<p>ネットサービスは、誰がどのような目的で利用しても、その内容を秘密として扱うことを最優先とします。<strong>以下は設計方針です。段階的に実装しており、現時点ですべてを保証するものではありません。</strong></p>
<h2>方針</h2>
<ul>
<li><strong>預からない</strong>:利用者の長期の資格情報を保管しません。短期・単発・最小範囲のトークンを用います。</li>
<li><strong>見ない</strong>:実行内容や機密の値を、運営者が閲覧しない設計とします。</li>
<li><strong>残さない</strong>:実行ごとの作業環境と記録は、実行後に破棄します。残すのは、承認の記録など内容を含まないメタデータに限ります。</li>
<li><strong>学習に使わない</strong>:利用者の内容を、AIモデルの学習に使用しません。</li>
</ul>
<h2>提供範囲</h2>
<p>現在は、個人・公開用途の試験提供のみです。法人・自治体向けの提供はしていません。必要な認定・契約が整うまで、提供範囲を広げません。</p>
<h2>脆弱性の報告</h2><p><a href="mailto:${OP.email}">${OP.email}</a> まで、件名に「脆弱性報告」と記載してご連絡ください。</p>`)))

app.get('/company', (c) =>
  send(c, page('運営者情報', `
<h1>運営者情報</h1>
<table>
<tr><th>屋号</th><td>${OP.brand}</td></tr>
<tr><th>事業形態</th><td>${OP.form}</td></tr>
<tr><th>代表者</th><td>${OP.owner}</td></tr>
<tr><th>所在地</th><td>${OP.address}</td></tr>
<tr><th>電話番号</th><td>${OP.phone}</td></tr>
<tr><th>メール</th><td><a href="mailto:${OP.email}">${OP.email}</a></td></tr>
<tr><th>登録番号</th><td>${OP.invoice}</td></tr>
<tr><th>対応エリア</th><td>${OP.area}</td></tr>
</table>`)))

const CATEGORIES = new Set([
  '一般電気工事・高所作業のお見積もり相談',
  '通信・ネットワーク・決済端末導入のご相談',
  '業務案内・資料の請求',
  'その他',
])

app.post('/api/works-contact', async (c) => {
  let d: Record<string, unknown>
  try {
    d = (await c.req.json()) as Record<string, unknown>
  } catch {
    return c.json({ ok: false, error: '形式が正しくありません' }, 400)
  }
  if (d.website) return c.json({ ok: true }) // ハニーポット(ボットは成功を装って捨てる)
  if (d.consent !== true) return c.json({ ok: false, error: 'プライバシーポリシーへの同意が必要です' }, 400)

  const s = (k: string, max: number) => String(d[k] ?? '').replace(/\r/g, '').trim().slice(0, max)
  const one = (v: string) => v.replace(/\n+/g, ' ')
  const name = one(s('name', 80))
  const email = one(s('email', 200)).toLowerCase()
  const phone = one(s('phone', 30))
  const address = one(s('address', 200))
  const company = one(s('company', 100))
  const postal = one(s('postal', 10))
  const category = s('category', 60)
  const message = s('message', 3000)

  if (!name || !phone || !address || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !CATEGORIES.has(category)) {
    return c.json({ ok: false, error: '必須項目をご確認ください' }, 400)
  }

  const subject = `【工事お問い合わせ】${category} / ${name}`
  const body = [
    `区分: ${category}`,
    `お名前: ${name}`,
    `屋号・法人名: ${company || '-'}`,
    `メール: ${email}`,
    `電話: ${phone}`,
    `住所: ${postal ? postal + ' ' : ''}${address}`,
    '',
    message || '(内容なし)',
  ].join('\n')

  try {
    await initTables(c.env.DB)
    await c.env.DB.prepare(
      `INSERT INTO inbound_emails (id, recipient, sender, subject, body_text, body_html, otp_code, status, received_at)
       VALUES (?, 'info@gc2223.com', ?, ?, ?, '', '', 'received', ?)`
    )
      .bind(crypto.randomUUID(), email, subject, body, new Date().toISOString())
      .run()
  } catch {
    return c.json({ ok: false, error: '受付に失敗しました。時間をおいてお試しください' }, 500)
  }

  if (c.env.RESEND_API_KEY) {
    const task = fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${c.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: '満電気工事 <info@gc2223.com>',
        to: ['info@gc2223.com'],
        reply_to: email,
        subject,
        text: body,
      }),
    }).catch(() => {})
    if (c.executionCtx?.waitUntil) c.executionCtx.waitUntil(task)
    else await task
  }
  return c.json({ ok: true })
})
