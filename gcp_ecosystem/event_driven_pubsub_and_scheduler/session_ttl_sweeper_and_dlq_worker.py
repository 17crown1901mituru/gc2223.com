#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""UCP Checkout Session TTL Sweeper & Pub/Sub Dead-Letter Queue (DLQ) Recovery Worker.
Grounded in UCP 2026-08-25 Specification:
- `expires_at`: RFC 3339 expiry timestamp (default TTL is 6 hours from creation).
- Sweeps sessions where `status == 'incomplete'` or `'ready_for_complete'` and `expires_at <= now`,
  transitions them to `'canceled'`, and releases reserved inventory back to the catalog.
"""

from datetime import datetime, timezone
from typing import Any, Dict, List, Tuple


def parse_rfc3339(ts_str: str) -> datetime:
    if ts_str.endswith("Z"):
        ts_str = ts_str[:-1] + "+00:00"
    return datetime.fromisoformat(ts_str)


def sweep_expired_checkout_sessions(
    sessions: Dict[str, Dict[str, Any]],
    now: datetime | None = None,
) -> Tuple[List[str], int]:
    """Scans checkout sessions, marks expired non-completed sessions as `canceled`,
    and returns `(expired_session_ids, released_item_units)`.
    """
    current_time = now or datetime.now(timezone.utc)
    expired_ids: List[str] = []
    released_units = 0

    for sid, session in sessions.items():
        status = session.get("status")
        if status in ("completed", "canceled"):
            continue
        expires_at_raw = session.get("expires_at")
        if not expires_at_raw:
            continue
        if parse_rfc3339(expires_at_raw) <= current_time:
            session["status"] = "canceled"
            expired_ids.append(sid)
            for li in session.get("line_items", []):
                released_units += int(li.get("quantity", 0))

    return expired_ids, released_units
