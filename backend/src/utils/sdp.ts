import crypto from 'crypto';

export interface ValidatedSdp {
  type: 'offer' | 'answer';
  sdp: string;
}

export interface SdpDiagnostics {
  type: 'offer' | 'answer';
  length: number;
  lineCount: number;
  sha256Prefix: string;
}

export type SdpValidationResult =
  | { ok: true; description: ValidatedSdp; diagnostics: SdpDiagnostics }
  | { ok: false; error: string };

const SDP_LINE_RE = /^[a-z]=.*$/;

export function normalizeAndValidateSdp(
  rawSignal: unknown,
  expectedType?: 'offer' | 'answer'
): SdpValidationResult {
  let candidate: any = rawSignal;

  // Unwrap if serialized once as JSON string (never accept "[object Object]")
  if (typeof candidate === 'string') {
    const trimmed = candidate.trim();
    if (!trimmed || trimmed === '[object Object]') {
      return { ok: false, error: 'SDP payload tidak valid (string kosong atau [object Object]).' };
    }
    if (trimmed.startsWith('{')) {
      try {
        candidate = JSON.parse(trimmed);
      } catch {
        return { ok: false, error: 'SDP JSON payload gagal di-parse.' };
      }
    } else {
      return { ok: false, error: 'SDP payload harus berupa objek { type, sdp }.' };
    }
  }

  // Unwrap nested { signal: { type, sdp } } if present
  if (candidate && typeof candidate === 'object' && candidate.signal && !candidate.sdp) {
    candidate = candidate.signal;
  }

  if (!candidate || typeof candidate !== 'object') {
    return { ok: false, error: 'SDP payload kosong atau bukan objek.' };
  }

  const rawType = typeof candidate.type === 'string' ? candidate.type.trim().toLowerCase() : '';
  if (rawType !== 'offer' && rawType !== 'answer') {
    return { ok: false, error: `Tipe SDP tidak valid: "${String(candidate.type)}".` };
  }
  if (expectedType && rawType !== expectedType) {
    return { ok: false, error: `Mengharapkan SDP "${expectedType}", tetapi menerima "${rawType}".` };
  }

  if (typeof candidate.sdp !== 'string' || !candidate.sdp.trim()) {
    return { ok: false, error: 'Field sdp kosong atau bukan string.' };
  }

  // Normalize CRLF without altering valid SDP content
  const normalizedLines = candidate.sdp
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((line: string) => line.trimEnd())
    .filter((line: string) => line.length > 0);

  if (normalizedLines.length < 3 || !normalizedLines[0].startsWith('v=0')) {
    return { ok: false, error: 'SDP tidak memiliki header v=0 yang valid.' };
  }

  const hasMediaSection = normalizedLines.some((line: string) => line.startsWith('m='));
  if (!hasMediaSection) {
    return { ok: false, error: 'SDP tidak memiliki bagian media (m=).' };
  }

  for (let i = 0; i < normalizedLines.length; i++) {
    if (!SDP_LINE_RE.test(normalizedLines[i])) {
      return { ok: false, error: `Baris SDP tidak valid pada baris ${i + 1}.` };
    }
  }

  const normalizedSdp = `${normalizedLines.join('\r\n')}\r\n`;
  const sha256Prefix = crypto.createHash('sha256').update(normalizedSdp).digest('hex').slice(0, 12);

  return {
    ok: true,
    description: {
      type: rawType,
      sdp: normalizedSdp,
    },
    diagnostics: {
      type: rawType,
      length: normalizedSdp.length,
      lineCount: normalizedLines.length,
      sha256Prefix,
    },
  };
}
