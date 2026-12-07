import { Platform } from 'react-native';
import axios from 'axios';
import { API_URL } from './session';

interface PiSdkInstance {
  init: (config: { version: string; sandbox?: boolean }) => void;
  authenticate: (
    scopes: string[],
    onIncompletePaymentFound?: (payment: any) => void
  ) => Promise<{ accessToken: string; user: { uid: string; username: string } }>;
  createPayment: (
    paymentData: { amount: number; memo: string; metadata?: Record<string, any> },
    callbacks: {
      onReadyForServerApproval: (paymentId: string) => void;
      onReadyForServerCompletion: (paymentId: string, txid: string) => void;
      onCancel: (paymentId: string) => void;
      onError: (error: Error, payment?: any) => void;
    }
  ) => void;
}

const PI_SANDBOX = process.env.EXPO_PUBLIC_PI_SANDBOX !== 'false'; // Staging (Testnet / Sandbox) by default
let piInitPromise: Promise<void> | null = null;
let piBrowserVerified: boolean | null = null;

export function isAndroidPlayWebView(): boolean {
  if (Platform.OS !== 'web') return true;
  if (typeof window === 'undefined') return false;
  return Boolean((window as any).ReactNativeWebView);
}

/**
 * Synchronous check for Pi Browser / Pi Sandbox indicators (User-Agent or minepi.com referrer).
 * Does NOT rely on window.Pi after dynamic pi-sdk.js injection so Chrome/Android WebView
 * never falsely trigger Pi-only mode on SPA navigation.
 */
export function isRunningInPiBrowser(): boolean {
  if (isAndroidPlayWebView() || typeof window === 'undefined') {
    return false;
  }
  if (piBrowserVerified !== null) {
    return piBrowserVerified;
  }
  const ua = String(window.navigator?.userAgent || '').toLowerCase();
  const ref = String(typeof document !== 'undefined' ? document.referrer || '' : '').toLowerCase();
  const ancestor = String(window.location?.ancestorOrigins?.[0] || '').toLowerCase();

  return (
    ua.includes('pibrowser') ||
    ua.includes('pi/') ||
    ua.includes('minepi') ||
    ref.includes('minepi.com') ||
    ancestor.includes('minepi.com')
  );
}

/**
 * Official Pi SDK v2.0 async environment check:
 * Loads pi-sdk.js on Web, initializes Pi, and checks Pi.nativeFeaturesList()
 * with a short timeout so normal browsers (Chrome/Safari) resolve false quickly
 * while Pi Browser / Pi Sandbox resolves true.
 */
export async function detectPiBrowserAsync(): Promise<boolean> {
  if (isAndroidPlayWebView() || typeof window === 'undefined') {
    piBrowserVerified = false;
    return false;
  }
  if (piBrowserVerified !== null) {
    return piBrowserVerified;
  }

  const ua = String(window.navigator?.userAgent || '').toLowerCase();
  const ref = String(typeof document !== 'undefined' ? document.referrer || '' : '').toLowerCase();
  const ancestor = String(window.location?.ancestorOrigins?.[0] || '').toLowerCase();
  if (
    ua.includes('pibrowser') ||
    ua.includes('pi/') ||
    ua.includes('minepi') ||
    ref.includes('minepi.com') ||
    ancestor.includes('minepi.com')
  ) {
    try {
      await ensurePiSdk();
    } catch {}
    piBrowserVerified = true;
    return true;
  }

  try {
    const pi = (await ensurePiSdk()) as any;
    if (typeof pi.nativeFeaturesList === 'function') {
      const features = await Promise.race([
        pi.nativeFeaturesList().catch(() => null),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 3500)),
      ]);
      if (Array.isArray(features)) {
        piBrowserVerified = true;
        return true;
      }
    }
  } catch {
    // Allow retry on transient SDK load failure
    return false;
  }
  piBrowserVerified = false;
  return false;
}

export async function ensurePiSdk(): Promise<PiSdkInstance> {
  if (Platform.OS !== 'web' || typeof window === 'undefined') {
    throw new Error('Pi Network SDK hanya tersedia di Web / Pi Browser.');
  }

  if (!(window as any).Pi) {
    if (!piInitPromise) {
      piInitPromise = new Promise<void>((resolve, reject) => {
        const existing = document.querySelector('script[src*="sdk.minepi.com/pi-sdk.js"]');
        if (existing) {
          existing.addEventListener('load', () => resolve(), { once: true });
          existing.addEventListener('error', () => reject(new Error('Gagal memuat Pi SDK.')), { once: true });
          return;
        }
        const script = document.createElement('script');
        script.src = 'https://sdk.minepi.com/pi-sdk.js';
        script.async = true;
        script.onload = () => resolve();
        script.onerror = () => reject(new Error('Gagal memuat Pi SDK.'));
        document.head.appendChild(script);
      });
    }
    await piInitPromise;
  }

  const pi = (window as any).Pi as PiSdkInstance | undefined;
  if (!pi) {
    throw new Error('Pi SDK belum siap. Pastikan dibuka melalui Pi Browser atau Pi Sandbox.');
  }

  pi.init({ version: '2.0', sandbox: PI_SANDBOX });
  return pi;
}

const handleIncompletePayment = async (payment: any) => {
  try {
    const paymentId = payment?.identifier;
    const txid = payment?.transaction?.txid;
    if (paymentId && txid) {
      await axios.post(`${API_URL}/payments/complete`, { paymentId, txid });
    }
  } catch (e) {
    console.warn('[PiSDK] Incomplete payment recovery error:', e);
  }
};

export const PI_BROWSER_REQUIRED_ERROR = 'PI_BROWSER_REQUIRED';

export async function authenticateWithPi() {
  const inPi = await detectPiBrowserAsync();
  if (!inPi) {
    throw new Error(
      'Fitur Pi Network hanya dapat berjalan di dalam Pi Browser. Silakan buka https://ngopi.top melalui Pi Browser, atau gunakan login Ngopi biasa.'
    );
  }
  const Pi = await ensurePiSdk();
  const authResult = await Promise.race([
    Pi.authenticate(['username', 'payments'], handleIncompletePayment),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('Autentikasi Pi timeout. Pastikan Anda membuka ngopi.top di Pi Browser.')), 15000)
    ),
  ]);
  return authResult;
}

export async function payWithPi(params: {
  amount: number;
  memo: string;
  metadata?: Record<string, any>;
  onStatus?: (status: string) => void;
}): Promise<{ paymentId: string; txid: string; newBalance?: number; pointsCredited?: number }> {
  const { amount, memo, metadata, onStatus } = params;
  onStatus?.('Memeriksa lingkungan Pi Browser...');
  const inPi = await detectPiBrowserAsync();
  if (!inPi) {
    throw new Error(
      'Pembayaran Pi hanya dapat diproses di dalam Pi Browser. Buka https://ngopi.top di Pi Browser untuk melanjutkan.'
    );
  }

  onStatus?.('Menghubungkan ke Pi Network...');
  const Pi = await ensurePiSdk();

  onStatus?.('Meminta otorisasi Pi Wallet...');
  await Promise.race([
    Pi.authenticate(['username', 'payments'], handleIncompletePayment),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('Otorisasi Pi Wallet timeout. Pastikan dibuka di Pi Browser.')), 15000)
    ),
  ]);

  return new Promise((resolve, reject) => {
    onStatus?.('Membuat transaksi Pi...');
    Pi.createPayment(
      { amount, memo, metadata: metadata || {} },
      {
        onReadyForServerApproval: async (paymentId: string) => {
          onStatus?.('Menyetujui transaksi di server Ngopi...');
          try {
            await axios.post(`${API_URL}/payments/approve`, { paymentId }, { timeout: 12000 });
          } catch (err: any) {
            const msg = err?.response?.data?.error || err?.message || 'Server approval gagal.';
            onStatus?.(`Gagal Approve: ${msg}`);
            reject(new Error(msg));
          }
        },
        onReadyForServerCompletion: async (paymentId: string, txid: string) => {
          onStatus?.('Menyelesaikan transaksi & mengkreditkan Poin Ngopi...');
          try {
            const res = await axios.post(`${API_URL}/payments/complete`, {
              paymentId,
              txid,
              userId: metadata?.userId,
              username: metadata?.username,
            });
            resolve({
              paymentId,
              txid,
              newBalance: res.data?.new_balance,
              pointsCredited: res.data?.points_credited,
            });
          } catch (err: any) {
            reject(new Error(err?.response?.data?.error || 'Server completion gagal.'));
          }
        },
        onCancel: () => {
          reject(new Error('Pembayaran Pi dibatalkan oleh pengguna.'));
        },
        onError: (error: Error) => {
          reject(error || new Error('Terjadi kesalahan pada pembayaran Pi.'));
        },
      }
    );
  });
}
