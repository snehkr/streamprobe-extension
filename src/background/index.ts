import type {
  DRMSystemName,
  ExtensionSettings,
  HttpHeader,
  NetworkEvent,
  StreamRequestType,
} from '../types/index.ts';
import { DEFAULT_SETTINGS } from '../types/index.ts';
import { analyzeInitSegment } from '../drm/pssh.ts';
import { detectDRMSystemFromUrl } from '../drm/registry.ts';
import { detectManifestType, parseAnyManifest } from '../parsers/index.ts';
import { base64ToBytes, bytesToBase64, decodeUtf8Safe, isMostlyPrintableAscii } from '../utils/binary.ts';

const FILTER = { urls: ['<all_urls>'] };
const MAX_CRITICAL_PER_TAB = 160;
const MAX_RAW_TEXT = 500_000;
const SESSION_KEY = 'streamprobe_tab_history_v2';
const SETTINGS_KEY = 'streamprobe_settings_v2';

// Connected DevTools panel ports keyed by inspected tabId
const panelPorts = new Map<number, chrome.runtime.Port>();

// Per-tab event history
const tabHistories = new Map<number, NetworkEvent[]>();

// In-flight request tracking
interface ActiveRequest extends NetworkEvent {
  headersReceivedAt?: number;
}
const activeRequests = new Map<string, ActiveRequest>();

let settings: ExtensionSettings = { ...DEFAULT_SETTINGS };
let persistTimer: ReturnType<typeof setTimeout> | null = null;

// Load persisted state on worker wake-up
chrome.storage.local.get([SETTINGS_KEY, 'autoSaveJSON'], (res) => {
  if (res[SETTINGS_KEY]) {
    settings = { ...DEFAULT_SETTINGS, ...(res[SETTINGS_KEY] as Partial<ExtensionSettings>) };
  } else if (res.autoSaveJSON !== undefined) {
    settings.autoSaveJSON = Boolean(res.autoSaveJSON);
  }
});

const sessionStore = chrome.storage.session ?? chrome.storage.local;
sessionStore.get([SESSION_KEY], (res) => {
  const saved = res[SESSION_KEY] as Record<string, NetworkEvent[]> | undefined;
  if (saved && typeof saved === 'object') {
    for (const [k, v] of Object.entries(saved)) {
      const tid = Number(k);
      if (!isNaN(tid) && Array.isArray(v)) {
        tabHistories.set(tid, v);
      }
    }
  }
});

function schedulePersist() {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    const obj: Record<string, NetworkEvent[]> = {};
    for (const [tid, list] of tabHistories.entries()) {
      // Keep storage lightweight by stripping huge raw manifests from session cache if needed
      obj[String(tid)] = list.map((e) => ({
        ...e,
        rawManifest: e.rawManifest && e.rawManifest.length > 120_000 ? e.rawManifest.slice(0, 120_000) : e.rawManifest,
      }));
    }
    sessionStore.set({ [SESSION_KEY]: obj }).catch?.(() => {});
    if (settings.autoSaveJSON) {
      chrome.storage.local.set({ streamprobe_history: getAllEventsFlat() }).catch?.(() => {});
    }
  }, 450);
}

function getAllEventsFlat(): NetworkEvent[] {
  const all: NetworkEvent[] = [];
  for (const list of tabHistories.values()) {
    all.push(...list);
  }
  all.sort((a, b) => a.timestamp - b.timestamp);
  return all;
}

function getTabEvents(tabId: number): NetworkEvent[] {
  if (tabId >= 0) return tabHistories.get(tabId) || [];
  return getAllEventsFlat();
}

function isCriticalType(type: StreamRequestType): boolean {
  return (
    type === 'hls_manifest' ||
    type === 'dash_manifest' ||
    type === 'ism_manifest' ||
    type === 'drm_request' ||
    type === 'drm_request_potential' ||
    type === 'drm_key' ||
    type === 'init_segment'
  );
}

function pushEventToTab(tabId: number, evt: NetworkEvent) {
  let list = tabHistories.get(tabId);
  if (!list) {
    list = [];
    tabHistories.set(tabId, list);
  }
  const existingIdx = list.findIndex((e) => e.requestId === evt.requestId);
  if (existingIdx !== -1) {
    list[existingIdx] = evt;
  } else {
    list.push(evt);
  }

  // Priority retention: never let media segments evict manifests or DRM license events
  const critical: NetworkEvent[] = [];
  const regular: NetworkEvent[] = [];
  for (const item of list) {
    if (isCriticalType(item.requestType)) critical.push(item);
    else regular.push(item);
  }

  const trimmedCritical = critical.length > MAX_CRITICAL_PER_TAB ? critical.slice(-MAX_CRITICAL_PER_TAB) : critical;
  const trimmedRegular = regular.length > settings.maxSegments ? regular.slice(-settings.maxSegments) : regular;
  const merged = [...trimmedCritical, ...trimmedRegular].sort((a, b) => a.timestamp - b.timestamp);
  tabHistories.set(tabId, merged);
  schedulePersist();
}

function broadcastEvent(tabId: number, type: 'network_event' | 'network_event_update', data: NetworkEvent) {
  const payload = { type, data, tabId };
  const port = panelPorts.get(tabId);
  if (port) {
    try {
      port.postMessage(payload);
    } catch {
      panelPorts.delete(tabId);
    }
  }
  chrome.runtime.sendMessage(payload).catch(() => {});
}

function getHeader(headers: HttpHeader[], name: string): string | undefined {
  const lower = name.toLowerCase();
  return headers.find((h) => h.name.toLowerCase() === lower)?.value;
}

function concatRawBodyParts(raw: chrome.webRequest.UploadData[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (const part of raw) {
    if (part.bytes) {
      const arr = new Uint8Array(part.bytes);
      chunks.push(arr);
      total += arr.byteLength;
    }
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function classifyRequest(
  url: string,
  method: string,
  reqHeaders: HttpHeader[],
  resHeaders: HttpHeader[],
  contentLength?: number
): { requestType: StreamRequestType | null; drmSystemHint?: DRMSystemName } {
  const urlLower = url.toLowerCase();
  let pathname = urlLower;
  try {
    pathname = new URL(url).pathname.toLowerCase();
  } catch {
    // fallback to full lowercase url
  }

  const resCt = (getHeader(resHeaders, 'content-type') || '').toLowerCase();
  const soapAction = (getHeader(reqHeaders, 'soapaction') || '').toLowerCase();

  // 1. Manifests
  if (
    pathname.endsWith('.m3u8') ||
    pathname.endsWith('.m3u') ||
    resCt.includes('mpegurl')
  ) {
    return { requestType: 'hls_manifest' };
  }
  if (pathname.endsWith('.mpd') || resCt.includes('dash+xml')) {
    return { requestType: 'dash_manifest' };
  }
  if (pathname.includes('.ism/manifest') || resCt.includes('ms-sstr+xml')) {
    return { requestType: 'ism_manifest' };
  }

  // 2. DRM License Requests
  const hasDrmVendorHeader = Boolean(
    getHeader(reqHeaders, 'x-axdrm-message') ||
      getHeader(reqHeaders, 'pallycon-customdata-v2') ||
      getHeader(reqHeaders, 'nv-authorizations') ||
      getHeader(reqHeaders, 'x-dt-auth-token') ||
      getHeader(reqHeaders, 'x-vudrm-token') ||
      soapAction.includes('acquirelicense') ||
      soapAction.includes('playready')
  );

  const drmUrlPattern =
    /(widevine|playready|fairplay|clearkey|clear-key|\/drm\b|license|acquire|rightsmanager|getlicense|keydelivery|cenc|drmtoday|axdrm|pallycon|ezdrm|buydrm|vudrm|expressplay|\/ksm\b|\/fps\b|\/key(s|\/|$|\?))/i;

  if (hasDrmVendorHeader || drmUrlPattern.test(urlLower)) {
    const hint = soapAction.includes('playready')
      ? 'PlayReady'
      : detectDRMSystemFromUrl(url);
    return { requestType: 'drm_request', drmSystemHint: hint };
  }

  // 3. HLS / static encryption keys
  if (pathname.endsWith('.key') || urlLower.startsWith('skd://')) {
    return { requestType: 'drm_key', drmSystemHint: urlLower.startsWith('skd://') ? 'FairPlay' : 'AES-128' };
  }

  // 4. Init Segments
  const isMp4Family =
    pathname.endsWith('.mp4') ||
    pathname.endsWith('.m4s') ||
    pathname.endsWith('.cmfv') ||
    pathname.endsWith('.cmfa') ||
    pathname.endsWith('.m4v') ||
    pathname.endsWith('.m4a');

  if (
    isMp4Family &&
    (/init|header|setup|_0\.m4s|seg_0\b/i.test(pathname) ||
      (pathname.endsWith('.mp4') && contentLength !== undefined && contentLength > 0 && contentLength < 64_000))
  ) {
    return { requestType: 'init_segment' };
  }

  // 5. Media Segments
  if (
    pathname.endsWith('.ts') ||
    isMp4Family ||
    pathname.endsWith('.aac') ||
    pathname.endsWith('.fmp4') ||
    (pathname.endsWith('.webm') && (resCt.includes('video/') || resCt.includes('audio/')))
  ) {
    return { requestType: 'media_segment' };
  }

  // 6. Subtitle Segments
  if (
    pathname.endsWith('.vtt') ||
    pathname.endsWith('.webvtt') ||
    pathname.endsWith('.ttml') ||
    pathname.endsWith('.dfxp')
  ) {
    return { requestType: 'subtitle_segment' };
  }

  // 7. Potential License POST requests (exclude obvious telemetry/analytics noise)
  if (
    method.toUpperCase() === 'POST' &&
    !/(analytics|telemetry|metrics|beacon|log|events|sentry|collect|pixel|stats|heartbeat|ping)/i.test(urlLower)
  ) {
    return { requestType: 'drm_request_potential' };
  }

  return { requestType: null };
}

// --- DevTools Port Connections ---
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'streamprobe-panel') return;
  let boundTabId: number | null = null;

  const listener = (message: { name?: string; tabId?: number }) => {
    if (message.name === 'init' && typeof message.tabId === 'number') {
      boundTabId = message.tabId;
      panelPorts.set(boundTabId, port);
    }
  };

  port.onMessage.addListener(listener);
  port.onDisconnect.addListener(() => {
    port.onMessage.removeListener(listener);
    if (boundTabId !== null && panelPorts.get(boundTabId) === port) {
      panelPorts.delete(boundTabId);
    }
  });
});

// --- Runtime Messages ---
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  switch (message.type) {
    case 'get_history': {
      const tabId = typeof message.tabId === 'number' ? message.tabId : -1;
      sendResponse({
        history: getTabEvents(tabId),
        settings,
        autoSaveEnabled: settings.autoSaveJSON,
      });
      break;
    }

    case 'get_settings': {
      sendResponse({ settings });
      break;
    }

    case 'update_settings': {
      settings = { ...settings, ...(message.settings || {}) };
      chrome.storage.local.set({ [SETTINGS_KEY]: settings, autoSaveJSON: settings.autoSaveJSON });
      if (settings.autoSaveJSON) schedulePersist();
      sendResponse({ success: true, settings });
      break;
    }

    case 'toggle_autosave': {
      settings.autoSaveJSON = Boolean(message.enabled);
      chrome.storage.local.set({ [SETTINGS_KEY]: settings, autoSaveJSON: settings.autoSaveJSON });
      if (settings.autoSaveJSON) schedulePersist();
      sendResponse({ success: true });
      break;
    }

    case 'clear_history': {
      const tabId = typeof message.tabId === 'number' ? message.tabId : undefined;
      if (tabId !== undefined && tabId >= 0) {
        tabHistories.delete(tabId);
        for (const [rid, req] of activeRequests.entries()) {
          if (req.tabId === tabId) activeRequests.delete(rid);
        }
      } else {
        tabHistories.clear();
        activeRequests.clear();
      }
      schedulePersist();
      sendResponse({ success: true });
      break;
    }

    case 'mark_as_drm': {
      const { requestId, drmSystem, tabId, unmark } = message as {
        requestId: string;
        drmSystem?: DRMSystemName;
        tabId?: number;
        unmark?: boolean;
      };
      const searchTabs = typeof tabId === 'number' && tabId >= 0 ? [tabId] : Array.from(tabHistories.keys());
      let updated: NetworkEvent | null = null;
      for (const tid of searchTabs) {
        const list = tabHistories.get(tid);
        const req = list?.find((r) => r.requestId === requestId);
        if (req) {
          req.requestType = unmark ? 'drm_request_potential' : 'drm_request';
          req.drmSystemHint = unmark ? undefined : drmSystem;
          req.manualDrmOverride = !unmark;
          updated = req;
          schedulePersist();
          broadcastEvent(tid, 'network_event_update', req);
          break;
        }
      }
      sendResponse({ success: Boolean(updated), event: updated });
      break;
    }

    case 'enrich_from_devtools': {
      const {
        tabId,
        url,
        content,
        encoding,
        timings,
        time,
        transferSize,
        responseSize,
        mimeType,
        status,
        statusText,
      } = message as {
        tabId: number;
        url: string;
        content?: string;
        encoding?: string;
        timings?: NetworkEvent['timings'];
        time?: number;
        transferSize?: number;
        responseSize?: number;
        mimeType?: string;
        status?: number;
        statusText?: string;
      };

      const list = tabHistories.get(tabId);
      if (!list) {
        sendResponse({ success: false });
        break;
      }

      // Match the MOST RECENT request with the exact URL
      let target: NetworkEvent | undefined;
      for (let i = list.length - 1; i >= 0; i--) {
        if (list[i].url === url) {
          target = list[i];
          break;
        }
      }
      if (!target) {
        sendResponse({ success: false });
        break;
      }

      if (timings) target.timings = timings;
      if (typeof time === 'number' && time > 0) target.durationMs = time;
      if (typeof transferSize === 'number' && transferSize >= 0) target.transferSize = transferSize;
      if (typeof responseSize === 'number' && responseSize >= 0) target.responseSize = responseSize;
      if (mimeType) target.mimeType = mimeType;
      if (typeof status === 'number' && status > 0) target.statusCode = status;
      if (statusText) target.statusText = statusText;

      if (content) {
        // Manifest parsing
        if (
          target.requestType === 'hls_manifest' ||
          target.requestType === 'dash_manifest' ||
          target.requestType === 'ism_manifest'
        ) {
          try {
            const manifestText = encoding === 'base64' ? decodeUtf8Safe(base64ToBytes(content)) : content;
            target.rawManifest =
              manifestText.length > MAX_RAW_TEXT ? manifestText.slice(0, MAX_RAW_TEXT) : manifestText;
            const detected = detectManifestType(manifestText, url);
            if (detected) target.requestType = detected;
            target.parsedManifest = parseAnyManifest(manifestText, url);
          } catch (err) {
            target.parsedManifest = {
              format: target.requestType === 'hls_manifest' ? 'hls' : 'dash',
              error: `Parse failed: ${err instanceof Error ? err.message : String(err)}`,
            } as unknown as NetworkEvent['parsedManifest'];
          }
        }
        // Init segment binary CENC & PSSH extraction
        else if (settings.captureInitSegments && target.requestType === 'init_segment' && encoding === 'base64') {
          try {
            const bytes = base64ToBytes(content);
            const analysis = analyzeInitSegment(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, url);
            if (analysis.boxes.length > 0) {
              target.initAnalysis = analysis;
            }
          } catch {
            // ignore non-MP4 content
          }
        }
        // License response capture
        else if (
          settings.captureLicenseResponses &&
          (target.requestType === 'drm_request' || target.requestType === 'drm_request_potential')
        ) {
          target.responseBody = content.length > MAX_RAW_TEXT ? content.slice(0, MAX_RAW_TEXT) : content;
          target.responseBodyEncoding = encoding === 'base64' ? 'base64' : 'text';
        }
      }

      schedulePersist();
      broadcastEvent(tabId, 'network_event_update', target);
      sendResponse({ success: true });
      break;
    }

    default:
      sendResponse({ ok: false });
  }
  return true;
});

// --- WebRequest Listeners ---
chrome.webRequest.onBeforeRequest.addListener(
  (details) => {
    if (details.tabId < 0) return {};

    let requestBody: string | null = null;
    let requestBodyEncoding: NetworkEvent['requestBodyEncoding'] = undefined;
    let requestBodySize = 0;

    if (details.requestBody?.raw?.length) {
      const merged = concatRawBodyParts(details.requestBody.raw);
      requestBodySize = merged.byteLength;
      if (merged.byteLength > 0) {
        if (isMostlyPrintableAscii(merged)) {
          const text = decodeUtf8Safe(merged);
          requestBody = text.length > 100_000 ? text.slice(0, 100_000) : text;
          requestBodyEncoding = text.trimStart().startsWith('{') || text.trimStart().startsWith('[') ? 'json' : 'text';
        } else {
          requestBody = bytesToBase64(merged.subarray(0, Math.min(merged.byteLength, 100_000)));
          requestBodyEncoding = 'base64';
        }
      }
    } else if (details.requestBody?.formData) {
      requestBody = JSON.stringify(details.requestBody.formData);
      requestBodyEncoding = 'json';
      requestBodySize = requestBody.length;
    }

    activeRequests.set(details.requestId, {
      requestId: details.requestId,
      tabId: details.tabId,
      url: details.url,
      method: details.method,
      timestamp: details.timeStamp,
      requestType: 'other',
      requestBody,
      requestBodyEncoding,
      requestBodySize,
      requestHeaders: [],
      responseHeaders: [],
      initiator: details.initiator,
    });

    return {};
  },
  FILTER,
  ['requestBody']
);

chrome.webRequest.onSendHeaders.addListener(
  (details) => {
    const req = activeRequests.get(details.requestId);
    if (req) {
      req.requestHeaders = (details.requestHeaders || []).map((h) => ({ name: h.name, value: h.value }));
    }
    return {};
  },
  FILTER,
  ['requestHeaders']
);

chrome.webRequest.onHeadersReceived.addListener(
  (details) => {
    const req = activeRequests.get(details.requestId);
    if (req) {
      req.responseHeaders = (details.responseHeaders || []).map((h) => ({ name: h.name, value: h.value }));
      req.statusCode = details.statusCode;
      req.statusText = details.statusLine?.split(' ').slice(2).join(' ') || undefined;
      req.headersReceivedAt = details.timeStamp;
    }
    return {};
  },
  FILTER,
  ['responseHeaders']
);

chrome.webRequest.onCompleted.addListener(
  (details) => {
    if (details.tabId < 0) return;
    const req = activeRequests.get(details.requestId);
    if (!req) return;
    activeRequests.delete(details.requestId);

    const clHeader = getHeader(req.responseHeaders, 'content-length');
    const contentLength = clHeader ? parseInt(clHeader, 10) : undefined;
    const mimeType = getHeader(req.responseHeaders, 'content-type')?.split(';')[0]?.trim();

    const { requestType, drmSystemHint } = classifyRequest(
      details.url,
      req.method,
      req.requestHeaders,
      req.responseHeaders,
      contentLength
    );

    if (!requestType) return;

    const totalMs = Math.max(0, details.timeStamp - req.timestamp);
    const waitMs = req.headersReceivedAt ? Math.max(0, req.headersReceivedAt - req.timestamp) : undefined;
    const receiveMs = req.headersReceivedAt ? Math.max(0, details.timeStamp - req.headersReceivedAt) : undefined;

    const finalized: NetworkEvent = {
      requestId: req.requestId,
      tabId: details.tabId,
      url: req.url,
      method: req.method,
      timestamp: req.timestamp,
      requestType,
      drmSystemHint,
      statusCode: details.statusCode,
      statusText: req.statusText,
      mimeType,
      fromCache: details.fromCache,
      requestHeaders: req.requestHeaders,
      responseHeaders: req.responseHeaders,
      requestBody: req.requestBody,
      requestBodyEncoding: req.requestBodyEncoding,
      requestBodySize: req.requestBodySize,
      responseSize: contentLength && !isNaN(contentLength) ? contentLength : undefined,
      durationMs: Math.round(totalMs),
      timings: {
        wait: waitMs !== undefined ? Math.round(waitMs) : undefined,
        receive: receiveMs !== undefined ? Math.round(receiveMs) : undefined,
        totalMs: Math.round(totalMs),
      },
      initiator: req.initiator,
    };

    pushEventToTab(details.tabId, finalized);
    broadcastEvent(details.tabId, 'network_event', finalized);

    // Fallback background fetch for manifests in case DevTools panel is closed
    if (
      (requestType === 'hls_manifest' || requestType === 'dash_manifest' || requestType === 'ism_manifest') &&
      !panelPorts.has(details.tabId)
    ) {
      fetch(details.url, { credentials: 'include' })
        .then(async (res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
          return res.text();
        })
        .then((text) => {
          if (finalized.parsedManifest) return;
          finalized.rawManifest = text.length > MAX_RAW_TEXT ? text.slice(0, MAX_RAW_TEXT) : text;
          finalized.parsedManifest = parseAnyManifest(text, details.url);
          pushEventToTab(details.tabId, finalized);
          broadcastEvent(details.tabId, 'network_event_update', finalized);
        })
        .catch(() => {
          // Silently rely on DevTools onRequestFinished when panel is opened
        });
    }
  },
  FILTER
);

chrome.webRequest.onErrorOccurred.addListener(
  (details) => {
    if (details.tabId < 0) return;
    const req = activeRequests.get(details.requestId);
    if (!req) return;
    activeRequests.delete(details.requestId);

    const { requestType, drmSystemHint } = classifyRequest(details.url, req.method, req.requestHeaders, req.responseHeaders);
    if (!requestType) return;

    const failedEvent: NetworkEvent = {
      requestId: req.requestId,
      tabId: details.tabId,
      url: req.url,
      method: req.method,
      timestamp: req.timestamp,
      requestType,
      drmSystemHint,
      failed: true,
      errorText: details.error,
      statusCode: 0,
      requestHeaders: req.requestHeaders,
      responseHeaders: req.responseHeaders,
      requestBody: req.requestBody,
      requestBodyEncoding: req.requestBodyEncoding,
      requestBodySize: req.requestBodySize,
      durationMs: Math.round(Math.max(0, details.timeStamp - req.timestamp)),
      initiator: req.initiator,
    };

    pushEventToTab(details.tabId, failedEvent);
    broadcastEvent(details.tabId, 'network_event', failedEvent);
  },
  FILTER
);
