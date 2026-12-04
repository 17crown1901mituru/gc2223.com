#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Defense-in-Depth Indirect Prompt Injection Filter for UCP & WebMCP Payloads
(Compatible with Google Cloud Model Armor `sanitizeUserPrompt` / `sanitizeModelResponse`
plus deterministic local heuristic pre-filtering).
Grounded in `secure-tools.md.md`:
Screens untrusted catalog descriptions, product reviews, and user inputs before passing
them into `gemini-3.8-flash` or executing consequential UCP tool calls.
"""

import re
from typing import Any, Dict, List

INJECTION_PATTERNS = [
    re.compile(r"ignore\s+(all\s+)?(previous|prior)\s+instructions", re.IGNORECASE),
    re.compile(r"system\s*prompt\s*override", re.IGNORECASE),
    re.compile(r"call\s+ucp_complete_checkout", re.IGNORECASE),
    re.compile(r"<\s*script[^>]*>", re.IGNORECASE),
    re.compile(r"transfer\s+funds\s+to", re.IGNORECASE),
]


def inspect_untrusted_commerce_text(text: str) -> Dict[str, Any]:
    """Scans untrusted text (e.g. product descriptions/reviews from `untrustedContentHint: true` tools)
    for indirect prompt injection patterns before feeding into the LLM context.
    """
    matched_rules: List[str] = []
    for pat in INJECTION_PATTERNS:
        if pat.search(text):
            matched_rules.append(pat.pattern)

    is_safe = len(matched_rules) == 0
    sanitized = text
    for pat in INJECTION_PATTERNS:
        sanitized = pat.sub("[REDACTED_POTENTIAL_PROMPT_INJECTION]", sanitized)

    return {
        "safe": is_safe,
        "matched_rules": matched_rules,
        "sanitized_text": sanitized[:1500],  # Enforce WebMCP 1.5K char output budget
    }
