#!/usr/bin/env python3
"""Production & OAuth2 Credential Manager for Gemini API (google-genai >= 3.2.0).

Aligns with:
- Google AI Studio "Authentication with OAuth quickstart" (Desktop OAuth2 flow)
- Google Cloud "Application Default Credentials (ADC)" best practices:
  1. In GCP production (Cloud Run / GCE / GKE / WIF), uses attached Service Account
     or Workload Identity Federation via ADC (no client_secret.json or token.json).
  2. For local/end-user OAuth against generativelanguage.googleapis.com, loads
     client_secret.json (from file or GCP Secret Manager), caches token with 0600
     permissions outside git, and auto-refreshes or recovers on RefreshError.
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import shutil
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Optional

DEFAULT_PROJECT_ID = os.environ.get("GOOGLE_CLOUD_PROJECT", "fir-gemini-34ca8")
DEFAULT_LOCATION = os.environ.get("GOOGLE_CLOUD_LOCATION", "global")
DEFAULT_SECRET_ID = os.environ.get("OAUTH_CLIENT_SECRET_NAME", "gemini-oauth-client-secret")
DEFAULT_IMPERSONATE_SA = os.environ.get(
    "GOOGLE_IMPERSONATE_SA",
    f"gemini-cli-operator@{DEFAULT_PROJECT_ID}.iam.gserviceaccount.com",
)
DEFAULT_SCOPES = ["https://www.googleapis.com/auth/generative-language.retriever"]
DEFAULT_TOKEN_PATH = Path(
    os.environ.get(
        "GOOGLE_OAUTH_TOKEN_FILE",
        os.path.expanduser("~/.config/antigravity/gemini_oauth_token.json"),
    )
)


def _find_gcloud_bin() -> Optional[str]:
    found = shutil.which("gcloud")
    if found:
        return found
    candidate = Path.home() / "google-cloud-sdk" / "bin" / "gcloud"
    return str(candidate) if candidate.exists() else None


def get_gcloud_access_token(impersonate_sa: Optional[str] = None, use_adc: bool = False) -> str:
    """Acquire an access token via gcloud CLI without interactive prompts."""
    gcloud_bin = _find_gcloud_bin()
    if not gcloud_bin:
        raise RuntimeError("gcloud CLI not found in PATH or ~/google-cloud-sdk/bin")

    cmd = [gcloud_bin, "auth"]
    if use_adc:
        cmd.extend(["application-default", "print-access-token"])
    else:
        cmd.append("print-access-token")
        if impersonate_sa:
            cmd.append(f"--impersonate-service-account={impersonate_sa}")

    env = dict(os.environ)
    env["CLOUDSDK_CORE_DISABLE_PROMPTS"] = "1"
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=30, env=env)
    if res.returncode != 0 or not res.stdout.strip():
        raise RuntimeError(f"Failed to acquire gcloud token: {res.stderr.strip()}")
    return res.stdout.strip()


def _is_gcp_managed_runtime() -> bool:
    """Detect Cloud Run, Cloud Functions, GCE, or GKE metadata/env runtime."""
    return bool(
        os.environ.get("K_SERVICE")
        or os.environ.get("FUNCTION_TARGET")
        or os.environ.get("GOOGLE_APPLICATION_CREDENTIALS")
    )


def _fetch_client_config_from_secret_manager(project_id: str, secret_id: str) -> dict:
    """Fetch client_secret.json payload from GCP Secret Manager using ADC or gcloud CLI."""
    token = ""
    try:
        import google.auth
        from google.auth.transport.requests import Request

        creds, _ = google.auth.default(scopes=["https://www.googleapis.com/auth/cloud-platform"])
        creds.refresh(Request())
        token = creds.token or ""
    except ImportError:
        token = get_gcloud_access_token(use_adc=True)

    url = (
        f"https://secretmanager.googleapis.com/v1/projects/{project_id}"
        f"/secrets/{secret_id}/versions/latest:access"
    )
    req = urllib.request.Request(
        url,
        headers={
            "Authorization": f"Bearer {token}",
            "x-goog-user-project": project_id,
        },
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        payload = json.loads(resp.read().decode("utf-8"))
    raw = base64.b64decode(payload["payload"]["data"]).decode("utf-8")
    return json.loads(raw)


class RestGeminiClient:
    """Zero-dependency REST fallback client using ADC / SA Impersonation / OAuth2."""

    def __init__(
        self,
        access_token: str,
        project_id: str = DEFAULT_PROJECT_ID,
        location: str = DEFAULT_LOCATION,
        vertexai: bool = True,
    ) -> None:
        self.access_token = access_token
        self.project_id = project_id
        self.location = location
        self.vertexai = vertexai

    def verify_token(self) -> dict:
        url = f"https://oauth2.googleapis.com/tokeninfo?access_token={self.access_token}"
        with urllib.request.urlopen(url, timeout=15) as resp:
            return json.loads(resp.read().decode("utf-8"))

    def list_models(self) -> list[str]:
        if self.vertexai:
            url = (
                f"https://aiplatform.googleapis.com/v1/projects/{self.project_id}"
                f"/locations/{self.location}/publishers/google/models"
            )
        else:
            url = "https://generativelanguage.googleapis.com/v1/models"
        req = urllib.request.Request(
            url,
            headers={
                "Authorization": f"Bearer {self.access_token}",
                "x-goog-user-project": self.project_id,
            },
        )
        with urllib.request.urlopen(req, timeout=15) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        items = data.get("models") or data.get("publisherModels") or []
        return [item.get("name", "") for item in items if isinstance(item, dict)]


def _write_secure_json(path: Path, content: str) -> None:
    """Write credential JSON with owner-only (0600) permissions."""
    path.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(str(path), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(content)
    except Exception:
        os.close(fd)
        raise


def _refresh_oauth_token_stdlib(token_data: dict) -> Optional[dict]:
    """Refresh an authorized_user OAuth2 token using stdlib urllib (zero external deps)."""
    refresh_token = token_data.get("refresh_token")
    client_id = token_data.get("client_id")
    client_secret = token_data.get("client_secret")
    token_uri = token_data.get("token_uri", "https://oauth2.googleapis.com/token")
    if not (refresh_token and client_id and client_secret):
        return None
    body = urllib.parse.urlencode(
        {
            "client_id": client_id,
            "client_secret": client_secret,
            "refresh_token": refresh_token,
            "grant_type": "refresh_token",
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        token_uri,
        data=body,
        headers={"Content-Type": "application/x-www-form-urlencoded"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        refreshed = json.loads(resp.read().decode("utf-8"))
    merged = dict(token_data)
    merged["token"] = refreshed["access_token"]
    return merged


def load_oauth_creds(
    client_secret_file: Optional[str] = None,
    token_file: Path = DEFAULT_TOKEN_PATH,
    project_id: str = DEFAULT_PROJECT_ID,
    secret_id: str = DEFAULT_SECRET_ID,
    scopes: Optional[list[str]] = None,
    no_browser: bool = False,
):
    """Load, refresh, or acquire user OAuth2 credentials for Gemini Developer API."""
    non_interactive = no_browser or not sys.stdin.isatty()
    try:
        from google.auth.exceptions import RefreshError
        from google.auth.transport.requests import Request
        from google.oauth2.credentials import Credentials
        from google_auth_oauthlib.flow import InstalledAppFlow
    except ImportError:
        if token_file.exists():
            data = json.loads(token_file.read_text(encoding="utf-8"))
            refreshed = _refresh_oauth_token_stdlib(data)
            if refreshed:
                _write_secure_json(token_file, json.dumps(refreshed))
                return refreshed
        raise RuntimeError(
            "google-auth-oauthlib not installed and no refreshable OAuth token file found; "
            "use --mode impersonate for non-interactive keyless Vertex AI access."
        )

    target_scopes = scopes or DEFAULT_SCOPES
    creds = None

    if token_file.exists():
        creds = Credentials.from_authorized_user_file(str(token_file), target_scopes)

    if not creds or not creds.valid:
        if creds and creds.expired and creds.refresh_token:
            try:
                creds.refresh(Request())
            except RefreshError:
                creds = None

        if not creds or not creds.valid:
            if non_interactive:
                raise RuntimeError(
                    f"No valid cached OAuth token at {token_file} in non-interactive mode. "
                    "Use --mode impersonate for keyless non-interactive access or run interactive OAuth once."
                )
            secret_path = client_secret_file or os.environ.get("GOOGLE_OAUTH_CLIENT_SECRET_FILE")
            if secret_path and Path(secret_path).exists():
                flow = InstalledAppFlow.from_client_secrets_file(secret_path, target_scopes)
            else:
                client_config = _fetch_client_config_from_secret_manager(project_id, secret_id)
                flow = InstalledAppFlow.from_client_config(client_config, target_scopes)

            creds = flow.run_local_server(port=0, open_browser=not no_browser)

        _write_secure_json(token_file, creds.to_json())

    return creds


def create_gemini_client(
    mode: str = "auto",
    client_secret_file: Optional[str] = None,
    project_id: str = DEFAULT_PROJECT_ID,
    location: str = DEFAULT_LOCATION,
    no_browser: bool = False,
    impersonate_sa: Optional[str] = None,
):
    """Create a production-ready google.genai.Client (or RestGeminiClient fallback).

    Modes:
      - auto: Uses Vertex AI ADC in GCP managed runtimes (Cloud Run / WIF),
              OAuth2 if client_secret_file/token is configured, or non-interactive
              SA impersonation (gemini-cli-operator) locally.
      - impersonate: Uses keyless gcloud SA impersonation (zero user input).
      - vertex: Uses GCP ADC (Attached SA / WIF / Impersonated ADC) against Vertex AI.
      - adc: Uses local/runtime ADC against Gemini API.
      - oauth: Uses OAuth2 InstalledAppFlow (client_secret.json or Secret Manager).
    """
    resolved_mode = mode
    if resolved_mode == "auto":
        if os.environ.get("GOOGLE_GENAI_USE_VERTEXAI", "").lower() == "true" or _is_gcp_managed_runtime():
            resolved_mode = "vertex"
        elif client_secret_file or os.environ.get("GOOGLE_OAUTH_CLIENT_SECRET_FILE"):
            resolved_mode = "oauth"
        elif _find_gcloud_bin():
            resolved_mode = "impersonate"
        else:
            resolved_mode = "vertex"

    if resolved_mode == "impersonate":
        sa = impersonate_sa or f"gemini-cli-operator@{project_id}.iam.gserviceaccount.com"
        token = get_gcloud_access_token(impersonate_sa=sa)
        try:
            from google import genai
            from google.oauth2.credentials import Credentials

            return genai.Client(
                vertexai=True,
                project=project_id,
                location=location,
                credentials=Credentials(token=token),
            )
        except ImportError:
            return RestGeminiClient(access_token=token, project_id=project_id, location=location, vertexai=True)

    try:
        from google import genai
    except ImportError:
        if resolved_mode in ("vertex", "adc"):
            token = get_gcloud_access_token(use_adc=True)
            return RestGeminiClient(
                access_token=token,
                project_id=project_id,
                location=location,
                vertexai=(resolved_mode == "vertex"),
            )
        if resolved_mode == "oauth":
            creds = load_oauth_creds(
                client_secret_file=client_secret_file,
                project_id=project_id,
                no_browser=no_browser,
            )
            token = creds["token"] if isinstance(creds, dict) else creds.token
            return RestGeminiClient(access_token=token, project_id=project_id, location=location, vertexai=False)
        raise

    if resolved_mode == "vertex":
        return genai.Client(vertexai=True, project=project_id, location=location)

    if resolved_mode == "adc":
        return genai.Client()

    if resolved_mode == "oauth":
        creds = load_oauth_creds(
            client_secret_file=client_secret_file,
            project_id=project_id,
            no_browser=no_browser,
        )
        return genai.Client(credentials=creds)

    raise ValueError(f"Unsupported mode: {mode}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Verify Gemini API Auth (ADC / Impersonate / Vertex / OAuth2)")
    parser.add_argument("--mode", choices=["auto", "impersonate", "vertex", "adc", "oauth"], default="auto")
    parser.add_argument("--project", default=DEFAULT_PROJECT_ID)
    parser.add_argument("--location", default=DEFAULT_LOCATION)
    parser.add_argument("--client-secret", default=None)
    parser.add_argument("--impersonate-sa", default=None)
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--prompt", default="", help="Optional test prompt via Interactions API (gemini-4-hydrogen)")
    args = parser.parse_args()

    client = create_gemini_client(
        mode=args.mode,
        client_secret_file=args.client_secret,
        project_id=args.project,
        location=args.location,
        no_browser=args.no_browser,
        impersonate_sa=args.impersonate_sa,
    )

    if isinstance(client, RestGeminiClient):
        info = client.verify_token()
        print(
            f"Auth OK ({args.mode}, stdlib REST). Principal={info.get('email', 'unknown')} "
            f"expires_in={info.get('expires_in', '?')}s"
        )
        return 0

    models = [m.name for m in client.models.list()]
    print(f"Auth OK ({args.mode}). Available models ({len(models)}):", models[:10])

    if args.prompt:
        interaction = client.interactions.create(
            model="gemini-4-hydrogen",
            input=args.prompt,
        )
        print("Interaction reply:", interaction.output_text)

    return 0


if __name__ == "__main__":
    sys.exit(main())
