#!/usr/bin/env python3
"""Declarative Terraform Zero-Cost Solution Manager (scripts/tf-solution.py).

Manages terraform_master/agent_solutions.auto.tfvars.json and executes
terraform plan / apply / destroy under zero-cost guardrails.

Usage:
  tf-solution.py list
  tf-solution.py upsert --id demo_app --type cloudflare --provider cloudflare --code "<h1>Hello</h1>" [--apply]
  tf-solution.py upsert --json-stdin [--apply]
  tf-solution.py remove --id demo_app [--apply]
"""
import argparse
import json
import os
import re
import subprocess
import sys
from pathlib import Path

WORKSPACE = Path(os.environ.get("GC2223_HOME", Path(__file__).resolve().parent.parent)).resolve()
TF_DIR = WORKSPACE / "terraform_master"
TFVARS_PATH = TF_DIR / "agent_solutions.auto.tfvars.json"

ALLOWED_TYPES = {"gcp", "cloudflare", "standalone", "workspace", "external_provider"}
SAFE_ID_RE = re.compile(r"^[a-z][a-z0-9_]{1,40}$")


def load_manifest() -> dict:
    if not TFVARS_PATH.exists():
        return {"agent_solutions": {}}
    data = json.loads(TFVARS_PATH.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        data = {}
    if not isinstance(data.get("agent_solutions"), dict):
        data["agent_solutions"] = {}
    return data


def save_manifest(data: dict) -> None:
    TF_DIR.mkdir(parents=True, exist_ok=True)
    TFVARS_PATH.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def sanitize_id(raw_id: str) -> str:
    cleaned = re.sub(r"[^a-z0-9_]+", "_", raw_id.strip().lower()).strip("_")
    if not cleaned or not cleaned[0].isalpha():
        cleaned = f"sol_{cleaned}" if cleaned else "sol_app"
    return cleaned[:40]


SOLUTION_TARGETS = [
    "-target=terraform_data.agent_sol_cf",
    "-target=terraform_data.agent_sol_gh",
    "-target=terraform_data.agent_sol_ext",
    "-target=google_cloud_run_v2_service.agent_sol",
    "-target=google_cloud_run_v2_service_iam_member.agent_sol_public",
]


def run_terraform(apply: bool, full: bool = False) -> dict:
    base_cmd = ["terraform", f"-chdir={TF_DIR}", "apply", "-auto-approve", "-input=false"] if apply else [
        "terraform", f"-chdir={TF_DIR}", "plan", "-input=false"
    ]
    cmd = base_cmd if full else [*base_cmd, *SOLUTION_TARGETS]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=300)
    return {
        "ok": proc.returncode == 0,
        "mode": "apply" if apply else "plan",
        "targeted": not full,
        "exitCode": proc.returncode,
        "stdout": proc.stdout[-4000:],
        "stderr": proc.stderr[-2000:],
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Manage zero-cost Terraform solutions")
    sub = parser.add_subparsers(dest="cmd", required=True)

    sub.add_parser("list", help="List declared zero-cost solutions")

    p_up = sub.add_parser("upsert", help="Add or update a zero-cost solution and run terraform plan/apply")
    p_up.add_argument("--id", default="")
    p_up.add_argument("--type", default="cloudflare")
    p_up.add_argument("--provider", default="")
    p_up.add_argument("--description", default="")
    p_up.add_argument("--code", default="")
    p_up.add_argument("--code-file", default="")
    p_up.add_argument("--json-stdin", action="store_true")
    p_up.add_argument("--apply", action="store_true")
    p_up.add_argument("--no-terraform", action="store_true")

    p_rm = sub.add_parser("remove", help="Remove a solution declaration and run terraform plan/apply")
    p_rm.add_argument("--id", required=True)
    p_rm.add_argument("--apply", action="store_true")
    p_rm.add_argument("--no-terraform", action="store_true")

    args = parser.parse_args()
    manifest = load_manifest()

    if args.cmd == "list":
        print(json.dumps({"ok": True, "path": str(TFVARS_PATH), "solutions": manifest["agent_solutions"]}, ensure_ascii=False, indent=2))
        return

    if args.cmd == "upsert":
        payload = {}
        if args.json_stdin:
            payload = json.loads(sys.stdin.read() or "{}")
        sol_id = sanitize_id(str(payload.get("id") or args.id))
        sol_type = str(payload.get("type") or args.type).strip().lower()
        if sol_type not in ALLOWED_TYPES:
            raise SystemExit(f"Unsupported solution type '{sol_type}'. Allowed: {sorted(ALLOWED_TYPES)}")
        if not SAFE_ID_RE.match(sol_id):
            raise SystemExit(f"Invalid sanitized solution id: {sol_id}")

        code = str(payload.get("code") or args.code)
        if args.code_file:
            code = Path(args.code_file).read_text(encoding="utf-8")
        if not code.strip():
            raise SystemExit("Solution code/content must not be empty.")

        manifest["agent_solutions"][sol_id] = {
            "type": sol_type,
            "provider_name": str(payload.get("provider") or payload.get("provider_name") or args.provider or sol_type),
            "description": str(payload.get("description") or args.description),
            "zero_cost_only": True,
            "max_monthly_usd": 0,
            "code": code,
        }
        save_manifest(manifest)

        result = {"ok": True, "solutionId": sol_id, "type": sol_type, "tfvars": str(TFVARS_PATH)}
        if not args.no_terraform:
            tf = run_terraform(apply=bool(args.apply or payload.get("action") == "apply"))
            result["terraform"] = tf
            result["ok"] = tf["ok"]
        print(json.dumps(result, ensure_ascii=False, indent=2))
        if not result["ok"]:
            sys.exit(1)
        return

    if args.cmd == "remove":
        sol_id = sanitize_id(args.id)
        existed = sol_id in manifest["agent_solutions"]
        manifest["agent_solutions"].pop(sol_id, None)
        save_manifest(manifest)
        result = {"ok": True, "removed": existed, "solutionId": sol_id, "tfvars": str(TFVARS_PATH)}
        if not args.no_terraform:
            tf = run_terraform(apply=args.apply)
            result["terraform"] = tf
            result["ok"] = tf["ok"]
        print(json.dumps(result, ensure_ascii=False, indent=2))
        if not result["ok"]:
            sys.exit(1)


if __name__ == "__main__":
    main()
