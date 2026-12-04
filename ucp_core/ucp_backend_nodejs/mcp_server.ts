// mcp_server.ts - UCP MCP Transport Binding Server (@modelcontextprotocol/sdk v1.x)
// Follows anthropics/skills@mcp-builder & build-mcp-server-sdk-v1 guidelines
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from 'zod';

const UCP_BACKEND_URL = process.env.UCP_BACKEND_URL || 'https://shop.gc2223.com';
const UCP_AGENT_HEADER = 'profile="https://shop.gc2223.com/.well-known/ucp"';

const server = new McpServer({
  name: 'ucp-shopping-mcp-server',
  version: '2026.08.25'
});

// 1. Catalog Search Tool (Read-Only, Untrusted Content Hint)
server.registerTool(
  'ucp_catalog_search',
  {
    description: 'Search business product catalog via UCP dev.ucp.shopping.catalog.search capability. Amounts are in minor units.',
    inputSchema: z.object({
          query: z.string().max(100).describe('Search keyword for products'),
          limit: z.number().int().min(1).max(20).default(5).describe('Max items to return')
        }),
    annotations: {
      readOnlyHint: true,
      openWorldHint: true
    }
  },
  async ({ query, limit }) => {
    const resp = await fetch(`${UCP_BACKEND_URL}/catalog/search`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'UCP-Agent': UCP_AGENT_HEADER
      },
      body: JSON.stringify({ query, limit })
    });
    const data = await resp.json();
    const text = JSON.stringify(data).slice(0, 1500); // Enforce <=1.5K char budget
    return { content: [{ type: 'text', text }] };
  }
);

// 2. Create Checkout Session Tool
server.registerTool(
  'ucp_create_checkout',
  {
    description: 'Create a UCP checkout session (dev.ucp.shopping.checkout) and obtain AP2 merchant_authorization signature.',
    inputSchema: z.object({
          item_id: z.string().describe('Product ID from catalog search'),
          quantity: z.number().int().min(1).max(99).describe('Quantity to purchase'),
          buyer_email: z.string().email().optional().describe('Optional buyer email')
        }),
    annotations: {
      readOnlyHint: false,
      destructiveHint: false
    }
  },
  async ({ item_id, quantity, buyer_email }) => {
    const resp = await fetch(`${UCP_BACKEND_URL}/checkout-sessions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': `mcp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        'UCP-Agent': UCP_AGENT_HEADER
      },
      body: JSON.stringify({
        line_items: [{ item: { id: item_id }, quantity }],
        ...(buyer_email ? { buyer: { email: buyer_email } } : {})
      })
    });
    const data = await resp.json();
    return { content: [{ type: 'text', text: JSON.stringify(data).slice(0, 1500) }] };
  }
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch(console.error);
