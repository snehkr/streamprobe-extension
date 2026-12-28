import { useMemo, useState } from 'react';
import {
  KeyRound,
  ShieldAlert,
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  Play,
  Eye,
  EyeOff,
  Lock,
  Terminal,
  RefreshCw,
} from 'lucide-react';
import type { DRMSystemName, NetworkEvent } from '../../types/index.ts';
import { analyzeLicenseRequest } from '../../drm/license.ts';
import { base64ToBytes, formatBytes, formatDurationMs, formatHexDump } from '../../utils/binary.ts';
import {
  generateCurl,
  generateDashJsConfig,
  generateFetchSnippet,
  generateFfmpegCommand,
  generateHlsJsConfig,
  generateShakaConfig,
} from '../../utils/exporters.ts';
import { formatTokenExpiry } from '../../utils/tokens.ts';
import { CodeBlock, CopyButton, DRMBadge, EmptyState, PillTabs, ProtobufTree, SectionHeader, StatusBadge } from '../components/Common.tsx';

type LicSubTab = 'summary' | 'challenge' | 'response' | 'auth' | 'replay';

const DRM_OVERRIDE_OPTIONS: DRMSystemName[] = [
  'Widevine',
  'PlayReady',
  'FairPlay',
  'ClearKey',
  'WisePlay',
  'Verimatrix',
  'Nagra',
  'Irdeto',
];

export function LicensesTab({
  events,
  selectedRequestId,
  onSelectRequestId,
  redactByDefault,
  onMarkAsDrm,
}: {
  events: NetworkEvent[];
  selectedRequestId: string | null;
  onSelectRequestId: (id: string | null) => void;
  redactByDefault: boolean;
  onMarkAsDrm: (requestId: string, system?: DRMSystemName, unmark?: boolean) => void;
}) {
  const [subTab, setSubTab] = useState<LicSubTab>('summary');
  const [showPotential, setShowPotential] = useState(true);
  const [overrideReqId, setOverrideReqId] = useState('');
  const [overrideSystem, setOverrideSystem] = useState<DRMSystemName>('Widevine');
  const [revealSecrets, setRevealSecrets] = useState(!redactByDefault);
  const [snippetKind, setSnippetKind] = useState<'curl' | 'fetch' | 'shaka' | 'dashjs' | 'hlsjs' | 'ffprobe'>('curl');

  // Replay Lab state keyed by requestId
  const [replayUrl, setReplayUrl] = useState('');
  const [replayMethod, setReplayMethod] = useState('POST');
  const [replayHeadersText, setReplayHeadersText] = useState('{}');
  const [replayBodyText, setReplayBodyText] = useState('');
  const [replayBodyMode, setReplayBodyMode] = useState<'base64' | 'text'>('base64');
  const [replayLoadedFor, setReplayLoadedFor] = useState<string | null>(null);
  const [replayLoading, setReplayLoading] = useState(false);
  const [replayResult, setReplayResult] = useState<{
    status: number;
    statusText: string;
    durationMs: number;
    headers: { name: string; value: string }[];
    body: string;
    error?: string;
  } | null>(null);

  const drmEvents = useMemo(
    () =>
      events.filter(
        (e) =>
          e.requestType === 'drm_request' ||
          e.requestType === 'drm_key' ||
          (showPotential && e.requestType === 'drm_request_potential')
      ),
    [events, showPotential]
  );

  const postCandidates = useMemo(
    () => events.filter((e) => e.method.toUpperCase() === 'POST' && e.requestType !== 'drm_request'),
    [events]
  );

  const latestManifestUrl = useMemo(() => {
    const m = [...events]
      .reverse()
      .find((e) => e.requestType === 'hls_manifest' || e.requestType === 'dash_manifest' || e.requestType === 'ism_manifest');
    return m?.url || '';
  }, [events]);

  const activeEvent =
    drmEvents.find((e) => e.requestId === selectedRequestId) ||
    drmEvents.slice().reverse().find((e) => e.requestType === 'drm_request') ||
    drmEvents[drmEvents.length - 1];

  const analysis = useMemo(() => (activeEvent ? analyzeLicenseRequest(activeEvent) : null), [activeEvent]);

  // Seed replay composer when switching selected event
  if (activeEvent && replayLoadedFor !== activeEvent.requestId) {
    setReplayLoadedFor(activeEvent.requestId);
    setReplayUrl(activeEvent.url);
    setReplayMethod(activeEvent.method);
    const hdrObj: Record<string, string> = {};
    for (const h of activeEvent.requestHeaders) {
      if (!h.value || ['origin', 'referer', 'user-agent', 'host', 'content-length'].includes(h.name.toLowerCase()) || h.name.startsWith(':')) {
        continue;
      }
      if (!h.name.toLowerCase().startsWith('sec-')) hdrObj[h.name] = h.value;
    }
    setReplayHeadersText(JSON.stringify(hdrObj, null, 2));
    setReplayBodyText(activeEvent.requestBody || '');
    setReplayBodyMode(activeEvent.requestBodyEncoding === 'base64' ? 'base64' : 'text');
    setReplayResult(null);
  }

  const runReplay = async () => {
    setReplayLoading(true);
    setReplayResult(null);
    const t0 = performance.now();
    try {
      let headers: Record<string, string> = {};
      if (replayHeadersText.trim()) {
        headers = JSON.parse(replayHeadersText);
      }
      let body: BodyInit | undefined;
      if (replayBodyText && replayMethod !== 'GET' && replayMethod !== 'HEAD') {
        if (replayBodyMode === 'base64') {
          const b = base64ToBytes(replayBodyText);
          body = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
        } else {
          body = replayBodyText;
        }
      }
      const res = await fetch(replayUrl, { method: replayMethod, headers, body, credentials: 'include' });
      const durationMs = Math.round(performance.now() - t0);
      const resHeaders: { name: string; value: string }[] = [];
      res.headers.forEach((value, name) => resHeaders.push({ name, value }));
      const buf = await res.arrayBuffer();
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      let bodyText = '';
      if (ct.includes('json') || ct.includes('xml') || ct.includes('text')) {
        bodyText = new TextDecoder('utf-8', { fatal: false }).decode(buf);
      } else {
        bodyText = formatHexDump(new Uint8Array(buf), 1024);
      }
      setReplayResult({
        status: res.status,
        statusText: res.statusText,
        durationMs,
        headers: resHeaders,
        body: bodyText || `(empty body · ${buf.byteLength} bytes)`,
      });
    } catch (err) {
      setReplayResult({
        status: 0,
        statusText: 'Failed',
        durationMs: Math.round(performance.now() - t0),
        headers: [],
        body: '',
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setReplayLoading(false);
    }
  };

  const snippetCode = useMemo(() => {
    if (!activeEvent) return '';
    const redact = !revealSecrets;
    switch (snippetKind) {
      case 'curl':
        return generateCurl(activeEvent, redact);
      case 'fetch':
        return generateFetchSnippet(activeEvent, redact);
      case 'shaka':
        return generateShakaConfig(latestManifestUrl, activeEvent, redact);
      case 'dashjs':
        return generateDashJsConfig(latestManifestUrl, activeEvent, redact);
      case 'hlsjs':
        return generateHlsJsConfig(latestManifestUrl, redact, activeEvent);
      case 'ffprobe':
        return generateFfmpegCommand(latestManifestUrl || activeEvent.url, redact);
    }
  }, [activeEvent, snippetKind, revealSecrets, latestManifestUrl]);

  const challengeHexDump = useMemo(() => {
    if (!activeEvent?.requestBody) return '';
    try {
      const bytes =
        activeEvent.requestBodyEncoding === 'base64'
          ? base64ToBytes(activeEvent.requestBody)
          : new TextEncoder().encode(activeEvent.requestBody);
      return formatHexDump(bytes, 1024);
    } catch {
      return activeEvent.requestBody;
    }
  }, [activeEvent]);

  const responseHexDump = useMemo(() => {
    if (!activeEvent?.responseBody) return '';
    try {
      const bytes =
        activeEvent.responseBodyEncoding === 'base64'
          ? base64ToBytes(activeEvent.responseBody)
          : new TextEncoder().encode(activeEvent.responseBody);
      return formatHexDump(bytes, 1024);
    } catch {
      return activeEvent.responseBody;
    }
  }, [activeEvent]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-12 gap-4">
        {/* Left List + Manual Override */}
        <div className="col-span-12 lg:col-span-4 space-y-4">
          <div className="sp-panel rounded-2xl p-3 flex flex-col max-h-[520px]">
            <div className="flex items-center justify-between px-2 py-1.5 mb-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                License Queue ({drmEvents.length})
              </span>
              <label className="inline-flex items-center gap-1.5 text-[10px] text-slate-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showPotential}
                  onChange={(e) => setShowPotential(e.target.checked)}
                  className="accent-cyan-500"
                />
                Show POSTs
              </label>
            </div>
            <div className="space-y-1.5 overflow-y-auto flex-1 pr-1">
              {drmEvents.length === 0 ? (
                <div className="text-xs text-slate-500 py-8 text-center">No license requests intercepted yet.</div>
              ) : (
                drmEvents
                  .slice()
                  .reverse()
                  .map((evt) => {
                    const isSelected = activeEvent?.requestId === evt.requestId;
                    const quick = analyzeLicenseRequest(evt);
                    const isPotential = evt.requestType === 'drm_request_potential';
                    const expiredJwt = quick.tokens.some((t) => t.kind === 'jwt' && t.status === 'expired');
                    return (
                      <button
                        key={evt.requestId}
                        onClick={() => onSelectRequestId(evt.requestId)}
                        className={`w-full p-3 rounded-xl border text-left transition-all cursor-pointer ${
                          isSelected
                            ? 'bg-violet-500/12 border-violet-500/45 shadow-[0_0_20px_rgba(167,139,250,0.1)]'
                            : 'bg-obsidian-950/60 border-slate-800/80 hover:border-slate-600/80'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5 mb-1.5">
                          <div className="flex items-center gap-1.5 min-w-0">
                            {isPotential ? (
                              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                                POST?
                              </span>
                            ) : (
                              <DRMBadge system={quick.detectedSystem} compact />
                            )}
                            {expiredJwt && (
                              <span className="text-[9px] font-bold px-1 py-0.2 rounded bg-rose-500/20 text-rose-300">
                                JWT EXP
                              </span>
                            )}
                            {quick.cors.status === 'missing' && !isPotential && (
                              <span className="text-[9px] font-bold px-1 py-0.2 rounded bg-amber-500/20 text-amber-300">
                                CORS
                              </span>
                            )}
                          </div>
                          <StatusBadge status={evt.statusCode} failed={evt.failed} errorText={evt.errorText} />
                        </div>
                        <div className="text-[11px] font-mono text-slate-200 truncate" title={evt.url}>
                          {evt.url.split('/').slice(-2).join('/')}
                        </div>
                        <div className="flex items-center justify-between mt-1.5 text-[10px] font-mono text-slate-500">
                          <span>{evt.method} · {formatDurationMs(evt.durationMs)}</span>
                          <span>{new Date(evt.timestamp).toLocaleTimeString()}</span>
                        </div>
                      </button>
                    );
                  })
              )}
            </div>
          </div>

          {/* Manual DRM Override */}
          <div className="sp-panel rounded-2xl p-4 space-y-3">
            <SectionHeader title="Manual DRM Tagging" subtitle="Mark any custom POST URL as a DRM license request" />
            <select
              value={overrideReqId}
              onChange={(e) => setOverrideReqId(e.target.value)}
              className="w-full rounded-lg bg-obsidian-950 border border-slate-700 px-2.5 py-2 text-xs text-white outline-none focus:border-cyan-500"
            >
              <option value="">— Select POST request ({postCandidates.length}) —</option>
              {postCandidates
                .slice()
                .reverse()
                .map((evt) => (
                  <option key={evt.requestId} value={evt.requestId}>
                    {new Date(evt.timestamp).toLocaleTimeString()} · {evt.url.slice(0, 48)}
                  </option>
                ))}
            </select>
            <div className="flex gap-2">
              <select
                value={overrideSystem}
                onChange={(e) => setOverrideSystem(e.target.value as DRMSystemName)}
                className="flex-1 rounded-lg bg-obsidian-950 border border-slate-700 px-2.5 py-1.5 text-xs text-white outline-none focus:border-cyan-500"
              >
                {DRM_OVERRIDE_OPTIONS.map((sys) => (
                  <option key={sys} value={sys}>{sys}</option>
                ))}
              </select>
              <button
                disabled={!overrideReqId}
                onClick={() => {
                  if (overrideReqId) {
                    onMarkAsDrm(overrideReqId, overrideSystem);
                    onSelectRequestId(overrideReqId);
                    setOverrideReqId('');
                  }
                }}
                className="px-3 py-1.5 rounded-lg bg-violet-500 text-white font-medium text-xs hover:bg-violet-400 disabled:opacity-40 cursor-pointer"
              >
                Tag as DRM
              </button>
            </div>
          </div>
        </div>

        {/* Right Deep License Inspector */}
        <div className="col-span-12 lg:col-span-8 sp-panel rounded-2xl p-5 min-h-[520px] flex flex-col">
          {activeEvent && analysis ? (
            <>
              {/* Header */}
              <div className="flex flex-wrap items-start justify-between gap-3 pb-4 mb-4 border-b border-slate-800/80">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <DRMBadge system={analysis.detectedSystem} />
                    <StatusBadge status={activeEvent.statusCode} failed={activeEvent.failed} errorText={activeEvent.errorText} />
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-obsidian-950 border border-slate-800 text-slate-300">
                      {activeEvent.method}
                    </span>
                    <span className="text-[10px] font-mono text-slate-400">
                      {formatDurationMs(activeEvent.durationMs)}
                    </span>
                    <span className="text-[10px] font-mono text-slate-400">
                      Req {formatBytes(analysis.challengeSize)} · Res {formatBytes(analysis.responseSize)}
                    </span>
                    {analysis.isServiceCertificateRequest && (
                      <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30">
                        Service Cert Req
                      </span>
                    )}
                  </div>
                  <div className="text-xs font-mono text-white break-all">{activeEvent.url}</div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={() => setRevealSecrets((v) => !v)}
                    title={revealSecrets ? 'Mask auth tokens & secrets' : 'Reveal raw auth tokens'}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] bg-obsidian-800 border border-slate-700/60 text-slate-300 hover:text-white cursor-pointer"
                  >
                    {revealSecrets ? <Eye size={12} /> : <EyeOff size={12} />}
                    {revealSecrets ? 'Raw' : 'Redacted'}
                  </button>
                  <CopyButton text={activeEvent.url} label="URL" />
                </div>
              </div>

              {/* Sub Tabs */}
              <div className="mb-4 overflow-x-auto pb-1">
                <PillTabs<LicSubTab>
                  size="xs"
                  active={subTab}
                  onChange={setSubTab}
                  tabs={[
                    { id: 'summary', label: 'Summary & CORS' },
                    { id: 'challenge', label: 'Challenge (Req)', badge: analysis.format !== 'unknown' ? analysis.format.split('_')[0] : undefined },
                    { id: 'response', label: 'License (Res)', badge: activeEvent.responseBody ? 'captured' : undefined },
                    { id: 'auth', label: 'Auth & JWT', badge: analysis.tokens.length },
                    { id: 'replay', label: 'Replay Lab & Code' },
                  ]}
                />
              </div>

              <div className="flex-1 overflow-y-auto space-y-4 pr-1">
                {subTab === 'summary' && (
                  <>
                    {/* HTTP Diagnostics */}
                    {analysis.httpDiagnostic && (
                      <div
                        className={`rounded-xl border p-4 space-y-2 ${
                          (activeEvent.statusCode || 0) >= 400 || activeEvent.failed
                            ? 'bg-rose-500/[0.08] border-rose-500/30'
                            : 'bg-emerald-500/[0.06] border-emerald-500/25'
                        }`}
                      >
                        <div className="flex items-center gap-2 text-xs font-semibold text-white">
                          {(activeEvent.statusCode || 0) >= 400 || activeEvent.failed ? (
                            <ShieldAlert size={15} className="text-rose-400" />
                          ) : (
                            <ShieldCheck size={15} className="text-emerald-400" />
                          )}
                          HTTP {analysis.httpDiagnostic.status || 'ERR'} — {analysis.httpDiagnostic.label}
                        </div>
                        <p className="text-xs text-slate-300">{analysis.httpDiagnostic.meaning}</p>
                        {analysis.httpDiagnostic.hints.length > 0 && (
                          <ul className="space-y-1 pt-1">
                            {analysis.httpDiagnostic.hints.map((h, i) => (
                              <li key={i} className="text-[11px] text-slate-300 flex items-start gap-2">
                                <span className="text-cyan-400 mt-0.5">→</span>
                                <span>{h}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}

                    {/* PlayReady SOAP Fault Highlight */}
                    {analysis.responseFault && (
                      <div className="rounded-xl bg-rose-500/10 border border-rose-500/35 p-4 space-y-1 text-xs">
                        <div className="font-semibold text-rose-300 flex items-center gap-1.5">
                          <AlertTriangle size={14} /> SOAP Fault Detected: {analysis.responseFault.code || 'Fault'}
                        </div>
                        {analysis.responseFault.string && <div className="text-white">{analysis.responseFault.string}</div>}
                        {analysis.responseFault.detail && (
                          <div className="font-mono text-[11px] text-rose-200 mt-1">{analysis.responseFault.detail}</div>
                        )}
                      </div>
                    )}

                    {/* Detection Reasons & Manual Override */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div className="rounded-xl bg-obsidian-950/75 border border-slate-800 p-3.5 space-y-2">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                          Detection Heuristics
                        </div>
                        <ul className="space-y-1 text-[11px] text-slate-300">
                          {analysis.detectionReason.map((r, i) => (
                            <li key={i} className="flex items-center gap-1.5">
                              <CheckCircle2 size={12} className="text-cyan-400 shrink-0" /> {r}
                            </li>
                          ))}
                        </ul>
                        {activeEvent.requestType === 'drm_request_potential' && (
                          <button
                            onClick={() => onMarkAsDrm(activeEvent.requestId, analysis.detectedSystem)}
                            className="mt-2 text-[11px] px-2.5 py-1 rounded-md bg-violet-500/20 text-violet-300 border border-violet-500/30 hover:bg-violet-500/30 cursor-pointer"
                          >
                            Confirm as {analysis.detectedSystem !== 'Unknown' ? analysis.detectedSystem : 'DRM'} License
                          </button>
                        )}
                      </div>

                      {/* CORS Audit */}
                      <div className="rounded-xl bg-obsidian-950/75 border border-slate-800 p-3.5 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                            CORS Header Audit
                          </span>
                          <span
                            className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                              analysis.cors.status === 'ok'
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : analysis.cors.status === 'warning' || analysis.cors.status === 'missing'
                                ? 'bg-amber-500/15 text-amber-300'
                                : 'bg-slate-800 text-slate-400'
                            }`}
                          >
                            {analysis.cors.status.toUpperCase()}
                          </span>
                        </div>
                        <div className="space-y-1 text-[11px] font-mono">
                          <KvLine k="Allow-Origin" v={analysis.cors.allowOrigin || 'missing'} />
                          <KvLine k="Allow-Headers" v={analysis.cors.allowHeaders || '—'} />
                          <KvLine k="Allow-Credentials" v={analysis.cors.allowCredentials || '—'} />
                          <KvLine k="Expose-Headers" v={analysis.cors.exposeHeaders || '—'} />
                        </div>
                      </div>
                    </div>

                    {/* Headers Grid */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <HeaderBox title="Request Headers" headers={activeEvent.requestHeaders} reveal={revealSecrets} />
                      <HeaderBox title="Response Headers" headers={activeEvent.responseHeaders} reveal={revealSecrets} />
                    </div>
                  </>
                )}

                {subTab === 'challenge' && (
                  <div className="space-y-4">
                    {!activeEvent.requestBody ? (
                      <div className="text-xs text-slate-500 py-8 text-center">No request body captured for this call.</div>
                    ) : (
                      <>
                        {analysis.clearKeyRequestKids && analysis.clearKeyRequestKids.length > 0 && (
                          <div className="rounded-xl bg-teal-500/[0.06] border border-teal-500/25 p-3.5 space-y-2">
                            <div className="text-[10px] font-semibold uppercase tracking-wider text-teal-300">
                              Requested ClearKey KIDs ({analysis.clearKeyRequestKids.length})
                            </div>
                            {analysis.clearKeyRequestKids.map((k, i) => (
                              <div key={i} className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px] font-mono bg-obsidian-950/70 rounded-lg p-2 border border-slate-800">
                                <span className="text-slate-300 truncate" title={k.base64Url}>B64URL: {k.base64Url}</span>
                                <span className="text-cyan-300 truncate" title={k.hex}>HEX: {k.hex}</span>
                                <span className="text-teal-300 truncate" title={k.uuid}>UUID: {k.uuid}</span>
                              </div>
                            ))}
                          </div>
                        )}

                        {analysis.challengeProtobuf && (
                          <div className="space-y-2">
                            <div className="text-[10px] font-semibold uppercase tracking-wider text-violet-300">
                              Widevine Protobuf Wire Decode (Challenge)
                            </div>
                            <ProtobufTree fields={analysis.challengeProtobuf} />
                          </div>
                        )}

                        {analysis.challengeXmlFields && Object.keys(analysis.challengeXmlFields).length > 0 && (
                          <div className="rounded-xl bg-sky-500/[0.06] border border-sky-500/25 p-3.5 space-y-1.5">
                            <div className="text-[10px] font-semibold uppercase tracking-wider text-sky-300">
                              PlayReady SOAP Extracted Fields
                            </div>
                            {Object.entries(analysis.challengeXmlFields).map(([k, v]) => (
                              <KvLine key={k} k={k} v={v} />
                            ))}
                          </div>
                        )}

                        {analysis.challengeXml && (
                          <CodeBlock code={analysis.challengeXml} title="Formatted SOAP / XML Challenge" maxHeight="max-h-64" />
                        )}

                        {analysis.challengeJson !== undefined && (
                          <CodeBlock code={JSON.stringify(analysis.challengeJson, null, 2)} title="JSON Challenge Payload" maxHeight="max-h-64" />
                        )}

                        <CodeBlock code={challengeHexDump} title={`Raw Challenge Hex + ASCII (${analysis.challengeSize} bytes)`} maxHeight="max-h-60" />
                      </>
                    )}
                  </div>
                )}

                {subTab === 'response' && (
                  <div className="space-y-4">
                    {!activeEvent.responseBody ? (
                      <div className="rounded-xl border border-dashed border-slate-700 p-8 text-center space-y-3">
                        <Lock size={24} className="mx-auto text-slate-500" />
                        <div className="text-xs text-slate-300 font-medium">No Response Body Captured Automatically</div>
                        <p className="text-[11px] text-slate-500 max-w-md mx-auto">
                          Keep DevTools open during playback so Chrome&apos;s native network stack captures license response bytes without replaying. Or open the Replay Lab tab to send a live test request.
                        </p>
                        <button
                          onClick={() => setSubTab('replay')}
                          className="px-3 py-1.5 rounded-lg bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 text-xs font-medium hover:bg-cyan-500/25 cursor-pointer"
                        >
                          Open Replay Lab
                        </button>
                      </div>
                    ) : (
                      <>
                        {analysis.widevineStatus && (
                          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-violet-500/15 border border-violet-500/30 text-xs font-mono text-violet-200">
                            Widevine SignedMessage: <strong>{analysis.widevineStatus}</strong>
                          </div>
                        )}

                        {analysis.clearKeyResponseKeys && analysis.clearKeyResponseKeys.length > 0 && (
                          <div className="rounded-xl bg-teal-500/[0.06] border border-teal-500/25 p-3.5 space-y-2">
                            <div className="text-[10px] font-semibold uppercase tracking-wider text-teal-300">
                              ClearKey JWK Keys ({analysis.clearKeyResponseKeys.length})
                            </div>
                            {analysis.clearKeyResponseKeys.map((jwk, i) => (
                              <div key={i} className="rounded-lg bg-obsidian-950 border border-slate-800 p-3 space-y-1.5 text-[11px] font-mono">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-cyan-300 truncate">KID (hex): {jwk.kidHex}</span>
                                  <CopyButton text={jwk.kidHex} size={9} className="!p-0.5" />
                                </div>
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-teal-300 truncate">KEY (hex): {jwk.kHex}</span>
                                  <CopyButton text={jwk.kHex} size={9} className="!p-0.5" />
                                </div>
                                <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-800/70">
                                  <span className="text-slate-400 truncate">Shaka / FFmpeg: {jwk.kidHex}:{jwk.kHex}</span>
                                  <CopyButton text={`${jwk.kidHex}:${jwk.kHex}`} size={9} className="!p-0.5" />
                                </div>
                              </div>
                            ))}
                          </div>
                        )}

                        {analysis.responseProtobuf && (
                          <div className="space-y-2">
                            <div className="text-[10px] font-semibold uppercase tracking-wider text-violet-300">
                              Widevine Protobuf Wire Decode (Response)
                            </div>
                            <ProtobufTree fields={analysis.responseProtobuf} />
                          </div>
                        )}

                        {analysis.responseXml && (
                          <CodeBlock code={analysis.responseXml} title="PlayReady / XML License Response" maxHeight="max-h-64" />
                        )}

                        {analysis.responseJson !== undefined && (
                          <CodeBlock code={JSON.stringify(analysis.responseJson, null, 2)} title="JSON License Response" maxHeight="max-h-64" />
                        )}

                        <CodeBlock code={responseHexDump} title={`Raw Response Hex + ASCII (${analysis.responseSize} bytes)`} maxHeight="max-h-60" />
                      </>
                    )}
                  </div>
                )}

                {subTab === 'auth' && (
                  <div className="space-y-3">
                    {analysis.tokens.length === 0 ? (
                      <div className="text-xs text-slate-500 py-8 text-center">
                        No Authorization, JWT, or custom DRM auth tokens detected in headers or query params.
                      </div>
                    ) : (
                      analysis.tokens.map((tok) => (
                        <div key={tok.id} className="rounded-xl bg-obsidian-950/75 border border-slate-800 p-4 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-mono font-semibold text-white">{tok.name}</span>
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 uppercase">{tok.location}</span>
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 uppercase">{tok.kind}</span>
                              {tok.status && (
                                <span
                                  className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                    tok.status === 'expired'
                                      ? 'bg-rose-500/20 text-rose-300 border border-rose-500/35'
                                      : tok.status === 'expiring_soon'
                                      ? 'bg-amber-500/20 text-amber-300 border border-amber-500/35'
                                      : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/35'
                                  }`}
                                >
                                  {formatTokenExpiry(tok.expiresAt)}
                                </span>
                              )}
                            </div>
                            <CopyButton text={revealSecrets ? tok.rawValue : tok.maskedValue} label="Copy" />
                          </div>

                          <div className="text-[11px] font-mono text-slate-400 break-all bg-obsidian-900 px-2.5 py-1.5 rounded-lg border border-slate-800">
                            {revealSecrets ? tok.rawValue : tok.maskedValue}
                          </div>

                          {tok.header && (
                            <CodeBlock code={JSON.stringify(tok.header, null, 2)} title="JWT Header" maxHeight="max-h-32" />
                          )}
                          {tok.payload && (
                            <CodeBlock code={JSON.stringify(tok.payload, null, 2)} title="Decoded Claims / Payload" maxHeight="max-h-60" />
                          )}
                        </div>
                      ))
                    )}
                  </div>
                )}

                {subTab === 'replay' && (
                  <div className="space-y-5">
                    {/* Code Snippets */}
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                          <Terminal size={14} className="text-cyan-400" /> Developer Code Snippets
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {(['curl', 'fetch', 'shaka', 'dashjs', 'hlsjs', 'ffprobe'] as const).map((k) => (
                            <button
                              key={k}
                              onClick={() => setSnippetKind(k)}
                              className={`px-2 py-1 rounded-md text-[10px] font-mono font-medium cursor-pointer border ${
                                snippetKind === k
                                  ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
                                  : 'bg-obsidian-950 text-slate-400 border-slate-800 hover:text-white'
                              }`}
                            >
                              {k}
                            </button>
                          ))}
                        </div>
                      </div>
                      <CodeBlock code={snippetCode} title={`${snippetKind.toUpperCase()} (${revealSecrets ? 'raw secrets' : 'redacted'})`} maxHeight="max-h-56" />
                    </div>

                    {/* Interactive Replay Composer */}
                    <div className="border-t border-slate-800 pt-4 space-y-3">
                      <SectionHeader
                        title="Interactive Replay Composer"
                        subtitle="Edit URL, headers or body and send a live test request directly from DevTools"
                      />
                      <div className="flex gap-2">
                        <select
                          value={replayMethod}
                          onChange={(e) => setReplayMethod(e.target.value)}
                          className="rounded-lg bg-obsidian-950 border border-slate-700 px-2.5 py-2 text-xs font-mono text-white outline-none focus:border-cyan-500"
                        >
                          <option value="POST">POST</option>
                          <option value="GET">GET</option>
                          <option value="OPTIONS">OPTIONS</option>
                          <option value="PUT">PUT</option>
                        </select>
                        <input
                          value={replayUrl}
                          onChange={(e) => setReplayUrl(e.target.value)}
                          className="flex-1 rounded-lg bg-obsidian-950 border border-slate-700 px-3 py-2 text-xs font-mono text-white outline-none focus:border-cyan-500"
                        />
                        <button
                          onClick={runReplay}
                          disabled={replayLoading || !replayUrl}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-cyan-500 text-slate-950 font-semibold text-xs hover:bg-cyan-400 disabled:opacity-50 cursor-pointer shrink-0"
                        >
                          {replayLoading ? <RefreshCw size={13} className="animate-spin" /> : <Play size={13} />}
                          Send
                        </button>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <label className="space-y-1">
                          <span className="text-[10px] uppercase tracking-wider text-slate-400">Request Headers (JSON)</span>
                          <textarea
                            rows={5}
                            value={replayHeadersText}
                            onChange={(e) => setReplayHeadersText(e.target.value)}
                            className="w-full rounded-lg bg-obsidian-950 border border-slate-700 p-2.5 text-[11px] font-mono text-slate-200 outline-none focus:border-cyan-500"
                          />
                        </label>
                        <label className="space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="text-[10px] uppercase tracking-wider text-slate-400">Request Body</span>
                            <select
                              value={replayBodyMode}
                              onChange={(e) => setReplayBodyMode(e.target.value as 'base64' | 'text')}
                              className="text-[10px] bg-obsidian-950 border border-slate-700 rounded px-1.5 py-0.5 text-slate-300"
                            >
                              <option value="base64">Base64 Binary</option>
                              <option value="text">UTF-8 / JSON / XML</option>
                            </select>
                          </div>
                          <textarea
                            rows={5}
                            value={replayBodyText}
                            onChange={(e) => setReplayBodyText(e.target.value)}
                            className="w-full rounded-lg bg-obsidian-950 border border-slate-700 p-2.5 text-[11px] font-mono text-slate-200 outline-none focus:border-cyan-500"
                          />
                        </label>
                      </div>

                      {replayResult && (
                        <div className="rounded-xl border border-slate-700 bg-obsidian-950/90 p-3.5 space-y-2.5">
                          <div className="flex items-center gap-2">
                            <StatusBadge status={replayResult.status} failed={Boolean(replayResult.error)} errorText={replayResult.error} />
                            <span className="text-xs font-mono text-slate-300">{replayResult.statusText}</span>
                            <span className="text-[11px] font-mono text-slate-500">{replayResult.durationMs} ms</span>
                          </div>
                          {replayResult.error ? (
                            <div className="text-xs text-rose-300 font-mono">{replayResult.error}</div>
                          ) : (
                            <CodeBlock code={replayResult.body} title="Live Replay Response" maxHeight="max-h-56" />
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </>
          ) : (
            <EmptyState
              icon={<KeyRound size={22} />}
              title="No License Request Selected"
              description="Play a DRM-protected stream to intercept Widevine, PlayReady, FairPlay, or ClearKey license exchanges, or tag any POST request using Manual DRM Tagging."
            />
          )}
        </div>
      </div>
    </div>
  );
}

function KvLine({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex items-start gap-2 text-[11px] font-mono">
      <span className="text-slate-500 shrink-0 min-w-[110px]">{k}:</span>
      <span className="text-slate-200 break-all">{v}</span>
    </div>
  );
}

function HeaderBox({
  title,
  headers,
  reveal,
}: {
  title: string;
  headers: { name: string; value?: string }[];
  reveal: boolean;
}) {
  return (
    <div className="rounded-xl bg-obsidian-950/75 border border-slate-800 p-3.5">
      <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
        {title} ({headers.length})
      </div>
      <div className="space-y-1 max-h-48 overflow-y-auto font-mono text-[10px]">
        {headers.length === 0 ? (
          <span className="text-slate-500">None captured</span>
        ) : (
          headers.map((h, i) => {
            const isAuth = /auth|token|cookie|secret|key/i.test(h.name);
            const val = !reveal && isAuth && h.value ? `${h.value.slice(0, 6)}…${h.value.slice(-4)}` : h.value;
            return (
              <div key={i} className="break-all">
                <span className="text-cyan-400">{h.name}:</span>{' '}
                <span className="text-slate-300">{val}</span>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
