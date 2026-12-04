#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Programmatic Billing Budget Circuit Breaker for `antigravity-513415` (Personal Sandbox).
Grounded in `Geminiが作ったGeminiよるGeminiの為のGemini.txt`:
Protects the personal sandbox project against infinite agent loops or unexpected billing spikes.
When a Cloud Billing Budget Pub/Sub message shows `costAmount >= budgetAmount`,
this handler automatically caps `max_instance_count` or disables external ingress on the sandbox service.
"""

import base64
import json
from typing import Any, Dict


def evaluate_billing_budget_event(pubsub_envelope: Dict[str, Any]) -> Dict[str, Any]:
    """Parses a GCP Billing Budget Pub/Sub message and determines circuit-breaker action."""
    msg = pubsub_envelope.get("message", {})
    data_b64 = msg.get("data", "")
    raw_json = base64.b64decode(data_b64).decode("utf-8") if data_b64 else "{}"
    payload = json.loads(raw_json)

    cost_amount = float(payload.get("costAmount", 0.0))
    budget_amount = float(payload.get("budgetAmount", 0.0))
    ratio = (cost_amount / budget_amount) if budget_amount > 0 else 0.0

    if ratio >= 1.0:
        return {
            "action": "THROTTLE_SANDBOX_TO_ZERO",
            "reason": f"Cost (${cost_amount:.2f}) reached 100% of budget (${budget_amount:.2f})",
            "ratio": round(ratio, 4),
        }
    if ratio >= 0.8:
        return {
            "action": "CAP_MAX_INSTANCES_TO_1",
            "reason": f"Cost (${cost_amount:.2f}) exceeded 80% of budget (${budget_amount:.2f})",
            "ratio": round(ratio, 4),
        }
    return {
        "action": "NO_OP",
        "reason": f"Cost (${cost_amount:.2f}) is within budget (${budget_amount:.2f})",
        "ratio": round(ratio, 4),
    }
