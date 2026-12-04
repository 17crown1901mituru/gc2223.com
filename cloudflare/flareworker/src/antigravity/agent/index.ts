import { Hono } from 'hono'
import { html } from 'hono/html'
import { Bindings, initTables, getAuthenticatedSession } from '../../core/context'
import { renderAgyLayout } from '../index'
import { ensureUserConfigTable } from '../config/index'

export const agentRoutes = new Hono<{ Bindings: Bindings }>()

async function ensureUserColumn(db: D1Database) {
  await ensureUserConfigTable(db)
  try {
    await db.prepare('ALTER TABLE agy_tasks ADD COLUMN user_email TEXT DEFAULT "17crown2223@gmail.com"').run()
  } catch {}
}

agentRoutes.get('/', async (c) => {
  await ensureUserColumn(c.env.DB)
  const session = await getAuthenticatedSession(c)
  const email = session?.email || '17crown2223@gmail.com'
  const q = await c.env.DB.prepare('SELECT * FROM agy_tasks WHERE user_email = ? ORDER BY id DESC LIMIT 20').bind(email).all()
  const tasks = (q.results || []).reverse()

  if ((c.req.header('Accept') || '').includes('application/json') || c.req.query('format') === 'json') {
    return c.json({ ok: true, email, tasks })
  }

  return c.html(renderAgyLayout('agent', email, html`
    <div class="flex-1 flex flex-col bg-[#16161e] border border-[#292e42] rounded-2xl overflow-hidden shadow-2xl">
      <div class="px-5 py-3 bg-[#1f2335] border-b border-[#292e42] flex justify-between items-center gap-2">
        <span class="font-bold text-sm text-white truncate">AI Agent History (${email})</span>
        <div class="flex items-center gap-2 shrink-0 font-mono">
          <span id="agent-sync-status" class="text-[11px] text-[#565f89]"></span>
          <button id="agent-refresh-btn" type="button" class="text-xs bg-[#24283b] hover:bg-[#414868] px-3 py-1 rounded text-[#7dcfff] min-w-[4.5rem] text-center">↻ 更新</button>
        </div>
      </div>
      <div id="agent-history" class="flex-1 p-5 space-y-4 overflow-y-auto max-h-[60vh]" style="overflow-anchor: none;">
        ${tasks.map((t: any) => html`
          <div data-task-id="${t.id}" class="space-y-2">
            <div class="flex justify-end">
              <div data-role="prompt" class="bg-[#24283b] text-[#c0caf5] border border-[#414868] rounded-2xl px-4 py-2 text-sm">[${t.mode}] ${t.prompt}</div>
            </div>
            <div class="flex justify-start">
              <div data-role="output" class="bg-[#1f2335] border border-[#292e42] rounded-2xl px-4 py-3 max-w-3xl w-full text-xs font-mono whitespace-pre-wrap text-[#a9b1d6]">${t.output || '⏳ 実行待機中...'}</div>
            </div>
          </div>
        `)}
      </div>
      <form id="agent-exec-form" method="POST" action="/antigravity/localcli/exec" class="p-4 bg-[#1f2335] border-t border-[#292e42] flex gap-2">
        <input type="hidden" name="mode" value="web" />
        <input id="agent-prompt-input" name="prompt" required autocomplete="off" placeholder="Web Workspace AI に指示を送信..." class="flex-1 bg-[#16161e] border border-[#414868] rounded-xl px-4 py-3 text-sm text-white focus:outline-none focus:border-[#7aa2f7]" />
        <button id="agent-submit-btn" type="submit" class="bg-[#7aa2f7] hover:bg-[#7dcfff] text-[#16161e] font-bold px-6 py-3 rounded-xl text-sm">送信</button>
      </form>
    </div>
    <script>
      (function () {
        const historyEl = document.getElementById('agent-history');
        const refreshBtn = document.getElementById('agent-refresh-btn');
        const syncStatus = document.getElementById('agent-sync-status');
        const form = document.getElementById('agent-exec-form');
        const promptInput = document.getElementById('agent-prompt-input');
        const submitBtn = document.getElementById('agent-submit-btn');

        let lastSig = '';
        let isRefreshing = false;
        let isSubmitting = false;
        let allowInputFocus = false;

        function blurInputIfFocused() {
          allowInputFocus = false;
          const active = document.activeElement;
          if (active && (active === promptInput || active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) {
            active.blur();
          }
        }

        if (promptInput) {
          const grantFocus = () => { allowInputFocus = true; };
          promptInput.addEventListener('pointerdown', grantFocus);
          promptInput.addEventListener('touchstart', grantFocus, { passive: true });
          promptInput.addEventListener('click', grantFocus);
          promptInput.addEventListener('focus', () => {
            if (!allowInputFocus) {
              promptInput.blur();
            }
          });
          promptInput.addEventListener('blur', () => {
            allowInputFocus = false;
          });
        }
        window.addEventListener('keydown', (e) => {
          if (e.key === 'Tab') allowInputFocus = true;
        });

        window.addEventListener('DOMContentLoaded', blurInputIfFocused);
        window.addEventListener('pageshow', blurInputIfFocused);
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible' && !allowInputFocus) blurInputIfFocused();
        });
        if (document.readyState !== 'loading') blurInputIfFocused();

        function buildMessageNode(t) {
          const wrap = document.createElement('div');
          wrap.dataset.taskId = String(t.id);
          wrap.className = 'space-y-2';

          const userRow = document.createElement('div');
          userRow.className = 'flex justify-end';
          const userBubble = document.createElement('div');
          userBubble.dataset.role = 'prompt';
          userBubble.className = 'bg-[#24283b] text-[#c0caf5] border border-[#414868] rounded-2xl px-4 py-2 text-sm';
          userBubble.textContent = '[' + (t.mode || '') + '] ' + (t.prompt || '');
          userRow.appendChild(userBubble);

          const botRow = document.createElement('div');
          botRow.className = 'flex justify-start';
          const botBubble = document.createElement('div');
          botBubble.dataset.role = 'output';
          botBubble.className = 'bg-[#1f2335] border border-[#292e42] rounded-2xl px-4 py-3 max-w-3xl w-full text-xs font-mono whitespace-pre-wrap text-[#a9b1d6]';
          botBubble.textContent = t.output || '⏳ 実行待機中...';
          botRow.appendChild(botBubble);

          wrap.appendChild(userRow);
          wrap.appendChild(botRow);
          return wrap;
        }

        function patchHistory(tasks) {
          const sig = JSON.stringify(tasks);
          if (sig === lastSig || !historyEl) return;
          lastSig = sig;

          const prevWinY = window.scrollY;
          const prevScrollTop = historyEl.scrollTop;

          const existingMap = new Map();
          for (const el of historyEl.querySelectorAll('[data-task-id]')) {
            existingMap.set(el.dataset.taskId, el);
          }

          const keepIds = new Set(tasks.map((t) => String(t.id)));
          for (const [id, el] of existingMap.entries()) {
            if (!keepIds.has(id)) {
              el.remove();
              existingMap.delete(id);
            }
          }

          let anchor = historyEl.firstElementChild;
          for (const t of tasks) {
            const id = String(t.id);
            let node = existingMap.get(id);
            if (!node) {
              node = buildMessageNode(t);
              historyEl.insertBefore(node, anchor);
            } else {
              const pEl = node.querySelector('[data-role="prompt"]');
              const nextP = '[' + (t.mode || '') + '] ' + (t.prompt || '');
              if (pEl && pEl.textContent !== nextP) pEl.textContent = nextP;

              const oEl = node.querySelector('[data-role="output"]');
              const nextO = t.output || '⏳ 実行待機中...';
              if (oEl && oEl.textContent !== nextO) oEl.textContent = nextO;

              if (node !== anchor) {
                historyEl.insertBefore(node, anchor);
              } else {
                anchor = anchor ? anchor.nextElementSibling : null;
              }
            }
          }

          historyEl.scrollTop = prevScrollTop;
          window.scrollTo(window.scrollX, prevWinY);
        }

        async function refreshAgentHistory() {
          if (isRefreshing) return;
          isRefreshing = true;
          if (refreshBtn) refreshBtn.disabled = true;
          if (syncStatus) syncStatus.textContent = '取得中...';
          try {
            const res = await fetch('/antigravity/agent?format=json', {
              headers: { Accept: 'application/json' },
              cache: 'no-store'
            });
            if (!res.ok) throw new Error('HTTP ' + res.status);
            const data = await res.json();
            patchHistory(Array.isArray(data.tasks) ? data.tasks : []);
            if (syncStatus) syncStatus.textContent = new Date().toTimeString().slice(0, 8);
          } catch (_) {
            if (syncStatus) syncStatus.textContent = '更新失敗';
          } finally {
            isRefreshing = false;
            if (refreshBtn) refreshBtn.disabled = false;
          }
        }

        if (refreshBtn) {
          refreshBtn.addEventListener('click', () => {
            blurInputIfFocused();
            refreshAgentHistory();
          });
        }

        if (form) {
          form.addEventListener('submit', async (e) => {
            e.preventDefault();
            if (isSubmitting) return;
            const prompt = (promptInput ? promptInput.value : '').trim();
            if (!prompt) return;

            isSubmitting = true;
            blurInputIfFocused();
            if (submitBtn) submitBtn.disabled = true;
            if (syncStatus) syncStatus.textContent = '送信中...';
            try {
              const res = await fetch('/antigravity/localcli/exec', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Accept: 'application/json'
                },
                body: JSON.stringify({ mode: 'web', prompt })
              });
              if (!res.ok) throw new Error('HTTP ' + res.status);
              if (promptInput) promptInput.value = '';
              await refreshAgentHistory();
            } catch (_) {
              if (syncStatus) syncStatus.textContent = '送信失敗';
            } finally {
              isSubmitting = false;
              if (submitBtn) submitBtn.disabled = false;
              blurInputIfFocused();
            }
          });
        }
      })();
    </script>
  `))
})

agentRoutes.post('/enqueue', async (c) => {
  await ensureUserColumn(c.env.DB)
  const session = await getAuthenticatedSession(c)
  if (!session) return c.json({ ok: false, error: 'Unauthorized' }, 401)
  const ctype = c.req.header('Content-Type') || ''
  const body: any = ctype.includes('application/json') ? await c.req.json().catch(() => ({})) : await c.req.parseBody()
  const prompt = String(body?.prompt || '').trim()
  const mode = String(body?.mode || 'agy').trim() || 'agy'
  if (!prompt) return c.json({ ok: false, error: 'Missing prompt' }, 400)
  const res = await c.env.DB.prepare(
    'INSERT INTO agy_tasks (user_email, mode, prompt, status) VALUES (?, ?, ?, ?)'
  ).bind(session.email, mode, prompt, 'pending').run()
  return c.json({ ok: true, id: res.meta?.last_row_id, mode, prompt, status: 'pending' })
})

agentRoutes.get('/task/:id', async (c) => {
  await ensureUserColumn(c.env.DB)
  const session = await getAuthenticatedSession(c)
  if (!session) return c.json({ ok: false, error: 'Unauthorized' }, 401)
  const id = Number(c.req.param('id'))
  if (!Number.isFinite(id) || id <= 0) return c.json({ ok: false, error: 'Invalid task id' }, 400)
  const task: any = await c.env.DB.prepare(
    'SELECT * FROM agy_tasks WHERE id = ? AND user_email = ?'
  ).bind(id, session.email).first()
  if (!task) return c.json({ ok: false, error: 'Task not found' }, 404)
  return c.json({ ok: true, task })
})

agentRoutes.get('/poll', async (c) => {
  await ensureUserColumn(c.env.DB)
  const session = await getAuthenticatedSession(c)
  if (!session) return c.json({ task: null }, 401)
  const task: any = await c.env.DB.prepare(
    "SELECT * FROM agy_tasks WHERE user_email = ? AND status = 'pending' ORDER BY id ASC LIMIT 1"
  ).bind(session.email).first()

  if (task) {
    await c.env.DB.prepare("UPDATE agy_tasks SET status = 'running', updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(task.id).run()
  }
  return c.json({ task: task || null, user: session.email })
})

agentRoutes.post('/result', async (c) => {
  await ensureUserColumn(c.env.DB)
  const session = await getAuthenticatedSession(c)
  if (!session) return c.json({ ok: false }, 401)
  const { id, output, status } = await c.req.json()
  await c.env.DB.prepare(
    'UPDATE agy_tasks SET output = ?, status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_email = ?'
  ).bind(output, status || 'done', id, session.email).run()
  return c.json({ ok: true })
})