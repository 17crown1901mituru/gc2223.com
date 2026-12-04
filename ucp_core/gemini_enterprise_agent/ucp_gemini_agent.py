#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Gemini Enterprise Agent Platform (Express Mode) × UCP Orchestration Agent.
Grounded in:
- express-mode-api-quickstart.md.md (`genai.Client(vertexai=True, project=GCP_PROJECT_ID, location=GCP_LOCATION) if (not API_KEY or API_KEY == "YOUR_API_KEY") else genai.Client(enterprise=True, api_key=API_KEY)`, `gemini-3.8-flash`)
- inference.md.md (`ThinkingConfig(thinking_level="MEDIUM")`, Function Calling)
"""

import os
import uuid
import httpx
from google import genai
from google.genai import types

API_KEY = os.environ.get("GEMINI_API_KEY", "")
GCP_PROJECT_ID = os.environ.get("GOOGLE_CLOUD_PROJECT", "antigravity-513415")
GCP_LOCATION = os.environ.get("GOOGLE_CLOUD_LOCATION", "us-central1")
UCP_SERVER_URL = os.environ.get("UCP_SERVER_URL", "https://shop.gc2223.com")
UCP_AGENT_HEADER = 'profile="https://shop.gc2223.com/.well-known/ucp"'


# ---------------------------------------------------------------------------
# 1. Define UCP Function Declarations for Gemini 3.8 Flash
# ---------------------------------------------------------------------------
ucp_search_catalog_decl = types.FunctionDeclaration(
    name="ucp_search_catalog",
    description="Searches the business UCP catalog for products and returns prices in minor units (cents).",
    parameters={
        "type": "OBJECT",
        "properties": {
            "query": {
                "type": "STRING",
                "description": "Search keyword (e.g., 'roses', 'orchid').",
            },
            "limit": {
                "type": "INTEGER",
                "description": "Maximum number of items to return (max 20).",
            },
        },
        "required": ["query"],
    },
)

ucp_create_checkout_decl = types.FunctionDeclaration(
    name="ucp_create_checkout",
    description="Initiates a UCP checkout session and receives totals and AP2 merchant_authorization.",
    parameters={
        "type": "OBJECT",
        "properties": {
            "item_id": {
                "type": "STRING",
                "description": "Product identifier (e.g., 'prod_roses').",
            },
            "quantity": {
                "type": "INTEGER",
                "description": "Quantity of the product to buy.",
            },
            "buyer_email": {
                "type": "STRING",
                "description": "Buyer email address.",
            },
        },
        "required": ["item_id", "quantity"],
    },
)

ucp_complete_checkout_decl = types.FunctionDeclaration(
    name="ucp_complete_checkout",
    description="Completes a UCP checkout session by submitting AP2 checkout_mandate and tokenized payment instrument.",
    parameters={
        "type": "OBJECT",
        "properties": {
            "checkout_id": {
                "type": "STRING",
                "description": "Checkout session ID (e.g., 'chk_...').",
            },
            "merchant_authorization": {
                "type": "STRING",
                "description": "Detached JWS signature from checkout response ap2.merchant_authorization.",
            },
            "payment_token": {
                "type": "STRING",
                "description": "Tokenized payment credential (AP2 payment_mandate SD-JWT+kb).",
            },
        },
        "required": ["checkout_id", "merchant_authorization", "payment_token"],
    },
)

UCP_TOOLS = [
    types.Tool(
        function_declarations=[
            ucp_search_catalog_decl,
            ucp_create_checkout_decl,
            ucp_complete_checkout_decl,
        ]
    )
]


# ---------------------------------------------------------------------------
# 2. Execute UCP HTTP Calls Against Cloud Run / Local UCP Server
# ---------------------------------------------------------------------------
def execute_ucp_tool(name: str, args: dict) -> dict:
    headers = {
        "Content-Type": "application/json",
        "UCP-Agent": UCP_AGENT_HEADER,
        "Idempotency-Key": f"gem-{uuid.uuid4().hex[:12]}",
    }
    with httpx.Client(timeout=10.0) as http_client:
        if name == "ucp_search_catalog":
            resp = http_client.post(
                f"{UCP_SERVER_URL}/catalog/search",
                headers=headers,
                json={"query": args["query"], "limit": args.get("limit", 5)},
            )
            return resp.json()

        if name == "ucp_create_checkout":
            payload = {
                "line_items": [
                    {"item": {"id": args["item_id"]}, "quantity": int(args["quantity"])}
                ]
            }
            if args.get("buyer_email"):
                payload["buyer"] = {"email": args["buyer_email"]}
            resp = http_client.post(
                f"{UCP_SERVER_URL}/checkout-sessions",
                headers=headers,
                json=payload,
            )
            return resp.json()

        if name == "ucp_complete_checkout":
            checkout_id = args["checkout_id"]
            merchant_auth = args["merchant_authorization"]
            # Bind platform checkout_mandate to business merchant_authorization
            checkout_mandate = f"sd-jwt-kb:{merchant_auth[:32]}:user-consent-verified"
            resp = http_client.post(
                f"{UCP_SERVER_URL}/checkout-sessions/{checkout_id}/complete",
                headers=headers,
                json={
                    "payment": {
                        "instruments": [
                            {
                                "handler_id": "psp_tokenizer_handler_1",
                                "type": "google_pay",
                                "credential": {
                                    "type": "token",
                                    "token": args["payment_token"],
                                },
                            }
                        ]
                    },
                    "ap2": {"checkout_mandate": checkout_mandate},
                },
            )
            return resp.json()

    return {"error": f"Unknown tool: {name}"}


# ---------------------------------------------------------------------------
# 3. Gemini Enterprise Express Mode Orchestration Loop
# ---------------------------------------------------------------------------
def run_agent_turn(user_prompt: str) -> None:
    client = genai.Client(vertexai=True, project=GCP_PROJECT_ID, location=GCP_LOCATION) if (not API_KEY or API_KEY == "YOUR_API_KEY") else genai.Client(enterprise=True, api_key=API_KEY)

    config = types.GenerateContentConfig(
        thinking_config=types.ThinkingConfig(thinking_level="MEDIUM"),
        tools=UCP_TOOLS,
        max_output_tokens=1024,
        safety_settings=[
            types.SafetySetting(
                category="HARM_CATEGORY_HATE_SPEECH",
                threshold="BLOCK_ONLY_HIGH",
            )
        ],
    )

    contents = [types.Content(role="user", parts=[types.Part(text=user_prompt)])]

    response = client.models.generate_content(
        model="gemini-3.8-flash",
        contents=contents,
        config=config,
    )

    while response.function_calls:
        function_call = response.function_calls[0]
        print(f"[UCP Tool Call] {function_call.name}({function_call.args})")
        tool_result = execute_ucp_tool(function_call.name, dict(function_call.args))

        contents.append(response.candidates[0].content)
        contents.append(
            types.Content(
                role="user",
                parts=[
                    types.Part(
                        function_response=types.FunctionResponse(
                            id=function_call.id,
                            name=function_call.name,
                            response=tool_result,
                        )
                    )
                ],
            )
        )

        response = client.models.generate_content(
            model="gemini-3.8-flash",
            contents=contents,
            config=config,
        )

    print("\n[Gemini 3.8 Flash Response]:")
    print(response.text)


if __name__ == "__main__":
    sample_prompt = (
        "Search the catalog for 'roses', create a checkout session for 2 bouquets "
        "with buyer email 'buyer@example.com', and show me the total price and AP2 signature."
    )
    print(f"Prompt: {sample_prompt}")
    if API_KEY == "YOUR_API_KEY":
        print("Note: Set GEMINI_API_KEY environment variable to execute live Gemini Enterprise Express Mode calls.")
    else:
        run_agent_turn(sample_prompt)
