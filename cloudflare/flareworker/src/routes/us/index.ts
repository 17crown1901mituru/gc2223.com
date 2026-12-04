import { Hono } from "hono"
import { html } from "hono/html"
import { getSignedCookie } from "hono/cookie"
import { Bindings, getAuthenticatedSession } from "../../core/context"
export const usRoutes = new Hono<{ Bindings: Bindings }>()
const app = usRoutes
// --- 米国審査基準 (Stripe / US Bank / Google) 完全準拠リーガルページ ---
app.get('/legal/:doc', (c) => {
  const doc = c.req.param('doc')
  const titles: Record<string, string> = {
    privacy: 'Privacy Policy (US CCPA / Global Compliance)',
    terms: 'Terms of Service & Governing Law',
    commerce: 'Merchant Disclosure & Refund Policy'
  }
  const title = titles[doc] || 'Corporate Legal Disclosure'

  return c.html(html`
    <!DOCTYPE html>
    <html lang="en-US">
    <head>
      <meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>${title} | GlobalCommerce2223 LLC</title>
      <script src="https://cdn.tailwindcss.com"></script>
    </head>
    <body class="bg-slate-950 text-slate-200 min-h-screen font-sans p-6 sm:p-12">
      <div class="max-w-3xl mx-auto space-y-6 bg-slate-900/60 border border-slate-800 p-8 rounded-xl">
        <a href="/" class="text-xs text-indigo-400 hover:underline">&larr; Back to Portal</a>
        <h1 class="text-2xl font-bold text-white">${title}</h1>
        <p class="text-xs text-slate-400">Effective Date: October 2026 | Entity: GlobalCommerce2223 LLC (Wyoming, USA)</p>
        <div class="space-y-4 text-sm leading-relaxed text-slate-300">
          ${doc === 'privacy' ? html`
            <p>GlobalCommerce2223 LLC ("Company", "we", "our", or "us"), a limited liability company organized under the laws of the State of Wyoming, United States, operates https://gc2223.com and associated Universal Commerce Protocol (UCP) cloud infrastructure.</p>
            <h2 class="font-semibold text-white mt-4">1. Data Collection & US Processing</h2>
            <p>All transaction metadata, authentication tokens, and API routing logs are processed and stored within our United States cloud infrastructure (US-East / Virginia & North America regions) in compliance with applicable US federal and state privacy laws, including the California Consumer Privacy Act (CCPA).</p>
            <h2 class="font-semibold text-white mt-4">2. Data Security & Third-Party Sharing</h2>
            <p>All payment credentials are encrypted via TLS 1.3 and processed directly by PCI-DSS Level 1 compliant US payment processors. We never sell personal data. Privacy inquiries: privacy@gc2223.com / admin@gc2223.com.</p>
          ` : doc === 'terms' ? html`
            <p>These Terms of Service ("Terms") govern your access to and use of the software, APIs, and commerce routing services provided by GlobalCommerce2223 LLC ("Company").</p>
            <h2 class="font-semibold text-white mt-4">1. Governing Law & Jurisdiction (State of Wyoming)</h2>
            <p>These Terms and any dispute arising out of or related to our services shall be governed by and construed in accordance with the laws of the <b>State of Wyoming, United States of America</b>, without regard to its conflict of law provisions.</p>
            <h2 class="font-semibold text-white mt-4">2. Enterprise Cloud Services</h2>
            <p>We provide automated digital commerce routing, API gateway management, and transaction settlement infrastructure. Legal notices: admin@gc2223.com.</p>
          ` : html`
            <h2 class="font-semibold text-white">US Merchant & Corporate Disclosure</h2>
            <ul class="list-disc pl-5 space-y-2">
              <li><b>Legal Entity Name:</b> GlobalCommerce2223 LLC</li>
              <li><b>Jurisdiction of Incorporation:</b> State of Wyoming, United States</li>
              <li><b>Primary Infrastructure Region:</b> US-East (Northern Virginia / Ashburn, USA)</li>
              <li><b>Settlement Currency:</b> United States Dollar (USD / $)</li>
              <li><b>Customer Support & Billing Inquiries:</b> support@gc2223.com / admin@gc2223.com</li>
              <li><b>Refund & Dispute Resolution Policy:</b> SaaS subscriptions and API usage tiers may be canceled at any time via the account portal or by contacting support@gc2223.com. Eligible refund requests for unused billing cycles or technical errors are processed in USD within 5–7 US business days.</li>
            </ul>
          `}
        </div>
      </div>
    </body>
    </html>
  `)
})
// --- 米国企業ポータル画面 (/us に退避して温存) ---
app.get('/us', async (c) => {
  const year = new Date().getFullYear()
  const session = await getAuthenticatedSession(c)

  return c.html(html`
    <!DOCTYPE html>
    <html lang="en-US">
    <head>
      <meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>GlobalCommerce2223 LLC | US Cloud & Commerce Infrastructure</title>
      <script src="https://cdn.tailwindcss.com"></script>
    </head>
    <body class="bg-slate-950 text-slate-100 min-h-screen flex flex-col justify-between font-sans">
      <header class="border-b border-slate-800 px-6 py-4 flex justify-between items-center max-w-5xl w-full mx-auto">
        <div class="flex items-center space-x-3">
          <div class="w-3 h-3 rounded-full bg-emerald-400 animate-pulse"></div>
          <span class="font-bold text-lg tracking-wider">GlobalCommerce2223 LLC</span>
          <span class="hidden sm:inline-block text-[10px] bg-slate-800 text-slate-300 px-2 py-0.5 rounded border border-slate-700 font-mono">US-WY / US-EAST</span>
        </div>
        <div class="flex items-center space-x-3">
          ${session ? html`
            <a href="/inbox" class="text-xs bg-emerald-600 hover:bg-emerald-500 text-white px-3.5 py-2 rounded-lg font-medium transition">
              📥 Open Console (${session.email})
            </a>
          ` : html`
            <a href="/auth/login" class="text-xs bg-indigo-600 hover:bg-indigo-500 text-white px-3 py-2 rounded-lg font-medium transition">
              Console
            </a>
          `}
        </div>
      </header>
      <main class="max-w-5xl w-full mx-auto px-6 py-12 space-y-10">
        <section class="space-y-3">
          <h1 class="text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
            Global Commerce & UCP Infrastructure
          </h1>
          <p class="text-slate-400 max-w-2xl text-sm sm:text-base leading-relaxed">
            Enterprise API gateway, cross-border digital settlement, and automated Universal Commerce Protocol (UCP) routing operated by GlobalCommerce2223 LLC in the United States.
          </p>
        </section>
      </main>
      <footer class="border-t border-slate-900 px-6 py-6 text-center text-xs text-slate-500 space-y-2">
        <div class="space-x-4">
          <a href="/legal/privacy" class="hover:text-slate-300 underline">Privacy Policy (CCPA)</a>
          <a href="/legal/terms" class="hover:text-slate-300 underline">Terms of Service (US-WY)</a>
          <a href="/legal/commerce" class="hover:text-slate-300 underline">Merchant & Refund Disclosure</a>
        </div>
        <div>&copy; ${year} GlobalCommerce2223 LLC (Wyoming, USA). All rights reserved.</div>
      </footer>
    </body>
    </html>
  `)
})