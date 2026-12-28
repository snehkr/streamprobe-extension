export interface DecodedCodecInfo {
  raw: string;
  family: string;
  kind: 'video' | 'audio' | 'text' | 'unknown';
  profile?: string;
  level?: string;
  bitDepth?: string;
  hdrHint?: string;
  description: string;
}

const AVC_PROFILES: Record<number, string> = {
  0x42: 'Baseline',
  0x4d: 'Main',
  0x58: 'Extended',
  0x64: 'High',
  0x6e: 'High 10',
  0x7a: 'High 4:2:2',
  0xf4: 'High 4:4:4 Predictive',
  0x2c: 'CAVLC 4:4:4 Intra',
};

const AAC_OBJECTS: Record<number, string> = {
  1: 'AAC-Main',
  2: 'AAC-LC',
  3: 'AAC-SSR',
  4: 'AAC-LTP',
  5: 'HE-AAC (SBR)',
  29: 'HE-AAC v2 (SBR+PS)',
  42: 'xHE-AAC (USAC)',
};

export function decodeCodec(codecStr: string): DecodedCodecInfo {
  const raw = codecStr.trim();
  const lower = raw.toLowerCase();

  // H.264 / AVC
  if (lower.startsWith('avc1.') || lower.startsWith('avc3.')) {
    const hex = raw.slice(5);
    const profileByte = parseInt(hex.slice(0, 2), 16);
    const levelByte = parseInt(hex.slice(4, 6), 16);
    const profile = AVC_PROFILES[profileByte] || `Profile 0x${hex.slice(0, 2)}`;
    const level = isNaN(levelByte) ? undefined : `L${(levelByte / 10).toFixed(1)}`;
    const bitDepth = profileByte === 0x6e ? '10-bit' : '8-bit';
    return {
      raw,
      family: 'H.264 / AVC',
      kind: 'video',
      profile,
      level,
      bitDepth,
      description: `H.264 ${profile}${level ? ` @ ${level}` : ''}`,
    };
  }

  // H.265 / HEVC
  if (lower.startsWith('hev1.') || lower.startsWith('hvc1.')) {
    const parts = raw.split('.');
    const profileId = parseInt((parts[1] || '').replace(/[^\d]/g, ''), 10);
    const tierChar = (parts[3] || '').charAt(0).toUpperCase();
    const levelNum = parseInt((parts[3] || '').slice(1), 10);
    const profile =
      profileId === 1 ? 'Main' : profileId === 2 ? 'Main 10' : profileId === 4 ? 'Format Range' : `Profile ${parts[1] || '?'}`;
    const level = !isNaN(levelNum) ? `${tierChar === 'H' ? 'High ' : 'Main '}L${(levelNum / 30).toFixed(1)}` : undefined;
    const bitDepth = profileId === 2 ? '10-bit' : '8-bit';
    return {
      raw,
      family: 'H.265 / HEVC',
      kind: 'video',
      profile,
      level,
      bitDepth,
      hdrHint: profileId === 2 ? 'HDR10/HLG Capable' : undefined,
      description: `HEVC ${profile}${level ? ` @ ${level}` : ''} (${raw.slice(0, 4)})`,
    };
  }

  // Dolby Vision
  if (lower.startsWith('dvh1.') || lower.startsWith('dvhe.') || lower.startsWith('dav1.')) {
    const parts = raw.split('.');
    const dvProfile = parts[1] || '?';
    const dvLevel = parts[2] || '?';
    const base = lower.startsWith('dav1') ? 'AV1' : 'HEVC';
    return {
      raw,
      family: 'Dolby Vision',
      kind: 'video',
      profile: `Profile ${dvProfile}`,
      level: `Level ${dvLevel}`,
      bitDepth: '10-bit',
      hdrHint: 'Dolby Vision HDR',
      description: `Dolby Vision (${base}) P${dvProfile} L${dvLevel}`,
    };
  }

  // AV1
  if (lower.startsWith('av01.')) {
    const parts = raw.split('.');
    const profileId = parseInt(parts[1] || '0', 10);
    const levelStr = parts[2] || '';
    const levelIdx = parseInt(levelStr.slice(0, 2), 10);
    const tier = levelStr.slice(2) === 'H' ? 'High' : 'Main';
    const major = !isNaN(levelIdx) ? 2 + Math.floor(levelIdx / 4) : 0;
    const minor = !isNaN(levelIdx) ? levelIdx % 4 : 0;
    const bitDepth = parts[3] ? `${parseInt(parts[3], 10)}-bit` : '8-bit';
    const profile = profileId === 0 ? 'Main' : profileId === 1 ? 'High' : profileId === 2 ? 'Professional' : `Profile ${profileId}`;
    return {
      raw,
      family: 'AV1',
      kind: 'video',
      profile,
      level: !isNaN(levelIdx) ? `${tier} L${major}.${minor}` : undefined,
      bitDepth,
      hdrHint: bitDepth === '10-bit' || bitDepth === '12-bit' ? 'HDR10/HLG Capable' : undefined,
      description: `AV1 ${profile} ${bitDepth}${!isNaN(levelIdx) ? ` @ L${major}.${minor}` : ''}`,
    };
  }

  // VP9
  if (lower.startsWith('vp09.') || lower === 'vp9') {
    const parts = raw.split('.');
    const profile = parts[1] ? `Profile ${parseInt(parts[1], 10)}` : 'Profile 0';
    const level = parts[2] ? `L${(parseInt(parts[2], 10) / 10).toFixed(1)}` : undefined;
    const bitDepth = parts[3] ? `${parseInt(parts[3], 10)}-bit` : '8-bit';
    return {
      raw,
      family: 'VP9',
      kind: 'video',
      profile,
      level,
      bitDepth,
      hdrHint: bitDepth === '10-bit' || bitDepth === '12-bit' ? 'HDR Capable' : undefined,
      description: `VP9 ${profile} ${bitDepth}${level ? ` @ ${level}` : ''}`,
    };
  }

  if (lower.startsWith('vp08') || lower === 'vp8') {
    return { raw, family: 'VP8', kind: 'video', description: 'VP8 Video' };
  }

  // Audio codecs
  if (lower.startsWith('mp4a.40.')) {
    const objId = parseInt(raw.slice(8), 10);
    const label = AAC_OBJECTS[objId] || `AAC OT ${objId}`;
    return { raw, family: 'AAC', kind: 'audio', profile: label, description: label };
  }
  if (lower === 'mp4a.67' || lower === 'mp4a.6b' || lower === 'mp4a.69') {
    return { raw, family: 'MPEG Audio', kind: 'audio', description: lower === 'mp4a.67' ? 'AAC-LC (MPEG-2)' : 'MP3 Audio' };
  }
  if (lower === 'ec-3') {
    return { raw, family: 'Dolby Digital Plus', kind: 'audio', profile: 'E-AC-3', description: 'Dolby Digital Plus (E-AC-3 / Atmos capable)' };
  }
  if (lower === 'ac-3') {
    return { raw, family: 'Dolby Digital', kind: 'audio', profile: 'AC-3', description: 'Dolby Digital (AC-3)' };
  }
  if (lower.startsWith('ac-4')) {
    return { raw, family: 'Dolby AC-4', kind: 'audio', profile: 'AC-4', description: 'Dolby AC-4 Next-Gen Audio' };
  }
  if (lower === 'opus') {
    return { raw, family: 'Opus', kind: 'audio', description: 'Opus Low-Latency Audio' };
  }
  if (lower === 'flac') {
    return { raw, family: 'FLAC', kind: 'audio', description: 'FLAC Lossless Audio' };
  }
  if (lower.startsWith('dtsc') || lower.startsWith('dtse') || lower.startsWith('dtsh') || lower.startsWith('dtsx')) {
    return { raw, family: 'DTS', kind: 'audio', description: `DTS Surround (${raw})` };
  }

  // Subtitles / text
  if (lower.startsWith('wvtt')) {
    return { raw, family: 'WebVTT', kind: 'text', description: 'WebVTT Subtitles' };
  }
  if (lower.startsWith('stpp')) {
    return { raw, family: 'TTML / IMSC', kind: 'text', description: 'TTML/IMSC Timed Text (MP4)' };
  }
  if (lower === 'tx3g') {
    return { raw, family: '3GPP Timed Text', kind: 'text', description: '3GPP Timed Text Subtitles' };
  }

  return { raw, family: 'Unknown', kind: 'unknown', description: raw };
}

export function decodeCodecList(codecs?: string): DecodedCodecInfo[] {
  if (!codecs) return [];
  return codecs
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean)
    .map(decodeCodec);
}

export function getResolutionLabel(width?: number, height?: number): string | null {
  if (!height && !width) return null;
  const h = height || 0;
  const w = width || 0;
  if (w >= 7680 || h >= 4320) return '8K UHD';
  if (w >= 3840 || h >= 2160) return '4K UHD';
  if (w >= 2560 || h >= 1440) return '1440p QHD';
  if (w >= 1920 || h >= 1080) return '1080p FHD';
  if (w >= 1280 || h >= 720) return '720p HD';
  if (h >= 480) return '480p SD';
  if (h >= 360) return '360p';
  if (h > 0) return `${h}p`;
  return null;
}

export function guessMimeTypeForCodec(codec: DecodedCodecInfo): string {
  if (codec.kind === 'video') return `video/mp4; codecs="${codec.raw}"`;
  if (codec.kind === 'audio') return `audio/mp4; codecs="${codec.raw}"`;
  return `application/mp4; codecs="${codec.raw}"`;
}
