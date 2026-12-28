import type {
  CencProtectionInfo,
  DecodedProtobufField,
  DecodedPSSH,
  DRMSystemName,
  InitSegmentAnalysis,
  PlayReadyHeaderInfo,
  WidevinePsshData,
} from '../types/index.ts';
import {
  base64ToBytes,
  bytesToBase64,
  bytesToHex,
  bytesToUuid,
  decodeProtobufWire,
  decodeUtf16LE,
  decodeUtf8Safe,
  hexToBytes,
  isMostlyPrintableAscii,
  parseInputToBytes,
  swapPlayReadyGuidBytes,
  uuidToHex,
} from '../utils/binary.ts';
import { findDescendants, getAttr, parseXml, prettyPrintXml } from '../utils/xml.ts';
import { DRM_SYSTEMS, identifyDRMSystem, normalizeUuid } from './registry.ts';

export { DRM_SYSTEMS, identifyDRMSystem };

const CONTAINER_BOXES = new Set([
  'moov',
  'trak',
  'mdia',
  'minf',
  'stbl',
  'mvex',
  'moof',
  'traf',
  'edts',
  'udta',
  'dinf',
  'sinf',
  'schi',
  'strk',
]);

// stsd and sample entries carry an extra fixed header before child boxes
const SAMPLE_ENTRY_OFFSETS: Record<string, number> = {
  stsd: 8,
  encv: 78,
  avc1: 78,
  avc3: 78,
  hvc1: 78,
  hev1: 78,
  vp09: 78,
  av01: 78,
  dvh1: 78,
  dvhe: 78,
  enca: 28,
  mp4a: 28,
  'ec-3': 28,
  'ac-3': 28,
  opus: 28,
  flac: 28,
  meta: 4,
};

function readFourCC(view: DataView, offset: number): string {
  if (offset + 4 > view.byteLength) return '';
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3)
  );
}

function readUint64(view: DataView, offset: number): number {
  const high = view.getUint32(offset);
  const low = view.getUint32(offset + 4);
  return high * 0x100000000 + low;
}

function fourCCFromUint32(val: number): string {
  return String.fromCharCode(
    (val >>> 24) & 0xff,
    (val >>> 16) & 0xff,
    (val >>> 8) & 0xff,
    val & 0xff
  );
}

const WV_ALGORITHM_NAMES: Record<number, string> = {
  0: 'UNENCRYPTED',
  1: 'AESCTR',
};

const WV_FIELD_HINTS: Record<number, string> = {
  1: 'algorithm',
  2: 'key_id',
  3: 'provider',
  4: 'content_id',
  5: 'track_type',
  6: 'policy',
  7: 'crypto_period_index',
  8: 'grouped_license',
  9: 'protection_scheme',
  10: 'crypto_period_seconds',
};

function parseWidevineData(data: Uint8Array): WidevinePsshData | undefined {
  const fields = decodeProtobufWire(data, 2, 60);
  if (!fields || fields.length === 0) return undefined;

  const wv: WidevinePsshData = {
    keyIds: [],
    rawFields: fields.map((f) => ({ ...f, hint: WV_FIELD_HINTS[f.fieldNumber] })),
  };

  // Re-walk raw bytes accurately for exact binary key_id & content_id extraction
  let offset = 0;
  const readVarint = () => {
    let val = 0n;
    let shift = 0n;
    while (offset < data.length && shift < 70n) {
      const b = data[offset++];
      val |= BigInt(b & 0x7f) << shift;
      if ((b & 0x80) === 0) return val;
      shift += 7n;
    }
    return null;
  };

  while (offset < data.length) {
    const tag = readVarint();
    if (tag === null) break;
    const fieldNum = Number(tag >> 3n);
    const wire = Number(tag & 0x7n);

    if (wire === 0) {
      const v = readVarint();
      if (v === null) break;
      const num = Number(v);
      if (fieldNum === 1) {
        wv.algorithmId = num;
        wv.algorithm = WV_ALGORITHM_NAMES[num] ?? `ALG_${num}`;
      } else if (fieldNum === 7) {
        wv.cryptoPeriodIndex = num;
      } else if (fieldNum === 9) {
        const scheme = fourCCFromUint32(num);
        wv.protectionScheme = /^[a-z0-9 ]{4}$/i.test(scheme) ? scheme : `0x${num.toString(16)}`;
      }
    } else if (wire === 2) {
      const lenBig = readVarint();
      if (lenBig === null) break;
      const len = Number(lenBig);
      if (offset + len > data.length) break;
      const slice = data.subarray(offset, offset + len);
      offset += len;

      if (fieldNum === 2) {
        wv.keyIds.push(bytesToHex(slice));
      } else if (fieldNum === 3) {
        wv.provider = decodeUtf8Safe(slice);
      } else if (fieldNum === 4) {
        wv.contentIdHex = bytesToHex(slice);
        wv.contentId = isMostlyPrintableAscii(slice) ? decodeUtf8Safe(slice) : bytesToBase64(slice);
      } else if (fieldNum === 5) {
        wv.trackType = decodeUtf8Safe(slice);
      } else if (fieldNum === 6) {
        wv.policy = decodeUtf8Safe(slice);
      } else if (fieldNum === 8) {
        wv.groupedLicense = bytesToBase64(slice);
      }
    } else if (wire === 5) {
      if (offset + 4 > data.length) break;
      const val = new DataView(data.buffer, data.byteOffset + offset, 4).getUint32(0);
      offset += 4;
      if (fieldNum === 9) {
        wv.protectionScheme = fourCCFromUint32(val);
      }
    } else if (wire === 1) {
      offset += 8;
    } else {
      break;
    }
  }

  return wv;
}

export function decodePlayReadyPro(input: Uint8Array | string): PlayReadyHeaderInfo | undefined {
  let bytes: Uint8Array;
  try {
    bytes = typeof input === 'string' ? base64ToBytes(input) : input;
  } catch {
    return undefined;
  }
  if (bytes.length < 10) return undefined;

  let rawXml = '';
  let recordCount = 0;

  // Check if input is directly UTF-8 XML
  const asUtf8 = decodeUtf8Safe(bytes);
  if (asUtf8.includes('<WRMHEADER')) {
    rawXml = asUtf8.slice(asUtf8.indexOf('<WRMHEADER'));
  } else {
    // Parse PlayReady Object (PRO) binary structure (all little-endian)
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    try {
      const proLength = view.getUint32(0, true);
      recordCount = view.getUint16(4, true);
      if (proLength <= bytes.length + 16 && recordCount > 0 && recordCount < 32) {
        let pos = 6;
        for (let r = 0; r < recordCount && pos + 4 <= bytes.length; r++) {
          const recType = view.getUint16(pos, true);
          const recLen = view.getUint16(pos + 2, true);
          pos += 4;
          if (pos + recLen > bytes.length) break;
          if (recType === 0x0001) {
            rawXml = decodeUtf16LE(bytes.subarray(pos, pos + recLen)).replace(/\0/g, '').trim();
            break;
          }
          pos += recLen;
        }
      }
    } catch {
      // fallback below
    }

    if (!rawXml) {
      const utf16 = decodeUtf16LE(bytes).replace(/\0/g, '');
      const idx = utf16.indexOf('<WRMHEADER');
      if (idx !== -1) {
        rawXml = utf16.slice(idx);
      }
    }
  }

  if (!rawXml || !rawXml.includes('<WRMHEADER')) return undefined;

  const endIdx = rawXml.indexOf('</WRMHEADER>');
  if (endIdx !== -1) {
    rawXml = rawXml.slice(0, endIdx + '</WRMHEADER>'.length);
  }

  const root = parseXml(rawXml);
  const info: PlayReadyHeaderInfo = {
    version: getAttr(root, 'version'),
    kids: [],
    rawKidsBase64: [],
    rawXml: prettyPrintXml(rawXml),
    recordCount: recordCount || undefined,
  };

  const kidNodes = findDescendants(root, 'KID');
  for (const kn of kidNodes) {
    // v4.0 puts base64 in text; v4.2/v4.3 puts VALUE attribute
    const rawKid = (getAttr(kn, 'VALUE') || kn.text || '').trim();
    const algId = getAttr(kn, 'ALGID');
    if (algId && !info.algorithm) info.algorithm = algId;
    if (!rawKid) continue;
    info.rawKidsBase64.push(rawKid);
    try {
      const kidBytes = base64ToBytes(rawKid);
      if (kidBytes.length === 16) {
        const standardBytes = swapPlayReadyGuidBytes(kidBytes);
        info.kids.push(bytesToUuid(standardBytes));
      } else {
        info.kids.push(rawKid);
      }
    } catch {
      info.kids.push(rawKid);
    }
  }

  const algNode = findDescendants(root, 'ALGID')[0];
  if (algNode?.text && !info.algorithm) info.algorithm = algNode.text.trim();

  const laNode = findDescendants(root, 'LA_URL')[0];
  if (laNode?.text) info.laUrl = laNode.text.trim();

  const luiNode = findDescendants(root, 'LUI_URL')[0];
  if (luiNode?.text) info.luiUrl = luiNode.text.trim();

  const checksumNode = findDescendants(root, 'CHECKSUM')[0];
  if (checksumNode?.text) info.checksum = checksumNode.text.trim();

  const customNode = findDescendants(root, 'CUSTOMATTRIBUTES')[0];
  if (customNode?.text) info.customAttributes = customNode.text.trim();

  return info;
}

export function decodePsshBytes(
  rawBoxBytes: Uint8Array,
  source: DecodedPSSH['source'] = 'manual',
  sourceUrl?: string
): DecodedPSSH {
  const id = `pssh-${bytesToHex(rawBoxBytes.subarray(0, Math.min(24, rawBoxBytes.length)))}-${rawBoxBytes.length}`;
  const b64 = bytesToBase64(rawBoxBytes);
  const fullHex = bytesToHex(rawBoxBytes);

  const makeErr = (msg: string): DecodedPSSH => ({
    id,
    source,
    sourceUrl,
    system: 'Unknown',
    systemId: 'unknown',
    version: 0,
    flags: 0,
    boxSize: rawBoxBytes.length,
    dataSize: 0,
    headerKids: [],
    allKids: [],
    psshBase64: b64,
    psshHex: fullHex,
    dataHex: fullHex,
    error: msg,
  });

  if (rawBoxBytes.length < 32) {
    // Check if it might be a raw PlayReady Object without the PSSH box wrapper
    const prOnly = decodePlayReadyPro(rawBoxBytes);
    if (prOnly) {
      return {
        id,
        source,
        sourceUrl,
        system: 'PlayReady',
        systemId: DRM_SYSTEMS.PLAYREADY,
        version: 0,
        flags: 0,
        boxSize: rawBoxBytes.length,
        dataSize: rawBoxBytes.length,
        headerKids: [],
        allKids: [...new Set(prOnly.kids)],
        psshBase64: b64,
        psshHex: fullHex,
        dataHex: fullHex,
        playready: prOnly,
      };
    }
    return makeErr(`Input too short (${rawBoxBytes.length} bytes) for a valid PSSH box (minimum 32 bytes).`);
  }

  const view = new DataView(rawBoxBytes.buffer, rawBoxBytes.byteOffset, rawBoxBytes.byteLength);
  let headerOffset: number;
  let boxSize = view.getUint32(0);
  const boxType = readFourCC(view, 4);

  if (boxType !== 'pssh') {
    // Try PlayReady Object directly
    const prOnly = decodePlayReadyPro(rawBoxBytes);
    if (prOnly) {
      return {
        id,
        source,
        sourceUrl,
        system: 'PlayReady',
        systemId: DRM_SYSTEMS.PLAYREADY,
        version: 0,
        flags: 0,
        boxSize: rawBoxBytes.length,
        dataSize: rawBoxBytes.length,
        headerKids: [],
        allKids: [...new Set(prOnly.kids)],
        psshBase64: b64,
        psshHex: fullHex,
        dataHex: fullHex,
        playready: prOnly,
      };
    }
    return makeErr(`Expected 'pssh' box type, got '${boxType || 'invalid'}'.`);
  }

  if (boxSize === 1) {
    if (rawBoxBytes.length < 16) return makeErr('Truncated 64-bit extended PSSH size.');
    boxSize = readUint64(view, 8);
    headerOffset = 16;
  } else {
    headerOffset = 8;
  }

  if (boxSize === 0) boxSize = rawBoxBytes.length;

  const version = view.getUint8(headerOffset);
  const flags =
    (view.getUint8(headerOffset + 1) << 16) |
    (view.getUint8(headerOffset + 2) << 8) |
    view.getUint8(headerOffset + 3);
  const systemIdOffset = headerOffset + 4;
  if (systemIdOffset + 16 > rawBoxBytes.length) return makeErr('Truncated PSSH SystemID.');

  const systemId = bytesToUuid(rawBoxBytes, systemIdOffset);
  const system = identifyDRMSystem(systemId);

  let pos = systemIdOffset + 16;
  const headerKids: string[] = [];

  if (version === 1) {
    if (pos + 4 > rawBoxBytes.length) return makeErr('Truncated PSSH v1 KID_count.');
    const kidCount = view.getUint32(pos);
    pos += 4;
    if (kidCount > 1000) return makeErr(`Suspicious KID count (${kidCount}).`);
    for (let i = 0; i < kidCount; i++) {
      if (pos + 16 > rawBoxBytes.length) return makeErr(`Truncated PSSH v1 KID #${i + 1}.`);
      headerKids.push(bytesToUuid(rawBoxBytes, pos));
      pos += 16;
    }
  }

  let dataSize = 0;
  let dataBytes: Uint8Array = new Uint8Array(0);
  if (pos + 4 <= rawBoxBytes.length) {
    dataSize = view.getUint32(pos);
    pos += 4;
    const end = Math.min(rawBoxBytes.length, pos + dataSize);
    dataBytes = rawBoxBytes.subarray(pos, end);
  }

  let widevine: WidevinePsshData | undefined;
  let playready: PlayReadyHeaderInfo | undefined;
  let protectionScheme: string | undefined;

  if (system === 'Widevine' && dataBytes.length > 0) {
    widevine = parseWidevineData(dataBytes);
    protectionScheme = widevine?.protectionScheme;
  } else if (system === 'PlayReady' && dataBytes.length > 0) {
    playready = decodePlayReadyPro(dataBytes);
  } else if (dataBytes.length > 0) {
    // Opportunistically try PlayReady XML detection even on unknown system ID
    const maybePr = decodePlayReadyPro(dataBytes);
    if (maybePr) playready = maybePr;
  }

  const allKidsSet = new Set<string>(headerKids.map((k) => normalizeUuid(k)));
  if (widevine) {
    for (const k of widevine.keyIds) {
      allKidsSet.add(normalizeUuid(k));
    }
  }
  if (playready) {
    for (const k of playready.kids) {
      allKidsSet.add(normalizeUuid(k));
    }
  }

  return {
    id,
    source,
    sourceUrl,
    system,
    systemId,
    version,
    flags,
    boxSize,
    dataSize,
    headerKids,
    allKids: Array.from(allKidsSet),
    psshBase64: b64,
    psshHex: fullHex,
    dataHex: bytesToHex(dataBytes),
    widevine,
    playready,
    protectionScheme,
  };
}

export function decodePsshInput(
  input: string,
  source: DecodedPSSH['source'] = 'manual',
  sourceUrl?: string
): DecodedPSSH {
  const bytes = parseInputToBytes(input);
  return decodePsshBytes(bytes, source, sourceUrl);
}

// Legacy compatibility wrapper
export interface DRMInfo {
  system: DRMSystemName;
  uuid: string;
  psshBase64?: string;
  initData?: Uint8Array;
  decoded?: DecodedPSSH;
}

export function extractPsshBoxes(initSegmentBuffer: ArrayBuffer, sourceUrl?: string): DRMInfo[] {
  const analysis = analyzeInitSegment(initSegmentBuffer, sourceUrl || '');
  return analysis.psshBoxes.map((d) => ({
    system: d.system,
    uuid: d.systemId,
    psshBase64: d.psshBase64,
    initData: base64ToBytes(d.psshBase64),
    decoded: d,
  }));
}

export function analyzeInitSegment(buffer: ArrayBuffer, url: string): InitSegmentAnalysis {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const result: InitSegmentAnalysis = {
    url,
    timestamp: Date.now(),
    byteLength: buffer.byteLength,
    brands: [],
    boxes: [],
    psshBoxes: [],
    cencInfo: [],
    hasMoov: false,
    hasMoof: false,
    isEncrypted: false,
  };

  let currentCenc: CencProtectionInfo = {};
  let visited = 0;
  const MAX_BOXES = 500;

  const walk = (start: number, end: number, depth: number) => {
    let offset = start;
    while (offset + 8 <= end && visited < MAX_BOXES) {
      visited++;
      const size32 = view.getUint32(offset);
      const type = readFourCC(view, offset + 4);
      if (!type || !/^[\x20-\x7e]{4}$/.test(type)) break;

      let headerSize = 8;
      let boxSize = size32;

      if (size32 === 1) {
        if (offset + 16 > end) break;
        boxSize = readUint64(view, offset + 8);
        headerSize = 16;
      } else if (size32 === 0) {
        boxSize = end - offset;
      }

      if (boxSize < headerSize || offset + boxSize > end) {
        // Guard against corrupt box sizes
        break;
      }

      if (result.boxes.length < 120) {
        result.boxes.push({ type, size: boxSize, offset, depth });
      }

      if (type === 'moov') result.hasMoov = true;
      if (type === 'moof') result.hasMoof = true;

      const payloadStart = offset + headerSize;
      const payloadEnd = offset + boxSize;

      if (type === 'ftyp' && boxSize >= headerSize + 8) {
        const major = readFourCC(view, payloadStart);
        if (major) result.brands.push(major.trim());
        for (let b = payloadStart + 8; b + 4 <= payloadEnd; b += 4) {
          const brand = readFourCC(view, b).trim();
          if (brand && !result.brands.includes(brand)) result.brands.push(brand);
        }
      } else if (type === 'pssh') {
        const boxSlice = bytes.slice(offset, payloadEnd);
        const decoded = decodePsshBytes(boxSlice, 'init_segment', url);
        if (!result.psshBoxes.some((p) => p.psshBase64 === decoded.psshBase64)) {
          result.psshBoxes.push(decoded);
        }
        result.isEncrypted = true;
      } else if (type === 'sinf') {
        currentCenc = {};
        walk(payloadStart, payloadEnd, depth + 1);
        if (Object.keys(currentCenc).length > 0) {
          result.cencInfo.push({ ...currentCenc });
          result.isEncrypted = true;
        }
      } else if (type === 'frma' && payloadStart + 4 <= payloadEnd) {
        currentCenc.originalFormat = readFourCC(view, payloadStart);
      } else if (type === 'schm' && payloadStart + 12 <= payloadEnd) {
        const schemeType = readFourCC(view, payloadStart + 4);
        const schemeVer = view.getUint32(payloadStart + 8);
        currentCenc.schemeType = schemeType;
        currentCenc.schemeVersion = `${(schemeVer >>> 16) & 0xffff}.${schemeVer & 0xffff}`;
      } else if (type === 'tenc' && payloadStart + 24 <= payloadEnd) {
        const version = view.getUint8(payloadStart);
        const byte6 = view.getUint8(payloadStart + 5);
        const isProtected = view.getUint8(payloadStart + 6) === 1;
        const perSampleIvSize = view.getUint8(payloadStart + 7);
        const defaultKidBytes = bytes.subarray(payloadStart + 8, payloadStart + 24);
        currentCenc.isProtected = isProtected;
        currentCenc.perSampleIvSize = perSampleIvSize;
        currentCenc.defaultKid = bytesToUuid(defaultKidBytes);
        currentCenc.defaultKidHex = bytesToHex(defaultKidBytes);
        if (version >= 1) {
          currentCenc.cryptByteBlock = (byte6 >> 4) & 0x0f;
          currentCenc.skipByteBlock = byte6 & 0x0f;
        }
        if (isProtected && perSampleIvSize === 0 && payloadStart + 25 <= payloadEnd) {
          const constIvSize = view.getUint8(payloadStart + 24);
          if (payloadStart + 25 + constIvSize <= payloadEnd) {
            currentCenc.constantIvHex = bytesToHex(
              bytes.subarray(payloadStart + 25, payloadStart + 25 + constIvSize)
            );
          }
        }
      } else if (type in SAMPLE_ENTRY_OFFSETS) {
        const extra = SAMPLE_ENTRY_OFFSETS[type];
        if (payloadStart + extra < payloadEnd) {
          walk(payloadStart + extra, payloadEnd, depth + 1);
        }
      } else if (CONTAINER_BOXES.has(type)) {
        walk(payloadStart, payloadEnd, depth + 1);
      }

      offset += boxSize;
    }
  };

  try {
    walk(0, bytes.length, 0);
  } catch (err) {
    result.error = err instanceof Error ? err.message : 'Failed to parse MP4 init segment';
  }

  return result;
}

// --- PSSH Box Builder / Generator for Developers ---

function encodeVarint(value: number): number[] {
  const out: number[] = [];
  let v = value >>> 0;
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  out.push(v);
  return out;
}

function encodeProtoFieldBytes(fieldNum: number, payload: Uint8Array): number[] {
  const tag = (fieldNum << 3) | 2;
  return [...encodeVarint(tag), ...encodeVarint(payload.length), ...payload];
}

function encodeProtoFieldVarint(fieldNum: number, val: number): number[] {
  const tag = (fieldNum << 3) | 0;
  return [...encodeVarint(tag), ...encodeVarint(val)];
}

export interface BuildPsshOptions {
  systemId: string; // UUID
  version: 0 | 1;
  kids: string[]; // array of UUID or 32-char hex
  provider?: string;
  contentId?: string;
  protectionScheme?: 'cenc' | 'cbcs' | 'cens' | 'cbc1';
  playreadyLaUrl?: string;
  playreadyVersion?: '4.0.0.0' | '4.2.0.0' | '4.3.0.0';
}

export interface BuiltPsshResult {
  decoded: DecodedPSSH;
  base64: string;
  hex: string;
  dashSnippet: string;
  hlsSnippet: string;
  shakaPackagerFlag: string;
  ffmpegNote: string;
}

export function buildPsshBox(opts: BuildPsshOptions): BuiltPsshResult {
  const sysHex = uuidToHex(opts.systemId);
  if (sysHex.length !== 32) {
    throw new Error('SystemID must be a valid 16-byte UUID (32 hex characters).');
  }
  const sysBytes = hexToBytes(sysHex);
  const systemName = identifyDRMSystem(opts.systemId);

  const kidBytesList: Uint8Array[] = [];
  for (const rawKid of opts.kids) {
    const clean = rawKid.trim();
    if (!clean) continue;
    const h = uuidToHex(clean);
    if (h.length !== 32) {
      throw new Error(`Invalid KID "${clean}". Expected a 16-byte UUID or 32 hex chars.`);
    }
    kidBytesList.push(hexToBytes(h));
  }

  let dataBytes: Uint8Array = new Uint8Array(0);
  const enc = new TextEncoder();

  if (systemName === 'Widevine') {
    const proto: number[] = [];
    // algorithm = 1 (AESCTR)
    proto.push(...encodeProtoFieldVarint(1, 1));
    for (const kb of kidBytesList) {
      proto.push(...encodeProtoFieldBytes(2, kb));
    }
    if (opts.provider?.trim()) {
      proto.push(...encodeProtoFieldBytes(3, enc.encode(opts.provider.trim())));
    }
    if (opts.contentId?.trim()) {
      proto.push(...encodeProtoFieldBytes(4, enc.encode(opts.contentId.trim())));
    }
    if (opts.protectionScheme) {
      const s = opts.protectionScheme;
      const fourccInt =
        ((s.charCodeAt(0) & 0xff) << 24) |
        ((s.charCodeAt(1) & 0xff) << 16) |
        ((s.charCodeAt(2) & 0xff) << 8) |
        (s.charCodeAt(3) & 0xff);
      proto.push(...encodeProtoFieldVarint(9, fourccInt >>> 0));
    }
    dataBytes = new Uint8Array(proto);
  } else if (systemName === 'PlayReady') {
    const ver = opts.playreadyVersion || '4.0.0.0';
    const kidXml =
      kidBytesList.length > 0
        ? kidBytesList
            .map((kb) => {
              const b64Kid = bytesToBase64(swapPlayReadyGuidBytes(kb));
              return ver === '4.0.0.0'
                ? `<KID>${b64Kid}</KID>`
                : `<KID ALGID="AESCTR" VALUE="${b64Kid}"></KID>`;
            })
            .join('')
        : '';
    const laXml = opts.playreadyLaUrl?.trim() ? `<LA_URL>${opts.playreadyLaUrl.trim()}</LA_URL>` : '';
    const wrm =
      ver === '4.0.0.0'
        ? `<WRMHEADER xmlns="http://schemas.microsoft.com/DRM/2007/03/PlayReadyHeader" version="4.0.0.0"><DATA><PROTECTINFO><KEYLEN>16</KEYLEN><ALGID>AESCTR</ALGID></PROTECTINFO>${kidXml}${laXml}</DATA></WRMHEADER>`
        : `<WRMHEADER xmlns="http://schemas.microsoft.com/DRM/2007/03/PlayReadyHeader" version="${ver}"><DATA><PROTECTINFO><KIDS>${kidXml}</KIDS></PROTECTINFO>${laXml}</DATA></WRMHEADER>`;

    // Encode UTF-16LE
    const xmlBytes = new Uint8Array(wrm.length * 2);
    for (let i = 0; i < wrm.length; i++) {
      const code = wrm.charCodeAt(i);
      xmlBytes[i * 2] = code & 0xff;
      xmlBytes[i * 2 + 1] = (code >> 8) & 0xff;
    }

    // Wrap in PlayReady Object (PRO)
    const proLen = 4 + 2 + 2 + 2 + xmlBytes.length;
    dataBytes = new Uint8Array(proLen);
    const dv = new DataView(dataBytes.buffer);
    dv.setUint32(0, proLen, true);
    dv.setUint16(4, 1, true); // record count
    dv.setUint16(6, 0x0001, true); // WRM header record type
    dv.setUint16(8, xmlBytes.length, true);
    dataBytes.set(xmlBytes, 10);
  }

  const versionByte = opts.version;
  const kidsSectionLen = versionByte === 1 ? 4 + kidBytesList.length * 16 : 0;
  const totalLen = 4 + 4 + 4 + 16 + kidsSectionLen + 4 + dataBytes.length;

  const box = new Uint8Array(totalLen);
  const view = new DataView(box.buffer);
  let pos = 0;
  view.setUint32(pos, totalLen);
  pos += 4;
  box.set([0x70, 0x73, 0x73, 0x68], pos); // 'pssh'
  pos += 4;
  view.setUint8(pos, versionByte);
  pos += 4; // version + 3 flag bytes (0)
  box.set(sysBytes, pos);
  pos += 16;

  if (versionByte === 1) {
    view.setUint32(pos, kidBytesList.length);
    pos += 4;
    for (const kb of kidBytesList) {
      box.set(kb, pos);
      pos += 16;
    }
  }

  view.setUint32(pos, dataBytes.length);
  pos += 4;
  box.set(dataBytes, pos);

  const decoded = decodePsshBytes(box, 'manual');
  const normSysUuid = normalizeUuid(opts.systemId);
  const firstKidUuid = kidBytesList[0] ? bytesToUuid(kidBytesList[0]) : '';
  const firstKidHex = kidBytesList[0] ? bytesToHex(kidBytesList[0]) : '';

  const dashSnippet = `<ContentProtection schemeIdUri="urn:uuid:${normSysUuid}"${
    systemName !== 'Unknown' ? ` value="${systemName}"` : ''
  }${firstKidUuid ? ` cenc:default_KID="${firstKidUuid}"` : ''}>\n  <cenc:pssh>${decoded.psshBase64}</cenc:pssh>\n</ContentProtection>`;

  const hlsSnippet = `#EXT-X-SESSION-KEY:METHOD=${
    opts.protectionScheme === 'cbcs' ? 'SAMPLE-AES' : 'SAMPLE-AES-CTR'
  },URI="data:text/plain;base64,${decoded.psshBase64}",KEYFORMAT="urn:uuid:${normSysUuid}",KEYFORMATVERSIONS="1"${
    firstKidHex ? `,KEYID=0x${firstKidHex}` : ''
  }`;

  const shakaPackagerFlag = `--enable_raw_key_encryption --protection_scheme ${
    opts.protectionScheme || 'cenc'
  } --pssh ${decoded.psshHex}`;

  const ffmpegNote = firstKidHex
    ? `ffmpeg -decryption_key <YOUR_32_HEX_KEY> -i encrypted.mp4 -c copy decrypted.mp4 # KID: ${firstKidHex}`
    : `# Add a KID to generate a key reference note`;

  return {
    decoded,
    base64: decoded.psshBase64,
    hex: decoded.psshHex,
    dashSnippet,
    hlsSnippet,
    shakaPackagerFlag,
    ffmpegNote,
  };
}

export function formatProtobufFieldHint(field: DecodedProtobufField, hints: Record<number, string>): DecodedProtobufField {
  return {
    ...field,
    hint: hints[field.fieldNumber] ?? field.hint,
  };
}
