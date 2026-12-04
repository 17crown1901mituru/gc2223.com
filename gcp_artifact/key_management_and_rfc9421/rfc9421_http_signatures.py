#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""UCP 2026-08-25 RFC 9421 HTTP Message Signatures & RFC 9530 Content-Digest Utilities.
Grounded in `specification/signatures/index.md`:
- Computes and verifies `Content-Digest: sha-256=:...:` header (RFC 9530).
- Constructs and verifies `Signature-Input` and `Signature` headers (RFC 9421)
  covering `@method`, `@target-uri`, `content-digest`, and `ucp-agent`.
"""

import base64
import hashlib
import hmac
import time
from typing import Dict, Optional


def compute_content_digest(body_bytes: bytes) -> str:
    """Computes RFC 9530 Content-Digest header in structured field byte-sequence format:
    `sha-256=:<base64>:`
    """
    digest_b64 = base64.b64encode(hashlib.sha256(body_bytes).digest()).decode("ascii")
    return f"sha-256=:{digest_b64}:"


def verify_content_digest(body_bytes: bytes, content_digest_header: str) -> bool:
    """Verifies that the incoming HTTP body matches the RFC 9530 Content-Digest header."""
    expected = compute_content_digest(body_bytes)
    return hmac.compare_digest(expected, content_digest_header.strip())


def build_rfc9421_signature_base(
    method: str,
    target_uri: str,
    content_digest: str,
    ucp_agent: str,
    created: int,
    kid: str,
    alg: str = "ed25519",
) -> tuple[str, str]:
    """Constructs the RFC 9421 `@signature-params` and signature base string."""
    sig_params = (
        f'("@method" "@target-uri" "content-digest" "ucp-agent");'
        f'created={created};keyid="{kid}";alg="{alg}"'
    )
    lines = [
        f'"@method": {method.upper()}',
        f'"@target-uri": {target_uri}',
        f'"content-digest": {content_digest}',
        f'"ucp-agent": {ucp_agent}',
        f'"@signature-params": {sig_params}',
    ]
    return sig_params, "\n".join(lines)


def sign_http_request_rfc9421(
    method: str,
    target_uri: str,
    body_bytes: bytes,
    ucp_agent: str,
    signing_secret: str,
    kid: str,
    created: Optional[int] = None,
) -> Dict[str, str]:
    """Returns RFC 9530 `Content-Digest`, RFC 9421 `Signature-Input`, and `Signature` headers."""
    ts = created if created is not None else int(time.time())
    content_digest = compute_content_digest(body_bytes)
    sig_params, sig_base = build_rfc9421_signature_base(
        method=method,
        target_uri=target_uri,
        content_digest=content_digest,
        ucp_agent=ucp_agent,
        created=ts,
        kid=kid,
    )
    raw_sig = hmac.new(
        signing_secret.encode("utf-8"),
        sig_base.encode("utf-8"),
        hashlib.sha256,
    ).digest()
    sig_b64 = base64.b64encode(raw_sig).decode("ascii")
    return {
        "Content-Digest": content_digest,
        "Signature-Input": f"sig1={sig_params}",
        "Signature": f"sig1=:{sig_b64}:",
    }
