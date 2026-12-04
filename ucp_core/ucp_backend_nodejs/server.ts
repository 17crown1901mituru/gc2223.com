// server.ts - UCP 2026-08-25 Compliant Node.js (Express) Server
import express from 'express';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';

const UCP_VERSION = '2026-08-25';

// Zod Schemas aligned with @ucp-js/sdk & UCP 2026-08-25 specification
const CheckoutCreateRequestSchema = z.object({
  line_items: z.array(
    z.object({
      item: z.object({ id: z.string() }),
      quantity: z.number().int().positive()
    })
  ).min(1)
});

const app = express();
app.use(express.json());

const checkoutSessions: Record<string, any> = {};

// 1. Discovery Endpoint
app.get('/.well-known/ucp', (_req, res) => {
  res.json({
    ucp: {
      version: UCP_VERSION,
      services: {
        'dev.ucp.shopping': [
          {
            version: UCP_VERSION,
            transport: 'rest',
            spec: `https://ucp.dev/${UCP_VERSION}/specification/shopping/checkout/rest`,
            schema: `https://ucp.dev/${UCP_VERSION}/services/shopping/rest.openapi.json`
          }
        ]
      },
      capabilities: {
        'dev.ucp.shopping.checkout': [
          {
            version: UCP_VERSION,
            spec: `https://ucp.dev/${UCP_VERSION}/specification/shopping/checkout`,
            schema: `https://ucp.dev/${UCP_VERSION}/schemas/shopping/checkout.json`
          }
        ]
      }
    }
  });
});

// 2. Create Checkout Session
app.post('/checkout-sessions', (req, res) => {
  const idempotencyKey = req.header('Idempotency-Key');
  const ucpAgent = req.header('UCP-Agent');

  if (!idempotencyKey || !ucpAgent) {
    return res.status(400).json({
      error: 'Missing required headers (Idempotency-Key, UCP-Agent)'
    });
  }

  const validation = CheckoutCreateRequestSchema.safeParse(req.body);
  if (!validation.success) {
    return res.status(400).json({ errors: validation.error.errors });
  }

  const body = validation.data;
  const sessionId = `chk_${uuidv4().replace(/-/g, '').substring(0, 10)}`;

  const outputLineItems = body.line_items.map((item, index) => {
    const price = 2500; // $25.00 in minor units (cents)
    const title = `Flower Bouquet ${item.item.id}`;
    const itemSubtotal = price * item.quantity;
    const itemTax = Math.floor(itemSubtotal * 0.08);
    const itemTotal = itemSubtotal + itemTax;

    return {
      id: `li_${index}`,
      item: { id: item.item.id, title, price },
      quantity: item.quantity,
      totals: [
        { type: 'subtotal', amount: itemSubtotal },
        { type: 'tax', amount: itemTax },
        { type: 'total', amount: itemTotal }
      ]
    };
  });

  const subtotal = outputLineItems.reduce((acc, item) => {
    const entry = item.totals.find(t => t.type === 'subtotal');
    return acc + (entry ? entry.amount : 0);
  }, 0);
  const tax = outputLineItems.reduce((acc, item) => {
    const entry = item.totals.find(t => t.type === 'tax');
    return acc + (entry ? entry.amount : 0);
  }, 0);
  const total = subtotal + tax;

  const checkout = {
    ucp: {
      version: UCP_VERSION,
      status: 'success' as const,
      capabilities: {},
      payment_handlers: {
        'com.example.mock_pay': [
          {
            id: 'mock_pay_handler_1',
            version: UCP_VERSION,
            available_instruments: [{ type: 'mock_instrument' }]
          }
        ]
      }
    },
    id: sessionId,
    status: 'incomplete',
    currency: 'USD',
    line_items: outputLineItems,
    totals: [
      { type: 'subtotal', amount: subtotal },
      { type: 'tax', amount: tax },
      { type: 'total', amount: total }
    ],
    links: [
      { type: 'terms_of_service', url: 'https://example.com/terms' },
      { type: 'privacy_policy', url: 'https://example.com/privacy' }
    ]
  };

  checkoutSessions[sessionId] = checkout;
  return res.status(201).json(checkout);
});

// 3. Get Checkout Session
app.get('/checkout-sessions/:id', (req, res) => {
  const ucpAgent = req.header('UCP-Agent');
  if (!ucpAgent) {
    return res.status(400).json({
      error: 'Missing required header (UCP-Agent)'
    });
  }

  const session = checkoutSessions[req.params.id];
  if (!session) {
    return res.status(404).json({ error: 'Checkout session not found' });
  }
  return res.json(session);
});

const PORT = Number(process.env.PORT) || 3000;
app.listen(PORT, () => {
  console.log(`UCP Express Server running on port ${PORT}`);
});
