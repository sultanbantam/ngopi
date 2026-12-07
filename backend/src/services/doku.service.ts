import crypto from 'crypto';
import axios from 'axios';

export type DokuEnvironment = 'sandbox' | 'production';

export interface DokuCheckoutParams {
  orderCode: string;
  amountIdr: number;
  itemName: string;
  customerId: string;
  customerName: string;
  customerEmail?: string;
  callbackUrl: string;
  paymentDueMinutes?: number;
}

export interface DokuCheckoutResult {
  success: boolean;
  configured: boolean;
  checkoutUrl?: string;
  requestId?: string;
  errorCode?: string;
  error?: string;
}

export interface DokuWebhookVerifyResult {
  valid: boolean;
  reason?: string;
}

export class DokuService {
  public getConfig() {
    const envRaw = String(process.env.DOKU_ENV || 'sandbox').trim().toLowerCase();
    const environment: DokuEnvironment = envRaw === 'production' ? 'production' : 'sandbox';
    const clientId = String(process.env.DOKU_CLIENT_ID || '').trim();
    const secretKey = String(process.env.DOKU_SECRET_KEY || '').trim();
    const merchantId = String(process.env.DOKU_MERCHANT_ID || 'BRN-0204-1796616521170').trim();
    const baseUrl =
      environment === 'production'
        ? 'https://api.doku.com'
        : 'https://api-sandbox.doku.com';
    const webhookPath = String(process.env.DOKU_WEBHOOK_PATH || '/api/telecom/orders/doku/webhook').trim();
    const configured = Boolean(clientId && secretKey);

    return {
      environment,
      clientId,
      secretKey,
      merchantId,
      baseUrl,
      webhookPath,
      configured,
    };
  }

  public isConfigured(): boolean {
    return this.getConfig().configured;
  }

  public formatTimestamp(date = new Date()): string {
    return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
  }

  public computeDigest(rawBody: string): string {
    const hash = crypto.createHash('sha256').update(rawBody, 'utf8').digest();
    return hash.toString('base64');
  }

  public computeSignature(params: {
    clientId: string;
    requestId: string;
    requestTimestamp: string;
    requestTarget: string;
    digest?: string;
    secretKey: string;
  }): string {
    const lines = [
      `Client-Id:${params.clientId}`,
      `Request-Id:${params.requestId}`,
      `Request-Timestamp:${params.requestTimestamp}`,
      `Request-Target:${params.requestTarget}`,
    ];
    if (params.digest) {
      lines.push(`Digest:${params.digest}`);
    }
    const componentSignature = lines.join('\n');
    const hmac = crypto
      .createHmac('sha256', params.secretKey)
      .update(componentSignature, 'utf8')
      .digest('base64');
    return `HMACSHA256=${hmac}`;
  }

  public verifyWebhookSignature(params: {
    headers: Record<string, string | string[] | undefined>;
    rawBody: string;
    requestTarget?: string;
  }): DokuWebhookVerifyResult {
    const cfg = this.getConfig();
    if (!cfg.configured) {
      return { valid: false, reason: 'DOKU_NOT_CONFIGURED' };
    }

    const headerLookup = (name: string): string => {
      const target = name.toLowerCase();
      for (const [k, v] of Object.entries(params.headers || {})) {
        if (k.toLowerCase() === target) {
          return Array.isArray(v) ? String(v[0] || '').trim() : String(v || '').trim();
        }
      }
      return '';
    };

    const incomingClientId = headerLookup('client-id');
    const requestId = headerLookup('request-id');
    const requestTimestamp = headerLookup('request-timestamp');
    const incomingSignature = headerLookup('signature');

    if (!incomingClientId || !requestId || !requestTimestamp || !incomingSignature) {
      return { valid: false, reason: 'Missing required DOKU signature headers' };
    }

    if (incomingClientId !== cfg.clientId) {
      return { valid: false, reason: 'Client-Id mismatch' };
    }

    const digest = this.computeDigest(params.rawBody);
    const requestTarget = params.requestTarget || cfg.webhookPath;
    const expectedSignature = this.computeSignature({
      clientId: incomingClientId,
      requestId,
      requestTimestamp,
      requestTarget,
      digest,
      secretKey: cfg.secretKey,
    });

    const a = Buffer.from(incomingSignature, 'utf8');
    const b = Buffer.from(expectedSignature, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { valid: false, reason: 'Invalid DOKU HMAC signature' };
    }

    return { valid: true };
  }

  public sanitizeDokuText(input: string, fallback = 'Ngopi'): string {
    const replaced = String(input || '')
      .replace(/[\u2013\u2014]/g, '-')
      .replace(/[^a-zA-Z0-9 .\-/+,=_:'@%()]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return (replaced || fallback).slice(0, 120);
  }

  public async createCheckoutPayment(params: DokuCheckoutParams): Promise<DokuCheckoutResult> {
    const cfg = this.getConfig();
    if (!cfg.configured) {
      return {
        success: false,
        configured: false,
        errorCode: 'DOKU_NOT_CONFIGURED',
        error: 'Kredensial DOKU (DOKU_CLIENT_ID & DOKU_SECRET_KEY) belum dikonfigurasi pada server.',
      };
    }

    const requestTarget = '/checkout/v1/payment';
    const requestId = crypto.randomUUID();
    const requestTimestamp = this.formatTimestamp(new Date());
    const dueMinutes = Math.max(5, Math.min(1440, params.paymentDueMinutes || 30));

    const payload = {
      order: {
        amount: Math.round(params.amountIdr),
        invoice_number: params.orderCode,
        currency: 'IDR',
        callback_url: params.callbackUrl,
        auto_redirect: true,
        line_items: [
          {
            name: this.sanitizeDokuText(params.itemName, 'Identitas Ngopi'),
            price: Math.round(params.amountIdr),
            quantity: 1,
          },
        ],
      },
      payment: {
        payment_due_date: dueMinutes,
      },
      customer: {
        id: this.sanitizeDokuText(params.customerId, 'user'),
        name: this.sanitizeDokuText(params.customerName || 'Pengguna Ngopi', 'Pengguna Ngopi'),
        ...(params.customerEmail ? { email: params.customerEmail } : {}),
      },
    };

    const rawBody = JSON.stringify(payload);
    const digest = this.computeDigest(rawBody);
    const signature = this.computeSignature({
      clientId: cfg.clientId,
      requestId,
      requestTimestamp,
      requestTarget,
      digest,
      secretKey: cfg.secretKey,
    });

    try {
      const response = await axios.post(`${cfg.baseUrl}${requestTarget}`, rawBody, {
        headers: {
          'Content-Type': 'application/json',
          'Client-Id': cfg.clientId,
          'Request-Id': requestId,
          'Request-Timestamp': requestTimestamp,
          Signature: signature,
        },
        timeout: 15_000,
      });

      const checkoutUrl = response.data?.response?.payment?.url;
      if (!checkoutUrl) {
        return {
          success: false,
          configured: true,
          requestId,
          errorCode: 'DOKU_MISSING_PAYMENT_URL',
          error: 'DOKU tidak mengembalikan URL pembayaran.',
        };
      }

      return {
        success: true,
        configured: true,
        checkoutUrl: String(checkoutUrl),
        requestId,
      };
    } catch (err: any) {
      const status = err?.response?.status;
      const rawMessages = err?.response?.data?.message;
      const dokuErrMsg =
        (Array.isArray(rawMessages) ? rawMessages.join(', ') : typeof rawMessages === 'string' ? rawMessages : '') ||
        err?.response?.data?.error?.message ||
        (Array.isArray(err?.response?.data?.error_messages) ? err.response.data.error_messages.join(', ') : '') ||
        err?.message ||
        'Gagal terhubung ke DOKU Checkout API.';
      console.error('[DokuService] createCheckoutPayment failed:', { status, requestId, dokuErrMsg });
      return {
        success: false,
        configured: true,
        requestId,
        errorCode: 'DOKU_API_ERROR',
        error: dokuErrMsg,
      };
    }
  }
}

export const dokuService = new DokuService();
