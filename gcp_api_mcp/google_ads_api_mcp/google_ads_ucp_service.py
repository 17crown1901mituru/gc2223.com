#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Google Ads API × UCP Attribution (`schemas/shopping/types/attribution.json`) REST & MCP Service.
Key Capabilities:
1. Converts UCP minor units (e.g. cents: 5400 = $54.00) into Google Ads `micros` (54,000,000 micros).
2. Builds Google Ads `UploadClickConversions` payloads from UCP `attribution` (`gclid`, `wbraid`, `gbraid`)
   and hashed buyer email (Enhanced Conversions for Web/Agents).
3. Evaluates campaign ROAS and recommends automated UCP Discount (`schemas/shopping/discount.json`) rules.
"""

import hashlib
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional


def minor_units_to_ads_micros(amount_minor: int, currency_exponent: int = 2) -> int:
    """Converts UCP minor units (e.g., cents where 10^2 = 1 USD) to Google Ads micros (10^6 = 1 USD)."""
    multiplier = 10 ** (6 - currency_exponent)
    return int(amount_minor * multiplier)


def normalize_and_hash_email_sha256(email: str) -> str:
    """Normalizes buyer email per Google Ads Enhanced Conversions rules (lowercase, trim, Gmail dot-strip)
    and returns hex SHA-256 hash.
    """
    cleaned = email.strip().lower()
    if "@" in cleaned:
        local, domain = cleaned.split("@", 1)
        if domain in ("gmail.com", "googlemail.com"):
            local = local.replace(".", "")
        cleaned = f"{local}@{domain}"
    return hashlib.sha256(cleaned.encode("utf-8")).hexdigest()


def build_google_ads_click_conversion(
    customer_id: str,
    conversion_action_id: str,
    ucp_checkout: Dict[str, Any],
) -> Dict[str, Any]:
    """Constructs a Google Ads API `ClickConversion` payload from a completed UCP Checkout object."""
    attribution = ucp_checkout.get("attribution", {})
    order_id = ucp_checkout.get("order", {}).get("id") or ucp_checkout.get("id", "chk_unknown")
    currency = ucp_checkout.get("currency", "USD")

    total_minor = 0
    for t in ucp_checkout.get("totals", []):
        if t.get("type") == "total":
            total_minor = int(t.get("amount", 0))
            break

    conversion_value = round(total_minor / 100.0, 2)
    value_micros = minor_units_to_ads_micros(total_minor)

    user_identifiers: List[Dict[str, str]] = []
    buyer_email = ucp_checkout.get("buyer", {}).get("email")
    if buyer_email:
        user_identifiers.append({"hashed_email": normalize_and_hash_email_sha256(buyer_email)})

    conversion_time = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S+00:00")

    payload: Dict[str, Any] = {
        "customer_id": customer_id.replace("-", ""),
        "conversion_action": f"customers/{customer_id.replace('-', '')}/conversionActions/{conversion_action_id}",
        "order_id": order_id,
        "conversion_date_time": conversion_time,
        "conversion_value": conversion_value,
        "value_micros": value_micros,
        "currency_code": currency,
        "user_identifiers": user_identifiers,
    }
    if attribution.get("gclid"):
        payload["gclid"] = attribution["gclid"]
    if attribution.get("wbraid"):
        payload["wbraid"] = attribution["wbraid"]
    if attribution.get("gbraid"):
        payload["gbraid"] = attribution["gbraid"]

    return payload


def mcp_tool_ads_evaluate_roas_and_discount(
    campaign_id: str,
    ad_spend_minor: int,
    ucp_revenue_minor: int,
    target_roas: float = 3.0,
) -> Dict[str, Any]:
    """MCP Tool: Calculates ROAS from Google Ads spend and UCP revenue (in minor units)
    and outputs a UCP-compatible Discount Extension recommendation.
    """
    roas = round(ucp_revenue_minor / ad_spend_minor, 2) if ad_spend_minor > 0 else 0.0
    status = "outperforming" if roas >= target_roas else "underperforming"
    recommended_discount_bps = 1000 if roas >= target_roas else 500  # 10% or 5% promotional code

    return {
        "campaign_id": campaign_id,
        "ad_spend_minor": ad_spend_minor,
        "ucp_revenue_minor": ucp_revenue_minor,
        "calculated_roas": roas,
        "target_roas": target_roas,
        "status": status,
        "ucp_discount_extension_config": {
            "code": f"AGENT{int(recommended_discount_bps / 100)}",
            "percent_off": recommended_discount_bps / 100.0,
            "automatic": roas >= (target_roas * 1.2),
        },
    }
