#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""UCP 2026-08-25 Cryptographic Key Generator & Secret Manager Rotator.
Generates:
1. EC P-256 (`ES256`) keypair for AP2 Mandate / `merchant_authorization` JWS signing.
2. Ed25519 (`OKP` / `EdDSA`) keypair for RFC 9421 HTTP Message Signatures & Web Bot Auth.
3. Computes RFC 7638 JWK SHA-256 Thumbprint as `kid` (required by UCP `profile.json` for dual-audience keys).
4. Outputs the exact `keys[]` JSON block for `/.well-known/ucp` and optionally pushes to GCP Secret Manager.
"""

import argparse
import base64
import hashlib
import json
import os
import subprocess
from typing import Any, Dict

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec, ed25519


def b64u(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def compute_jwk_thumbprint(jwk_dict: Dict[str, str], required_fields: list[str]) -> str:
    """Computes RFC 7638 JWK SHA-256 Thumbprint for `kid`."""
    canonical = {k: jwk_dict[k] for k in sorted(required_fields)}
    raw = json.dumps(canonical, separators=(",", ":"), sort_keys=True).encode("utf-8")
    return b64u(hashlib.sha256(raw).digest())


def generate_ec_p256_jwk() -> tuple[str, Dict[str, Any]]:
    """Generates an EC P-256 keypair and returns (PEM private key, Public JWK)."""
    priv_key = ec.generate_private_key(ec.SECP256R1())
    pub_nums = priv_key.public_key().public_numbers()
    x_bytes = pub_nums.x.to_bytes(32, byteorder="big")
    y_bytes = pub_nums.y.to_bytes(32, byteorder="big")

    core = {"crv": "P-256", "kty": "EC", "x": b64u(x_bytes), "y": b64u(y_bytes)}
    kid = compute_jwk_thumbprint(core, ["crv", "kty", "x", "y"])

    pub_jwk = {
        "kid": kid,
        "kty": "EC",
        "crv": "P-256",
        "alg": "ES256",
        "use": "sig",
        "x": core["x"],
        "y": core["y"],
    }
    pem_priv = priv_key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    ).decode("utf-8")
    return pem_priv, pub_jwk


def generate_ed25519_jwk() -> tuple[str, Dict[str, Any]]:
    """Generates an Ed25519 keypair and returns (PEM private key, Public JWK)."""
    priv_key = ed25519.Ed25519PrivateKey.generate()
    pub_bytes = priv_key.public_key().public_bytes(
        encoding=serialization.Encoding.Raw,
        format=serialization.PublicFormat.Raw,
    )
    core = {"crv": "Ed25519", "kty": "OKP", "x": b64u(pub_bytes)}
    kid = compute_jwk_thumbprint(core, ["crv", "kty", "x"])

    pub_jwk = {
        "kid": kid,
        "kty": "OKP",
        "crv": "Ed25519",
        "alg": "EdDSA",
        "use": "sig",
        "x": core["x"],
    }
    pem_priv = priv_key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    ).decode("utf-8")
    return pem_priv, pub_jwk


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate and rotate UCP 2026-08-25 JWK keys.")
    parser.add_argument("--out-dir", default="./generated_keys", help="Output directory for keys")
    parser.add_argument("--gcp-project", default="", help="Optional GCP project ID to upload secret")
    parser.add_argument("--secret-name", default="", help="Optional Secret Manager secret name")
    args = parser.parse_args()

    os.makedirs(args.out_dir, exist_ok=True)
    ec_pem, ec_jwk = generate_ec_p256_jwk()
    ed_pem, ed_jwk = generate_ed25519_jwk()

    with open(os.path.join(args.out_dir, "ap2_ec_p256_private.pem"), "w", encoding="utf-8") as f:
        f.write(ec_pem)
    with open(os.path.join(args.out_dir, "rfc9421_ed25519_private.pem"), "w", encoding="utf-8") as f:
        f.write(ed_pem)

    public_keys_doc = {"keys": [ec_jwk, ed_jwk]}
    pub_path = os.path.join(args.out_dir, "well_known_ucp_keys.json")
    with open(pub_path, "w", encoding="utf-8") as f:
        json.dump(public_keys_doc, f, indent=2)

    print(f"[OK] Generated EC P-256 key (kid={ec_jwk['kid']}) & Ed25519 key (kid={ed_jwk['kid']})")
    print(f"[OK] Public JWK set written to: {pub_path}")

    if args.gcp_project and args.secret_name:
        priv_path = os.path.join(args.out_dir, "ap2_ec_p256_private.pem")
        cmd = [
            "gcloud", "secrets", "versions", "add", args.secret_name,
            f"--project={args.gcp_project}",
            f"--data-file={priv_path}",
        ]
        print(f"[GCP] Rotating Secret Manager version: {' '.join(cmd)}")
        subprocess.run(cmd, check=True)


if __name__ == "__main__":
    main()
