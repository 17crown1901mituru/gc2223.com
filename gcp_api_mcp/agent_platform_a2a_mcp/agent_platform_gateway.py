#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Vertex AI Agent Platform (Express Mode) × A2A (`schemas/transports/a2a_message.json`) Unified MCP Router.
Aggregates tools across all 6 domains into a single unified dispatcher for Gemini 3.8 Flash.
"""

from typing import Any, Callable, Dict, List


class UnifiedAgentPlatformMcpGateway:
    """Registers and routes MCP tool calls across UCP, Ads, Maps, VPC, gcloud, and US LLC Finance."""

    def __init__(self) -> None:
        self._tools: Dict[str, Dict[str, Any]] = {}

    def register_tool(
        self,
        name: str,
        description: str,
        handler: Callable[..., Dict[str, Any]],
        read_only: bool = True,
        consequential: bool = False,
    ) -> None:
        if len(name) > 30:
            raise ValueError(f"WebMCP budget violation: tool name '{name}' exceeds 30 chars")
        if len(description) > 500:
            raise ValueError(f"WebMCP budget violation: description for '{name}' exceeds 500 chars")
        self._tools[name] = {
            "name": name,
            "description": description,
            "handler": handler,
            "annotations": {
                "readOnlyHint": read_only,
                "consequentialHint": consequential,
            },
        }

    def list_registered_tools(self) -> List[Dict[str, Any]]:
        return [
            {
                "name": meta["name"],
                "description": meta["description"],
                "annotations": meta["annotations"],
            }
            for meta in self._tools.values()
        ]

    def invoke_tool(self, name: str, kwargs: Dict[str, Any], user_confirmed: bool = False) -> Dict[str, Any]:
        if name not in self._tools:
            return {"error_code": "tool_not_found", "message": f"Unknown MCP tool: {name}"}
        meta = self._tools[name]
        if meta["annotations"]["consequentialHint"] and not user_confirmed:
            return {
                "status": "requires_escalation",
                "message": f"Tool '{name}' has consequentialHint=True and requires explicit user confirmation.",
            }
        return meta["handler"](**kwargs)
