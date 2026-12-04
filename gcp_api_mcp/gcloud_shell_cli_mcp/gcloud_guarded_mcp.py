#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Guarded `gcloud` CLI MCP Tool Builder.
Prevents arbitrary shell injection by strictly allowlisting subcommands and separating
read-only inspection (`readOnlyHint: true`) from traffic-mutating actions (`consequentialHint: true`).
"""

from typing import Any, Dict, List

ALLOWED_PROJECTS = {"antigravity-513415", "ucp-us-llc-a76f"}
ALLOWED_REGIONS = {"us-central1", "us-east1", "asia-northeast1"}


def build_safe_gcloud_command(
    operation: str,
    project_id: str,
    region: str = "us-central1",
    service_name: str = "ucp-commerce-server-staging",
    revision_name: str = "",
) -> Dict[str, Any]:
    """Constructs an argument-array (shell=False) `gcloud` command with WebMCP safety hints."""
    if project_id not in ALLOWED_PROJECTS:
        raise ValueError(f"Disallowed GCP project_id: {project_id}")
    if region not in ALLOWED_REGIONS:
        raise ValueError(f"Disallowed GCP region: {region}")

    if operation == "list_revisions":
        cmd: List[str] = [
            "gcloud", "run", "revisions", "list",
            f"--service={service_name}",
            f"--project={project_id}",
            f"--region={region}",
            "--format=json",
        ]
        return {"command": cmd, "readOnlyHint": True, "consequentialHint": False}

    if operation == "rollback_traffic":
        if not revision_name or not revision_name.replace("-", "").isalnum():
            raise ValueError("Valid alphanumeric revision_name is required for rollback_traffic")
        cmd = [
            "gcloud", "run", "services", "update-traffic", service_name,
            f"--project={project_id}",
            f"--region={region}",
            f"--to-revisions={revision_name}=100",
            "--format=json",
        ]
        return {"command": cmd, "readOnlyHint": False, "consequentialHint": True}

    raise ValueError(f"Unsupported gcloud operation: {operation}")

# --- Secret Manager Free Tier Ceiling Guard (Max 6 Active Versions) ---
SECRET_MANAGER_FREE_TIER_MAX_VERSIONS = 6
MANAGED_PROJECTS = ('antigravity-513415', 'ucp-us-llc-a76f', 'ucp-jp-media-a76f')
