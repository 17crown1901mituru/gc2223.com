#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Financial & US LLC Accounting API & MCP Server (`financial_accounting_us_llc_api_mcp`).
Grounded in:
- `Geminiが作ったGeminiよるGeminiの為のGemini.txt`: Strict billing & accounting separation
  between Personal Sandbox (`antigravity-513415`) and US LLC Production (`ucp-us-llc-a76f`).
- UCP 2026-08-25 Schemas: `totals.json`, `adjustment.json`, `signed_amount.json`, `payment_split_payments.json`.

Capabilities:
1. US GAAP Double-Entry Journal Entry Generator (debits & credits in minor units and USD decimal)
   accounting for Gross Merchandise Value, Sales Tax Payable, PSP Processing Fees (e.g. 2.9% + 30c),
   and Net Cash Settlement.
2. US State Economic Nexus Monitor (tracks state-by-state revenue & order count thresholds,
   e.g. $100,000 or 200 transactions for remote seller sales tax compliance).
3. Personal vs US LLC GCP Cost Segregation Auditor (flags any accidental cross-project billing).
"""

from datetime import datetime, timezone
from typing import Any, Dict, List


def generate_us_gaap_journal_entry(
    order_id: str,
    subtotal_minor: int,
    tax_minor: int,
    discount_minor: int = 0,
    psp_fee_rate: float = 0.029,
    psp_fixed_fee_minor: int = 30,
    currency: str = "USD",
) -> Dict[str, Any]:
    """MCP Tool: Generates a balanced US GAAP Double-Entry Journal entry for a completed UCP Order.
    Verifies `Total Debits == Total Credits` in minor units (cents).
    """
    gross_collected_minor = subtotal_minor - discount_minor + tax_minor
    psp_fee_minor = int(round(gross_collected_minor * psp_fee_rate)) + psp_fixed_fee_minor
    net_payout_minor = gross_collected_minor - psp_fee_minor

    debits = [
        {"account_code": "1010", "account_name": "Cash - PSP Clearing (Stripe/Adyen)", "amount_minor": net_payout_minor},
        {"account_code": "6120", "account_name": "Payment Processing Fees Expense", "amount_minor": psp_fee_minor},
    ]
    if discount_minor > 0:
        debits.append({"account_code": "4090", "account_name": "Sales Discounts Contra-Revenue", "amount_minor": discount_minor})

    credits = [
        {"account_code": "4000", "account_name": "Gross Product Revenue (UCP)", "amount_minor": subtotal_minor},
        {"account_code": "2150", "account_name": "Sales Tax Payable (State/Local)", "amount_minor": tax_minor},
    ]

    total_debits = sum(d["amount_minor"] for d in debits)
    total_credits = sum(c["amount_minor"] for c in credits)
    is_balanced = total_debits == total_credits

    return {
        "journal_id": f"je_{order_id}",
        "order_id": order_id,
        "posted_at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "entity": "US_LLC_PROD",
        "currency": currency,
        "balanced": is_balanced,
        "total_debits_minor": total_debits,
        "total_credits_minor": total_credits,
        "net_settlement_usd": round(net_payout_minor / 100.0, 2),
        "psp_fee_usd": round(psp_fee_minor / 100.0, 2),
        "debits": debits,
        "credits": credits,
    }


def evaluate_us_state_sales_tax_nexus(
    state_ledger: List[Dict[str, Any]],
    revenue_threshold_minor: int = 10_000_000,  # $100,000.00 in cents
    tx_count_threshold: int = 200,
) -> Dict[str, Any]:
    """MCP Tool (`readOnlyHint: true`): Evaluates state-by-state UCP sales against US Economic Nexus thresholds."""
    report = []
    for entry in state_ledger:
        state = entry["state"]
        rev_minor = int(entry.get("revenue_minor", 0))
        tx_count = int(entry.get("transaction_count", 0))
        rev_pct = round((rev_minor / revenue_threshold_minor) * 100, 1)
        tx_pct = round((tx_count / tx_count_threshold) * 100, 1)

        if rev_minor >= revenue_threshold_minor or tx_count >= tx_count_threshold:
            nexus_status = "NEXUS_TRIGGERED_REGISTER_REQUIRED"
        elif rev_pct >= 80.0 or tx_pct >= 80.0:
            nexus_status = "APPROACHING_THRESHOLD_WARNING"
        else:
            nexus_status = "BELOW_THRESHOLD"

        report.append({
            "state": state,
            "revenue_usd": round(rev_minor / 100.0, 2),
            "transaction_count": tx_count,
            "revenue_threshold_pct": rev_pct,
            "tx_threshold_pct": tx_pct,
            "nexus_status": nexus_status,
        })

    return {"states": report}


def audit_gcp_project_billing_segregation(
    projects_billing_map: List[Dict[str, str]],
) -> Dict[str, Any]:
    """MCP Tool: Verifies that `antigravity-513415` (Personal Sandbox) and `ucp-us-llc-a76f` (US LLC)
    do NOT share the same GCP Billing Account ID, ensuring clean corporate tax & accounting separation.
    """
    by_project = {p["project_id"]: p["billing_account_id"] for p in projects_billing_map}
    dev_billing = by_project.get("antigravity-513415")
    prod_billing = by_project.get("ucp-us-llc-a76f")

    isolated = bool(dev_billing and prod_billing and dev_billing != prod_billing)
    return {
        "compliant": isolated,
        "ucp_app_dev_billing": dev_billing,
        "ucp_app_prod_billing": prod_billing,
        "message": (
            "Personal Sandbox and US LLC Production billing accounts are strictly segregated."
            if isolated
            else "WARNING: Sandbox and Production share a billing account or one is missing!"
        ),
    }
