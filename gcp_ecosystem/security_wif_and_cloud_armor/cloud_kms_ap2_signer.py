#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Google Cloud KMS (Cloud HSM) Asymmetric Signer for UCP AP2 Mandates.
In US LLC Production (`ucp-us-llc-a76f`), private signing keys never leave Cloud HSM.
This module:
1. Canonicalizes the UCP Checkout JSON (excluding `ap2`) per RFC 8785 (JCS).
2. Computes the SHA-256 digest of `<base64url(header)>.<base64url(canonical_payload)>`.
3. Invokes Cloud KMS `asymmetric_sign` (or local EC P-256 fallback in test/sandbox) and converts
   the DER-encoded ECDSA signature `(r, s)` into JWS 64-byte raw R||S format (RFC 7515 §A.3).
"""

import base64
import hashlib
import json
from typing import Any, Callable, Dict, Optional

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec, utils


def b64u_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def jcs_canonicalize(obj: Any) -> bytes:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def der_ecdsa_to_jws_raw(der_sig: bytes, coord_size: int = 32) -> bytes:
    """Converts ASN.1 DER ECDSA signature (returned by Cloud KMS) into JWS raw R||S (64 bytes for P-256)."""
    r, s = utils.decode_dss_signature(der_sig)
    return r.to_bytes(coord_size, byteorder="big") + s.to_bytes(coord_size, byteorder="big")


def jws_raw_to_der_ecdsa(raw_sig: bytes, coord_size: int = 32) -> bytes:
    """Converts JWS raw R||S (64 bytes) back to ASN.1 DER for verification."""
    r = int.from_bytes(raw_sig[:coord_size], byteorder="big")
    s = int.from_bytes(raw_sig[coord_size:], byteorder="big")
    return utils.encode_dss_signature(r, s)


class CloudKmsAp2Signer:
    """Signs UCP `ap2.merchant_authorization` using Cloud KMS HSM or an injected EC P-256 key."""

    def __init__(
        self,
        kms_key_version_name: str,
        kid: str,
        kms_sign_callback: Optional[Callable[[bytes], bytes]] = None,
    ) -> None:
        self.kms_key_version_name = kms_key_version_name
        self.kid = kid
        self._kms_sign_callback = kms_sign_callback

    def sign_checkout_detached_jws(self, checkout_dict: Dict[str, Any]) -> str:
        payload_without_ap2 = {k: v for k, v in checkout_dict.items() if k != "ap2"}
        canonical_payload = jcs_canonicalize(payload_without_ap2)

        header = {"alg": "ES256", "kid": self.kid}
        encoded_header = b64u_encode(jcs_canonicalize(header))
        encoded_payload = b64u_encode(canonical_payload)

        signing_input = f"{encoded_header}.{encoded_payload}".encode("ascii")
        digest = hashlib.sha256(signing_input).digest()

        if self._kms_sign_callback is not None:
            der_sig = self._kms_sign_callback(digest)
        else:
            # Production GCP Cloud KMS API call
            from google.cloud import kms
            client = kms.KeyManagementServiceClient()
            resp = client.asymmetric_sign(
                request={
                    "name": self.kms_key_version_name,
                    "digest": {"sha256": digest},
                }
            )
            der_sig = resp.signature

        raw_r_s = der_ecdsa_to_jws_raw(der_sig, coord_size=32)
        return f"{encoded_header}..{b64u_encode(raw_r_s)}"
