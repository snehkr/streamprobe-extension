import type { ParsedManifest, StreamRequestType } from '../types/index.ts';
import { parseM3U8 } from './m3u8.ts';
import { parseMPD } from './mpd.ts';
import { parseISM } from './ism.ts';

export { parseM3U8, parseMPD, parseISM };

export function detectManifestType(content: string, url?: string): StreamRequestType | null {
  const trimmed = content.trimStart();
  if (trimmed.startsWith('#EXTM3U')) return 'hls_manifest';
  if (trimmed.includes('<MPD')) return 'dash_manifest';
  if (trimmed.includes('<SmoothStreamingMedia')) return 'ism_manifest';

  if (url) {
    const l = url.toLowerCase();
    if (l.includes('.m3u8') || l.includes('.m3u')) return 'hls_manifest';
    if (l.includes('.mpd')) return 'dash_manifest';
    if (l.includes('.ism/manifest')) return 'ism_manifest';
  }
  return null;
}

export function parseAnyManifest(content: string, url = 'https://local.manifest/stream'): ParsedManifest {
  const detected = detectManifestType(content, url);
  if (detected === 'hls_manifest') return parseM3U8(content, url);
  if (detected === 'dash_manifest') return parseMPD(content, url);
  if (detected === 'ism_manifest') return parseISM(content, url);
  throw new Error('Unrecognized manifest format. Paste an HLS (#EXTM3U), DASH (<MPD>), or Smooth Streaming (<SmoothStreamingMedia>) manifest.');
}
