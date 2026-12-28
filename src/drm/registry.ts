import type { DRMSystemName } from '../types/index.ts';

export interface DRMSystemEntry {
  name: DRMSystemName;
  uuid: string;
  shortName: string;
  vendor: string;
  description: string;
  keySystemId?: string;
  hlsKeyFormats: string[];
  colorClass: string;
  bgClass: string;
  borderClass: string;
  accentHex: string;
  typicalSchemes: string[];
}

export const DRM_SYSTEMS = {
  WIDEVINE: 'edef8ba9-79d6-4ace-a3c8-27dcd51d21ed',
  PLAYREADY: '9a04f079-9840-4286-ab92-e65be0885f95',
  FAIRPLAY: '94ce86fb-07ff-4f43-adb8-93d2fa968ca2',
  FAIRPLAY_LEGACY: '94ce86fb-07cb-4edb-a4cb-8e4a78c1bdf7',
  CLEARKEY_W3C: '1077efec-c0b2-4d02-ace3-3c1e52e2fb4b',
  CLEARKEY_DASHIF: 'e2719d58-a985-b3c9-781a-b030af78d30e',
  ADOBE_PRIMETIME: 'f239e769-efa3-4850-9c16-a903c6932efb',
  VERIMATRIX: '9a27dd82-fde2-4725-8cbc-4234aa06ec09',
  NAGRA: 'adb41c24-2dbf-4a6d-958b-4457c0d27b95',
  IRDETO: '80a6be7e-1448-4c37-9e70-d5aebe04c8d2',
  VIACCESS_ORCA: '6a99532d-869f-5922-9a91-113ab7b1e2f3',
  MARLIN: '69f908af-4816-46ea-910c-cd5dcccb0a3a',
  INTERTRUST: '5e629af5-38da-4063-8977-97ffbd9902d4',
  OMA_DRM: 'a2b55680-6f43-11e0-9a3f-0002a5d5c51b',
  WISEPLAY: '3d5e6d35-9b9a-41e8-b843-dd3c6e72c42c',
  CHINADRM: '37c33258-7b99-4c7e-835d-1b1c958d917e',
  CONAX: 'b4413586-c58c-ffb0-94a5-d4896c1af6c3',
  SYNAMEDIA: '29701fe4-3cc7-4a34-8c5b-ae90c7439a47',
} as const;

export const DRM_REGISTRY: DRMSystemEntry[] = [
  {
    name: 'Widevine',
    uuid: 'edef8ba9-79d6-4ace-a3c8-27dcd51d21ed',
    shortName: 'WV',
    vendor: 'Google',
    description: 'Cross-platform DRM used by Chrome, Android, Firefox, Edge, smart TVs, and set-top boxes.',
    keySystemId: 'com.widevine.alpha',
    hlsKeyFormats: ['urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed'],
    colorClass: 'text-violet-300',
    bgClass: 'bg-violet-500/15',
    borderClass: 'border-violet-500/30',
    accentHex: '#a78bfa',
    typicalSchemes: ['cenc', 'cbcs'],
  },
  {
    name: 'PlayReady',
    uuid: '9a04f079-9840-4286-ab92-e65be0885f95',
    shortName: 'PR',
    vendor: 'Microsoft',
    description: 'Enterprise DRM used on Windows/Edge, Xbox, smart TVs, and living-room devices.',
    keySystemId: 'com.microsoft.playready',
    hlsKeyFormats: ['com.microsoft.playready', 'urn:uuid:9a04f079-9840-4286-ab92-e65be0885f95'],
    colorClass: 'text-sky-300',
    bgClass: 'bg-sky-500/15',
    borderClass: 'border-sky-500/30',
    accentHex: '#38bdf8',
    typicalSchemes: ['cenc', 'cbcs'],
  },
  {
    name: 'FairPlay',
    uuid: '94ce86fb-07ff-4f43-adb8-93d2fa968ca2',
    shortName: 'FP',
    vendor: 'Apple',
    description: 'Apple FairPlay Streaming (FPS) for Safari, iOS, iPadOS, macOS, and tvOS.',
    keySystemId: 'com.apple.fps',
    hlsKeyFormats: ['com.apple.streamingkeydelivery'],
    colorClass: 'text-pink-300',
    bgClass: 'bg-pink-500/15',
    borderClass: 'border-pink-500/30',
    accentHex: '#f472b6',
    typicalSchemes: ['cbcs'],
  },
  {
    name: 'ClearKey',
    uuid: 'e2719d58-a985-b3c9-781a-b030af78d30e',
    shortName: 'CK',
    vendor: 'W3C / DASH-IF',
    description: 'Open EME key system for testing, packaging verification, and plaintext JWK license exchange.',
    keySystemId: 'org.w3.clearkey',
    hlsKeyFormats: ['urn:uuid:e2719d58-a985-b3c9-781a-b030af78d30e', 'urn:uuid:1077efec-c0b2-4d02-ace3-3c1e52e2fb4b'],
    colorClass: 'text-teal-300',
    bgClass: 'bg-teal-500/15',
    borderClass: 'border-teal-500/30',
    accentHex: '#2dd4bf',
    typicalSchemes: ['cenc', 'cbcs'],
  },
  {
    name: 'Common Encryption',
    uuid: '1077efec-c0b2-4d02-ace3-3c1e52e2fb4b',
    shortName: 'CENC',
    vendor: 'W3C / MPEG',
    description: 'W3C Common PSSH SystemID used to carry key IDs across DRM systems.',
    keySystemId: 'org.w3.clearkey',
    hlsKeyFormats: ['urn:uuid:1077efec-c0b2-4d02-ace3-3c1e52e2fb4b'],
    colorClass: 'text-cyan-300',
    bgClass: 'bg-cyan-500/15',
    borderClass: 'border-cyan-500/30',
    accentHex: '#22d3ee',
    typicalSchemes: ['cenc', 'cbcs', 'cens', 'cbc1'],
  },
  {
    name: 'WisePlay',
    uuid: '3d5e6d35-9b9a-41e8-b843-dd3c6e72c42c',
    shortName: 'WP',
    vendor: 'Huawei',
    description: 'Huawei WisePlay DRM for HarmonyOS and HMS ecosystems.',
    keySystemId: 'com.huawei.wiseplay',
    hlsKeyFormats: ['urn:uuid:3d5e6d35-9b9a-41e8-b843-dd3c6e72c42c'],
    colorClass: 'text-amber-300',
    bgClass: 'bg-amber-500/15',
    borderClass: 'border-amber-500/30',
    accentHex: '#fbbf24',
    typicalSchemes: ['cenc', 'cbcs'],
  },
  {
    name: 'Adobe Primetime',
    uuid: 'f239e769-efa3-4850-9c16-a903c6932efb',
    shortName: 'APT',
    vendor: 'Adobe',
    description: 'Adobe Primetime / Access DRM system.',
    hlsKeyFormats: ['urn:uuid:f239e769-efa3-4850-9c16-a903c6932efb'],
    colorClass: 'text-rose-300',
    bgClass: 'bg-rose-500/15',
    borderClass: 'border-rose-500/30',
    accentHex: '#fb7185',
    typicalSchemes: ['cenc'],
  },
  {
    name: 'Verimatrix',
    uuid: '9a27dd82-fde2-4725-8cbc-4234aa06ec09',
    shortName: 'VMX',
    vendor: 'Verimatrix',
    description: 'Verimatrix VCAS content protection.',
    hlsKeyFormats: ['com.verimatrix.vcas', 'urn:uuid:9a27dd82-fde2-4725-8cbc-4234aa06ec09'],
    colorClass: 'text-orange-300',
    bgClass: 'bg-orange-500/15',
    borderClass: 'border-orange-500/30',
    accentHex: '#fb923c',
    typicalSchemes: ['cenc'],
  },
  {
    name: 'Nagra',
    uuid: 'adb41c24-2dbf-4a6d-958b-4457c0d27b95',
    shortName: 'NAG',
    vendor: 'Kudelski / Nagra',
    description: 'Nagra PRM / Connect content protection.',
    hlsKeyFormats: ['urn:uuid:adb41c24-2dbf-4a6d-958b-4457c0d27b95'],
    colorClass: 'text-emerald-300',
    bgClass: 'bg-emerald-500/15',
    borderClass: 'border-emerald-500/30',
    accentHex: '#34d399',
    typicalSchemes: ['cenc'],
  },
  {
    name: 'Irdeto',
    uuid: '80a6be7e-1448-4c37-9e70-d5aebe04c8d2',
    shortName: 'IRD',
    vendor: 'Irdeto',
    description: 'Irdeto Rights / ActiveCloak DRM.',
    hlsKeyFormats: ['urn:uuid:80a6be7e-1448-4c37-9e70-d5aebe04c8d2'],
    colorClass: 'text-indigo-300',
    bgClass: 'bg-indigo-500/15',
    borderClass: 'border-indigo-500/30',
    accentHex: '#818cf8',
    typicalSchemes: ['cenc'],
  },
  {
    name: 'Viaccess-Orca',
    uuid: '6a99532d-869f-5922-9a91-113ab7b1e2f3',
    shortName: 'VO',
    vendor: 'Viaccess-Orca',
    description: 'Viaccess-Orca Connected Sentinel DRM.',
    hlsKeyFormats: ['urn:uuid:6a99532d-869f-5922-9a91-113ab7b1e2f3'],
    colorClass: 'text-lime-300',
    bgClass: 'bg-lime-500/15',
    borderClass: 'border-lime-500/30',
    accentHex: '#a3e635',
    typicalSchemes: ['cenc'],
  },
  {
    name: 'Marlin',
    uuid: '69f908af-4816-46ea-910c-cd5dcccb0a3a',
    shortName: 'MRL',
    vendor: 'Marlin Developer Community',
    description: 'Marlin Adaptive Streaming Simple Encryption (MS3).',
    hlsKeyFormats: ['urn:uuid:69f908af-4816-46ea-910c-cd5dcccb0a3a'],
    colorClass: 'text-blue-300',
    bgClass: 'bg-blue-500/15',
    borderClass: 'border-blue-500/30',
    accentHex: '#60a5fa',
    typicalSchemes: ['cenc'],
  },
  {
    name: 'Intertrust',
    uuid: '5e629af5-38da-4063-8977-97ffbd9902d4',
    shortName: 'INT',
    vendor: 'Intertrust',
    description: 'Intertrust ExpressPlay / Marlin core DRM.',
    hlsKeyFormats: ['urn:uuid:5e629af5-38da-4063-8977-97ffbd9902d4'],
    colorClass: 'text-fuchsia-300',
    bgClass: 'bg-fuchsia-500/15',
    borderClass: 'border-fuchsia-500/30',
    accentHex: '#e879f9',
    typicalSchemes: ['cenc'],
  },
  {
    name: 'OMA DRM',
    uuid: 'a2b55680-6f43-11e0-9a3f-0002a5d5c51b',
    shortName: 'OMA',
    vendor: 'Open Mobile Alliance',
    description: 'OMA DRM 2.x content protection.',
    hlsKeyFormats: ['urn:uuid:a2b55680-6f43-11e0-9a3f-0002a5d5c51b'],
    colorClass: 'text-slate-300',
    bgClass: 'bg-slate-500/15',
    borderClass: 'border-slate-500/30',
    accentHex: '#94a3b8',
    typicalSchemes: ['cenc'],
  },
  {
    name: 'Conax',
    uuid: 'b4413586-c58c-ffb0-94a5-d4896c1af6c3',
    shortName: 'CNX',
    vendor: 'Kudelski / Conax',
    description: 'Conax Contego DRM.',
    hlsKeyFormats: ['urn:uuid:b4413586-c58c-ffb0-94a5-d4896c1af6c3'],
    colorClass: 'text-yellow-300',
    bgClass: 'bg-yellow-500/15',
    borderClass: 'border-yellow-500/30',
    accentHex: '#fde047',
    typicalSchemes: ['cenc'],
  },
  {
    name: 'Synamedia',
    uuid: '29701fe4-3cc7-4a34-8c5b-ae90c7439a47',
    shortName: 'SYN',
    vendor: 'Synamedia / Cisco',
    description: 'Synamedia VideoGuard DRM.',
    hlsKeyFormats: ['urn:uuid:29701fe4-3cc7-4a34-8c5b-ae90c7439a47'],
    colorClass: 'text-cyan-200',
    bgClass: 'bg-cyan-500/15',
    borderClass: 'border-cyan-500/30',
    accentHex: '#67e8f9',
    typicalSchemes: ['cenc'],
  },
];

// Additional UUID aliases encountered in the wild
const UUID_ALIASES: Record<string, DRMSystemName> = {
  '94ce86fb07cb4edba4cb8e4a78c1bdf7': 'FairPlay',
  '94ce86fb07ff4f43adb893d2fa968ca2': 'FairPlay',
  '279fe473512c48feade8d176fee6b40f': 'FairPlay',
  '3d5e6d359b9a41e8b843dd3c6e72c42c': 'WisePlay',
  '1077efecc0b24d02ace33c1e52e2fb4b': 'Common Encryption',
  'e2719d58a985b3c9781ab030af78d30e': 'ClearKey',
  '81376844f976481e8485284c9604f0cb': 'FairPlay',
  '29701fe43cc74a348c5bae90c7439a47': 'Synamedia',
  '37c332587b994c7e835d1b1c958d917e': 'ChinaDRM',
};

const COMPACT_MAP = new Map<string, DRMSystemName>();
for (const entry of DRM_REGISTRY) {
  COMPACT_MAP.set(entry.uuid.replace(/-/g, '').toLowerCase(), entry.name);
}
for (const [k, v] of Object.entries(UUID_ALIASES)) {
  COMPACT_MAP.set(k.toLowerCase(), v);
}

export function normalizeUuid(input: string): string {
  const clean = input.replace(/^urn:uuid:/i, '').replace(/[^a-fA-F0-9]/g, '').toLowerCase();
  if (clean.length !== 32) return input.toLowerCase();
  return `${clean.slice(0, 8)}-${clean.slice(8, 12)}-${clean.slice(12, 16)}-${clean.slice(16, 20)}-${clean.slice(20, 32)}`;
}

export function identifyDRMSystem(uuidOrUri: string | null | undefined): DRMSystemName {
  if (!uuidOrUri) return 'Unknown';
  const lower = uuidOrUri.toLowerCase();

  if (lower.includes('mp4protection')) return 'Common Encryption';
  if (lower.includes('streamingkeydelivery') || lower.includes('fairplay') || lower.startsWith('skd://')) return 'FairPlay';
  if (lower.includes('com.microsoft.playready') || lower.includes('playready')) return 'PlayReady';
  if (lower.includes('widevine')) return 'Widevine';
  if (lower.includes('clearkey')) return 'ClearKey';
  if (lower.includes('verimatrix')) return 'Verimatrix';
  if (lower.includes('aes-128')) return 'AES-128';
  if (lower.includes('sample-aes')) return 'SAMPLE-AES';

  const compact = lower.replace(/^urn:uuid:/, '').replace(/[^a-f0-9]/g, '');
  if (compact.length >= 32) {
    const exact = COMPACT_MAP.get(compact.slice(0, 32));
    if (exact) return exact;
  }

  for (const [key, name] of COMPACT_MAP.entries()) {
    if (compact.includes(key)) return name;
  }

  return 'Unknown';
}

export function getDRMStyle(system: DRMSystemName | string | undefined): {
  colorClass: string;
  bgClass: string;
  borderClass: string;
  accentHex: string;
  shortName: string;
} {
  const found = DRM_REGISTRY.find((e) => e.name === system);
  if (found) {
    return {
      colorClass: found.colorClass,
      bgClass: found.bgClass,
      borderClass: found.borderClass,
      accentHex: found.accentHex,
      shortName: found.shortName,
    };
  }
  if (system === 'AES-128' || system === 'SAMPLE-AES') {
    return {
      colorClass: 'text-amber-300',
      bgClass: 'bg-amber-500/15',
      borderClass: 'border-amber-500/30',
      accentHex: '#fbbf24',
      shortName: system === 'AES-128' ? 'AES' : 'SAES',
    };
  }
  return {
    colorClass: 'text-slate-300',
    bgClass: 'bg-slate-500/15',
    borderClass: 'border-slate-500/30',
    accentHex: '#94a3b8',
    shortName: 'DRM',
  };
}

export function detectDRMSystemFromUrl(url: string): DRMSystemName | undefined {
  const l = url.toLowerCase();
  if (l.includes('widevine') || l.includes('/wv') || l.includes('cwip-shaka-proxy') || l.includes('edef8ba9')) return 'Widevine';
  if (l.includes('playready') || l.includes('rightsmanager') || l.includes('/pr/') || l.includes('9a04f079')) return 'PlayReady';
  if (l.includes('fairplay') || l.includes('/fps') || l.includes('ksm') || l.includes('skd://')) return 'FairPlay';
  if (l.includes('clearkey') || l.includes('clear-key') || l.includes('e2719d58')) return 'ClearKey';
  if (l.includes('wiseplay')) return 'WisePlay';
  if (l.includes('verimatrix')) return 'Verimatrix';
  if (l.includes('nagra')) return 'Nagra';
  if (l.includes('irdeto')) return 'Irdeto';
  return undefined;
}
