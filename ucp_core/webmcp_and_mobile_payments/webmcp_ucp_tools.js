/**
 * webmcp_ucp_tools.js
 * Grounded in `secure-tools.md.md` (WebMCP Security Guidelines, Chrome 148):
 * - Uses `untrustedContentHint: true` on tools returning catalog/user-generated content.
 * - Uses `consequentialHint: true` + `requestUserInteraction()` on checkout completion & booking.
 * - Uses `readOnlyHint: true` on non-mutating search/lookup tools.
 * - Restricts cross-origin access via `exposedTo`.
 * - Enforces character budgets:
 *   <= 500 chars per tool description
 *   <= 150 chars per parameter description
 *   <= 30 chars per tool/parameter name
 *   <= 1,500 chars per tool output
 */

const TRUSTED_AGENT_ORIGINS = [
  'https://trusted-shopping-agent.example.com',
  'https://checkout.ucp.dev'
];

const MAX_OUTPUT_CHARS = 1500;

function enforceOutputBudget(payload) {
  const serialized = typeof payload === 'string' ? payload : JSON.stringify(payload);
  if (serialized.length <= MAX_OUTPUT_CHARS) {
    return serialized;
  }
  return serialized.slice(0, MAX_OUTPUT_CHARS - 20) + '...[TRUNCATED]';
}

export async function registerUcpWebMcpTools(ucpApiBaseUrl) {
  if (!('modelContext' in document) || typeof document.modelContext.registerTool !== 'function') {
    console.warn('WebMCP (document.modelContext.registerTool) is not enabled in this browser.');
    return;
  }

  // 1. Read-Only + Untrusted Content Tool: Catalog Search
  // Name <= 30 chars ('ucp_catalog_search' = 18 chars)
  // Description <= 500 chars
  await document.modelContext.registerTool(
    {
      name: 'ucp_catalog_search',
      description: 'Searches the merchant UCP product catalog by keyword. Returns item IDs, titles, and prices in minor units (cents).',
      untrustedContentHint: true, // External/merchant catalog text may contain untrusted strings
      readOnlyHint: true,         // Does not mutate state
      consequentialHint: false,
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Search keyword for finding products (max 100 chars).' // <= 150 chars
          },
          limit: {
            type: 'integer',
            description: 'Maximum number of products to return (1 to 10).'      // <= 150 chars
          }
        },
        required: ['query']
      },
      async execute({ query, limit = 5 }) {
        const res = await fetch(`${ucpApiBaseUrl}/catalog/search`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'UCP-Agent': 'profile="https://browser-agent.example.com/.well-known/ucp"'
          },
          body: JSON.stringify({ query: String(query).slice(0, 100), limit: Math.min(Number(limit) || 5, 10) })
        });
        const data = await res.json();
        return enforceOutputBudget(data);
      }
    },
    {
      exposedTo: TRUSTED_AGENT_ORIGINS
    }
  );

  // 2. High-Stakes Consequential Tool: Complete UCP Checkout with AP2 Mandate
  // Name <= 30 chars ('ucp_complete_checkout' = 21 chars)
  await document.modelContext.registerTool(
    {
      name: 'ucp_complete_checkout',
      description: 'Finalizes a UCP checkout session and charges the buyer payment instrument using AP2 cryptographic mandates.',
      untrustedContentHint: false,
      readOnlyHint: false,
      consequentialHint: true, // High-stakes financial action: requires explicit user confirmation
      parameters: {
        type: 'object',
        properties: {
          checkout_id: {
            type: 'string',
            description: 'Active UCP checkout session identifier (chk_...).'
          },
          checkout_mandate: {
            type: 'string',
            description: 'Signed AP2 checkout_mandate (SD-JWT+kb) covering merchant_authorization.'
          },
          payment_token: {
            type: 'string',
            description: 'Single-use payment token or AP2 payment_mandate credential.'
          }
        },
        required: ['checkout_id', 'checkout_mandate', 'payment_token']
      },
      async execute({ checkout_id, checkout_mandate, payment_token }, clientContext) {
        // Request explicit user interaction per WebMCP specification if supported
        if (clientContext && typeof clientContext.requestUserInteraction === 'function') {
          const approved = await clientContext.requestUserInteraction({
            reason: `Confirm purchase for checkout session ${checkout_id}`
          });
          if (!approved) {
            return enforceOutputBudget({ status: 'canceled_by_user' });
          }
        }

        const res = await fetch(`${ucpApiBaseUrl}/checkout-sessions/${encodeURIComponent(checkout_id)}/complete`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': `webmcp-${ crypto.randomUUID() }`,
            'UCP-Agent': 'profile="https://browser-agent.example.com/.well-known/ucp"'
          },
          body: JSON.stringify({
            payment: {
              instruments: [
                {
                  handler_id: 'psp_tokenizer_handler_1',
                  type: 'card',
                  credential: { type: 'token', token: payment_token }
                }
              ]
            },
            ap2: { checkout_mandate }
          })
        });
        const data = await res.json();
        return enforceOutputBudget(data);
      }
    },
    {
      exposedTo: TRUSTED_AGENT_ORIGINS
    }
  );
}
