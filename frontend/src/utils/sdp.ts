export interface ValidatedSdp {
  type: 'offer' | 'answer';
  sdp: string;
}

export interface SdpDiagnostics {
  type: 'offer' | 'answer';
  length: number;
  lineCount: number;
}

export type SdpValidationResult =
  | { ok: true; description: ValidatedSdp; diagnostics: SdpDiagnostics }
  | { ok: false; error: string };

const SDP_LINE_RE = /^[a-z]=.*$/;

export function serializeSessionDescription(
  desc: { type?: unknown; sdp?: unknown } | null | undefined
): ValidatedSdp | null {
  const res = normalizeAndValidateSdp(desc);
  return res.ok ? res.description : null;
}

export function decodeSignalParam(rawParam: string | string[] | undefined): unknown {
  const raw = Array.isArray(rawParam) ? rawParam[0] : rawParam;
  if (!raw || typeof raw !== 'string') return null;

  let current = raw.trim();
  for (let i = 0; i < 2; i++) {
    if (current.startsWith('{')) {
      try {
        return JSON.parse(current);
      } catch {
        break;
      }
    }
    try {
      const decoded = decodeURIComponent(current);
      if (decoded === current) break;
      current = decoded;
    } catch {
      break;
    }
  }
  return current;
}

export function normalizeAndValidateSdp(
  rawSignal: unknown,
  expectedType?: 'offer' | 'answer'
): SdpValidationResult {
  let candidate: any = rawSignal;

  if (typeof candidate === 'string') {
    const trimmed = candidate.trim();
    if (!trimmed || trimmed === '[object Object]') {
      return { ok: false, error: 'SDP payload tidak valid (kosong atau [object Object]).' };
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

  const normalizedLines = candidate.sdp
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((line: string) => line.trimEnd())
    .filter((line: string) => line.length > 0);

  if (normalizedLines.length < 3 || !normalizedLines[0].startsWith('v=0')) {
    return { ok: false, error: 'SDP tidak memiliki header v=0 yang valid.' };
  }

  if (!normalizedLines.some((line: string) => line.startsWith('m='))) {
    return { ok: false, error: 'SDP tidak memiliki bagian media (m=).' };
  }

  for (let i = 0; i < normalizedLines.length; i++) {
    if (!SDP_LINE_RE.test(normalizedLines[i])) {
      return { ok: false, error: `Baris SDP tidak valid pada baris ${i + 1}.` };
    }
  }

  const normalizedSdp = `${normalizedLines.join('\r\n')}\r\n`;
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
    },
  };
}
