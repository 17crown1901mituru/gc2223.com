(function () {
  "use strict";
  if (window.__TT_HEAL) { window.__TT_HEAL.show(); return; }

  const D = document;
  const SELF = String(window.__SELF || "");
  const K_MEM = "tt_members_" + SELF;
  const K_TGT = "tt_target_" + SELF;
  const W = (ms) => new Promise((r) => setTimeout(r, ms));
  const LS = {
    g: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } },
    s: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} },
    d: (k) => { try { localStorage.removeItem(k); } catch (e) {} },
  };
  const el = (t, css, txt, fn) => {
    const e = D.createElement(t);
    if (css) e.style.cssText = css;
    if (txt != null) e.textContent = txt;
    if (fn) e.onclick = fn;
    return e;
  };
  const BTN = "display:inline-block;margin:3px 2px;padding:9px 12px;border:1px solid #fff;border-radius:4px;background:#333;color:#fff;font-size:14px";
  const xg = (u) => new Promise((ok, ng) => {
    const q = new XMLHttpRequest();
    q.open("GET", u + (u.indexOf("?") >= 0 ? "&" : "?") + "_t=" + Date.now());
    q.responseType = "document";
    q.timeout = 8000;
    q.onload = () => (q.status === 200 && q.responseXML ? ok(q.responseXML) : ng(q.status));
    q.onerror = q.ontimeout = () => ng(0);
    q.send();
  });

  // ---------- 状態 ----------
  let members = [];
  try { members = JSON.parse(LS.g(K_MEM) || "[]"); } catch (e) { members = []; }
  members = members.filter((m) => m.id !== SELF);
  let target = LS.g(K_TGT) || null;
  let loop = 0, on = true, busy = false, n = 0, warUrl = null;
  const ui = {};
  const nameOf = (id) => (members.find((m) => m.id === id) || {}).n || id;

  const root = el("div", "position:fixed;z-index:2147483647;top:4px;left:4px;width:312px;max-height:92vh;overflow:auto;padding:6px;background:rgba(0,0,0,.93);color:#fff;border:2px solid #fff;font:14px/1.4 sans-serif;box-sizing:border-box;word-break:break-all");
  D.documentElement.appendChild(root);
  window.__TT_HEAL = { show: () => { root.style.display = "block"; } };

  // ---------- メンバー一覧の走査 ----------
  const parseMembers = (doc) => {
    const out = [];
    doc.querySelectorAll(".common-info-bg1,.common-info-bg2").forEach((b) => {
      const a = b.querySelector('a[href*="other_id="]');
      if (!a) return;
      const m = a.getAttribute("href").match(/other_id=(\d+)/);
      if (!m) return;
      const lv = b.querySelector(".fontyellow");
      const rl = b.querySelector('span[style*="ff0a00"]');
      out.push({
        id: m[1],
        n: a.textContent.trim(),
        l: lv ? lv.textContent.replace(/\D/g, "") : "",
        r: rl ? rl.textContent.trim() : "",
      });
    });
    return out;
  };
  const scan = async (say) => {
    let url = new URL("/team/member-list", location.origin).href;
    const all = [], seen = {};
    let p = 0;
    while (url && p < 30) {
      p++;
      say("一覧を読込中 " + p + "ページ目（" + all.length + "人）");
      const d = await xg(url);
      parseMembers(d).forEach((m) => {
        if (!seen[m.id] && m.id !== SELF) { seen[m.id] = 1; all.push(m); }
      });
      const nx = d.querySelector("a.common-page-button-next");
      url = nx ? new URL(nx.getAttribute("href"), location.origin).href : null;
      if (url) await W(300);
    }
    return all;
  };

  // ---------- 選択画面 ----------
  const showSelect = () => {
    loop++;
    root.textContent = "";
    root.appendChild(el("div", "font-weight:bold;font-size:16px;margin-bottom:4px", "回復対象を選択"));
    const msg = el("div", "color:#fd0;min-height:18px", "");
    const cur = el("div", "color:#6f6;font-weight:bold;margin:2px 0", "");
    const q = el("input", "width:100%;box-sizing:border-box;font-size:16px;padding:6px;margin:4px 0;color:#000");
    q.placeholder = "名前で絞り込み";
    const list = el("div", "max-height:45vh;overflow:auto;border:1px solid #666");
    const goBtn = el("div", BTN + ";background:#0a5", "スタート", () => { if (target) startRun(); });
    const draw = () => {
      list.textContent = "";
      const w = q.value.trim();
      const arr = members.filter((m) => !w || m.n.indexOf(w) >= 0);
      arr.forEach((m) => {
        const sel = m.id === target;
        list.appendChild(el("div",
          "padding:9px 6px;border-bottom:1px solid #444;" + (sel ? "background:#0a5;font-weight:bold" : ""),
          (sel ? "✔ " : "") + m.n + "  Lv" + m.l + (m.r ? " [" + m.r + "]" : ""),
          () => {
            target = sel ? null : m.id;
            if (target) LS.s(K_TGT, target); else LS.d(K_TGT);
            draw();
          }));
      });
      if (!arr.length) list.appendChild(el("div", "padding:9px", "該当なし（一覧更新を押してください）"));
      cur.textContent = target ? "選択中：" + nameOf(target) : "未選択";
      goBtn.style.opacity = target ? 1 : 0.4;
    };
    const doScan = async () => {
      try {
        members = await scan((t) => { msg.textContent = t; });
        LS.s(K_MEM, JSON.stringify(members));
        msg.textContent = "一覧を更新しました（" + members.length + "人）";
      } catch (e) {
        msg.textContent = "一覧の読込に失敗しました";
      }
      draw();
    };
    q.oninput = draw;
    root.appendChild(msg);
    root.appendChild(cur);
    root.appendChild(q);
    root.appendChild(list);
    root.appendChild(goBtn);
    root.appendChild(el("div", BTN, "リセット", () => { target = null; LS.d(K_TGT); draw(); }));
    root.appendChild(el("div", BTN, "一覧更新", doScan));
    draw();
    if (!members.length) doScan();
  };

  // ---------- 実行画面 ----------
  const COL = { w: "#bbb", a: "#fd0", ok: "#6f6", e: "#f66" };
  const say = (m, k) => { if (ui.st) { ui.st.textContent = m; ui.st.style.color = COL[k || "w"]; } };
  const head = () => {
    if (!ui.head) return;
    ui.head.textContent = "Heal " + (on ? "ON" : "OFF") + "  #" + n;
    ui.head.style.color = on ? "#6f6" : "#f66";
  };
  const showItems = (arr) => {
    if (!ui.items) return;
    ui.items.textContent = "";
    ui.items.appendChild(el("div", "color:#9cf;margin-bottom:2px", "HP回復アイテム 残り回数"));
    arr.forEach((x, i) => ui.items.appendChild(el("div",
      "font-size:13px;" + (i === 0 ? "color:#6f6;font-weight:bold" : ""),
      (i === 0 ? "★ " : "　 ") + x.n + (x.f ? "（全回復）" : "") + "  残り" + x.r + "回")));
    if (!arr.length) ui.items.appendChild(el("div", "font-size:13px", "使えるアイテムなし"));
  };
  const startRun = () => {
    loop++;
    const my = loop;
    on = true; busy = false; n = 0; warUrl = null;
    root.textContent = "";
    ui.head = el("div", "font-size:20px;font-weight:bold");
    ui.tg = el("div", "color:#9cf", "対象：" + nameOf(target));
    ui.st = el("div", "font-size:18px;font-weight:bold;margin:4px 0;min-height:24px", "開始");
    ui.res = el("div", "color:#6f6;min-height:18px", "");
    ui.items = el("div", "margin:4px 0");
    [ui.head, ui.tg, ui.st, ui.res, ui.items].forEach((e) => root.appendChild(e));
    root.appendChild(el("div", BTN, "ON/OFF", () => { on = !on; head(); }));
    root.appendChild(el("div", BTN, "停止して選択へ戻る", showSelect));
    head();
    (async () => {
      while (my === loop) {
        const s = Date.now();
        await run();
        await W(Math.max(0, 1000 - (Date.now() - s)));
      }
    })();
  };

  // ---------- 回復処理 ----------
  const getFrame = () => {
    let f = D.getElementById("tt-frame");
    if (!f) {
      f = el("iframe", "width:1px;height:1px;position:absolute;left:-100px;top:0;border:0");
      f.id = "tt-frame";
      D.documentElement.appendChild(f);
    }
    return f;
  };
  const go = async (f, u) => {
    const s = Date.now();
    f.src = u + (u.indexOf("?") >= 0 ? "&" : "?") + "_t=" + s;
    for (let i = 0; i < 120; i++) {
      await W(50);
      try {
        const w = f.contentWindow;
        if (w.location.href.indexOf("_t=" + s) >= 0 && w.document.readyState !== "loading") return w.document;
      } catch (e) {}
    }
    return null;
  };
  const wd = (f) => {
    try {
      const w = f.contentWindow;
      if (w.location.pathname.indexOf("/war/member-list") >= 0 &&
          w.document.readyState !== "loading" &&
          w.document.getElementById("throw_heal_other_id")) return w.document;
    } catch (e) {}
    return null;
  };
  const findWar = async () => {
    let d;
    try { d = await xg(new URL("/war", location.origin).href); } catch (e) { return null; }
    const a = d.querySelector('a[href*="/war/member-list"]');
    return a ? new URL(a.getAttribute("href"), location.origin).href : null;
  };
  // 全回復系を最優先、その後は「回復量×残り回数」の多い順
  const calcItems = (sel) => {
    const a = [];
    for (const p of sel.options) {
      if (!p.value || p.value === "0") continue;
      const t = p.text.replace(/\u00a0/g, " ");
      const full = /HP全回復/.test(t);
      const m = t.match(/HP(\d+)回復/);
      const c = t.match(/残り(\d+)回/);
      if (!(full || m) || !c) continue;
      const A = full ? 1e7 : +m[1], r = +c[1];
      a.push({ v: p.value, n: t.split(/[(（]/)[0], r: r, A: A, S: A * r, f: full });
    }
    a.sort((x, y) => y.S - x.S || y.A - x.A);
    return a;
  };
  const setup = (w, T, v) => {
    const q = w.getElementById("throw_heal_other_id");
    if (!q) return null;
    q.value = T;
    if (q.value !== T) return null;
    q.dispatchEvent(new Event("change", { bubbles: true }));
    const I = w.querySelector('#throw_heal_select select[name="item_id"]');
    if (!I) return null;
    I.value = v;
    if (I.value !== v) return null;
    I.dispatchEvent(new Event("change", { bubbles: true }));
    return w.querySelector('input[formaction*="multiple_use=1"]');
  };
  const run = async () => {
    if (!on || busy) return;
    busy = true; n++; head();
    const f = getFrame();
    try {
      if (!warUrl) {
        say("抗争画面を探し中", "w");
        warUrl = await findWar();
        if (!warUrl) { say("抗争なし", "w"); return; }
      }
      let d = null;
      try { d = await xg(warUrl); } catch (e) {}
      if (!d || !d.querySelector(".warPopupButtonCenter")) {
        warUrl = null; say("抗争画面を探し直し", "w"); return;
      }
      const s = d.getElementById("throw_heal_other_id");
      const I = d.querySelector('#throw_heal_select select[name="item_id"]');
      const items = I ? calcItems(I) : [];
      showItems(items);
      const h = d.querySelector('.warPopupButtonCenter img[src*="footer_treatment.png"]');
      if (!h || !h.parentElement.getAttribute("onclick")) { say("回復ボタン非活性", "w"); return; }
      if (!s) { say("選択欄なし", "w"); return; }
      const o = [...s.options].find((e) => e.value === target);
      if (!o || o.text.indexOf("入院中") < 0) {
        if (!wd(f)) await go(f, warUrl);
        say("待機中：" + nameOf(target) + " は入院していません", "w");
        return;
      }
      if (!items.length) { say("使えるアイテムなし", "e"); return; }
      const it = items[0];
      say(nameOf(target) + " 入院！ 回復準備", "a");
      let w = wd(f) || (await go(f, warUrl));
      let B = w && setup(w, target, it.v);
      if (!B) { w = await go(f, warUrl); B = w && setup(w, target, it.v); }
      if (!B) { say("回復の準備ができません", "e"); return; }
      say("回復実行：" + it.n, "ok");
      await new Promise((r) => { f.onload = r; B.click(); setTimeout(r, 5000); });
      let u = null;
      try { u = new URL(f.contentWindow.location.href); } catch (e) {}
      const y = u && u.searchParams.get("before_hp");
      const z = u && u.searchParams.get("after_hp");
      ui.res.textContent = "最後の回復：" + it.n + (y != null ? "  HP " + y + " → " + z : "");
    } catch (e) {
      say("エラー " + e, "e");
    } finally {
      busy = false;
    }
  };

  showSelect();
})();
