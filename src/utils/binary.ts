import type { DecodedProtobufField } from '../types/index.ts';

export function base64ToBytes(b64: string): Uint8Array {
  const normalized = b64
    .trim()
    .replace(/\s+/g, '')
    .replace(/-/g, '+')
    .replace(/_/g, '/');
  const padLen = normalized.length % 4;
  const padded = padLen ? normalized + '='.repeat(4 - padLen) : normalized;
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function bytesToHex(bytes: Uint8Array, sep = ''): string {
  const out: string[] = new Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    out[i] = bytes[i].toString(16).padStart(2, '0');
  }
  return out.join(sep);
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/[^a-fA-F0-9]/g, '');
  if (clean.length % 2 !== 0) {
    throw new Error('Hex string must have an even number of characters');
  }
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

export function bytesToUuid(bytes: Uint8Array, offset = 0): string {
  const hex = bytesToHex(bytes.subarray(offset, offset + 16));
  if (hex.length < 32) return hex;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function hexToUuid(hex: string): string {
  const clean = hex.replace(/[^a-fA-F0-9]/g, '').toLowerCase();
  if (clean.length !== 32) return clean;
  return `${clean.slice(0, 8)}-${clean.slice(8, 12)}-${clean.slice(12, 16)}-${clean.slice(16, 20)}-${clean.slice(20, 32)}`;
}

export function uuidToHex(uuid: string): string {
  return uuid.replace(/[^a-fA-F0-9]/g, '').toLowerCase();
}

/**
 * PlayReady stores 16-byte GUID KIDs in mixed-endian (Microsoft) order:
 * Data1 (4B LE), Data2 (2B LE), Data3 (2B LE), Data4 (8B BE).
 */
export function swapPlayReadyGuidBytes(bytes16: Uint8Array): Uint8Array {
  if (bytes16.length !== 16) return bytes16;
  const out = new Uint8Array(16);
  // Data1: 0..3 reversed
  out[0] = bytes16[3];
  out[1] = bytes16[2];
  out[2] = bytes16[1];
  out[3] = bytes16[0];
  // Data2: 4..5 reversed
  out[4] = bytes16[5];
  out[5] = bytes16[4];
  // Data3: 6..7 reversed
  out[6] = bytes16[7];
  out[7] = bytes16[6];
  // Data4: 8..15 unchanged
  out.set(bytes16.subarray(8, 16), 8);
  return out;
}

export function convertKeyIdFormats(input: string): {
  valid: boolean;
  hex: string;
  uuid: string;
  base64: string;
  base64Url: string;
  playreadyGuidHex: string;
  playreadyGuidUuid: string;
  playreadyBase64: string;
  detectedInput: 'hex' | 'uuid' | 'base64' | 'unknown';
} | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  let bytes: Uint8Array | null = null;
  let detectedInput: 'hex' | 'uuid' | 'base64' | 'unknown' = 'unknown';

  const uuidRegex = /^[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}$/;
  const hexClean = trimmed.replace(/^0x/i, '').replace(/[\s:-]/g, '');

  if (uuidRegex.test(trimmed)) {
    bytes = hexToBytes(trimmed.replace(/-/g, ''));
    detectedInput = 'uuid';
  } else if (/^[a-fA-F0-9]{32}$/.test(hexClean)) {
    bytes = hexToBytes(hexClean);
    detectedInput = 'hex';
  } else {
    try {
      const decoded = base64ToBytes(trimmed);
      if (decoded.length === 16) {
        bytes = decoded;
        detectedInput = 'base64';
      }
    } catch {
      return null;
    }
  }

  if (!bytes || bytes.length !== 16) return null;

  const swapped = swapPlayReadyGuidBytes(bytes);
  return {
    valid: true,
    hex: bytesToHex(bytes),
    uuid: bytesToUuid(bytes),
    base64: bytesToBase64(bytes),
    base64Url: bytesToBase64Url(bytes),
    playreadyGuidHex: bytesToHex(swapped),
    playreadyGuidUuid: bytesToUuid(swapped),
    playreadyBase64: bytesToBase64(swapped),
    detectedInput,
  };
}

export function decodeUtf8Safe(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    let s = '';
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return s;
  }
}

export function decodeUtf16LE(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-16le', { fatal: false }).decode(bytes);
  } catch {
    let s = '';
    for (let i = 0; i + 1 < bytes.length; i += 2) {
      s += String.fromCharCode(bytes[i] | (bytes[i + 1] << 8));
    }
    return s;
  }
}

export function isMostlyPrintableAscii(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return false;
  let printable = 0;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if ((b >= 0x20 && b <= 0x7e) || b === 0x09 || b === 0x0a || b === 0x0d) {
      printable++;
    }
  }
  return printable / bytes.length >= 0.85;
}

export function formatHexDump(bytes: Uint8Array, maxBytes = 1024): string {
  const limit = Math.min(bytes.length, maxBytes);
  const lines: string[] = [];
  for (let i = 0; i < limit; i += 16) {
    const offset = i.toString(16).padStart(6, '0');
    const hexParts: string[] = [];
    let ascii = '';
    for (let j = 0; j < 16; j++) {
      if (i + j < limit) {
        const b = bytes[i + j];
        hexParts.push(b.toString(16).padStart(2, '0'));
        ascii += b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : '.';
      } else {
        hexParts.push('  ');
      }
      if (j === 7) hexParts.push('');
    }
    lines.push(`${offset}  ${hexParts.join(' ')}  |${ascii}|`);
  }
  if (bytes.length > maxBytes) {
    lines.push(`... (${bytes.length - maxBytes} more bytes truncated)`);
  }
  return lines.join('\n');
}

export function parseInputToBytes(input: string): Uint8Array {
  const trimmed = input.trim();
  if (!trimmed) throw new Error('Input is empty');

  // If looks strictly like hex (with optional whitespace/0x)
  const hexCandidate = trimmed.replace(/^0x/i, '').replace(/[\s:_-]/g, '');
  if (hexCandidate.length >= 16 && hexCandidate.length % 2 === 0 && /^[a-fA-F0-9]+$/.test(hexCandidate)) {
    return hexToBytes(hexCandidate);
  }

  return base64ToBytes(trimmed);
}

// --- Zero-dependency Protobuf Wire Format Decoder ---

const WIRE_TYPE_NAMES: Record<number, string> = {
  0: 'varint',
  1: '64-bit',
  2: 'length-delimited',
  3: 'start-group',
  4: 'end-group',
  5: '32-bit',
};

function readVarint(bytes: Uint8Array, offset: number): { value: bigint; nextOffset: number } | null {
  let result = 0n;
  let shift = 0n;
  let pos = offset;
  while (pos < bytes.length && shift < 70n) {
    const byte = bytes[pos++];
    result |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) {
      return { value: result, nextOffset: pos };
    }
    shift += 7n;
  }
  return null;
}

export function decodeProtobufWire(
  bytes: Uint8Array,
  maxDepth = 3,
  maxFields = 80,
  depth = 0
): DecodedProtobufField[] | null {
  if (bytes.length === 0) return null;
  const fields: DecodedProtobufField[] = [];
  let offset = 0;

  while (offset < bytes.length && fields.length < maxFields) {
    const startOffset = offset;
    const tagRes = readVarint(bytes, offset);
    if (!tagRes) return null;

    const fieldNumber = Number(tagRes.value >> 3n);
    const wireType = Number(tagRes.value & 0x7n);
    if (fieldNumber <= 0 || fieldNumber > 536870911 || wireType > 5 || wireType === 3 || wireType === 4) {
      return null;
    }
    offset = tagRes.nextOffset;

    if (wireType === 0) {
      const valRes = readVarint(bytes, offset);
      if (!valRes) return null;
      offset = valRes.nextOffset;
      const numVal = valRes.value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(valRes.value) : valRes.value;
      fields.push({
        fieldNumber,
        wireType,
        wireTypeName: WIRE_TYPE_NAMES[wireType],
        offset: startOffset,
        length: offset - startOffset,
        value: numVal,
      });
    } else if (wireType === 1) {
      if (offset + 8 > bytes.length) return null;
      const slice = bytes.subarray(offset, offset + 8);
      offset += 8;
      fields.push({
        fieldNumber,
        wireType,
        wireTypeName: WIRE_TYPE_NAMES[wireType],
        offset: startOffset,
        length: offset - startOffset,
        value: '0x' + bytesToHex(slice),
        hexPreview: bytesToHex(slice),
      });
    } else if (wireType === 2) {
      const lenRes = readVarint(bytes, offset);
      if (!lenRes || lenRes.value > BigInt(bytes.length - lenRes.nextOffset)) return null;
      const len = Number(lenRes.value);
      offset = lenRes.nextOffset;
      const slice = bytes.subarray(offset, offset + len);
      offset += len;

      const printable = isMostlyPrintableAscii(slice);
      let nested: DecodedProtobufField[] | null = null;
      if (depth < maxDepth && len >= 2 && !printable) {
        const candidate = decodeProtobufWire(slice, maxDepth, 40, depth + 1);
        if (candidate && candidate.length > 0) {
          // Heuristic: ensure nested message looks realistic (reasonable field numbers)
          const sane = candidate.every((f) => f.fieldNumber >= 1 && f.fieldNumber <= 1024);
          if (sane) nested = candidate;
        }
      }

      const utf8Preview = printable ? decodeUtf8Safe(slice).slice(0, 200) : undefined;
      const hexPreview = bytesToHex(slice.subarray(0, Math.min(len, 64))) + (len > 64 ? '…' : '');
      const base64Preview = len <= 256 ? bytesToBase64(slice) : bytesToBase64(slice.subarray(0, 128)) + '…';

      fields.push({
        fieldNumber,
        wireType,
        wireTypeName: WIRE_TYPE_NAMES[wireType],
        offset: startOffset,
        length: offset - startOffset,
        value: nested ?? (utf8Preview ?? hexPreview),
        isNested: Boolean(nested),
        utf8Preview,
        hexPreview,
        base64Preview,
      });
    } else if (wireType === 5) {
      if (offset + 4 > bytes.length) return null;
      const slice = bytes.subarray(offset, offset + 4);
      offset += 4;
      fields.push({
        fieldNumber,
        wireType,
        wireTypeName: WIRE_TYPE_NAMES[wireType],
        offset: startOffset,
        length: offset - startOffset,
        value: '0x' + bytesToHex(slice),
        hexPreview: bytesToHex(slice),
      });
    }
  }

  return fields.length > 0 && offset === bytes.length ? fields : null;
}

export function formatBytes(bytes: number | undefined | null): string {
  if (bytes === undefined || bytes === null || isNaN(bytes) || bytes < 0) return '—';
  if (bytes === 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatBitrate(bps: number | undefined | null): string {
  if (!bps || isNaN(bps) || bps <= 0) return '—';
  if (bps >= 1_000_000) return `${(bps / 1_000_000).toFixed(2)} Mbps`;
  return `${Math.round(bps / 1000)} kbps`;
}

export function formatDurationMs(ms: number | undefined | null): string {
  if (ms === undefined || ms === null || isNaN(ms) || ms < 0) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

export function formatIsoDuration(iso: string | undefined): { text: string; seconds?: number } {
  if (!iso) return { text: '—' };
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?)?$/i.exec(iso.trim());
  if (!match) return { text: iso };
  const d = parseInt(match[1] || '0', 10);
  const h = parseInt(match[2] || '0', 10);
  const m = parseInt(match[3] || '0', 10);
  const s = parseFloat(match[4] || '0');
  const total = d * 86400 + h * 3600 + m * 60 + s;
  const parts: string[] = [];
  if (d > 0) parts.push(`${d}d`);
  if (h > 0 || d > 0) parts.push(`${h}h`);
  if (m > 0 || h > 0 || d > 0) parts.push(`${m}m`);
  parts.push(`${s % 1 === 0 ? s : s.toFixed(1)}s`);
  return { text: parts.join(' '), seconds: total };
}

export function formatSeconds(sec: number | undefined): string {
  if (sec === undefined || isNaN(sec) || sec <= 0) return '—';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}
