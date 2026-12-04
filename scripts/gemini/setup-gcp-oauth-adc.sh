#!/usr/bin/env bash
# ==============================================================================
# scripts/gemini/setup-gcp-oauth-adc.sh
# Official Gemini API OAuth2 & GCP Production ADC Setup Helper (Non-Interactive Ready)
# ==============================================================================
# Modes:
#   --mode impersonate  (Default / Recommended: keyless SA impersonation, zero prompt)
#   --mode oauth        (Official OAuth quickstart flow using client_secret.json or Secret Manager)
#   --upload-secret     (Stores client_secret.json into GCP Secret Manager safely)
#   --verify            (Verifies ADC / impersonation token with zero LLM token usage)
#   --test-generate     (Optionally run a minimal 8-token Vertex AI generateContent check)
#   --force-login       (Forces interactive gcloud auth application-default login)
#   --non-interactive   (Never prompt for browser/code input; fail fast if login missing)
# ==============================================================================
set -euo pipefail

[ -d "$HOME/google-cloud-sdk/bin" ] && export PATH="$HOME/google-cloud-sdk/bin:$PATH"

PROJECT_ID="${GOOGLE_CLOUD_PROJECT:-fir-gemini-34ca8}"
REGION="${GOOGLE_CLOUD_LOCATION:-global}"
GEMINI_MODEL="${GEMINI_MODEL:-gemini-4-hydrogen}"
IMPERSONATE_SA="${GOOGLE_IMPERSONATE_SA:-gemini-cli-operator@${PROJECT_ID}.iam.gserviceaccount.com}"
SECRET_NAME="${OAUTH_CLIENT_SECRET_NAME:-gemini-oauth-client-secret}"
CLIENT_SECRET_FILE=""
MODE="impersonate"
UPLOAD_SECRET=false
VERIFY_ONLY=false
TEST_GENERATE=false
FORCE_LOGIN=false
NO_BROWSER=false
NON_INTERACTIVE=false

if [ -z "${DISPLAY:-}" ] && [ -z "${WAYLAND_DISPLAY:-}" ]; then
  NO_BROWSER=true
fi
if [ ! -t 0 ]; then
  NON_INTERACTIVE=true
fi

while [[ $# -gt 0 ]]; do
  case "$1" in
    --project) PROJECT_ID="$2"; shift 2 ;;
    --mode) MODE="$2"; shift 2 ;;
    --client-id-file) CLIENT_SECRET_FILE="$2"; shift 2 ;;
    --upload-secret) UPLOAD_SECRET=true; shift ;;
    --verify) VERIFY_ONLY=true; shift ;;
    --test-generate) TEST_GENERATE=true; shift ;;
    --force-login) FORCE_LOGIN=true; shift ;;
    --non-interactive) NON_INTERACTIVE=true; shift ;;
    --no-browser) NO_BROWSER=true; shift ;;
    -h|--help)
      grep '^#' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
done

export CLOUDSDK_CORE_DISABLE_PROMPTS=1

has_valid_gcloud_user() {
  gcloud auth print-access-token >/dev/null 2>&1
}

has_valid_adc() {
  gcloud auth application-default print-access-token >/dev/null 2>&1
}

if [ "$VERIFY_ONLY" = false ]; then
  gcloud config set project "$PROJECT_ID" >/dev/null

  if [ "$UPLOAD_SECRET" = true ]; then
    if [ -z "$CLIENT_SECRET_FILE" ] || [ ! -f "$CLIENT_SECRET_FILE" ]; then
      echo "ERROR: --upload-secret requires --client-id-file <path/to/client_secret.json>" >&2
      exit 1
    fi
    echo "Uploading $CLIENT_SECRET_FILE to Secret Manager ($SECRET_NAME in $PROJECT_ID)..."
    gcloud secrets versions add "$SECRET_NAME" \
      --project="$PROJECT_ID" \
      --data-file="$CLIENT_SECRET_FILE"
    echo "OK: Secret version added to projects/$PROJECT_ID/secrets/$SECRET_NAME"
  fi

  BROWSER_FLAG=()
  if [ "$NO_BROWSER" = true ]; then
    BROWSER_FLAG=(--no-browser)
  fi

  if [ "$MODE" = "impersonate" ]; then
    if [ "$FORCE_LOGIN" = true ] || ! has_valid_adc; then
      if [ "$NON_INTERACTIVE" = true ] && [ "$FORCE_LOGIN" = false ] && has_valid_gcloud_user; then
        echo "OK: Active gcloud user session detected; using non-interactive SA impersonation ($IMPERSONATE_SA)."
      elif [ "$NON_INTERACTIVE" = true ]; then
        echo "ERROR: No valid ADC/gcloud credentials found in non-interactive mode. Run 'gcloud auth login --no-browser' once." >&2
        exit 1
      else
        echo "Setting up Keyless ADC via Service Account Impersonation ($IMPERSONATE_SA)..."
        gcloud auth application-default login \
          "${BROWSER_FLAG[@]}" \
          --impersonate-service-account="$IMPERSONATE_SA"
      fi
    else
      echo "OK: Reusing existing valid ADC without browser prompt (impersonation target: $IMPERSONATE_SA)."
    fi
    if has_valid_adc; then
      gcloud auth application-default set-quota-project "$PROJECT_ID" >/dev/null
    fi
  elif [ "$MODE" = "oauth" ]; then
    TMP_SECRET_FILE=""
    trap 'if [ -n "$TMP_SECRET_FILE" ] && [ -f "$TMP_SECRET_FILE" ]; then rm -f "$TMP_SECRET_FILE"; fi' EXIT
    if [ -z "$CLIENT_SECRET_FILE" ]; then
      TMP_SECRET_FILE="$(mktemp)"
      chmod 600 "$TMP_SECRET_FILE"
      if gcloud secrets versions access latest --secret="$SECRET_NAME" --project="$PROJECT_ID" > "$TMP_SECRET_FILE" 2>/dev/null; then
        CLIENT_SECRET_FILE="$TMP_SECRET_FILE"
        echo "OK: Loaded OAuth client config from Secret Manager ($SECRET_NAME)."
      else
        rm -f "$TMP_SECRET_FILE"
        TMP_SECRET_FILE=""
      fi
    fi

    if [ -z "$CLIENT_SECRET_FILE" ] || [ ! -f "$CLIENT_SECRET_FILE" ]; then
      echo "ERROR: --mode oauth requires --client-id-file <path/to/client_secret.json> or a populated Secret Manager secret ($SECRET_NAME)." >&2
      echo "Create one in Cloud Console: https://console.cloud.google.com/auth/clients?project=$PROJECT_ID" >&2
      exit 1
    fi

    if [ "$FORCE_LOGIN" = false ] && has_valid_adc; then
      echo "OK: Reusing existing valid ADC without browser prompt."
    elif [ "$NON_INTERACTIVE" = true ]; then
      echo "ERROR: Interactive OAuth login required (--force-login) because no valid ADC exists." >&2
      exit 1
    else
      echo "Setting up ADC with OAuth2 Desktop Client ($CLIENT_SECRET_FILE)..."
      gcloud auth application-default login \
        "${BROWSER_FLAG[@]}" \
        --client-id-file="$CLIENT_SECRET_FILE" \
        --scopes="https://www.googleapis.com/auth/cloud-platform,https://www.googleapis.com/auth/generative-language.retriever"
    fi
    gcloud auth application-default set-quota-project "$PROJECT_ID" >/dev/null
  else
    echo "ERROR: Unsupported --mode '$MODE' (use 'impersonate' or 'oauth')" >&2
    exit 1
  fi
fi

echo "=== Verifying Access Token ($MODE, zero LLM token usage) ==="
if [ "$MODE" = "impersonate" ]; then
  ACCESS_TOKEN="$(gcloud auth print-access-token --impersonate-service-account="$IMPERSONATE_SA")"
  echo "OK: Impersonated access token acquired for ${IMPERSONATE_SA} (length=${#ACCESS_TOKEN})."
  curl -fsS "https://oauth2.googleapis.com/tokeninfo?access_token=${ACCESS_TOKEN}" | grep -E '"(email|expires_in|scope)"' || true
  if [ "$TEST_GENERATE" = true ]; then
    echo "Testing Vertex AI Gemini Endpoint (aiplatform.googleapis.com / ${REGION} via ${IMPERSONATE_SA})..."
    curl -fsS -X POST \
      "https://aiplatform.googleapis.com/v1/projects/${PROJECT_ID}/locations/${REGION}/publishers/google/models/${GEMINI_MODEL}:generateContent" \
      -H "Authorization: Bearer ${ACCESS_TOKEN}" \
      -H "x-goog-user-project: ${PROJECT_ID}" \
      -H "Content-Type: application/json" \
      -d '{"contents":[{"role":"user","parts":[{"text":"OK"}]}],"generationConfig":{"maxOutputTokens":8}}' | head -n 20
  fi
else
  ACCESS_TOKEN="$(gcloud auth application-default print-access-token)"
  echo "Testing Gemini Developer API (GET generativelanguage.googleapis.com/v1/models, \$0 metadata check)..."
  curl -fsS -X GET "https://generativelanguage.googleapis.com/v1/models" \
    -H "Content-Type: application/json" \
    -H "Authorization: Bearer ${ACCESS_TOKEN}" \
    -H "x-goog-user-project: ${PROJECT_ID}" | grep '"name"' | head -n 10
fi
echo "Verification complete."
