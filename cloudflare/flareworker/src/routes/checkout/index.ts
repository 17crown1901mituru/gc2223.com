import { Hono } from "hono"
import { html } from "hono/html"
import { Bindings } from "../../core/context"
export const checkoutRoutes = new Hono<{ Bindings: Bindings }>()
const app = checkoutRoutes
// --- Google Pay API Production Review 5-Step Checkout Flow (/checkout) ---
app.get('/checkout', (c) => {
  const host = new URL(c.req.url).hostname
  return c.html(html`
    <!DOCTYPE html>
    <html lang="en-US" translate="no" class="notranslate">
    <head>
      <meta charset="UTF-8">
      <meta name="google" content="notranslate">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>Checkout | GlobalCommerce2223 LLC (${host})</title>
      <script src="https://cdn.tailwindcss.com"></script>
      <script async src="https://pay.google.com/gp/p/js/pay.js" onload="onGooglePayLoaded()"></script>
    </head>
    <body class="bg-slate-950 text-slate-100 min-h-screen font-sans flex flex-col justify-between notranslate" translate="no">
      <header class="border-b border-slate-800 px-6 py-4 flex justify-between items-center max-w-2xl w-full mx-auto">
        <div class="flex items-center space-x-2">
          <div class="w-2.5 h-2.5 rounded-full bg-emerald-400"></div>
          <span class="font-bold text-base tracking-wide">GlobalCommerce2223 LLC</span>
        </div>
        <span class="text-xs text-slate-400 font-mono">${host}</span>
      </header>

      <div class="bg-slate-900/90 border-b border-slate-800 px-3 py-2">
        <div class="max-w-2xl mx-auto flex flex-wrap gap-1.5 justify-center text-[11px]">
          <button onclick="showStep(1)" id="tab-1" class="px-2.5 py-1 rounded bg-indigo-600 text-white font-medium">1. Item Selection</button>
          <button onclick="showStep(2)" id="tab-2" class="px-2.5 py-1 rounded bg-slate-800 text-slate-300">2. Pre-Purchase</button>
          <button onclick="showStep(3)" id="tab-3" class="px-2.5 py-1 rounded bg-slate-800 text-slate-300">3. Payment Method</button>
          <button onclick="triggerGPaySheet()" id="tab-4" class="px-2.5 py-1 rounded bg-slate-800 text-slate-300">4. GPay API Sheet</button>
          <button onclick="showStep(5)" id="tab-5" class="px-2.5 py-1 rounded bg-slate-800 text-slate-300">5. Post-Purchase</button>
        </div>
      </div>

      <main class="max-w-2xl w-full mx-auto px-5 py-8 flex-1">
        <div id="step-1" class="space-y-6">
          <div class="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-5">
            <span class="text-xs bg-indigo-950 text-indigo-300 border border-indigo-800 px-2.5 py-1 rounded-full font-medium">Enterprise Cloud License</span>
            <div class="space-y-2">
              <h1 class="text-2xl font-bold text-white">UCP Enterprise API Gateway — Pro Plan</h1>
              <p class="text-sm text-slate-400 leading-relaxed">
                Dedicated high-throughput Universal Commerce Protocol (UCP) routing node, automated webhook settlement, and US-East cloud infrastructure access.
              </p>
            </div>
            <div class="flex items-baseline space-x-2 pt-2 border-t border-slate-800">
              <span class="text-3xl font-extrabold text-white">$49.00</span>
              <span class="text-xs text-slate-400">USD / month (Tax included)</span>
            </div>
            <button onclick="showStep(2)" class="w-full bg-indigo-600 hover:bg-indigo-500 text-white font-bold py-3.5 rounded-xl transition shadow-lg">
              Add to Cart &mdash; $49.00
            </button>
          </div>
        </div>

        <div id="step-2" class="hidden space-y-6">
          <div class="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-5">
            <h2 class="text-xl font-bold text-white border-b border-slate-800 pb-3">Shopping Cart</h2>
            <div class="flex justify-between items-center py-2">
              <div>
                <div class="font-semibold text-white">UCP Enterprise API Gateway — Pro Plan</div>
                <div class="text-xs text-slate-400">Qty: 1 &bull; Digital Cloud Subscription</div>
              </div>
              <div class="font-bold text-white">$49.00</div>
            </div>
            <div class="border-t border-slate-800 pt-4 space-y-2 text-sm">
              <div class="flex justify-between text-slate-400"><span>Subtotal</span><span>$49.00</span></div>
              <div class="flex justify-between text-slate-400"><span>Estimated Tax</span><span>$0.00</span></div>
              <div class="flex justify-between text-base font-bold text-white pt-2 border-t border-slate-800">
                <span>Total (USD)</span><span>$49.00</span>
              </div>
            </div>
            <div class="pt-4 space-y-3">
              <div id="gpay-container-cart" class="flex justify-center min-h-[48px] p-2"></div>
              <button onclick="showStep(3)" class="w-full bg-indigo-600 hover:bg-indigo-500 text-white font-bold py-3 rounded-xl transition">
                Proceed to Checkout
              </button>
            </div>
          </div>
        </div>

        <div id="step-3" class="hidden space-y-6">
          <div class="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-5">
            <h2 class="text-xl font-bold text-white border-b border-slate-800 pb-3">Select Payment Method</h2>
            <div class="space-y-3">
              <label class="flex items-center justify-between p-4 rounded-xl border-2 border-indigo-500 bg-slate-950 cursor-pointer">
                <div class="flex items-center space-x-3.5">
                  <input type="radio" name="payment_option" checked class="w-4 h-4 text-indigo-600 focus:ring-indigo-500">
                  <img src="https://developers.google.com/static/pay/api/images/brand-guidelines/google-pay-mark.png" alt="Google Pay" class="h-8 w-auto" style="margin: 4px;">
                  <span class="font-semibold text-white text-base">Google Pay</span>
                </div>
                <span class="text-xs text-indigo-400 font-medium">Fast &amp; Secure</span>
              </label>
              <label class="flex items-center justify-between p-4 rounded-xl border border-slate-800 bg-slate-950/60 opacity-75 cursor-pointer">
                <div class="flex items-center space-x-3.5">
                  <input type="radio" name="payment_option" class="w-4 h-4 text-slate-600">
                  <span class="font-medium text-slate-300 text-base">Credit or Debit Card</span>
                </div>
                <span class="text-xs text-slate-500">Visa, Mastercard, Amex</span>
              </label>
            </div>
            <div class="border-t border-slate-800 pt-4 space-y-2 text-sm">
              <div class="flex justify-between text-slate-400"><span>Order Total</span><span class="text-white font-bold">$49.00 USD</span></div>
            </div>
            <div class="pt-2">
              <div id="gpay-container-payment" class="flex justify-center min-h-[48px] p-3"></div>
            </div>
          </div>
        </div>

        <div id="step-5" class="hidden space-y-6">
          <div class="bg-slate-900 border border-slate-800 rounded-2xl p-6 text-center space-y-5">
            <div class="w-14 h-14 bg-emerald-950 border border-emerald-700 text-emerald-400 rounded-full flex items-center justify-center mx-auto text-2xl font-bold">✓</div>
            <div class="space-y-1">
              <h2 class="text-2xl font-bold text-white">Thank You for Your Order!</h2>
              <p class="text-xs text-slate-400">Your payment with Google Pay has been processed successfully.</p>
            </div>
            <div class="bg-slate-950 border border-slate-800 rounded-xl p-4 text-left text-xs space-y-2.5 font-mono">
              <div class="flex justify-between"><span class="text-slate-400">Order ID:</span><span class="text-white">ORD-GC2223-89402</span></div>
              <div class="flex justify-between"><span class="text-slate-400">Merchant:</span><span class="text-white">GlobalCommerce22LLC</span></div>
              <div class="flex justify-between"><span class="text-slate-400">Item:</span><span class="text-white">UCP Enterprise API Gateway</span></div>
              <div class="flex justify-between"><span class="text-slate-400">Amount Paid:</span><span class="text-emerald-400 font-bold">$49.00 USD</span></div>
              <div class="flex justify-between items-center">
                <span class="text-slate-400">Payment Method:</span>
                <span id="confirm-card-info" class="text-white">Google Pay (Visa &bull;&bull;&bull;&bull; 1111)</span>
              </div>
            </div>
            <p class="text-xs text-slate-400">A confirmation receipt has been sent to <span id="selected-email" class="text-slate-200">17crown2223@gmail.com</span>.</p>
          </div>
        </div>
      </main>

      <footer class="border-t border-slate-900 px-6 py-4 text-center text-xs text-slate-500">
        &copy; 2026 GlobalCommerce2223 LLC &bull; <a href="/legal/privacy" class="underline">Privacy</a> &bull; <a href="/legal/terms" class="underline">Terms</a> &bull; <a href="/legal/commerce" class="underline">Refund Policy</a>
      </footer>

      <script>
        function showStep(step) {
          [1, 2, 3, 5].forEach(s => {
            const el = document.getElementById('step-' + s);
            if (el) el.classList.toggle('hidden', s !== step);
            const tab = document.getElementById('tab-' + s);
            if (tab) {
              tab.className = s === step
                ? 'px-2.5 py-1 rounded bg-indigo-600 text-white font-medium'
                : 'px-2.5 py-1 rounded bg-slate-800 text-slate-300';
            }
          });
        }

        const baseRequest = { apiVersion: 2, apiVersionMinor: 0 };
        const allowedCardNetworks = ["AMEX", "DISCOVER", "JCB", "MASTERCARD", "VISA"];
        const allowedCardAuthMethods = ["PAN_ONLY", "CRYPTOGRAM_3DS"];
        const tokenizationSpecification = {
          type: 'PAYMENT_GATEWAY',
          parameters: {
            gateway: 'example',
            gatewayMerchantId: 'BCR2DN5TXXO434JT'
          }
        };
        const baseCardPaymentMethod = {
          type: 'CARD',
          parameters: {
            allowedAuthMethods: allowedCardAuthMethods,
            allowedCardNetworks: allowedCardNetworks
          }
        };
        const cardPaymentMethod = Object.assign({}, baseCardPaymentMethod, {
          tokenizationSpecification: tokenizationSpecification
        });

        let paymentsClient = null;

        function getGooglePaymentsClient() {
          if (paymentsClient === null) {
            paymentsClient = new google.payments.api.PaymentsClient({ environment: 'TEST' });
          }
          return paymentsClient;
        }

        function onGooglePayLoaded() {
          const client = getGooglePaymentsClient();
          client.isReadyToPay(Object.assign({}, baseRequest, {
            allowedPaymentMethods: [baseCardPaymentMethod]
          })).then(function(response) {
            if (response.result) {
              const btnCart = client.createButton({
                onClick: onGooglePaymentButtonClicked,
                buttonColor: 'white',
                buttonType: 'buy',
                buttonSizeMode: 'fill'
              });
              document.getElementById('gpay-container-cart').appendChild(btnCart);

              const btnPayment = client.createButton({
                onClick: onGooglePaymentButtonClicked,
                buttonColor: 'white',
                buttonType: 'pay',
                buttonSizeMode: 'fill'
              });
              document.getElementById('gpay-container-payment').appendChild(btnPayment);
            }
          }).catch(function(err) {
            console.error(err);
          });
        }

        function getGooglePaymentDataRequest() {
          const paymentDataRequest = Object.assign({}, baseRequest);
          paymentDataRequest.allowedPaymentMethods = [cardPaymentMethod];
          paymentDataRequest.transactionInfo = {
            totalPriceStatus: 'FINAL',
            totalPrice: '49.00',
            currencyCode: 'USD',
            countryCode: 'US'
          };
          paymentDataRequest.merchantInfo = {
            merchantId: 'BCR2DN5TXXO434JT',
            merchantName: 'GlobalCommerce22LLC'
          };
          paymentDataRequest.emailRequired = true;
          return paymentDataRequest;
        }

        function triggerGPaySheet() {
          showStep(3);
          onGooglePaymentButtonClicked();
        }

        function onGooglePaymentButtonClicked() {
          const paymentDataRequest = getGooglePaymentDataRequest();
          const client = getGooglePaymentsClient();
          client.loadPaymentData(paymentDataRequest).then(function(paymentData) {
            const info = paymentData.paymentMethodData.info;
            const desc = paymentData.paymentMethodData.description || (info.cardNetwork + ' •••• ' + info.cardDetails);
            document.getElementById('confirm-card-info').textContent = 'Google Pay (' + desc + ')';
            if (paymentData.email) {
              document.getElementById('selected-email').textContent = paymentData.email;
            }
            showStep(5);
          }).catch(function(err) {
            console.warn(err);
          });
        }
      </script>
    </body>
    </html>
  `)
})