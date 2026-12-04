#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Unified Verification Suite for all 6 Domains:
1. Google Ads API & MCP
2. Google Maps Platform API & MCP
3. Agent Platform & A2A Gateway
4. VPC / SSRF Network Diagnostics MCP
5. gcloud Shell Guarded MCP
6. Financial & US LLC Accounting API & MCP
"""

import json
import os
import sys

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(BASE_DIR, "google_ads_api_mcp"))
sys.path.insert(0, os.path.join(BASE_DIR, "google_maps_platform_api_mcp"))
sys.path.insert(0, os.path.join(BASE_DIR, "agent_platform_a2a_mcp"))
sys.path.insert(0, os.path.join(BASE_DIR, "vpc_psc_network_api_mcp"))
sys.path.insert(0, os.path.join(BASE_DIR, "gcloud_shell_cli_mcp"))
sys.path.insert(0, os.path.join(BASE_DIR, "financial_accounting_us_llc_api_mcp"))

from google_ads_ucp_service import (
    build_google_ads_click_conversion,
    mcp_tool_ads_evaluate_roas_and_discount,
)
from google_maps_ucp_service import (
    mcp_tool_maps_calculate_fulfillment_route_quote,
    mcp_tool_maps_search_nearby_bopis_locations,
    mcp_tool_maps_validate_shipping_address,
)
from agent_platform_gateway import UnifiedAgentPlatformMcpGateway
from vpc_diagnostics_mcp import is_ip_safe_for_ucp_discovery
from gcloud_guarded_mcp import build_safe_gcloud_command
from us_llc_finance_accounting_service import (
    audit_gcp_project_billing_segregation,
    evaluate_us_state_sales_tax_nexus,
    generate_us_gaap_journal_entry,
)


def main() -> None:
    print("[1/6] Testing Google Ads API & MCP (Attribution -> Enhanced Conversion + ROAS Discount)...")
    conv = build_google_ads_click_conversion(
        customer_id="123-456-7890",
        conversion_action_id="987654321",
        ucp_checkout={
            "id": "chk_ads_01",
            "order": {"id": "ord_ads_01"},
            "currency": "USD",
            "totals": [{"type": "total", "amount": 5400}],
            "buyer": {"email": "Jane.Doe@gmail.com"},
            "attribution": {"gclid": "EAIaIQobChMI_test_gclid"},
        },
    )
    assert conv["value_micros"] == 54_000_000 and conv["gclid"] == "EAIaIQobChMI_test_gclid"
    assert len(conv["user_identifiers"][0]["hashed_email"]) == 64
    roas_res = mcp_tool_ads_evaluate_roas_and_discount("camp_01", ad_spend_minor=10_000, ucp_revenue_minor=45_000)
    assert roas_res["calculated_roas"] == 4.5 and roas_res["status"] == "outperforming"
    print("      -> PASS")

    print("[2/6] Testing Google Maps Platform API & MCP (Address Validation, BOPIS Search, Routes Quote)...")
    addr_res = mcp_tool_maps_validate_shipping_address({
        "street_address": "100 market st",
        "locality": "san francisco",
        "region": "ca",
        "postal_code": "94105",
        "country": "US",
    })
    assert addr_res["valid"] is True
    bopis = mcp_tool_maps_search_nearby_bopis_locations(
        37.7890, -122.4010,
        [{"id": "loc_sf", "name": "SF Store", "geo": {"latitude": 37.7936, "longitude": -122.3958}}],
    )
    assert len(bopis["locations"]) == 1 and bopis["locations"][0]["distance"]["value"] < 2.0
    quote = mcp_tool_maps_calculate_fulfillment_route_quote(37.7936, -122.3958, 37.7500, -122.4200)
    assert quote["price"] > 500 and "earliest_delivery_time" in quote["expectation"]
    print("      -> PASS")

    print("[3/6] Testing Agent Platform Unified MCP Gateway & Consequential Action Guard...")
    gw = UnifiedAgentPlatformMcpGateway()
    gw.register_tool("maps_validate_addr", "Validate shipping address", mcp_tool_maps_validate_shipping_address, read_only=True)
    gw.register_tool(
        "gcloud_rollback",
        "Rollback Cloud Run traffic to previous revision",
        lambda **kw: build_safe_gcloud_command("rollback_traffic", **kw),
        read_only=False,
        consequential=True,
    )
    blocked = gw.invoke_tool("gcloud_rollback", {"project_id": "ucp-us-llc-a76f", "revision_name": "ucp-rev-001"}, user_confirmed=False)
    assert blocked["status"] == "requires_escalation"
    allowed = gw.invoke_tool("gcloud_rollback", {"project_id": "ucp-us-llc-a76f", "revision_name": "ucp-rev-001"}, user_confirmed=True)
    assert "--to-revisions=ucp-rev-001=100" in allowed["command"]
    print("      -> PASS")

    print("[4/6] Testing VPC & SSRF Discovery Guard (Blocking GCP Metadata 169.254.169.254 & RFC 1918)...")
    assert is_ip_safe_for_ucp_discovery("169.254.169.254")["safe"] is False
    assert is_ip_safe_for_ucp_discovery("10.20.0.5")["safe"] is False
    assert is_ip_safe_for_ucp_discovery("8.8.8.8")["safe"] is True
    print("      -> PASS")

    print("[5/6] Testing Guarded gcloud Shell MCP Command Builder...")
    ro_cmd = build_safe_gcloud_command("list_revisions", project_id="antigravity-513415")
    assert ro_cmd["readOnlyHint"] is True and ro_cmd["consequentialHint"] is False
    print("      -> PASS")

    print("[6/6] Testing US LLC Financial Accounting (US GAAP Double-Entry, Nexus Tracker, Billing Isolation)...")
    je = generate_us_gaap_journal_entry(order_id="ord_fin_01", subtotal_minor=5000, tax_minor=400, discount_minor=500)
    assert je["balanced"] is True and je["total_debits_minor"] == je["total_credits_minor"]
    nexus = evaluate_us_state_sales_tax_nexus([
        {"state": "CA", "revenue_minor": 12_500_000, "transaction_count": 140},
        {"state": "NY", "revenue_minor": 8_500_000, "transaction_count": 90},
    ])
    assert nexus["states"][0]["nexus_status"] == "NEXUS_TRIGGERED_REGISTER_REQUIRED"
    assert nexus["states"][1]["nexus_status"] == "APPROACHING_THRESHOLD_WARNING"
    seg = audit_gcp_project_billing_segregation([
        {"project_id": "antigravity-513415", "billing_account_id": "011111-AAAAAA-222222"},
        {"project_id": "ucp-us-llc-a76f", "billing_account_id": "099999-BBBBBB-888888"},
    ])
    assert seg["compliant"] is True
    print("      -> PASS")

    print("\n[ALL 6 DOMAIN APIs & MCP SERVICES PASSED VERIFICATION]")


if __name__ == "__main__":
    main()
