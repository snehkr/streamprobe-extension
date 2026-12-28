import type { NetworkEvent } from '../types/index.ts';
import { isSensitiveHeader, maskSecret } from './tokens.ts';
import { base64ToBytes, decodeUtf8Safe } from './binary.ts';

export function redactEvent(evt: NetworkEvent): NetworkEvent {
  return {
    ...evt,
    requestHeaders: evt.requestHeaders.map((h) =>
      isSensitiveHeader(h.name) && h.value ? { name: h.name, value: maskSecret(h.value) } : h
    ),
    responseHeaders: evt.responseHeaders.map((h) =>
      isSensitiveHeader(h.name) && h.value ? { name: h.name, value: maskSecret(h.value) } : h
    ),
    url: redactUrlParams(evt.url),
  };
}

function redactUrlParams(urlStr: string): string {
  try {
    const u = new URL(urlStr);
    const sensitive = ['token', 'jwt', 'auth', 'sig', 'signature', 'hdnts', 'hdnea', 'apikey', 'api_key', 'x-amz-signature', 'x-goog-signature'];
    for (const key of Array.from(u.searchParams.keys())) {
      if (sensitive.some((s) => key.toLowerCase().includes(s))) {
        const val = u.searchParams.get(key) || '';
        u.searchParams.set(key, maskSecret(val));
      }
    }
    return u.toString();
  } catch {
    return urlStr;
  }
}

export function exportAsJSON(events: NetworkEvent[], redact: boolean): string {
  const payload = {
    tool: 'StreamProbe',
    schemaVersion: '2.0',
    exportedAt: new Date().toISOString(),
    redacted: redact,
    eventCount: events.length,
    events: redact ? events.map(redactEvent) : events,
  };
  return JSON.stringify(payload, null, 2);
}

export function exportAsHAR(events: NetworkEvent[], redact: boolean): string {
  const entries = events.map((raw) => {
    const evt = redact ? redactEvent(raw) : raw;
    const reqHeaders = evt.requestHeaders.map((h) => ({ name: h.name, value: h.value || '' }));
    const resHeaders = evt.responseHeaders.map((h) => ({ name: h.name, value: h.value || '' }));
    const contentType =
      evt.requestHeaders.find((h) => h.name.toLowerCase() === 'content-type')?.value || '';
    const resMime =
      evt.mimeType ||
      evt.responseHeaders.find((h) => h.name.toLowerCase() === 'content-type')?.value ||
      'application/octet-stream';

    return {
      startedDateTime: new Date(evt.timestamp).toISOString(),
      time: Math.round(evt.durationMs ?? 0),
      _streamprobeType: evt.requestType,
      _streamprobeDrmSystem: evt.drmSystemHint,
      request: {
        method: evt.method,
        url: evt.url,
        httpVersion: 'HTTP/1.1',
        headers: reqHeaders,
        queryString: (() => {
          try {
            const arr: { name: string; value: string }[] = [];
            new URL(evt.url).searchParams.forEach((value, name) => arr.push({ name, value }));
            return arr;
          } catch {
            return [];
          }
        })(),
        headersSize: -1,
        bodySize: evt.requestBodySize ?? (evt.requestBody ? evt.requestBody.length : 0),
        ...(evt.requestBody
          ? {
              postData: {
                mimeType: contentType || 'application/octet-stream',
                text: evt.requestBody,
              },
            }
          : {}),
      },
      response: {
        status: evt.statusCode ?? 0,
        statusText: evt.statusText || (evt.failed ? evt.errorText || 'Failed' : ''),
        httpVersion: 'HTTP/1.1',
        headers: resHeaders,
        content: {
          size: evt.responseSize ?? 0,
          mimeType: resMime,
          ...(evt.rawManifest
            ? { text: evt.rawManifest }
            : evt.responseBody
            ? {
                text: evt.responseBody,
                encoding: evt.responseBodyEncoding === 'base64' ? 'base64' : undefined,
              }
            : {}),
        },
        redirectURL: '',
        headersSize: -1,
        bodySize: evt.transferSize ?? evt.responseSize ?? -1,
      },
      cache: {},
      timings: {
        blocked: evt.timings?.blocked ?? -1,
        dns: evt.timings?.dns ?? -1,
        connect: evt.timings?.connect ?? -1,
        ssl: evt.timings?.ssl ?? -1,
        send: evt.timings?.send ?? 0,
        wait: evt.timings?.wait ?? Math.round(evt.durationMs ?? 0),
        receive: evt.timings?.receive ?? 0,
      },
    };
  });

  return JSON.stringify(
    {
      log: {
        version: '1.2',
        creator: { name: 'StreamProbe', version: '2.0.0' },
        entries,
      },
    },
    null,
    2
  );
}

export function importSessionData(jsonText: string): NetworkEvent[] {
  const parsed = JSON.parse(jsonText);

  // StreamProbe v2 format
  if (parsed && Array.isArray(parsed.events)) {
    return parsed.events as NetworkEvent[];
  }

  // StreamProbe v1 flat array format
  if (Array.isArray(parsed)) {
    return parsed.map((item, idx) => ({
      requestId: item.requestId || `import-${idx}`,
      tabId: item.tabId ?? -1,
      url: item.url || '',
      method: item.method || 'GET',
      timestamp: item.timestamp || Date.now(),
      requestType: item.requestType || 'other',
      statusCode: item.statusCode,
      requestHeaders: item.requestHeaders || [],
      responseHeaders: item.responseHeaders || [],
      requestBody: item.requestBody,
      parsedManifest: item.parsedManifest,
      rawManifest: item.rawManifest,
      responseBody: item.responseBody,
      durationMs: item.durationMs,
      responseSize: item.responseSize,
    })) as NetworkEvent[];
  }

  // HAR 1.2 format
  if (parsed?.log?.entries && Array.isArray(parsed.log.entries)) {
    return parsed.log.entries.map((entry: Record<string, unknown>, idx: number) => {
      const req = (entry.request || {}) as Record<string, unknown>;
      const res = (entry.response || {}) as Record<string, unknown>;
      const content = (res.content || {}) as Record<string, unknown>;
      const postData = (req.postData || {}) as Record<string, unknown>;
      const url = String(req.url || '');
      const urlLower = url.toLowerCase();
      let requestType: NetworkEvent['requestType'] = 'other';
      if (typeof entry._streamprobeType === 'string') {
        requestType = entry._streamprobeType as NetworkEvent['requestType'];
      } else if (urlLower.includes('.m3u8')) requestType = 'hls_manifest';
      else if (urlLower.includes('.mpd')) requestType = 'dash_manifest';
      else if (urlLower.includes('license') || urlLower.includes('widevine') || urlLower.includes('playready') || urlLower.includes('fairplay')) {
        requestType = 'drm_request';
      } else if (/\.(ts|m4s|cmfv|cmfa)(\?|$)/i.test(urlLower)) {
        requestType = 'media_segment';
      }

      return {
        requestId: `har-${idx}-${Date.now()}`,
        tabId: -1,
        url,
        method: String(req.method || 'GET'),
        timestamp: entry.startedDateTime ? Date.parse(String(entry.startedDateTime)) : Date.now(),
        requestType,
        statusCode: typeof res.status === 'number' ? res.status : undefined,
        statusText: res.statusText ? String(res.statusText) : undefined,
        mimeType: content.mimeType ? String(content.mimeType) : undefined,
        requestHeaders: Array.isArray(req.headers) ? req.headers : [],
        responseHeaders: Array.isArray(res.headers) ? res.headers : [],
        requestBody: postData.text ? String(postData.text) : null,
        responseBody: content.text ? String(content.text) : null,
        responseBodyEncoding: content.encoding === 'base64' ? 'base64' : 'text',
        responseSize: typeof content.size === 'number' ? content.size : undefined,
        durationMs: typeof entry.time === 'number' ? entry.time : undefined,
      } as NetworkEvent;
    });
  }

  throw new Error('Unrecognized file format. Expected StreamProbe JSON or HAR 1.2.');
}

export function triggerDownload(filename: string, content: string, mime = 'application/json') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

const SKIP_CURL_HEADERS = new Set(['content-length', 'host', 'connection', 'accept-encoding']);

function escapeSingleQuote(s: string): string {
  return s.replace(/'/g, `'\\''`);
}

export function generateCurl(evt: NetworkEvent, redact: boolean): string {
  const target = redact ? redactEvent(evt) : evt;
  const parts: string[] = [`curl -X ${target.method} '${escapeSingleQuote(target.url)}'`];

  for (const h of target.requestHeaders || []) {
    if (!h.value || SKIP_CURL_HEADERS.has(h.name.toLowerCase()) || h.name.startsWith(':')) continue;
    parts.push(`  -H '${escapeSingleQuote(`${h.name}: ${h.value}`)}'`);
  }

  if (target.requestBody && target.method !== 'GET' && target.method !== 'HEAD') {
    if (target.requestBodyEncoding === 'base64') {
      parts.push(`  --data-binary "$(echo '${escapeSingleQuote(target.requestBody.slice(0, 4096))}' | base64 -d)"`);
    } else {
      parts.push(`  --data-raw '${escapeSingleQuote(target.requestBody)}'`);
    }
  }

  return parts.join(' \\\n');
}

export function generateFetchSnippet(evt: NetworkEvent, redact: boolean): string {
  const target = redact ? redactEvent(evt) : evt;
  const headers: Record<string, string> = {};
  for (const h of target.requestHeaders || []) {
    if (!h.value || ['host', 'content-length', 'origin', 'referer', 'user-agent'].includes(h.name.toLowerCase()) || h.name.startsWith(':')) {
      continue;
    }
    headers[h.name] = h.value;
  }

  let bodyLine = '';
  if (target.requestBody && target.method !== 'GET' && target.method !== 'HEAD') {
    if (target.requestBodyEncoding === 'base64') {
      bodyLine = `\n  body: Uint8Array.from(atob(${JSON.stringify(target.requestBody)}), c => c.charCodeAt(0)),`;
    } else {
      bodyLine = `\n  body: ${JSON.stringify(target.requestBody)},`;
    }
  }

  return `const response = await fetch(${JSON.stringify(target.url)}, {\n  method: ${JSON.stringify(target.method)},\n  headers: ${JSON.stringify(headers, null, 2).replace(/\n/g, '\n  ')},${bodyLine}\n});\nconst buffer = await response.arrayBuffer();\nconsole.log(response.status, buffer.byteLength, 'bytes');`;
}

export function generateShakaConfig(manifestUrl: string, licenseEvt: NetworkEvent | undefined, redact: boolean): string {
  const drmBlock = licenseEvt
    ? (() => {
        const target = redact ? redactEvent(licenseEvt) : licenseEvt;
        const ks =
          target.drmSystemHint === 'PlayReady' || target.url.toLowerCase().includes('playready')
            ? 'com.microsoft.playready'
            : target.drmSystemHint === 'FairPlay' || target.url.toLowerCase().includes('fairplay')
            ? 'com.apple.fps.1_0'
            : target.drmSystemHint === 'ClearKey' || target.url.toLowerCase().includes('clearkey')
            ? 'org.w3.clearkey'
            : 'com.widevine.alpha';
        const customHeaders = target.requestHeaders
          .filter((h) => h.value && isSensitiveHeader(h.name))
          .reduce<Record<string, string>>((acc, h) => {
            acc[h.name] = h.value!;
            return acc;
          }, {});

        const filterCode =
          Object.keys(customHeaders).length > 0
            ? `\nplayer.getNetworkingEngine().registerRequestFilter((type, request) => {\n  if (type === shaka.net.NetworkingEngine.RequestType.LICENSE) {\n${Object.entries(customHeaders)
                .map(([k, v]) => `    request.headers[${JSON.stringify(k)}] = ${JSON.stringify(v)};`)
                .join('\n')}\n  }\n});\n`
            : '';

        return `player.configure({\n  drm: {\n    servers: {\n      ${JSON.stringify(ks)}: ${JSON.stringify(target.url)},\n    },\n  },\n});\n${filterCode}`;
      })()
    : '';

  return `// Shaka Player Configuration (generated by StreamProbe)\nconst player = new shaka.Player(videoElement);\n${drmBlock}await player.load(${JSON.stringify(manifestUrl || '<MANIFEST_URL>')});`;
}

export function generateDashJsConfig(manifestUrl: string, licenseEvt: NetworkEvent | undefined, redact: boolean): string {
  if (!licenseEvt) {
    return `// dash.js Configuration (generated by StreamProbe)\nconst player = dashjs.MediaPlayer().create();\nplayer.initialize(videoElement, ${JSON.stringify(manifestUrl || '<MPD_URL>')}, true);`;
  }
  const target = redact ? redactEvent(licenseEvt) : licenseEvt;
  const ks =
    target.drmSystemHint === 'PlayReady' || target.url.toLowerCase().includes('playready')
      ? 'com.microsoft.playready'
      : target.drmSystemHint === 'ClearKey' || target.url.toLowerCase().includes('clearkey')
      ? 'org.w3.clearkey'
      : 'com.widevine.alpha';

  const authHeaders = target.requestHeaders
    .filter((h) => h.value && isSensitiveHeader(h.name))
    .reduce<Record<string, string>>((acc, h) => {
      acc[h.name] = h.value!;
      return acc;
    }, {});

  return `// dash.js Configuration (generated by StreamProbe)\nconst player = dashjs.MediaPlayer().create();\nplayer.setProtectionData({\n  ${JSON.stringify(ks)}: {\n    serverURL: ${JSON.stringify(target.url)},\n    httpRequestHeaders: ${JSON.stringify(authHeaders, null, 2).replace(/\n/g, '\n    ')},\n  },\n});\nplayer.initialize(videoElement, ${JSON.stringify(manifestUrl || '<MPD_URL>')}, true);`;
}

export function generateHlsJsConfig(manifestUrl: string, redact: boolean, licenseEvt?: NetworkEvent): string {
  const safeUrl = redact ? redactUrlParams(manifestUrl) : manifestUrl;
  const drmLine = licenseEvt
    ? `\n  emeEnabled: true,\n  drmSystems: {\n    'com.widevine.alpha': {\n      licenseUrl: ${JSON.stringify(redact ? redactEvent(licenseEvt).url : licenseEvt.url)},\n    },\n  },`
    : '';
  return `// HLS.js Configuration (generated by StreamProbe)\nconst hls = new Hls({${drmLine}\n  enableWorker: true,\n  lowLatencyMode: true,\n});\nhls.loadSource(${JSON.stringify(safeUrl || '<M3U8_URL>')});\nhls.attachMedia(videoElement);`;
}

export function generateFfmpegCommand(manifestUrl: string, redact: boolean): string {
  const safeUrl = redact ? redactUrlParams(manifestUrl) : manifestUrl;
  return `ffprobe -v error -show_format -show_streams -print_format json '${escapeSingleQuote(safeUrl)}'`;
}

export function decodeRequestBodyPreview(evt: NetworkEvent): string {
  if (!evt.requestBody) return '';
  if (evt.requestBodyEncoding === 'base64') {
    try {
      return decodeUtf8Safe(base64ToBytes(evt.requestBody));
    } catch {
      return evt.requestBody;
    }
  }
  return evt.requestBody;
}
