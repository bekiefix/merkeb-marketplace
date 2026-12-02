// Payment providers (server-only).
//
// Marzeneb talks to payment companies through ONE interface, so real
// providers (Telebirr, banks, cards…) can be added later WITHOUT changing
// checkout code. The prototype ships ONLY the mock provider: no real money.

export interface PaymentProvider {
  /** Short name stored with each payment, e.g. "mock", "telebirr". */
  readonly name: string;
  /** Where to send the buyer to pay. */
  checkoutUrl(paymentId: string): string;
}

/** Simulated provider: sends the buyer to Marzeneb's own test payment page. */
export const mockPaymentProvider: PaymentProvider = {
  name: "mock",
  checkoutUrl: (paymentId) => `/pay/mock/${paymentId}`,
};

export function getPaymentProvider(name: string): PaymentProvider {
  if (name === "mock") return mockPaymentProvider;
  throw new Error(`Payment provider "${name}" is not enabled in the prototype.`);
}
