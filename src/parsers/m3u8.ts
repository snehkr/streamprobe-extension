import type {
  DecodedPSSH,
  DRMSystemName,
  M3U8DateRange,
  M3U8KeyInfo,
  M3U8Manifest,
  M3U8MediaTrack,
  M3U8Segment,
  M3U8Stream,
} from '../types/index.ts';
import { decodePsshInput, identifyDRMSystem } from '../drm/pssh.ts';

function parseAttributes(attrString: string): Record<string, string> {
  const result: Record<string, string> = {};
  const regex = /([A-Z0-9-]+)=("[^"]*"|[^,]*)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(attrString)) !== null) {
    let val = match[2].trim();
    if (val.startsWith('"') && val.endsWith('"')) {
      val = val.slice(1, -1);
    }
    result[match[1]] = val;
  }
  return result;
}

function resolveUrl(baseUrl: string, uri: string): string {
  if (!uri) return '';
  if (uri.startsWith('http://') || uri.startsWith('https://') || uri.startsWith('data:') || uri.startsWith('skd://')) {
    return uri;
  }
  try {
    return new URL(uri, baseUrl).href;
  } catch {
    return uri;
  }
}

function parseKeyInfo(
  tag: 'EXT-X-KEY' | 'EXT-X-SESSION-KEY',
  attrs: Record<string, string>,
  baseUrl: string
): M3U8KeyInfo {
  const method = attrs['METHOD'] || 'NONE';
  const uri = attrs['URI'];
  const keyFormat = attrs['KEYFORMAT'];

  let system: DRMSystemName = 'Unknown';
  if (method === 'NONE') {
    system = 'Unknown';
  } else if (keyFormat) {
    system = identifyDRMSystem(keyFormat);
  } else if (uri?.startsWith('skd://')) {
    system = 'FairPlay';
  } else if (method === 'AES-128') {
    system = 'AES-128';
  } else if (method.startsWith('SAMPLE-AES')) {
    system = 'SAMPLE-AES';
  }

  let psshBase64: string | undefined;
  let decodedPssh: DecodedPSSH | undefined;
  let fairplaySkd: string | undefined;

  if (uri) {
    if (uri.startsWith('data:') && uri.includes(';base64,')) {
      psshBase64 = uri.split(';base64,')[1]?.trim();
      if (psshBase64) {
        try {
          decodedPssh = decodePsshInput(psshBase64, 'hls_manifest', baseUrl);
          decodedPssh.keyFormat = keyFormat;
          if (system === 'Unknown' && decodedPssh.system !== 'Unknown') {
            system = decodedPssh.system;
          }
        } catch {
          // leave undefined
        }
      }
    } else if (uri.startsWith('skd://')) {
      fairplaySkd = uri;
      system = 'FairPlay';
    }
  }

  return {
    tag,
    METHOD: method,
    URI: uri,
    IV: attrs['IV'],
    KEYFORMAT: keyFormat,
    KEYFORMATVERSIONS: attrs['KEYFORMATVERSIONS'],
    KEYID: attrs['KEYID'],
    system,
    psshBase64,
    decodedPssh,
    fairplaySkd,
  };
}

export function parseM3U8(content: string, baseUrl: string): M3U8Manifest {
  const lines = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length === 0 || !lines[0].includes('#EXTM3U')) {
    throw new Error('Invalid M3U8 manifest (missing #EXTM3U header)');
  }

  const manifest: M3U8Manifest = {
    format: 'hls',
    isMaster: false,
    isLive: !content.includes('#EXT-X-ENDLIST'),
    independentSegments: false,
    totalDuration: 0,
    segmentCount: 0,
    hasEndList: content.includes('#EXT-X-ENDLIST'),
    hasByteRange: false,
    hasLLHLS: false,
    mapUris: [],
    streams: [],
    iframeStreams: [],
    mediaTracks: [],
    keys: [],
    segments: [],
    dateRanges: [],
    discontinuityCount: 0,
    hasDRM: false,
    drmSystems: [],
    extractedPssh: [],
  };

  let pendingDuration: number | null = null;
  let pendingTitle: string | undefined;
  let pendingByteRange: string | undefined;
  let pendingDiscontinuity = false;
  let pendingProgramDateTime: string | undefined;
  let activeKeyIndex: number | undefined;
  let segCounter = 0;

  const drmSet = new Set<DRMSystemName>();
  const psshSeen = new Set<string>();

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (line.startsWith('#EXT-X-VERSION:')) {
      manifest.version = parseInt(line.split(':')[1], 10);
    } else if (line.startsWith('#EXT-X-PLAYLIST-TYPE:')) {
      manifest.playlistType = line.split(':')[1]?.trim();
    } else if (line.startsWith('#EXT-X-TARGETDURATION:')) {
      manifest.targetDuration = parseFloat(line.split(':')[1]);
    } else if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) {
      manifest.mediaSequence = parseInt(line.split(':')[1], 10);
    } else if (line.startsWith('#EXT-X-DISCONTINUITY-SEQUENCE:')) {
      manifest.discontinuitySequence = parseInt(line.split(':')[1], 10);
    } else if (line === '#EXT-X-INDEPENDENT-SEGMENTS') {
      manifest.independentSegments = true;
    } else if (line.startsWith('#EXT-X-START:')) {
      const attrs = parseAttributes(line.slice(line.indexOf(':') + 1));
      if (attrs['TIME-OFFSET']) manifest.startOffset = parseFloat(attrs['TIME-OFFSET']);
    } else if (line.startsWith('#EXT-X-SERVER-CONTROL:')) {
      manifest.hasLLHLS = true;
      manifest.serverControl = parseAttributes(line.slice(line.indexOf(':') + 1));
    } else if (line.startsWith('#EXT-X-PART-INF:')) {
      manifest.hasLLHLS = true;
      manifest.partInf = parseAttributes(line.slice(line.indexOf(':') + 1));
    } else if (line.startsWith('#EXT-X-PART:')) {
      manifest.hasLLHLS = true;
    } else if (line.startsWith('#EXT-X-PRELOAD-HINT:')) {
      manifest.hasLLHLS = true;
    } else if (line.startsWith('#EXT-X-MAP:')) {
      const attrs = parseAttributes(line.slice(line.indexOf(':') + 1));
      if (attrs['URI']) {
        manifest.mapUris.push(resolveUrl(baseUrl, attrs['URI']));
      }
    } else if (line.startsWith('#EXT-X-MEDIA:')) {
      manifest.isMaster = true;
      const attrs = parseAttributes(line.slice(line.indexOf(':') + 1));
      const track: M3U8MediaTrack = {
        type: attrs['TYPE'] || 'UNKNOWN',
        groupId: attrs['GROUP-ID'] || '',
        name: attrs['NAME'] || '',
        language: attrs['LANGUAGE'],
        assocLanguage: attrs['ASSOC-LANGUAGE'],
        isDefault: attrs['DEFAULT'] === 'YES',
        autoselect: attrs['AUTOSELECT'] === 'YES',
        forced: attrs['FORCED'] === 'YES',
        channels: attrs['CHANNELS'],
        characteristics: attrs['CHARACTERISTICS'],
        uri: attrs['URI'],
        url: attrs['URI'] ? resolveUrl(baseUrl, attrs['URI']) : undefined,
      };
      manifest.mediaTracks.push(track);
    } else if (line.startsWith('#EXT-X-STREAM-INF:')) {
      manifest.isMaster = true;
      const attrs = parseAttributes(line.slice(18));
      // Find next non-comment line for the URI
      let nextIdx = i + 1;
      while (nextIdx < lines.length && lines[nextIdx].startsWith('#')) {
        nextIdx++;
      }
      const uri = lines[nextIdx] || '';
      const res = attrs['RESOLUTION'];
      let width: number | undefined;
      let height: number | undefined;
      if (res && res.includes('x')) {
        const [w, h] = res.split('x').map((n) => parseInt(n, 10));
        if (!isNaN(w) && !isNaN(h)) {
          width = w;
          height = h;
        }
      }
      const stream: M3U8Stream = {
        bandwidth: parseInt(attrs['BANDWIDTH'] || '0', 10),
        averageBandwidth: attrs['AVERAGE-BANDWIDTH'] ? parseInt(attrs['AVERAGE-BANDWIDTH'], 10) : undefined,
        resolution: res,
        width,
        height,
        frameRate: attrs['FRAME-RATE'] ? parseFloat(attrs['FRAME-RATE']) : undefined,
        codecs: attrs['CODECS'],
        audioGroup: attrs['AUDIO'],
        videoGroup: attrs['VIDEO'],
        subtitlesGroup: attrs['SUBTITLES'],
        closedCaptionsGroup: attrs['CLOSED-CAPTIONS'],
        videoRange: attrs['VIDEO-RANGE'],
        hdcpLevel: attrs['HDCP-LEVEL'],
        score: attrs['SCORE'] ? parseFloat(attrs['SCORE']) : undefined,
        uri,
        url: resolveUrl(baseUrl, uri),
      };
      manifest.streams.push(stream);
      if (uri) i = nextIdx;
    } else if (line.startsWith('#EXT-X-I-FRAME-STREAM-INF:')) {
      manifest.isMaster = true;
      const attrs = parseAttributes(line.slice(line.indexOf(':') + 1));
      const res = attrs['RESOLUTION'];
      let width: number | undefined;
      let height: number | undefined;
      if (res && res.includes('x')) {
        const [w, h] = res.split('x').map((n) => parseInt(n, 10));
        if (!isNaN(w) && !isNaN(h)) {
          width = w;
          height = h;
        }
      }
      const uri = attrs['URI'] || '';
      manifest.iframeStreams.push({
        bandwidth: parseInt(attrs['BANDWIDTH'] || '0', 10),
        resolution: res,
        width,
        height,
        codecs: attrs['CODECS'],
        videoRange: attrs['VIDEO-RANGE'],
        uri,
        url: resolveUrl(baseUrl, uri),
      });
    } else if (line.startsWith('#EXT-X-KEY:') || line.startsWith('#EXT-X-SESSION-KEY:')) {
      const tag = line.startsWith('#EXT-X-SESSION-KEY:') ? 'EXT-X-SESSION-KEY' : 'EXT-X-KEY';
      const attrs = parseAttributes(line.slice(line.indexOf(':') + 1));
      const info = parseKeyInfo(tag, attrs, baseUrl);
      manifest.keys.push(info);
      activeKeyIndex = info.METHOD === 'NONE' ? undefined : manifest.keys.length - 1;
      if (info.METHOD !== 'NONE') {
        manifest.hasDRM = true;
        if (info.system !== 'Unknown') drmSet.add(info.system);
        if (info.decodedPssh && !psshSeen.has(info.decodedPssh.psshBase64)) {
          psshSeen.add(info.decodedPssh.psshBase64);
          manifest.extractedPssh.push(info.decodedPssh);
        }
      }
    } else if (line.startsWith('#EXT-X-DISCONTINUITY')) {
      pendingDiscontinuity = true;
      manifest.discontinuityCount++;
    } else if (line.startsWith('#EXT-X-PROGRAM-DATE-TIME:')) {
      pendingProgramDateTime = line.slice('#EXT-X-PROGRAM-DATE-TIME:'.length).trim();
    } else if (line.startsWith('#EXT-X-BYTERANGE:')) {
      pendingByteRange = line.slice('#EXT-X-BYTERANGE:'.length).trim();
      manifest.hasByteRange = true;
    } else if (line.startsWith('#EXT-X-DATERANGE:')) {
      const attrs = parseAttributes(line.slice(line.indexOf(':') + 1));
      const dr: M3U8DateRange = {
        id: attrs['ID'] || `dr-${manifest.dateRanges.length}`,
        class: attrs['CLASS'],
        startDate: attrs['START-DATE'],
        endDate: attrs['END-DATE'],
        duration: attrs['DURATION'] ? parseFloat(attrs['DURATION']) : undefined,
        plannedDuration: attrs['PLANNED-DURATION'] ? parseFloat(attrs['PLANNED-DURATION']) : undefined,
        scte35Out: attrs['SCTE35-OUT'],
        scte35In: attrs['SCTE35-IN'],
        scte35Cmd: attrs['SCTE35-CMD'],
        raw: attrs,
      };
      manifest.dateRanges.push(dr);
    } else if (line.startsWith('#EXTINF:')) {
      const rest = line.slice(8);
      const commaIdx = rest.indexOf(',');
      const durStr = commaIdx !== -1 ? rest.slice(0, commaIdx) : rest;
      pendingDuration = parseFloat(durStr);
      pendingTitle = commaIdx !== -1 ? rest.slice(commaIdx + 1).trim() || undefined : undefined;
    } else if (!line.startsWith('#') && pendingDuration !== null) {
      const dur = isNaN(pendingDuration) ? 0 : pendingDuration;
      manifest.totalDuration += dur;
      manifest.segmentCount++;

      // Cap stored segment detail list to 200 for performance while keeping accurate totals
      if (manifest.segments.length < 200) {
        const seg: M3U8Segment = {
          index: (manifest.mediaSequence ?? 0) + segCounter,
          duration: dur,
          title: pendingTitle,
          uri: line,
          url: resolveUrl(baseUrl, line),
          byteRange: pendingByteRange,
          discontinuity: pendingDiscontinuity || undefined,
          programDateTime: pendingProgramDateTime,
          keyIndex: activeKeyIndex,
        };
        manifest.segments.push(seg);
      }
      segCounter++;
      pendingDuration = null;
      pendingTitle = undefined;
      pendingByteRange = undefined;
      pendingDiscontinuity = false;
      pendingProgramDateTime = undefined;
    }
  }

  // Sort streams descending by bandwidth
  manifest.streams.sort((a, b) => b.bandwidth - a.bandwidth);

  if (manifest.segments.length > 0) {
    const durs = manifest.segments.map((s) => s.duration).filter((d) => d > 0);
    if (durs.length > 0) {
      manifest.avgSegmentDuration = durs.reduce((a, b) => a + b, 0) / durs.length;
      manifest.minSegmentDuration = Math.min(...durs);
      manifest.maxSegmentDuration = Math.max(...durs);
    }
  }

  manifest.drmSystems = Array.from(drmSet);
  if (manifest.isMaster) {
    manifest.isLive = false;
  }

  return manifest;
}
