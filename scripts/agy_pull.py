#!/usr/bin/env python3
import os
import re
import json
import base64
import urllib.request
import urllib.parse

API_BASE = "https://gc2223.com"
TASKS_ROOT = os.path.join(os.environ.get("GC2223_HOME", os.path.expanduser("~/gc2223.com")), "agy_tasks")
OLLAMA_URL = "http://127.0.0.1:11434/api/generate"

def api_req(method, path, payload=None):
    url = f"{API_BASE}{path}"
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {"Content-Type": "application/json", "User-Agent": "AntiGravity-Local/1.0"}
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=20) as resp:
        return json.loads(resp.read().decode("utf-8"))

def safe_filename(name):
    return re.sub(r'[\\/*?:"<>|]', "_", name).strip() or "attachment.bin"

def run_local_ollama(prompt_text):
    try:
        payload = json.dumps({
            "model": "qwen2.5:7b",
            "prompt": prompt_text,
            "stream": False
        }).encode("utf-8")
        req = urllib.request.Request(OLLAMA_URL, data=payload, headers={"Content-Type": "application/json"}, method="POST")
        with urllib.request.urlopen(req, timeout=120) as resp:
            res = json.loads(resp.read().decode("utf-8"))
            return res.get("response", "").strip()
    except Exception:
        return None

def main():
    res = api_req("GET", "/api/emails?to=agy@gc2223.com&status=pending")
    emails = res.get("emails", [])
    if not emails:
        print("📭 未処理の agy@gc2223.com タスクはありません。")
        return

    print(f"📥 {len(emails)} 件の未処理タスク・資料を検出しました。\n")

    for e in reversed(emails):
        eid = e["id"]
        ts = re.sub(r'[^0-9]', '', e.get("received_at", ""))[:14] or "task"
        task_dir = os.path.join(TASKS_ROOT, f"{ts}_{eid[:8]}")
        os.makedirs(task_dir, exist_ok=True)

        # 1. 添付資料をすべてローカルに復元保存
        saved_files = []
        for att in e.get("attachments", []):
            att_data = api_req("GET", f"/api/attachments/{urllib.parse.quote(att['id'])}?format=json")
            fname = safe_filename(att_data.get("filename", att["filename"]))
            fpath = os.path.join(task_dir, fname)
            with open(fpath, "wb") as f:
                f.write(base64.b64decode(att_data["data_base64"]))
            saved_files.append(fpath)

        # 2. タスク指示書 (task.md) を生成
        task_md = (
            f"# AntiGravity Task ({eid})\n"
            f"- **To**: {e.get('recipient')}\n"
            f"- **From**: {e.get('sender')}\n"
            f"- **Received**: {e.get('received_at')}\n"
            f"- **Subject**: {e.get('subject')}\n"
            f"- **Workspace Dir**: `{task_dir}`\n"
            f"- **Attachments**: {', '.join(saved_files) if saved_files else 'なし'}\n\n"
            f"## 指示内容\n\n{e.get('body_text', '')}\n"
        )
        task_file = os.path.join(task_dir, "task.md")
        with open(task_file, "w", encoding="utf-8") as f:
            f.write(task_md)

        print(f"✅ 展開完了: {task_file}")
        for sf in saved_files:
            print(f"   📎 資料保存: {sf}")

        # 3. ローカル Ollama が起動していれば一次実行計画を生成
        ai_out = run_local_ollama(
            f"あなたはローカル開発エージェント AntiGravity です。以下の受信タスクと添付資料パスを確認し、実行計画または回答を日本語で作成してください。\n\n{task_md}"
        )
        if ai_out:
            plan_file = os.path.join(task_dir, "agy_response.md")
            with open(plan_file, "w", encoding="utf-8") as f:
                f.write(ai_out)
            print(f"   🤖 ローカル Ollama 応答保存: {plan_file}")
        else:
            print("   ℹ️ ローカル Ollama 未起動のため展開のみ実行しました（必要時に ollama serve で推論実行可能）")

        # 4. クラウド側ステータスを done に更新
        api_req("PATCH", f"/api/emails/{urllib.parse.quote(eid)}/status", {"status": "done"})
        print(f"   🔄 ステータスを done に更新しました。\n")

if __name__ == "__main__":
    main()
