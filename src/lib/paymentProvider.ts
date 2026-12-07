import crypto from 'node:crypto';

export interface CreatePaymentIntentInput {
  orderId: string;
  tenantId: string;
  amountInr: number;
  customerName: string;
  customerEmail?: string;
  customerPhone?: string;
  purpose: 'order_bill' | 'saas_subscription';
  planId?: string;
  returnUrl: string;
}

export interface CreatePaymentIntentResult {
  provider: 'cashfree';
  configured: boolean;
  status: 'provider_unconfigured' | 'created' | 'error';
  paymentSessionId?: string;
  gatewayOrderId?: string;
  checkoutUrl?: string;
  message: string;
}

export interface WebhookVerificationResult {
  valid: boolean;
  reason?: string;
  eventType?: string;
  gatewayOrderId?: string;
  paymentStatus?: 'SUCCESS' | 'FAILED' | 'PENDING' | 'USER_DROPPED';
}

export interface PaymentGatewayProvider {
  readonly providerName: 'cashfree';
  isConfigured(): boolean;
  createPaymentIntent(input: CreatePaymentIntentInput): Promise<CreatePaymentIntentResult>;
  verifyWebhookSignature(rawBody: string, signatureHeader: string | undefined, timestampHeader: string | undefined): WebhookVerificationResult;
}

/**
 * Cashfree Payment Gateway abstraction (server-side only).
 * Never hardcodes credentials and never invents successful online payments
 * when merchant credentials are absent or gateway confirmation has not arrived.
 */
export class CashfreePaymentProvider implements PaymentGatewayProvider {
  readonly providerName = 'cashfree' as const;

  private get appId(): string {
    return (process.env.CASHFREE_APP_ID || '').trim();
  }

  private get secretKey(): string {
    return (process.env.CASHFREE_SECRET_KEY || '').trim();
  }

  private get webhookSecret(): string {
    return (process.env.CASHFREE_WEBHOOK_SECRET || this.secretKey).trim();
  }

  private get baseUrl(): string {
    return process.env.CASHFREE_ENV === 'production'
      ? 'https://api.cashfree.com/pg'
      : 'https://sandbox.cashfree.com/pg';
  }

  isConfigured(): boolean {
    return Boolean(this.appId && this.secretKey);
  }

  async createPaymentIntent(input: CreatePaymentIntentInput): Promise<CreatePaymentIntentResult> {
    if (!this.isConfigured()) {
      return {
        provider: 'cashfree',
        configured: false,
        status: 'provider_unconfigured',
        message:
          'Cashfree merchant credentials (CASHFREE_APP_ID, CASHFREE_SECRET_KEY) are not configured on the server. Record Cash, UPI, or Card settlement manually, or request Super Admin subscription verification.',
      };
    }

    const gatewayOrderId = `ROS_${input.tenantId.slice(0, 12)}_${Date.now()}`.replace(/[^a-zA-Z0-9_-]/g, '');

    try {
      const response = await fetch(`${this.baseUrl}/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-version': '2023-08-01',
          'x-client-id': this.appId,
          'x-client-secret': this.secretKey,
        },
        body: JSON.stringify({
          order_id: gatewayOrderId,
          order_amount: Number(input.amountInr.toFixed(2)),
          order_currency: 'INR',
          customer_details: {
            customer_id: `${input.tenantId}_${Date.now()}`.slice(0, 48),
            customer_name: input.customerName.slice(0, 80),
            customer_email: input.customerEmail || 'billing@dineos.in',
            customer_phone: input.customerPhone || '9999999999',
          },
          order_meta: {
            return_url: input.returnUrl,
          },
          order_note: `${input.purpose}:${input.orderId}`,
        }),
      });

      const payload = (await response.json()) as {
        payment_session_id?: string;
        order_id?: string;
        message?: string;
      };

      if (!response.ok || !payload.payment_session_id) {
        return {
          provider: 'cashfree',
          configured: true,
          status: 'error',
          message: payload.message || 'Cashfree rejected payment session creation.',
        };
      }

      return {
        provider: 'cashfree',
        configured: true,
        status: 'created',
        paymentSessionId: payload.payment_session_id,
        gatewayOrderId: payload.order_id || gatewayOrderId,
        message: 'Cashfree payment session created. Awaiting verified webhook confirmation before marking Paid.',
      };
    } catch (error) {
      return {
        provider: 'cashfree',
        configured: true,
        status: 'error',
        message: error instanceof Error ? error.message : 'Unable to reach Cashfree gateway.',
      };
    }
  }

  verifyWebhookSignature(
    rawBody: string,
    signatureHeader: string | undefined,
    timestampHeader: string | undefined
  ): WebhookVerificationResult {
    if (!this.webhookSecret) {
      return { valid: false, reason: 'CASHFREE_WEBHOOK_SECRET is not configured on the server.' };
    }
    if (!signatureHeader || !timestampHeader) {
      return { valid: false, reason: 'Missing Cashfree webhook signature or timestamp headers.' };
    }

    const signedPayload = `${timestampHeader}${rawBody}`;
    const expectedSignature = crypto
      .createHmac('sha256', this.webhookSecret)
      .update(signedPayload)
      .digest('base64');

    const expectedBuf = Buffer.from(expectedSignature);
    const actualBuf = Buffer.from(signatureHeader);

    if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
      return { valid: false, reason: 'Webhook HMAC signature verification failed.' };
    }

    try {
      const parsed = JSON.parse(rawBody) as {
        type?: string;
        data?: {
          order?: { order_id?: string };
          payment?: { payment_status?: 'SUCCESS' | 'FAILED' | 'PENDING' | 'USER_DROPPED' };
        };
      };
      return {
        valid: true,
        eventType: parsed.type || 'UNKNOWN',
        gatewayOrderId: parsed.data?.order?.order_id,
        paymentStatus: parsed.data?.payment?.payment_status,
      };
    } catch {
      return { valid: false, reason: 'Malformed webhook JSON payload.' };
    }
  }
}

export const paymentProvider: PaymentGatewayProvider = new CashfreePaymentProvider();
