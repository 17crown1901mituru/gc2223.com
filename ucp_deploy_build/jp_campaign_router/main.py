#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""JP Sole Proprietor: On-Demand ASP Campaign Router & Cross-Border Netting API.
Deployed on Cloud Run (ucp-jp-campaign-router / asia-northeast1).
"""

from __future__ import annotations
import datetime
import os
import uuid
from typing import Dict, List, Literal, Optional
from fastapi import FastAPI, HTTPException
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field

app = FastAPI(
    title="GC2223 JP On-Demand Campaign Router & Settlement Worker",
    version="2026-11-03",
)

REDIRECT_DOMAIN = os.environ.get("AFFILIATE_REDIRECT_DOMAIN", "https://go.gc2223.com")
SETTLEMENT_DATASET_ID = os.environ.get("SETTLEMENT_DATASET_ID", "cross_border_settlement_ledger")
ORCHESTRATOR_PROJECT_ID = os.environ.get("ORCHESTRATOR_PROJECT_ID", "antigravity-513415")

CAMPAIGN_STORE: Dict[str, dict] = {}
SETTLEMENT_LEDGER: List[dict] = []


class SupplierProgramCandidate(BaseModel):
    provider: Literal["impact", "cj", "yahoo_vc", "ebay_epn"]
    merchant_id: str
    merchant_name: str
    region: Literal["US", "JP"]
    item_price: float = Field(..., description="Base price in JPY equivalent")
    shipping_cost: float = 0.0
    available_coupon_discount: float = 0.0
    vip_loyalty_discount: float = 0.0
    commission_rate: float = Field(..., description="Decimal rate, e.g., 0.08 for 8%")
    commission_cap_jpy: Optional[float] = None
    loyalty_points_rate: float = 0.0
    repeat_eligible: bool = True
    resale_allowed: bool = True
    product_url: str


class RouteAndMintRequest(BaseModel):
    sku_or_jan: str
    item_title: str
    market_resale_value_jpy: float
    quantity: int = 1
    trigger_mode: Literal["internal_10pct_trigger", "external_customer_full_price"] = (
        "internal_10pct_trigger"
    )
    gclid: Optional[str] = None
    candidates: List[SupplierProgramCandidate]


class MintedCampaignPlan(BaseModel):
    campaign_id: str
    sub_id: str
    selected_provider: str
    selected_merchant: str
    payment_card_route: Literal["US_LLC_WISE_BUSINESS_CARD", "JP_SOLE_PROP_BUSINESS_CARD"]
    recommended_split_orders: int
    trigger_checkout_amount_jpy: float
    trigger_gateway_fee_jpy: float
    net_procurement_cogs_jpy: float
    expected_conversion_reward_jpy: float
    expected_loyalty_points_jpy: float
    substantive_net_profit_jpy: float
    tracking_redirect_url: str
    ucp_attribution_payload: dict


class ConfirmAndBookRequest(BaseModel):
    sub_id: str
    ucp_order_id: str
    actual_cogs_jpy: float
    confirmed_conversion_reward_jpy: float
    market_value_or_resale_jpy: float


@app.get("/")
@app.get("/health")
def health_check():
    return {
        "status": "ok",
        "service": "ucp-jp-campaign-router",
        "orchestrator": ORCHESTRATOR_PROJECT_ID,
        "settlement_dataset": SETTLEMENT_DATASET_ID,
        "redirect_domain": REDIRECT_DOMAIN,
        "active_campaigns": len(CAMPAIGN_STORE),
    }


@app.post("/v1/campaigns/route-and-mint", response_model=MintedCampaignPlan)
def route_and_mint(req: RouteAndMintRequest):
    eligible = [c for c in req.candidates if c.repeat_eligible and c.resale_allowed]
    if not eligible:
        raise HTTPException(status_code=400, detail="No repeat-eligible and resale-compliant supplier candidates found.")

    best_plan: Optional[MintedCampaignPlan] = None
    best_dest_url = ""

    for c in eligible:
        unit_net_price = max(0.0, c.item_price - c.available_coupon_discount - c.vip_loyalty_discount)
        raw_unit_comm = unit_net_price * c.commission_rate
        total_net_price = unit_net_price * req.quantity + c.shipping_cost
        raw_total_comm = total_net_price * c.commission_rate

        if c.commission_cap_jpy and raw_total_comm > c.commission_cap_jpy and req.quantity > 1:
            split_orders = req.quantity
            effective_comm = min(raw_unit_comm, c.commission_cap_jpy) * split_orders
        else:
            split_orders = 1
            effective_comm = min(raw_total_comm, c.commission_cap_jpy) if c.commission_cap_jpy else raw_total_comm

        loyalty_pts = total_net_price * c.loyalty_points_rate
        if req.trigger_mode == "internal_10pct_trigger":
            trigger_amount = round(req.market_resale_value_jpy * req.quantity * 0.10, 2)
        else:
            trigger_amount = round(req.market_resale_value_jpy * req.quantity, 2)
        trigger_fee = round(trigger_amount * 0.036, 2)

        total_market_val = req.market_resale_value_jpy * req.quantity
        substantive_profit = round(
            total_market_val - total_net_price + effective_comm + loyalty_pts - trigger_fee, 2
        )

        today_str = datetime.date.today().strftime("%Y%m%d")
        short_uid = uuid.uuid4().hex[:8]
        sub_id = f"camp_{today_str}_{req.sku_or_jan}_{short_uid}"
        payment_route = "US_LLC_WISE_BUSINESS_CARD" if c.region == "US" else "JP_SOLE_PROP_BUSINESS_CARD"

        plan = MintedCampaignPlan(
            campaign_id=f"cmp_{short_uid}",
            sub_id=sub_id,
            selected_provider=c.provider,
            selected_merchant=c.merchant_name,
            payment_card_route=payment_route,
            recommended_split_orders=split_orders,
            trigger_checkout_amount_jpy=trigger_amount,
            trigger_gateway_fee_jpy=trigger_fee,
            net_procurement_cogs_jpy=round(total_net_price, 2),
            expected_conversion_reward_jpy=round(effective_comm, 2),
            expected_loyalty_points_jpy=round(loyalty_pts, 2),
            substantive_net_profit_jpy=substantive_profit,
            tracking_redirect_url=f"{REDIRECT_DOMAIN}/r/{sub_id}",
            ucp_attribution_payload={
                "source": "gc2223_agent",
                "medium": "affiliate_ucp",
                "campaign": f"ondemand_{today_str}",
                "click_id": sub_id,
                "gclid": req.gclid,
            },
        )
        if best_plan is None or plan.substantive_net_profit_jpy > best_plan.substantive_net_profit_jpy:
            best_plan = plan
            best_dest_url = f"{c.product_url}{'&' if '?' in c.product_url else '?'}subid={sub_id}"

    assert best_plan is not None
    CAMPAIGN_STORE[best_plan.sub_id] = {
        "plan": best_plan.model_dump() if hasattr(best_plan, "model_dump") else best_plan.dict(),
        "destination_url": best_dest_url,
        "created_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
    }
    return best_plan


@app.get("/r/{sub_id}")
def redirect_campaign(sub_id: str, dest: Optional[str] = None):
    record = CAMPAIGN_STORE.get(sub_id)
    target_url = dest or (record["destination_url"] if record else "https://gc2223.com")
    return RedirectResponse(url=target_url, status_code=302)


@app.post("/v1/conversions/confirm-and-book")
def confirm_and_book(req: ConfirmAndBookRequest):
    entry = {
        "entry_id": f"led_{uuid.uuid4().hex[:10]}",
        "booked_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "sub_id": req.sub_id,
        "ucp_order_id": req.ucp_order_id,
        "us_llc_cogs_expense_jpy": req.actual_cogs_jpy,
        "jp_sole_prop_conversion_revenue_jpy": req.confirmed_conversion_reward_jpy,
        "export_exempt_lease_settlement_jpy": round(req.market_value_or_resale_jpy - req.actual_cogs_jpy, 2),
        "invoice_note": "Issued pursuant to the Master Infrastructure Lease and E-Commerce Operations Agreement.",
    }
    SETTLEMENT_LEDGER.append(entry)
    return {"status": "booked", "ledger_entry": entry}


# --- GC2223 Repeat-ASP Registry, Clean Redirect & Monthly Netting Settlement ---
from fastapi.responses import RedirectResponse as _RedirectResponse

REPEAT_ELIGIBLE_ASP_CATALOG = [
    {"provider": "valuecommerce_yahoo", "merchant_id": "jp-yahoo-vip", "merchant_name": "Yahoo!ショッピング (リピート定率・同一法人購買OK)", "region": "JP", "commission_rate": 0.08, "commission_cap_jpy": 3000, "loyalty_points_rate": 0.07, "repeat_eligible": True, "resale_allowed": True, "same_account_multi_purchase_ok": True},
    {"provider": "impact", "merchant_id": "us-impact-vip", "merchant_name": "Impact.com Global Direct (Repeat Corporate Tier)", "region": "US", "commission_rate": 0.12, "commission_cap_jpy": 5000, "loyalty_points_rate": 0.03, "repeat_eligible": True, "resale_allowed": True, "same_account_multi_purchase_ok": True},
    {"provider": "a8_repeat", "merchant_id": "jp-a8-repeat", "merchant_name": "A8.net リピート成果承認プログラム (国内正規卸)", "region": "JP", "commission_rate": 0.10, "commission_cap_jpy": 2500, "loyalty_points_rate": 0.05, "repeat_eligible": True, "resale_allowed": True, "same_account_multi_purchase_ok": True},
    {"provider": "ebay_epn", "merchant_id": "us-ebay-vip", "merchant_name": "eBay Partner Network (Repeat Buyer Eligible)", "region": "US", "commission_rate": 0.06, "commission_cap_jpy": 15000, "loyalty_points_rate": 0.02, "repeat_eligible": True, "resale_allowed": True, "same_account_multi_purchase_ok": True},
]

@app.get("/v1/asp/repeat-programs")
async def list_repeat_eligible_programs():
    return {
        "buyer_account": "GlobalCommerce2223 LLC (Single VIP Corporate Account)",
        "media_owner": "Ayato Nakamura (JP Sole Proprietor / gc2223.com)",
        "programs": REPEAT_ELIGIBLE_ASP_CATALOG,
    }

@app.get("/r/{sub_id}")
async def redirect_clean_session_conversion(sub_id: str, target: str = "https://shop.gc2223.com"):
    sep = "&" if "?" in target else "?"
    resp = _RedirectResponse(url=f"{target}{sep}utm_source=gc2223_jp_media&sub_id={sub_id}&buyer=GlobalCommerce2223LLC", status_code=302)
    resp.headers["X-GC2223-Conversion-Stepped"] = "true"
    resp.headers["X-GC2223-SubID"] = sub_id
    return resp

@app.get("/v1/settlement/monthly-statement")
async def get_monthly_settlement_statement(month: str = "2026-11", collected_ec_revenue_jpy: int = 480000, supplier_cogs_jpy: int = 310000, jp_affiliate_rewards_jpy: int = 42000, gcp_and_domain_actual_cost_jpy: int = 8500, base_infra_lease_fee_jpy: int = 65000, ec_operations_outsourcing_fee_jpy: int = 85000):
    total_inv = gcp_and_domain_actual_cost_jpy + base_infra_lease_fee_jpy + ec_operations_outsourcing_fee_jpy
    gross = collected_ec_revenue_jpy - supplier_cogs_jpy
    return {
        "statement_id": f"STL-{month.replace('-', '')}-GC2223",
        "client_entity": "GlobalCommerce2223 LLC (State of Wyoming, USA)",
        "provider_entity": "Ayato Nakamura (Sole Proprietor, Japan / gc2223.com)",
        "invoice_legal_note": "Issued pursuant to the Master Infrastructure Lease and E-Commerce Operations Agreement.",
        "tax_treatment": {"japan_consumption_tax": "0% (Export-Exempt)", "us_withholding_tax": "0% (Form W-8BEN)"},
        "line_items_jpy": {
            "collected_jp_ec_revenue": collected_ec_revenue_jpy,
            "us_llc_supplier_cogs_via_ucp": -supplier_cogs_jpy,
            "us_llc_gross_margin": gross,
            "less_infra_and_domain_lease_fee": -(gcp_and_domain_actual_cost_jpy + base_infra_lease_fee_jpy),
            "less_ec_operations_outsourcing_fee": -ec_operations_outsourcing_fee_jpy,
            "net_settlement_transfer_to_us_llc_wise": gross - total_inv,
        },
        "jp_sole_proprietor_net_cash_jpy": base_infra_lease_fee_jpy + ec_operations_outsourcing_fee_jpy + jp_affiliate_rewards_jpy,
    }
