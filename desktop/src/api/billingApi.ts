// api/billingApi.ts
// Frontend wrappers around /api/billing/* on the hosted backend. Those routes
// live on hosted, not local, because they touch Postgres + Dodo secrets —
// see backend/routes/billing.ts. Uses hostedApi (with better-auth cookies),
// NOT the local axios client.

import hostedApi from './hostedClient';

export interface BillingStatus {
  paid: boolean;
  paidAt: string | null;
  price: { amount: number; currency: string; display: string };
  devStub: boolean;
}

export interface CheckoutResponse {
  // In dev-stub mode the backend marks the user paid directly and returns
  // devPaid: true. In real Dodo mode, it returns a checkoutUrl to open in
  // the user's native browser.
  checkoutUrl?: string;
  devPaid?: boolean;
  paidAt?: string;
}

export interface PaymentRow {
  id: string;
  amount: number;          // minor units (cents)
  currency: string;        // ISO 4217
  status: string;          // 'paid' | 'refunded' | 'disputed'
  invoiceUrl: string | null;
  createdAt: string;       // ISO timestamp
}

export const getBillingStatus = async (): Promise<BillingStatus> => {
  const { data } = await hostedApi.get<BillingStatus>('/api/billing/status');
  return data;
};

export const getPayments = async (): Promise<PaymentRow[]> => {
  const { data } = await hostedApi.get<{ payments: PaymentRow[] }>('/api/billing/payments');
  return data.payments;
};

export const createCheckout = async (): Promise<CheckoutResponse> => {
  const { data } = await hostedApi.post<CheckoutResponse>('/api/billing/checkout');
  return data;
};
