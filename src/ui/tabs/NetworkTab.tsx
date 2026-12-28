import { useMemo, useState } from 'react';
import { Search, X, Shield, Terminal, Network } from 'lucide-react';
import type { DRMSystemName, NetworkEvent, StreamRequestType } from '../../types/index.ts';
import { base64ToBytes, formatBytes, formatDurationMs, formatHexDump } from '../../utils/binary.ts';
import { generateCurl, generateFetchSnippet } from '../../utils/exporters.ts';
import { isSensitiveHeader, maskSecret } from '../../utils/tokens.ts';
import { CodeBlock, CopyButton, DRMBadge, EmptyState, PillTabs, StatusBadge } from '../components/Common.tsx';

type FilterChip = 'all' | 'manifest' | 'drm' | 'potential' | 'init' | 'segment' | 'error';

export function NetworkTab({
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
  onMarkAsDrm: (requestId: string, system?: DRMSystemName) => void;
}) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FilterChip>('all');
  const [sortBy, setSortBy] = useState<'time' | 'duration' | 'size' | 'status'>('time');
  const [detailTab, setDetailTab] = useState<'headers' | 'payload' | 'response' | 'curl'>('headers');

  const counts = useMemo(() => {
    const c = { all: events.length, manifest: 0, drm: 0, potential: 0, init: 0, segment: 0, error: 0 };
    for (const e of events) {
      if (e.requestType === 'hls_manifest' || e.requestType === 'dash_manifest' || e.requestType === 'ism_manifest') c.manifest++;
      if (e.requestType === 'drm_request' || e.requestType === 'drm_key') c.drm++;
      if (e.requestType === 'drm_request_potential') c.potential++;
      if (e.requestType === 'init_segment') c.init++;
      if (e.requestType === 'media_segment') c.segment++;
      if (e.failed || (e.statusCode !== undefined && e.statusCode >= 400)) c.error++;
    }
    return c;
  }, [events]);

  const maxDuration = useMemo(
    () => Math.max(100, ...events.map((e) => e.durationMs || 0)),
    [events]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = events.filter((e) => {
      if (filter === 'manifest' && !['hls_manifest', 'dash_manifest', 'ism_manifest'].includes(e.requestType)) return false;
      if (filter === 'drm' && !['drm_request', 'drm_key'].includes(e.requestType)) return false;
      if (filter === 'potential' && e.requestType !== 'drm_request_potential') return false;
      if (filter === 'init' && e.requestType !== 'init_segment') return false;
      if (filter === 'segment' && e.requestType !== 'media_segment') return false;
      if (filter === 'error' && !e.failed && !(e.statusCode && e.statusCode >= 400)) return false;

      if (!q) return true;
      return (
        e.url.toLowerCase().includes(q) ||
        e.method.toLowerCase().includes(q) ||
        String(e.statusCode || '').includes(q) ||
        (e.mimeType || '').toLowerCase().includes(q) ||
        e.requestType.toLowerCase().includes(q)
      );
    });

    const sorted = [...list];
    if (sortBy === 'time') sorted.sort((a, b) => b.timestamp - a.timestamp);
    else if (sortBy === 'duration') sorted.sort((a, b) => (b.durationMs || 0) - (a.durationMs || 0));
    else if (sortBy === 'size') sorted.sort((a, b) => (b.responseSize || 0) - (a.responseSize || 0));
    else if (sortBy === 'status') sorted.sort((a, b) => (b.statusCode || 0) - (a.statusCode || 0));
    return sorted;
  }, [events, filter, search, sortBy]);

  const active = events.find((e) => e.requestId === selectedRequestId) || null;

  const typeBadge = (t: StreamRequestType) => {
    const styles: Record<string, string> = {
      hls_manifest: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
      dash_manifest: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
      ism_manifest: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
      drm_request: 'bg-violet-500/15 text-violet-300 border-violet-500/30',
      drm_key: 'bg-pink-500/15 text-pink-300 border-pink-500/30',
      drm_request_potential: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
      init_segment: 'bg-teal-500/15 text-teal-300 border-teal-500/30',
      media_segment: 'bg-slate-700/40 text-slate-300 border-slate-600/40',
      subtitle_segment: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
      other: 'bg-slate-800 text-slate-400 border-slate-700',
    };
    const labels: Record<string, string> = {
      hls_manifest: 'HLS',
      dash_manifest: 'DASH',
      ism_manifest: 'ISM',
      drm_request: 'DRM',
      drm_key: 'KEY',
      drm_request_potential: 'POST?',
      init_segment: 'INIT',
      media_segment: 'SEG',
      subtitle_segment: 'SUB',
      other: 'NET',
    };
    return (
      <span className={`inline-flex px-1.5 py-0.5 rounded border text-[9px] font-bold tracking-wide ${styles[t] || styles.other}`}>
        {labels[t] || t}
      </span>
    );
  };

  if (events.length === 0) {
    return (
      <EmptyState
        icon={<Network size={22} />}
        title="Network Capture is Empty"
        description="Requests matching manifests, DRM licenses, encryption keys, init segments, media segments, and uncategorized POSTs will stream here in real time."
      />
    );
  }

  return (
    <div className="space-y-3 h-full flex flex-col">
      {/* Toolbar */}
      <div className="sp-panel rounded-2xl p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['all', 'All'],
              ['manifest', 'Manifests'],
              ['drm', 'DRM'],
              ['potential', 'POST?'],
              ['init', 'Init'],
              ['segment', 'Segments'],
              ['error', 'Errors'],
            ] as [FilterChip, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setFilter(id)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-all cursor-pointer border inline-flex items-center gap-1.5 ${
                filter === id
                  ? id === 'error'
                    ? 'bg-rose-500/20 text-rose-200 border-rose-500/40'
                    : 'bg-cyan-500/15 text-cyan-200 border-cyan-500/40'
                  : 'bg-obsidian-950/60 text-slate-400 border-slate-800 hover:text-white'
              }`}
            >
              {label}
              <span className="text-[10px] font-mono opacity-75">{counts[id]}</span>
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter URL, status, MIME…"
              className="pl-8 pr-7 py-1.5 rounded-lg bg-obsidian-950 border border-slate-700/70 text-xs text-white outline-none focus:border-cyan-500 w-52"
            />
            {search && (
              <button
                onClick={() => setSearch('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-white cursor-pointer"
              >
                <X size={12} />
              </button>
            )}
          </div>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            className="rounded-lg bg-obsidian-950 border border-slate-700/70 px-2.5 py-1.5 text-xs text-slate-200 outline-none focus:border-cyan-500"
          >
            <option value="time">Sort: Newest</option>
            <option value="duration">Sort: Slowest</option>
            <option value="size">Sort: Largest</option>
            <option value="status">Sort: Status</option>
          </select>
        </div>
      </div>

      {/* Table + Docked Detail Drawer */}
      <div className={`grid gap-3 ${active ? 'grid-cols-12' : 'grid-cols-1'}`}>
        <div className={`sp-panel rounded-2xl overflow-hidden ${active ? 'col-span-12 xl:col-span-7' : 'col-span-1'}`}>
          <div className="overflow-auto max-h-[560px]">
            <table className="w-full text-left text-[11px] border-collapse">
              <thead className="sticky top-0 z-10 bg-obsidian-800/95 backdrop-blur border-b border-slate-800 text-slate-400 uppercase text-[10px] tracking-wider">
                <tr>
                  <th className="px-3 py-2">Type</th>
                  <th className="px-2 py-2">Status</th>
                  <th className="px-2 py-2">Method</th>
                  <th className="px-2 py-2">URL</th>
                  <th className="px-2 py-2 text-right">Size</th>
                  <th className="px-3 py-2 text-right">Waterfall</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {filtered.map((evt) => {
                  const isSelected = active?.requestId === evt.requestId;
                  const pct = Math.min(100, Math.max(3, ((evt.durationMs || 0) / maxDuration) * 100));
                  return (
                    <tr
                      key={evt.requestId}
                      onClick={() => onSelectRequestId(isSelected ? null : evt.requestId)}
                      className={`cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-cyan-500/12'
                          : evt.failed || (evt.statusCode && evt.statusCode >= 400)
                          ? 'bg-rose-500/[0.04] hover:bg-rose-500/[0.08]'
                          : 'hover:bg-white/[0.03]'
                      }`}
                    >
                      <td className="px-3 py-2 whitespace-nowrap">{typeBadge(evt.requestType)}</td>
                      <td className="px-2 py-2 whitespace-nowrap">
                        <StatusBadge status={evt.statusCode} failed={evt.failed} errorText={evt.errorText} />
                      </td>
                      <td className="px-2 py-2 font-mono text-slate-400">{evt.method}</td>
                      <td className="px-2 py-2 font-mono text-slate-200 max-w-[260px] truncate" title={evt.url}>
                        {evt.url.split('/').slice(-2).join('/') || evt.url}
                      </td>
                      <td className="px-2 py-2 font-mono text-slate-400 text-right whitespace-nowrap">
                        {formatBytes(evt.responseSize)}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap w-28">
                        <div className="flex items-center justify-end gap-2">
                          <div className="w-14 h-1.5 rounded-full bg-slate-800 overflow-hidden hidden sm:block">
                            <div
                              className={`h-full rounded-full ${
                                evt.failed || (evt.statusCode && evt.statusCode >= 400) ? 'bg-rose-400' : 'bg-cyan-400'
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className="font-mono text-[10px] text-slate-400 w-11 text-right">
                            {formatDurationMs(evt.durationMs)}
                          </span>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-500 text-xs">
                      No requests match the active filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Docked Detail Inspector */}
        {active && (
          <div className="col-span-12 xl:col-span-5 sp-panel rounded-2xl p-4 flex flex-col max-h-[560px]">
            <div className="flex items-start justify-between gap-2 pb-3 mb-3 border-b border-slate-800">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  {typeBadge(active.requestType)}
                  {active.drmSystemHint && <DRMBadge system={active.drmSystemHint} compact />}
                  <StatusBadge status={active.statusCode} failed={active.failed} errorText={active.errorText} />
                </div>
                <div className="text-[11px] font-mono text-white break-all">{active.url}</div>
              </div>
              <button
                onClick={() => onSelectRequestId(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <PillTabs
                size="xs"
                active={detailTab}
                onChange={setDetailTab}
                tabs={[
                  { id: 'headers', label: 'Headers' },
                  { id: 'payload', label: 'Payload' },
                  { id: 'response', label: 'Response' },
                  { id: 'curl', label: 'cURL / fetch' },
                ]}
              />
              {active.requestType === 'drm_request_potential' && (
                <button
                  onClick={() => onMarkAsDrm(active.requestId, 'Widevine')}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-violet-500/20 text-violet-300 border border-violet-500/30 text-[10px] font-medium cursor-pointer hover:bg-violet-500/30"
                >
                  <Shield size={11} /> Mark DRM
                </button>
              )}
            </div>

            <div className="flex-1 overflow-y-auto space-y-3 pr-1">
              {detailTab === 'headers' && (
                <>
                  <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 bg-obsidian-950/70 px-2.5 py-1.5 rounded-lg border border-slate-800">
                    <span>{new Date(active.timestamp).toLocaleTimeString()}</span>
                    <span>TTFB: {formatDurationMs(active.timings?.wait)} · Total: {formatDurationMs(active.durationMs)}</span>
                  </div>
                  <div className="rounded-xl bg-obsidian-950/80 border border-slate-800 p-3 space-y-1 font-mono text-[10px]">
                    <div className="text-slate-400 uppercase font-sans font-semibold mb-1.5">
                      Request Headers ({active.requestHeaders.length})
                    </div>
                    {active.requestHeaders.map((h, i) => (
                      <div key={i} className="break-all">
                        <span className="text-cyan-400">{h.name}:</span>{' '}
                        <span className="text-slate-300">
                          {redactByDefault && isSensitiveHeader(h.name) && h.value ? maskSecret(h.value) : h.value}
                        </span>
                      </div>
                    ))}
                    {active.requestHeaders.length === 0 && <span className="text-slate-500">None</span>}
                  </div>
                  <div className="rounded-xl bg-obsidian-950/80 border border-slate-800 p-3 space-y-1 font-mono text-[10px]">
                    <div className="text-slate-400 uppercase font-sans font-semibold mb-1.5">
                      Response Headers ({active.responseHeaders.length})
                    </div>
                    {active.responseHeaders.map((h, i) => (
                      <div key={i} className="break-all">
                        <span className="text-emerald-400">{h.name}:</span>{' '}
                        <span className="text-slate-300">{h.value}</span>
                      </div>
                    ))}
                    {active.responseHeaders.length === 0 && <span className="text-slate-500">None</span>}
                  </div>
                </>
              )}

              {detailTab === 'payload' && (
                active.requestBody ? (
                  <CodeBlock
                    code={
                      active.requestBodyEncoding === 'base64'
                        ? (() => {
                            try {
                              return formatHexDump(base64ToBytes(active.requestBody), 1024);
                            } catch {
                              return active.requestBody;
                            }
                          })()
                        : active.requestBody
                    }
                    title={`Request Body (${active.requestBodyEncoding || 'raw'})`}
                    maxHeight="max-h-96"
                  />
                ) : (
                  <div className="text-xs text-slate-500 py-8 text-center">No request body.</div>
                )
              )}

              {detailTab === 'response' && (
                active.rawManifest ? (
                  <CodeBlock code={active.rawManifest.slice(0, 12000)} title="Manifest Body Preview" maxHeight="max-h-96" lineNumbers />
                ) : active.responseBody ? (
                  <CodeBlock code={active.responseBody.slice(0, 12000)} title="Captured Response Body" maxHeight="max-h-96" />
                ) : (
                  <div className="text-xs text-slate-500 py-8 text-center">
                    Response body was not captured for this request type.
                  </div>
                )
              )}

              {detailTab === 'curl' && (
                <div className="space-y-3">
                  <div className="flex items-center gap-2 text-[11px] text-slate-400">
                    <Terminal size={13} className="text-cyan-400" />
                    <span>{redactByDefault ? 'Auth tokens masked per Settings.' : 'Showing raw headers.'}</span>
                    <CopyButton text={active.url} label="URL" className="ml-auto" />
                  </div>
                  <CodeBlock code={generateCurl(active, redactByDefault)} title="cURL Command" maxHeight="max-h-48" />
                  <CodeBlock code={generateFetchSnippet(active, redactByDefault)} title="JavaScript fetch()" maxHeight="max-h-48" />
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
