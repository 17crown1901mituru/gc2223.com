#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""PSP Asynchronous Webhook Receiver & UCP Order Lifecycle (`dev.ucp.shopping.order`) Worker.
Handles:
1. Incoming PSP webhooks (Stripe / Adyen / Square) with HMAC signature verification.
2. 3DS Challenge (`dev.ucp.payment.actions.three_ds_challenge`) state transitions.
3. Order shipment / fulfillment event emission (`fulfillment_event.json`) and refund adjustments (`adjustment.json`).
"""

import hashlib
import hmac
from datetime import datetime, timezone
from typing import Any, Dict, List


def verify_psp_webhook_signature(raw_body: bytes, signature_header: str, webhook_secret: str) -> bool:
    """Verifies HMAC-SHA256 webhook signature from PSP (e.g. Stripe/Adyen/Square)."""
    computed = hmac.new(webhook_secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(computed, signature_header.strip())


def build_ucp_order_fulfillment_update(
    order_id: str,
    checkout_id: str,
    carrier: str,
    tracking_number: str,
    line_item_ids: List[str],
) -> Dict[str, Any]:
    """Constructs a UCP `2026-08-25` compliant Order Lifecycle payload (`schemas/shopping/order.json`)
    when a shipment is dispatched.
    """
    now_iso = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    return {
        "ucp": {
            "version": "2026-08-25",
            "status": "success",
            "capabilities": {
                "dev.ucp.shopping.order": [{"version": "2026-08-25"}],
            },
        },
        "id": order_id,
        "checkout_id": checkout_id,
        "status": "fulfilled",
        "updated_at": now_iso,
        "fulfillment": {
            "events": [
                {
                    "id": f"fev_{order_id[-6:]}",
                    "type": "shipped",
                    "occurred_at": now_iso,
                    "carrier": carrier,
                    "tracking_number": tracking_number,
                    "line_item_ids": line_item_ids,
                }
            ]
        },
    }


def build_ucp_order_refund_adjustment(
    order_id: str,
    reason: str,
    refund_amount_minor: int,
    currency: str = "USD",
) -> Dict[str, Any]:
    """Constructs a UCP Order Adjustment (`schemas/shopping/types/adjustment.json`) for partial/full refunds."""
    now_iso = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    return {
        "id": f"adj_{order_id[-6:]}",
        "type": "refund",
        "reason": reason,
        "created_at": now_iso,
        "amount": {
            "value": -abs(refund_amount_minor),
            "currency": currency,
        },
    }
