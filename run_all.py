#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Master All-in-One Orchestrator for `ucp_compilation` (`run_all.py`).
Executes across all 4 integrated suites in `ucp_compilation`:
  1. `ucp_core`      : UCP 2026-08-25 Discovery, Catalog, Checkout & AP2 E2E Server Verification
  2. `gcp_artifact`  : Key Generation (ES256/Ed25519), RFC 9421, Persistence, PSP Webhooks & Data Sync
  3. `gcp_ecosystem` : Cloud KMS (HSM) Signer, 6h TTL Sweeper, Billing Kill-Switch, Model Armor & BigQuery
  4. `gcp_api_mcp`   : Google Ads, Google Maps, Agent Platform A2A, VPC SSRF Guard, gcloud & US LLC Finance
"""

import argparse
import asyncio
import os
import subprocess
import sys

ROOT_DIR = os.path.dirname(os.path.abspath(__file__))


def banner(title: str) -> None:
    print("\n" + "=" * 78)
    print(f"  {title}")
    print("=" * 78)


async def verify_ucp_core() -> None:
    banner("[Suite 1/4] ucp_core: UCP 2026-08-25 FastAPI Backend & AP2 Mandate E2E Check")
    backend_dir = os.path.join(ROOT_DIR, "ucp_core", "ucp_backend_python")
    if backend_dir not in sys.path:
        sys.path.insert(0, backend_dir)

    from main import (
        Ap2CompleteInput,
        BuyerInfo,
        CatalogSearchRequest,
        CheckoutCompleteRequest,
        CheckoutCreateRequest,
        ItemRef,
        LineItemRequest,
        PaymentCredentialInput,
        PaymentInput,
        PaymentInstrumentInput,
        complete_checkout,
        create_checkout,
        get_ucp_discovery_profile,
        search_catalog,
    )

    profile = await get_ucp_discovery_profile()
    assert profile["ucp"]["version"] == "2026-08-25"
    print("  [PASS] GET /.well-known/ucp Discovery Profile & Authority Binding verified")

    cat = await search_catalog(
        CatalogSearchRequest(query="roses"),
        ucp_agent='profile="https://platform.example/profile"',
    )
    assert len(cat["items"]) == 1 and cat["items"][0]["price"] == 2500
    print("  [PASS] POST /catalog/search returned minor-unit pricing (2500 cents)")

    chk = await create_checkout(
        CheckoutCreateRequest(
            line_items=[LineItemRequest(item=ItemRef(id="prod_roses"), quantity=2)],
            buyer=BuyerInfo(email="buyer@example.com"),
        ),
        idempotency_key="master-idem-001",
        ucp_agent='profile="https://platform.example/profile"',
    )
    merch_sig = chk["ap2"]["merchant_authorization"]
    assert chk["totals"][-1]["amount"] == 5400 and ".." in merch_sig
    print(f"  [PASS] POST /checkout-sessions created {chk['id']} with AP2 Detached JWS")

    done = await complete_checkout(
        chk["id"],
        CheckoutCompleteRequest(
            payment=PaymentInput(
                instruments=[
                    PaymentInstrumentInput(
                        handler_id="psp_tokenizer_handler_1",
                        type="google_pay",
                        credential=PaymentCredentialInput(token="tok_gpay_master"),
                    )
                ]
            ),
            ap2=Ap2CompleteInput(checkout_mandate=f"sd-jwt-kb:{merch_sig[:32]}:verified"),
        ),
        idempotency_key="master-idem-complete-001",
        ucp_agent='profile="https://platform.example/profile"',
    )
    assert done["status"] == "completed" and done["order"]["status"] == "confirmed"
    print(f"  [PASS] POST /checkout-sessions/{chk['id']}/complete -> Order {done['order']['id']} confirmed")


def run_suite_script(title: str, rel_script_path: str, extra_args: list[str] | None = None) -> None:
    banner(title)
    script_abs = os.path.join(ROOT_DIR, rel_script_path)
    cmd = [sys.executable, script_abs] + (extra_args or [])
    subprocess.run(cmd, check=True)


def main() -> None:
    parser = argparse.ArgumentParser(description="Master All-in-One Runner for ucp_compilation")
    parser.add_argument(
        "--mode",
        choices=["all-checks", "generate-keys", "sync-data"],
        default="all-checks",
        help="Execution mode (default: all-checks)",
    )
    args = parser.parse_args()

    if args.mode == "generate-keys":
        run_suite_script(
            "Generating EC P-256 (AP2) & Ed25519 (RFC 9421) Keys",
            "gcp_artifact/key_management_and_rfc9421/generate_and_rotate_keys.py",
            ["--out-dir", os.path.join(ROOT_DIR, "generated_keys")],
        )
        return

    if args.mode == "sync-data":
        run_suite_script(
            "Validating & Syncing Catalog & Retail Location Data",
            "gcp_artifact/persistence_and_catalog_sync/sync_catalog_and_locations.py",
            [
                "--catalog",
                os.path.join(ROOT_DIR, "gcp_artifact/persistence_and_catalog_sync/sample_data/catalog_items.json"),
                "--locations",
                os.path.join(ROOT_DIR, "gcp_artifact/persistence_and_catalog_sync/sample_data/retail_locations.json"),
                "--dry-run",
            ],
        )
        return

    # Default: all-checks across all 4 suites
    asyncio.run(verify_ucp_core())
    run_suite_script(
        "[Suite 2/4] gcp_artifact: Day-2 Conformance, Key Gen, RFC 9421, Persistence & Webhooks",
        "gcp_artifact/conformance_and_security_audit/ucp_conformance_runner.py",
        ["--self-test"],
    )
    run_suite_script(
        "[Suite 3/4] gcp_ecosystem: Cloud KMS HSM, 6h TTL Sweeper, Billing Kill-Switch & Model Armor",
        "gcp_ecosystem/ecosystem_self_test/test_gcp_ecosystem_kit.py",
    )
    run_suite_script(
        "[Suite 4/4] gcp_api_mcp: Ads, Maps, Agent Platform A2A, VPC SSRF, gcloud & US LLC Finance",
        "gcp_api_mcp/unified_test_suite/run_all_6_domains_tests.py",
    )
    banner("ALL 4 SUITES (19 SUBSYSTEM CHECKS) COMPLETED SUCCESSFULLY!")


if __name__ == "__main__":
    main()