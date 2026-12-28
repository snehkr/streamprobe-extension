import { useMemo, useState } from 'react';
import {
  Activity,
  Film,
  Volume2,
  Subtitles,
  Lock,
  Search,
  Download,
  AlertTriangle,
  Radio,
} from 'lucide-react';
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import type { NetworkEvent, ParsedManifest } from '../../types/index.ts';
import { isManifestError } from '../../types/index.ts';
import { decodeCodecList, getResolutionLabel } from '../../utils/codecs.ts';
import { formatBitrate, formatBytes, formatDurationMs, formatIsoDuration, formatSeconds } from '../../utils/binary.ts';
import { triggerDownload } from '../../utils/exporters.ts';
import { ChartBox, CodeBlock, CopyButton, DRMBadge, EmptyState, PillTabs, SectionHeader, StatusBadge } from '../components/Common.tsx';

type ExplorerView = 'structure' | 'segments' | 'raw' | 'json';

export function StreamsTab({
  events,
  selectedRequestId,
  onSelectRequestId,
}: {
  events: NetworkEvent[];
  selectedRequestId: string | null;
  onSelectRequestId: (id: string | null) => void;
}) {
  const manifests = useMemo(
    () =>
      events.filter(
        (e) => e.requestType === 'hls_manifest' || e.requestType === 'dash_manifest' || e.requestType === 'ism_manifest'
      ),
    [events]
  );
  const segments = useMemo(
    () => events.filter((e) => e.requestType === 'media_segment' || e.requestType === 'init_segment'),
    [events]
  );

  const [view, setView] = useState<ExplorerView>('structure');
  const [rawSearch, setRawSearch] = useState('');

  const activeManifest =
    manifests.find((m) => m.requestId === selectedRequestId) || manifests[manifests.length - 1];

  const telemetryData = useMemo(() => {
    return segments.slice(-30).map((s, i) => ({
      name: `#${i + 1}`,
      latency: s.durationMs || 0,
      mbps:
        s.responseSize && s.durationMs && s.durationMs > 0
          ? Number(((s.responseSize * 8) / (s.durationMs / 1000) / 1_000_000).toFixed(2))
          : 0,
      sizeKB: s.responseSize ? Math.round(s.responseSize / 1024) : 0,
      error: s.failed || (s.statusCode !== undefined && s.statusCode >= 400) ? 1 : 0,
    }));
  }, [segments]);

  const abrLadderData = useMemo(() => {
    const pm = activeManifest?.parsedManifest;
    if (!pm || isManifestError(pm)) return [];
    if (pm.format === 'dash') {
      return pm.periods
        .flatMap((p) => p.adaptations)
        .filter((a) => a.contentType === 'video' || a.mimeType.includes('video'))
        .flatMap((a) => a.representations)
        .map((r) => ({
          label: r.height ? `${r.height}p` : r.id,
          kbps: Math.round(r.bandwidth / 1000),
        }))
        .sort((a, b) => a.kbps - b.kbps);
    }
    if (pm.format === 'hls') {
      return pm.streams
        .map((s, i) => ({
          label: s.height ? `${s.height}p` : `R${i + 1}`,
          kbps: Math.round(s.bandwidth / 1000),
        }))
        .sort((a, b) => a.kbps - b.kbps);
    }
    return pm.tracks
      .filter((t) => t.type === 'video')
      .flatMap((t) => t.qualities)
      .map((q) => ({
        label: q.height ? `${q.height}p` : q.index,
        kbps: Math.round(q.bitrate / 1000),
      }))
      .sort((a, b) => a.kbps - b.kbps);
  }, [activeManifest]);

  const filteredRaw = useMemo(() => {
    if (!activeManifest?.rawManifest) return '';
    if (!rawSearch.trim()) return activeManifest.rawManifest;
    const q = rawSearch.toLowerCase();
    return activeManifest.rawManifest
      .split('\n')
      .filter((l) => l.toLowerCase().includes(q))
      .join('\n');
  }, [activeManifest, rawSearch]);

  if (manifests.length === 0 && segments.length === 0) {
    return (
      <EmptyState
        icon={<Activity size={22} />}
        title="No Streams or Manifests Captured"
        description="Start playing an HLS (.m3u8), DASH (.mpd), or Smooth Streaming (.ism/Manifest) video, or use Toolkit → Manual Manifest Analyzer to inspect one offline."
      />
    );
  }

  return (
    <div className="space-y-5">
      {/* Real Telemetry Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="sp-panel rounded-2xl p-4">
          <SectionHeader title="Segment Throughput" subtitle="Mbps (actual transfer)" />
          {telemetryData.length > 0 ? (
            <ChartBox height={160}>
              {({ width, height }) => (
                <AreaChart width={width} height={height} data={telemetryData} margin={{ top: 5, right: 8, left: -18, bottom: 0 }}>
                  <defs>
                    <linearGradient id="thrG" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#22d3ee" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#22d3ee" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.08)" vertical={false} />
                  <XAxis dataKey="name" stroke="#64748b" fontSize={9} tickLine={false} axisLine={false} />
                  <YAxis stroke="#64748b" fontSize={9} tickLine={false} axisLine={false} />
                  <Tooltip
                    contentStyle={{ background: '#0f141f', border: '1px solid rgba(148,163,184,0.2)', borderRadius: 8, fontSize: 11 }}
                  />
                  <Area type="monotone" dataKey="mbps" stroke="#22d3ee" strokeWidth={2} fill="url(#thrG)" />
                </AreaChart>
              )}
            </ChartBox>
          ) : (
            <div className="h-[160px] flex items-center justify-center text-[11px] text-slate-500 border border-dashed border-slate-800 rounded-xl">
              No segment data
            </div>
          )}
        </div>

        <div className="sp-panel rounded-2xl p-4">
          <SectionHeader title="Segment Latency" subtitle="Download duration (ms)" />
          {telemetryData.length > 0 ? (
            <ChartBox height={160}>
              {({ width, height }) => (
                <BarChart width={width} height={height} data={telemetryData} margin={{ top: 5, right: 8, left: -14, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.08)" vertical={false} />
                  <XAxis dataKey="name" stroke="#64748b" fontSize={9} tickLine={false} axisLine={false} />
                  <YAxis stroke="#64748b" fontSize={9} tickLine={false} axisLine={false} />
                  <Tooltip
                    contentStyle={{ background: '#0f141f', border: '1px solid rgba(148,163,184,0.2)', borderRadius: 8, fontSize: 11 }}
                  />
                  <Bar dataKey="latency" fill="#a78bfa" radius={[3, 3, 0, 0]} />
                </BarChart>
              )}
            </ChartBox>
          ) : (
            <div className="h-[160px] flex items-center justify-center text-[11px] text-slate-500 border border-dashed border-slate-800 rounded-xl">
              No latency data
            </div>
          )}
        </div>

        <div className="sp-panel rounded-2xl p-4">
          <SectionHeader title="ABR Video Ladder" subtitle="Manifest bitrate rungs (kbps)" />
          {abrLadderData.length > 0 ? (
            <ChartBox height={160}>
              {({ width, height }) => (
                <BarChart width={width} height={height} data={abrLadderData} margin={{ top: 5, right: 8, left: -6, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.08)" vertical={false} />
                  <XAxis dataKey="label" stroke="#64748b" fontSize={9} tickLine={false} axisLine={false} />
                  <YAxis stroke="#64748b" fontSize={9} tickLine={false} axisLine={false} />
                  <Tooltip
                    contentStyle={{ background: '#0f141f', border: '1px solid rgba(148,163,184,0.2)', borderRadius: 8, fontSize: 11 }}
                    formatter={(val) => [`${val} kbps`, 'Bandwidth']}
                  />
                  <Bar dataKey="kbps" fill="#34d399" radius={[3, 3, 0, 0]} />
                </BarChart>
              )}
            </ChartBox>
          ) : (
            <div className="h-[160px] flex items-center justify-center text-[11px] text-slate-500 border border-dashed border-slate-800 rounded-xl">
              No video ladder rungs
            </div>
          )}
        </div>
      </div>

      {/* Split-Pane Manifest Explorer */}
      <div className="grid grid-cols-12 gap-4">
        {/* Left Manifest List */}
        <div className="col-span-12 lg:col-span-4 sp-panel rounded-2xl p-3 flex flex-col max-h-[640px]">
          <div className="px-2 py-1.5 mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Captured Manifests ({manifests.length})
            </span>
          </div>
          <div className="space-y-1.5 overflow-y-auto flex-1 pr-1">
            {manifests
              .slice()
              .reverse()
              .map((m) => {
                const isSelected = activeManifest?.requestId === m.requestId;
                const pm = m.parsedManifest;
                const fmt =
                  m.requestType === 'hls_manifest'
                    ? pm && !isManifestError(pm) && pm.format === 'hls' && pm.hasLLHLS
                      ? 'LL-HLS'
                      : 'HLS'
                    : m.requestType === 'dash_manifest'
                    ? 'DASH'
                    : 'ISM';
                const hasDrm = Boolean(pm && !isManifestError(pm) && pm.hasDRM);
                return (
                  <button
                    key={m.requestId}
                    onClick={() => onSelectRequestId(m.requestId)}
                    className={`w-full p-3 rounded-xl border text-left transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-cyan-500/12 border-cyan-500/40 shadow-[0_0_20px_rgba(34,211,238,0.08)]'
                        : 'bg-obsidian-950/60 border-slate-800/80 hover:border-slate-600/80'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                          {fmt}
                        </span>
                        {hasDrm && (
                          <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded bg-violet-500/15 text-violet-300 border border-violet-500/30">
                            <Lock size={9} /> DRM
                          </span>
                        )}
                      </div>
                      <StatusBadge status={m.statusCode} failed={m.failed} />
                    </div>
                    <div className="text-[11px] font-mono text-slate-200 truncate" title={m.url}>
                      {m.url.split('/').slice(-2).join('/')}
                    </div>
                    <div className="text-[10px] text-slate-500 mt-1 flex justify-between font-mono">
                      <span>{formatBytes(m.responseSize)} · {formatDurationMs(m.durationMs)}</span>
                      <span>{new Date(m.timestamp).toLocaleTimeString()}</span>
                    </div>
                  </button>
                );
              })}
            {manifests.length === 0 && (
              <div className="text-xs text-slate-500 text-center py-8">No manifests captured yet.</div>
            )}
          </div>
        </div>

        {/* Right Manifest Inspector */}
        <div className="col-span-12 lg:col-span-8 sp-panel rounded-2xl p-4 flex flex-col max-h-[640px]">
          {activeManifest ? (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3 pb-3 mb-3 border-b border-slate-800/80">
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-mono text-white break-all">{activeManifest.url}</div>
                  <div className="flex flex-wrap items-center gap-2 mt-1.5">
                    <StatusBadge status={activeManifest.statusCode} failed={activeManifest.failed} />
                    {activeManifest.mimeType && (
                      <span className="text-[10px] font-mono text-slate-400 bg-obsidian-950 px-1.5 py-0.5 rounded border border-slate-800">
                        {activeManifest.mimeType}
                      </span>
                    )}
                    <span className="text-[10px] font-mono text-slate-400">{formatBytes(activeManifest.responseSize)}</span>
                    <span className="text-[10px] font-mono text-slate-400">{formatDurationMs(activeManifest.durationMs)}</span>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <CopyButton text={activeManifest.url} label="URL" />
                  {activeManifest.rawManifest && (
                    <button
                      onClick={() => {
                        const ext = activeManifest.requestType === 'hls_manifest' ? 'm3u8' : 'mpd';
                        triggerDownload(`manifest.${ext}`, activeManifest.rawManifest!, 'text/plain');
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium bg-obsidian-750 text-slate-300 border border-slate-700/60 hover:text-white cursor-pointer"
                    >
                      <Download size={12} /> Save
                    </button>
                  )}
                </div>
              </div>

              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <PillTabs<ExplorerView>
                  size="xs"
                  active={view}
                  onChange={setView}
                  tabs={[
                    { id: 'structure', label: 'Structure' },
                    { id: 'segments', label: 'Segments & Timeline' },
                    { id: 'raw', label: 'Raw Source' },
                    { id: 'json', label: 'Parsed JSON' },
                  ]}
                />
                {view === 'raw' && (
                  <div className="relative">
                    <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" />
                    <input
                      value={rawSearch}
                      onChange={(e) => setRawSearch(e.target.value)}
                      placeholder="Filter lines…"
                      className="pl-7 pr-2.5 py-1 rounded-lg bg-obsidian-950 border border-slate-700/60 text-[11px] text-white outline-none focus:border-cyan-500 w-44"
                    />
                  </div>
                )}
              </div>

              <div className="flex-1 overflow-y-auto pr-1">
                {!activeManifest.parsedManifest ? (
                  <div className="text-xs text-slate-500 py-10 text-center">
                    Manifest body not captured yet. If page was loaded before DevTools opened, reload the stream.
                  </div>
                ) : isManifestError(activeManifest.parsedManifest) ? (
                  <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200 flex items-start gap-2">
                    <AlertTriangle size={16} className="shrink-0 mt-0.5" />
                    <span>{(activeManifest.parsedManifest as { error?: string }).error}</span>
                  </div>
                ) : view === 'structure' ? (
                  <ManifestStructureView manifest={activeManifest.parsedManifest} />
                ) : view === 'segments' ? (
                  <ManifestSegmentsView manifest={activeManifest.parsedManifest} />
                ) : view === 'raw' ? (
                  activeManifest.rawManifest ? (
                    <CodeBlock code={filteredRaw || 'No matching lines.'} maxHeight="max-h-[460px]" lineNumbers />
                  ) : (
                    <div className="text-xs text-slate-500 py-10 text-center">Raw source text was not stored for this manifest.</div>
                  )
                ) : (
                  <CodeBlock code={JSON.stringify(activeManifest.parsedManifest, null, 2)} title="Parsed Manifest Object" maxHeight="max-h-[460px]" />
                )}
              </div>
            </>
          ) : (
            <div className="text-xs text-slate-500 py-12 text-center">Select a manifest on the left to inspect.</div>
          )}
        </div>
      </div>
    </div>
  );
}

function ManifestStructureView({ manifest }: { manifest: ParsedManifest }) {
  if (manifest.format === 'dash') {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2 text-[11px]">
          <MetaChip label="Type" value={manifest.isLive ? 'LIVE (dynamic)' : 'VOD (static)'} highlight={manifest.isLive} />
          {manifest.duration && <MetaChip label="Duration" value={formatIsoDuration(manifest.duration).text} />}
          {manifest.minBufferTime && <MetaChip label="Min Buffer" value={formatIsoDuration(manifest.minBufferTime).text} />}
          {manifest.minimumUpdatePeriod && <MetaChip label="Update" value={formatIsoDuration(manifest.minimumUpdatePeriod).text} />}
          {manifest.timeShiftBufferDepth && <MetaChip label="DVR Window" value={formatIsoDuration(manifest.timeShiftBufferDepth).text} />}
          <MetaChip label="Periods" value={String(manifest.periods.length)} />
        </div>

        {manifest.drmSystems.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] uppercase tracking-wider text-slate-500 mr-1">DRM:</span>
            {manifest.drmSystems.map((s) => (
              <DRMBadge key={s} system={s} />
            ))}
          </div>
        )}

        {manifest.laUrls.length > 0 && (
          <div className="rounded-xl bg-obsidian-950/70 border border-slate-800 p-3 space-y-1.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Embedded License URLs (LA_URL)</div>
            {manifest.laUrls.map((l, i) => (
              <div key={i} className="flex items-center justify-between gap-2 text-[11px]">
                <div className="flex items-center gap-2 min-w-0">
                  <DRMBadge system={l.system} compact />
                  <span className="font-mono text-slate-300 truncate">{l.url}</span>
                </div>
                <CopyButton text={l.url} size={10} className="!p-1 shrink-0" />
              </div>
            ))}
          </div>
        )}

        {manifest.periods.map((p, pIdx) => (
          <div key={pIdx} className="rounded-xl border border-slate-700/60 bg-obsidian-950/50 p-3 space-y-3">
            <div className="flex items-center justify-between">
              <div className="text-xs font-bold text-slate-200 uppercase tracking-wider">
                Period {p.id || pIdx + 1}
              </div>
              <div className="flex gap-2 text-[10px] font-mono text-slate-500">
                {p.start && <span>start={p.start}</span>}
                {p.duration && <span>dur={p.duration}</span>}
                {p.eventStreamCount > 0 && <span className="text-amber-300">{p.eventStreamCount} EventStream</span>}
              </div>
            </div>

            {p.adaptations.map((a, aIdx) => {
              const kind = a.contentType || (a.mimeType.includes('video') ? 'video' : a.mimeType.includes('audio') ? 'audio' : 'text');
              const Icon = kind === 'video' ? Film : kind === 'audio' ? Volume2 : Subtitles;
              return (
                <div key={aIdx} className="rounded-lg border border-slate-800 bg-obsidian-900/75 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                    <div className="flex items-center gap-2">
                      <Icon size={14} className={kind === 'video' ? 'text-cyan-400' : kind === 'audio' ? 'text-emerald-400' : 'text-amber-400'} />
                      <span className="text-xs font-semibold text-white uppercase">{kind}</span>
                      {a.lang && <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-slate-800 text-slate-300">{a.lang}</span>}
                      {a.label && <span className="text-[11px] text-slate-400">{a.label}</span>}
                      {a.mimeType && <span className="text-[10px] font-mono text-slate-500">{a.mimeType}</span>}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {a.roles.map((r) => (
                        <span key={r} className="text-[10px] px-1.5 py-0.2 rounded bg-sky-500/10 text-sky-300 border border-sky-500/20">
                          {r}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    {a.representations.map((r, rIdx) => {
                      const codecs = decodeCodecList(r.codecs);
                      const resLabel = getResolutionLabel(r.width, r.height);
                      return (
                        <div
                          key={rIdx}
                          className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-md bg-obsidian-950/75 border border-slate-800/80 text-[11px]"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-slate-400">{r.id}</span>
                            {r.width && r.height && (
                              <span className="font-mono font-semibold text-white">
                                {r.width}×{r.height}
                                {resLabel && <span className="text-cyan-400 ml-1 text-[10px]">{resLabel}</span>}
                              </span>
                            )}
                            <span className="font-mono text-emerald-300">{formatBitrate(r.bandwidth)}</span>
                            {r.frameRate && <span className="font-mono text-slate-400">{r.frameRate}fps</span>}
                            {r.audioSamplingRate && <span className="font-mono text-slate-400">{Number(r.audioSamplingRate) / 1000}kHz</span>}
                          </div>
                          <div className="flex flex-wrap items-center gap-1">
                            {codecs.map((c, ci) => (
                              <span
                                key={ci}
                                title={c.raw}
                                className="text-[10px] px-1.5 py-0.5 rounded bg-obsidian-800 border border-slate-700/60 text-slate-200 font-mono"
                              >
                                {c.description}
                                {c.hdrHint && <span className="ml-1 text-amber-300">· HDR</span>}
                              </span>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {a.contentProtections.length > 0 && (
                    <div className="mt-2.5 pt-2.5 border-t border-slate-800 space-y-1">
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-violet-300 flex items-center gap-1">
                        <Lock size={10} /> Content Protection ({a.contentProtections.length})
                      </div>
                      {a.contentProtections.map((cp, ci) => (
                        <div key={ci} className="flex flex-wrap items-center justify-between gap-2 px-2 py-1 rounded bg-obsidian-950 border border-slate-800 text-[10px]">
                          <div className="flex flex-wrap items-center gap-2 min-w-0">
                            <DRMBadge system={cp.system} />
                            {cp.value && <span className="font-mono text-slate-300">{cp.value}</span>}
                            {cp.defaultKid && (
                              <span className="font-mono text-cyan-300 break-all">KID: {cp.defaultKid}</span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5">
                            {cp.pssh && (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                                PSSH
                              </span>
                            )}
                            {cp.playreadyPro && (
                              <span className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30">
                                PRO
                              </span>
                            )}
                            {cp.defaultKid && <CopyButton text={cp.defaultKid} size={9} className="!p-0.5" />}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    );
  }

  if (manifest.format === 'hls') {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2 text-[11px]">
          <MetaChip label="Playlist" value={manifest.isMaster ? 'MASTER' : manifest.isLive ? 'MEDIA (LIVE)' : 'MEDIA (VOD)'} highlight={manifest.isLive} />
          {manifest.version && <MetaChip label="Version" value={`v${manifest.version}`} />}
          {manifest.targetDuration !== undefined && <MetaChip label="Target Dur" value={`${manifest.targetDuration}s`} />}
          {manifest.totalDuration > 0 && <MetaChip label="Total Dur" value={formatSeconds(manifest.totalDuration)} />}
          {manifest.segmentCount > 0 && <MetaChip label="Segments" value={String(manifest.segmentCount)} />}
          {manifest.hasLLHLS && <MetaChip label="Low-Latency" value="LL-HLS" highlight />}
          {manifest.discontinuityCount > 0 && <MetaChip label="Discontinuities" value={String(manifest.discontinuityCount)} />}
        </div>

        {manifest.drmSystems.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] uppercase tracking-wider text-slate-500 mr-1">DRM:</span>
            {manifest.drmSystems.map((s) => (
              <DRMBadge key={s} system={s} />
            ))}
          </div>
        )}

        {manifest.streams.length > 0 && (
          <div className="rounded-xl border border-slate-700/60 bg-obsidian-950/50 p-3 space-y-2">
            <div className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
              <Film size={13} className="text-cyan-400" /> Video Variants ({manifest.streams.length})
            </div>
            {manifest.streams.map((s, i) => {
              const codecs = decodeCodecList(s.codecs);
              return (
                <div key={i} className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-obsidian-900 border border-slate-800 text-[11px]">
                  <div className="flex flex-wrap items-center gap-2">
                    {s.resolution && (
                      <span className="font-mono font-semibold text-white">
                        {s.resolution}
                        {getResolutionLabel(s.width, s.height) && (
                          <span className="text-cyan-400 text-[10px] ml-1">{getResolutionLabel(s.width, s.height)}</span>
                        )}
                      </span>
                    )}
                    <span className="font-mono text-emerald-300">{formatBitrate(s.bandwidth)}</span>
                    {s.frameRate && <span className="font-mono text-slate-400">{s.frameRate}fps</span>}
                    {s.videoRange && (
                      <span className="text-[10px] px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 font-mono">
                        {s.videoRange}
                      </span>
                    )}
                    {s.hdcpLevel && (
                      <span className="text-[10px] px-1.5 py-0.2 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30 font-mono">
                        HDCP {s.hdcpLevel}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    {codecs.map((c, ci) => (
                      <span key={ci} title={c.raw} className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-obsidian-800 border border-slate-700/60 text-slate-200">
                        {c.description}
                      </span>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {manifest.mediaTracks.length > 0 && (
          <div className="rounded-xl border border-slate-700/60 bg-obsidian-950/50 p-3 space-y-1.5">
            <div className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
              <Volume2 size={13} className="text-emerald-400" /> Rendition Groups / #EXT-X-MEDIA ({manifest.mediaTracks.length})
            </div>
            {manifest.mediaTracks.map((t, i) => (
              <div key={i} className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-obsidian-900 border border-slate-800 text-[11px]">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-slate-800 text-slate-300">{t.type}</span>
                  <span className="font-medium text-white">{t.name}</span>
                  {t.language && <span className="font-mono text-cyan-300 text-[10px]">{t.language}</span>}
                  {t.channels && <span className="font-mono text-slate-400 text-[10px]">{t.channels}ch</span>}
                  {t.isDefault && <span className="text-[10px] text-emerald-300">DEFAULT</span>}
                  {t.forced && <span className="text-[10px] text-amber-300">FORCED</span>}
                </div>
                <span className="text-[10px] font-mono text-slate-500">{t.groupId}</span>
              </div>
            ))}
          </div>
        )}

        {manifest.keys.length > 0 && (
          <div className="rounded-xl border border-slate-700/60 bg-obsidian-950/50 p-3 space-y-1.5">
            <div className="text-xs font-semibold text-violet-300 flex items-center gap-1.5">
              <Lock size={13} /> Encryption Keys ({manifest.keys.length})
            </div>
            {manifest.keys.map((k, i) => (
              <div key={i} className="px-2.5 py-2 rounded-lg bg-obsidian-900 border border-slate-800 text-[11px] space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <DRMBadge system={k.system} />
                    <span className="font-mono text-white">{k.METHOD}</span>
                    <span className="text-[10px] text-slate-500">#{k.tag}</span>
                  </div>
                  {k.KEYID && <span className="font-mono text-[10px] text-cyan-300">KEYID={k.KEYID}</span>}
                </div>
                {k.KEYFORMAT && <div className="text-[10px] font-mono text-slate-400">KEYFORMAT: {k.KEYFORMAT}</div>}
                {k.fairplaySkd && (
                  <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-pink-300">
                    <span className="truncate">{k.fairplaySkd}</span>
                    <CopyButton text={k.fairplaySkd} size={9} className="!p-0.5" />
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  // Smooth Streaming (ISM)
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <MetaChip label="Format" value="Smooth Streaming (ISM)" />
        <MetaChip label="Live" value={manifest.isLive ? 'Yes' : 'No'} highlight={manifest.isLive} />
        <MetaChip label="Tracks" value={String(manifest.tracks.length)} />
      </div>
      {manifest.tracks.map((t, i) => (
        <div key={i} className="rounded-xl border border-slate-800 bg-obsidian-950/60 p-3">
          <div className="text-xs font-semibold text-white uppercase mb-2">
            {t.type} {t.language && <span className="text-cyan-300 font-mono text-[10px] ml-1">({t.language})</span>}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {t.qualities.map((q, qi) => (
              <span key={qi} className="text-[10px] font-mono px-2 py-1 rounded bg-obsidian-900 border border-slate-800 text-slate-200">
                {q.width && q.height ? `${q.width}×${q.height} ` : ''}
                {formatBitrate(q.bitrate)}
                {q.fourCC ? ` [${q.fourCC}]` : ''}
              </span>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function ManifestSegmentsView({ manifest }: { manifest: ParsedManifest }) {
  if (manifest.format === 'hls') {
    if (manifest.segments.length === 0 && manifest.dateRanges.length === 0 && manifest.mapUris.length === 0) {
      return (
        <div className="text-xs text-slate-500 py-8 text-center flex flex-col items-center gap-2">
          <Radio size={18} className="opacity-50" />
          This is an HLS Master playlist. Select a child media playlist (.m3u8) to inspect segment durations, SCTE-35 markers & discontinuities.
        </div>
      );
    }
    return (
      <div className="space-y-4">
        {manifest.avgSegmentDuration !== undefined && (
          <div className="flex flex-wrap gap-2">
            <MetaChip label="Avg Seg" value={`${manifest.avgSegmentDuration.toFixed(2)}s`} />
            <MetaChip label="Min" value={`${manifest.minSegmentDuration?.toFixed(2)}s`} />
            <MetaChip label="Max" value={`${manifest.maxSegmentDuration?.toFixed(2)}s`} />
            <MetaChip label="Total" value={`${manifest.segmentCount} segs`} />
          </div>
        )}
        {manifest.mapUris.length > 0 && (
          <div className="rounded-lg bg-obsidian-950/70 border border-slate-800 p-2.5">
            <div className="text-[10px] font-semibold uppercase text-slate-400 mb-1">Init Segments (#EXT-X-MAP)</div>
            {manifest.mapUris.map((u, i) => (
              <div key={i} className="text-[11px] font-mono text-cyan-300 truncate">{u}</div>
            ))}
          </div>
        )}
        {manifest.dateRanges.length > 0 && (
          <div className="rounded-lg bg-amber-500/5 border border-amber-500/25 p-2.5 space-y-1">
            <div className="text-[10px] font-semibold uppercase text-amber-300">SCTE-35 / DATERANGE Markers ({manifest.dateRanges.length})</div>
            {manifest.dateRanges.map((dr, i) => (
              <div key={i} className="text-[10px] font-mono text-slate-300">
                {dr.id} {dr.class ? `(${dr.class})` : ''} {dr.duration ? `· ${dr.duration}s` : ''} {dr.scte35Out ? '· SCTE35-OUT' : ''}
              </div>
            ))}
          </div>
        )}
        {manifest.segments.length > 0 && (
          <div className="rounded-xl border border-slate-800 overflow-hidden">
            <table className="w-full text-[11px] font-mono">
              <thead className="bg-obsidian-800 text-slate-400 text-left">
                <tr>
                  <th className="px-3 py-1.5">#</th>
                  <th className="px-3 py-1.5">Duration</th>
                  <th className="px-3 py-1.5">Flags</th>
                  <th className="px-3 py-1.5">URI</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {manifest.segments.map((seg) => (
                  <tr key={seg.index} className="hover:bg-white/[0.02]">
                    <td className="px-3 py-1.5 text-slate-500">{seg.index}</td>
                    <td className="px-3 py-1.5 text-emerald-300">{seg.duration.toFixed(3)}s</td>
                    <td className="px-3 py-1.5">
                      {seg.discontinuity && <span className="text-[9px] px-1 py-0.2 rounded bg-amber-500/15 text-amber-300 mr-1">DISC</span>}
                      {seg.byteRange && <span className="text-[9px] px-1 py-0.2 rounded bg-sky-500/15 text-sky-300">{seg.byteRange}</span>}
                    </td>
                    <td className="px-3 py-1.5 text-slate-300 truncate max-w-[320px]" title={seg.url}>{seg.uri}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    );
  }

  if (manifest.format === 'dash') {
    const templates = manifest.periods.flatMap((p) =>
      p.adaptations
        .filter((a) => a.segmentTemplateInfo)
        .map((a) => ({ period: p.id, track: a.contentType || a.id, info: a.segmentTemplateInfo! }))
    );
    return templates.length > 0 ? (
      <div className="space-y-3">
        {templates.map((t, i) => (
          <div key={i} className="rounded-xl border border-slate-800 bg-obsidian-950/70 p-3 space-y-1.5 text-[11px] font-mono">
            <div className="text-xs font-sans font-semibold text-cyan-300">
              Period {t.period || '1'} · {t.track.toUpperCase()} SegmentTemplate
            </div>
            {t.info.initialization && <div className="text-slate-300"><span className="text-slate-500">init:</span> {t.info.initialization}</div>}
            {t.info.media && <div className="text-slate-300"><span className="text-slate-500">media:</span> {t.info.media}</div>}
            <div className="flex flex-wrap gap-3 text-[10px] text-slate-400 pt-1">
              {t.info.timescale && <span>timescale={t.info.timescale}</span>}
              {t.info.duration && <span>duration={t.info.duration}</span>}
              {t.info.startNumber && <span>startNumber={t.info.startNumber}</span>}
              {t.info.hasTimeline && <span className="text-amber-300">SegmentTimeline ({t.info.timelineCount} S entries)</span>}
            </div>
          </div>
        ))}
      </div>
    ) : (
      <div className="text-xs text-slate-500 py-8 text-center">No SegmentTemplate elements found in this MPD.</div>
    );
  }

  return <div className="text-xs text-slate-500 py-8 text-center">Timeline view is available for HLS and DASH manifests.</div>;
}

function MetaChip({ label, value, highlight = false }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-mono ${
        highlight
          ? 'bg-cyan-500/12 border-cyan-500/30 text-cyan-200'
          : 'bg-obsidian-950/70 border-slate-800 text-slate-200'
      }`}
    >
      <span className="text-slate-500 font-sans text-[10px]">{label}</span>
      <span className="font-semibold">{value}</span>
    </div>
  );
}
