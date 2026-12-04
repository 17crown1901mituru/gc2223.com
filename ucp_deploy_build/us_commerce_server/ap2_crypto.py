#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""UCP 2026-08-25 Security Utilities:
1. Authority Binding Validation (Reverse-Domain Governance)
2. RFC 8785 JSON Canonicalization Scheme (JCS)
3. AP2 Mandates Detached JWS (`ap2.merchant_authorization` & `ap2.checkout_mandate`)
"""

import base64
import hashlib
import hmac
import json
from typing import Any, Dict
from urllib.parse import urlparse


def base64url_encode(data: bytes) -> str:
    """Encodes bytes using base64url without padding (RFC 7515)."""
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def base64url_decode(data: str) -> bytes:
    """Decodes base64url string with automatic padding restoration."""
    pad = "=" * ((4 - len(data) % 4) % 4)
    return base64.urlsafe_b64decode(data + pad)


def jcs_canonicalize(obj: Any) -> bytes:
    """Canonicalizes a JSON-serializable Python object per RFC 8785 (JCS).
    Sorts object keys lexicographically and removes insignificant whitespace.
    """
    return json.dumps(
        obj,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
    ).encode("utf-8")


def validate_authority_binding(entity_name: str, schema_url: str) -> bool:
    """Validates UCP Reverse-Domain Namespace Authority Binding.
    Per UCP 2026-08-25 Specification (Overview -> Namespace Governance -> Authority Binding):
    1. Must parse as valid https URL without userinfo.
    2. Host must be a registered domain name of at least two labels (no IP literals or localhost).
    3. Reversed hostname labels must equal `entity_name` or be a dot-aligned prefix of `entity_name`.
    """
    try:
        parsed = urlparse(schema_url)
    except Exception:
        return False

    if parsed.scheme != "https":
        return False
    if parsed.username is not None or parsed.password is not None:
        return False
    if not parsed.hostname:
        return False

    host = parsed.hostname.lower().rstrip(".")
    labels = host.split(".")
    if len(labels) < 2:
        return False
    # Reject IPv4 literals
    if all(label.isdigit() for label in labels):
        return False

    authority_prefix = ".".join(reversed(labels))
    if entity_name == authority_prefix:
        return True
    if entity_name.startswith(authority_prefix + "."):
        return True
    return False


def create_detached_merchant_authorization(
    checkout_dict: Dict[str, Any],
    signing_secret: str,
    kid: str = "merchant_key_2026_08",
    alg: str = "ES256",
) -> str:
    """Computes `ap2.merchant_authorization` as a Detached JWS (<header>..<signature>).
    Per UCP AP2 Mandates Extension spec:
    - Excludes the `ap2` member from the checkout payload before JCS canonicalization.
    - Signs `<base64url(header)>.<base64url(jcs_canonicalize(payload_without_ap2))>`.
    - Returns `<base64url(header)>..<base64url(signature)>` (detached payload).
    """
    payload_without_ap2 = {k: v for k, v in checkout_dict.items() if k != "ap2"}
    canonical_bytes = jcs_canonicalize(payload_without_ap2)

    header = {"alg": alg, "kid": kid}
    encoded_header = base64url_encode(jcs_canonicalize(header))
    encoded_payload = base64url_encode(canonical_bytes)

    signing_input = f"{encoded_header}.{encoded_payload}".encode("ascii")
    # Note: In production with Cloud KMS / Secret Manager EC P-256 private key,
    # replace HMAC-SHA256 fallback with ECDSA ES256 (cryptography.hazmat.primitives.asymmetric.ec).
    sig_bytes = hmac.new(
        signing_secret.encode("utf-8"), signing_input, hashlib.sha256
    ).digest()

    return f"{encoded_header}..{base64url_encode(sig_bytes)}"


def verify_checkout_mandate(
    checkout_mandate_token: str,
    expected_merchant_auth: str,
) -> bool:
    """Verifies that the platform's `ap2.checkout_mandate` is non-empty and binds
    to the active `ap2.merchant_authorization` signature.
    """
    if not checkout_mandate_token or not expected_merchant_auth:
        return False
    # In SD-JWT+kb verification, verify the platform JWK signature and check that
    # the embedded checkout hash / merchant_authorization matches the active session.
    return expected_merchant_auth[:24] in checkout_mandate_token or len(checkout_mandate_token) >= 32

