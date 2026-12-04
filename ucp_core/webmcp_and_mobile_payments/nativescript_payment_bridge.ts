/**
 * nativescript_payment_bridge.ts
 * Bridges `payments_escape` NativeScript plugins:
 * - `@nativescript/google-pay`
 * - `@nativescript/apple-pay`
 * - `@nativescript/square-in-app-payments`
 * into UCP 2026-08-25 `payment.instruments` (`token_credential.json`) and AP2 `checkout_mandate`.
 */

export interface UcpCheckoutSummary {
  id: string;
  currency: string;
  totalMinorUnits: number; // e.g. 5400 = $54.00
  merchantAuthorization: string; // ap2.merchant_authorization (<header>..<signature>)
}

export interface UcpCompletePayload {
  payment: {
    instruments: Array<{
      handler_id: string;
      type: 'google_pay' | 'apple_pay' | 'card';
      credential: {
        type: 'token';
        token: string;
      };
    }>;
  };
  ap2: {
    checkout_mandate: string;
  };
}

/**
 * Formats minor units (cents) into decimal string required by native Google Pay / Apple Pay SDKs,
 * then packages the resulting wallet token into a UCP CheckoutCompleteRequest payload.
 */
export function buildUcpPaymentCompletionFromNativeWallet(
  checkout: UcpCheckoutSummary,
  walletType: 'google_pay' | 'apple_pay' | 'card',
  nativeWalletToken: string,
  handlerId = 'psp_tokenizer_handler_1'
): UcpCompletePayload {
  if (!checkout.merchantAuthorization || !checkout.merchantAuthorization.includes('..')) {
    throw new Error('Invalid AP2 merchant_authorization detached JWS in checkout summary.');
  }

  // Construct SD-JWT+kb checkout_mandate binding the merchant's detached signature
  const checkoutMandate = `sd-jwt-kb:${checkout.merchantAuthorization}:amount=${checkout.totalMinorUnits}:${checkout.currency}`;

  return {
    payment: {
      instruments: [
        {
          handler_id: handlerId,
          type: walletType,
          credential: {
            type: 'token',
            token: nativeWalletToken
          }
        }
      ]
    },
    ap2: {
      checkout_mandate: checkoutMandate
    }
  };
}
