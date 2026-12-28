import { useMemo } from 'react';
import {
  Activity,
  Shield,
  KeyRound,
  AlertTriangle,
  HardDrive,
  Clock,
  ArrowRight,
  Sparkles,
  Radio,
  Lock,
} from 'lucide-react';
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import type { AppTab, DRMSystemName, NetworkEvent } from '../../types/index.ts';
import { isManifestError } from '../../types/index.ts';
import { computeDiagnostics } from '../../utils/diagnostics.ts';
import { formatBitrate, formatBytes, formatDurationMs, formatIsoDuration, formatSeconds } from '../../utils/binary.ts';
import { ChartBox, CopyButton, DRMBadge, HealthGauge, SectionHeader, SeverityIcon, StatusBadge } from '../components/Common.tsx';

export function OverviewTab({
  events,
  onNavigate,
  onSelectEvent,
  onLoadSample,
}: {
  events: NetworkEvent[];
  onNavigate: (tab: AppTab) => void;
  onSelectEvent: (requestId: string, tab: AppTab) => void;
  onLoadSample: () => void;
}) {
  const health = useMemo(() => computeDiagnostics(events), [events]);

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
  const licenses = useMemo(() => events.filter((e) => e.requestType === 'drm_request'), [events]);

  const totalBytes = useMemo(() => segments.reduce((sum, s) => sum + (s.responseSize || 0), 0), [segments]);
  const failedSegments = useMemo(
    () => segments.filter((s) => s.failed || (s.statusCode !== undefined && s.statusCode >= 400)).length,
    [segments]
  );
  const avgLatency = useMemo(() => {
    const list = segments.map((s) => s.durationMs).filter((d): d is number => typeof d === 'number' && d > 0);
    return list.length ? Math.round(list.reduce((a, b) => a + b, 0) / list.length) : 0;
  }, [segments]);

  const throughputSeries = useMemo(() => {
    return segments.slice(-24).map((s, idx) => {
      const mbps =
        s.responseSize && s.durationMs && s.durationMs > 0
          ? Number(((s.responseSize * 8) / (s.durationMs / 1000) / 1_000_000).toFixed(2))
          : 0;
      return {
        idx: `#${idx + 1}`,
        mbps,
        latency: s.durationMs || 0,
        sizeKB: s.responseSize ? Math.round(s.responseSize / 1024) : 0,
        status: s.statusCode || 0,
      };
    });
  }, [segments]);

  const detectedDrmSystems = useMemo(() => {
    const set = new Set<DRMSystemName>();
    for (const m of manifests) {
      if (m.parsedManifest && !isManifestError(m.parsedManifest)) {
        m.parsedManifest.drmSystems.forEach((s) => set.add(s));
      }
    }
    for (const l of licenses) {
      if (l.drmSystemHint) set.add(l.drmSystemHint);
    }
    for (const e of events) {
      e.initAnalysis?.psshBoxes.forEach((p) => {
        if (p.system !== 'Unknown') set.add(p.system);
      });
    }
    return Array.from(set);
  }, [manifests, licenses, events]);

  const psshCount = useMemo(() => {
    const seen = new Set<string>();
    for (const m of manifests) {
      if (m.parsedManifest && !isManifestError(m.parsedManifest)) {
        m.parsedManifest.extractedPssh.forEach((p) => seen.add(p.psshBase64));
      }
    }
    for (const e of events) {
      e.initAnalysis?.psshBoxes.forEach((p) => seen.add(p.psshBase64));
    }
    return seen.size;
  }, [manifests, events]);

  const latestManifest = manifests[manifests.length - 1];

  const abrSummary = useMemo(() => {
    if (!latestManifest?.parsedManifest || isManifestError(latestManifest.parsedManifest)) return null;
    const pm = latestManifest.parsedManifest;
    if (pm.format === 'dash') {
      const videoReps = pm.periods
        .flatMap((p) => p.adaptations)
        .filter((a) => a.contentType === 'video' || a.mimeType.includes('video'))
        .flatMap((a) => a.representations);
      const maxBw = videoReps.reduce((m, r) => Math.max(m, r.bandwidth), 0);
      const maxH = videoReps.reduce((m, r) => Math.max(m, r.height || 0), 0);
      return {
        format: 'DASH',
        isLive: pm.isLive,
        duration: formatIsoDuration(pm.duration).text,
        rungs: videoReps.length,
        peakBw: formatBitrate(maxBw),
        peakRes: maxH ? `${maxH}p` : '—',
        audioTracks: pm.periods.flatMap((p) => p.adaptations).filter((a) => a.contentType === 'audio' || a.mimeType.includes('audio')).length,
        subTracks: pm.periods.flatMap((p) => p.adaptations).filter((a) => a.contentType === 'text' || a.mimeType.includes('vtt') || a.mimeType.includes('ttml')).length,
      };
    }
    if (pm.format === 'hls') {
      const maxBw = pm.streams.reduce((m, s) => Math.max(m, s.bandwidth), 0);
      const maxH = pm.streams.reduce((m, s) => Math.max(m, s.height || 0), 0);
      return {
        format: pm.hasLLHLS ? 'LL-HLS' : 'HLS',
        isLive: pm.isLive,
        duration: pm.totalDuration > 0 ? formatSeconds(pm.totalDuration) : pm.isLive ? 'Live' : 'Master',
        rungs: pm.streams.length,
        peakBw: formatBitrate(maxBw),
        peakRes: maxH ? `${maxH}p` : '—',
        audioTracks: pm.mediaTracks.filter((t) => t.type === 'AUDIO').length,
        subTracks: pm.mediaTracks.filter((t) => t.type === 'SUBTITLES').length,
      };
    }
    return {
      format: 'ISM',
      isLive: pm.isLive,
      duration: pm.duration || '—',
      rungs: pm.tracks.filter((t) => t.type === 'video').flatMap((t) => t.qualities).length,
      peakBw: '—',
      peakRes: '—',
      audioTracks: pm.tracks.filter((t) => t.type === 'audio').length,
      subTracks: pm.tracks.filter((t) => t.type === 'text').length,
    };
  }, [latestManifest]);

  if (events.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[460px] text-center px-6">
        <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-cyan-500/20 to-violet-500/20 border border-cyan-500/30 flex items-center justify-center mb-5 shadow-[0_0_40px_rgba(34,211,238,0.18)]">
          <Radio size={28} className="text-cyan-400 animate-pulse" />
        </div>
        <h2 className="text-xl font-bold text-white tracking-tight">Ready to Probe Streams & DRM</h2>
        <p className="text-sm text-slate-400 max-w-lg mt-2 leading-relaxed">
          Play any HLS, DASH, or Smooth Streaming video in this tab. StreamProbe automatically captures manifests, decodes PSSH/CENC boxes, analyzes Widevine/PlayReady/ClearKey licenses, and checks JWT auth & CORS health.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3 mt-6">
          <button
            onClick={onLoadSample}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-cyan-500 to-sky-500 text-slate-950 font-semibold text-xs shadow-lg shadow-cyan-500/20 hover:brightness-110 transition-all cursor-pointer"
          >
            <Sparkles size={15} />
            Load Sample Multi-DRM Session
          </button>
          <button
            onClick={() => onNavigate('toolkit')}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-obsidian-800 border border-slate-700 text-slate-200 font-medium text-xs hover:bg-obsidian-750 transition-colors cursor-pointer"
          >
            Open EME / PSSH Toolkit
            <ArrowRight size={14} />
          </button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-10 max-w-2xl w-full text-left">
          <FeatureHint title="Manifests & ABR" desc="DASH MPD, HLS M3U8, LL-HLS & Smooth Streaming parser with raw source viewer." />
          <FeatureHint title="DRM & PSSH Lab" desc="Full v0/v1 PSSH, Widevine protobuf, PlayReady PRO/WRMHEADER & MP4 CENC boxes." />
          <FeatureHint title="License Debugger" desc="Challenge/response inspection, JWT expiry checks, CORS audits & Replay Lab." />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <KpiCard
          icon={<Activity size={16} className="text-cyan-400" />}
          label="Manifests"
          value={String(manifests.length)}
          sub={abrSummary ? `${abrSummary.format} · ${abrSummary.isLive ? 'LIVE' : 'VOD'}` : 'Awaiting parse'}
          onClick={() => onNavigate('streams')}
        />
        <KpiCard
          icon={<HardDrive size={16} className="text-sky-400" />}
          label="Segments / Data"
          value={String(segments.length)}
          sub={formatBytes(totalBytes)}
          onClick={() => onNavigate('streams')}
        />
        <KpiCard
          icon={<Clock size={16} className="text-emerald-400" />}
          label="Avg Latency"
          value={avgLatency ? `${avgLatency} ms` : '—'}
          sub={throughputSeries.length ? `Peak ${Math.max(...throughputSeries.map((d) => d.mbps)).toFixed(1)} Mbps` : 'No timing yet'}
        />
        <KpiCard
          icon={<Shield size={16} className="text-violet-400" />}
          label="PSSH / DRM"
          value={String(psshCount)}
          sub={detectedDrmSystems.length ? `${detectedDrmSystems.length} system${detectedDrmSystems.length > 1 ? 's' : ''}` : 'Clear'}
          onClick={() => onNavigate('drm')}
        />
        <KpiCard
          icon={failedSegments > 0 || health.errorCount > 0 ? <AlertTriangle size={16} className="text-rose-400" /> : <KeyRound size={16} className="text-amber-400" />}
          label="Licenses / Errors"
          value={`${licenses.length}`}
          sub={health.errorCount > 0 ? `${health.errorCount} critical issue${health.errorCount > 1 ? 's' : ''}` : `${failedSegments} seg errors`}
          alert={health.errorCount > 0 || failedSegments > 0}
          onClick={() => onNavigate('licenses')}
        />
      </div>

      {/* Main Row: Health + Diagnostics + Throughput */}
      <div className="grid grid-cols-12 gap-4">
        {/* Health Score + Diagnostics */}
        <div className="col-span-12 xl:col-span-5 sp-panel rounded-2xl p-5 flex flex-col">
          <SectionHeader
            title="Stream Health & Diagnostics"
            subtitle="Automated playback, CORS, JWT & DRM checks"
            right={
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-obsidian-950 border border-slate-800 text-slate-400">
                {health.errorCount}E · {health.warningCount}W · {health.infoCount}I
              </span>
            }
          />
          <div className="flex flex-col sm:flex-row items-center gap-5 mb-4">
            <HealthGauge score={health.score} grade={health.grade} label={health.label} />
            <div className="flex-1 w-full space-y-2.5 text-xs">
              <div>
                <div className="text-[10px] uppercase tracking-wider text-slate-500 mb-1.5">Detected DRM Systems</div>
                {detectedDrmSystems.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {detectedDrmSystems.map((sys) => (
                      <DRMBadge key={sys} system={sys} />
                    ))}
                  </div>
                ) : (
                  <span className="text-slate-500 italic">No DRM detected (clear stream)</span>
                )}
              </div>
              {abrSummary && (
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <MiniStat label="Peak Quality" value={abrSummary.peakRes} />
                  <MiniStat label="Peak Bitrate" value={abrSummary.peakBw} />
                  <MiniStat label="Video Rungs" value={String(abrSummary.rungs)} />
                  <MiniStat label="Audio / Subs" value={`${abrSummary.audioTracks} / ${abrSummary.subTracks}`} />
                </div>
              )}
            </div>
          </div>

          <div className="space-y-2 overflow-y-auto max-h-56 pr-1 flex-1">
            {health.diagnostics.length === 0 ? (
              <div className="text-xs text-slate-500 py-4 text-center">No diagnostics flagged yet.</div>
            ) : (
              health.diagnostics.map((d) => (
                <div
                  key={d.id}
                  onClick={() => {
                    if (d.requestId) {
                      const target: AppTab =
                        d.category === 'license' || d.category === 'cors' || d.category === 'auth'
                          ? 'licenses'
                          : d.category === 'manifest'
                          ? 'streams'
                          : 'network';
                      onSelectEvent(d.requestId, target);
                    }
                  }}
                  className={`flex items-start gap-2.5 p-2.5 rounded-xl border text-left transition-colors ${
                    d.requestId ? 'cursor-pointer hover:bg-white/[0.03]' : ''
                  } ${
                    d.severity === 'error'
                      ? 'bg-rose-500/8 border-rose-500/25'
                      : d.severity === 'warning'
                      ? 'bg-amber-500/8 border-amber-500/25'
                      : d.severity === 'pass'
                      ? 'bg-emerald-500/8 border-emerald-500/25'
                      : 'bg-sky-500/8 border-sky-500/20'
                  }`}
                >
                  <SeverityIcon severity={d.severity} size={14} />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium text-slate-100">{d.title}</div>
                    <div className="text-[11px] text-slate-400 break-words mt-0.5">{d.detail}</div>
                    {d.recommendation && (
                      <div className="text-[10px] text-cyan-300/80 mt-1">Tip: {d.recommendation}</div>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Live Segment Throughput Chart */}
        <div className="col-span-12 xl:col-span-7 sp-panel rounded-2xl p-5 flex flex-col">
          <SectionHeader
            title="Live Segment Throughput (Mbps)"
            subtitle="Measured directly from real intercepted segment sizes & download times"
            right={
              <button
                onClick={() => onNavigate('streams')}
                className="inline-flex items-center gap-1 text-[11px] text-cyan-400 hover:text-cyan-300 cursor-pointer"
              >
                Full Telemetry <ArrowRight size={12} />
              </button>
            }
          />
          {throughputSeries.length > 0 ? (
            <ChartBox height={240} className="mt-1">
              {({ width, height }) => (
                <AreaChart width={width} height={height} data={throughputSeries} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                  <defs>
                    <linearGradient id="spThroughputGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#22d3ee" stopOpacity={0.38} />
                      <stop offset="95%" stopColor="#22d3ee" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.1)" vertical={false} />
                  <XAxis dataKey="idx" stroke="#64748b" fontSize={10} tickLine={false} axisLine={false} />
                  <YAxis stroke="#64748b" fontSize={10} tickLine={false} axisLine={false} unit=" M" />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f141f',
                      border: '1px solid rgba(148,163,184,0.22)',
                      borderRadius: '10px',
                      fontSize: '11px',
                    }}
                    labelStyle={{ color: '#94a3b8' }}
                    formatter={(val, name) => [
                      name === 'mbps' ? `${val} Mbps` : `${val} ms`,
                      name === 'mbps' ? 'Throughput' : 'Latency',
                    ]}
                  />
                  <Area
                    type="monotone"
                    dataKey="mbps"
                    stroke="#22d3ee"
                    strokeWidth={2}
                    fill="url(#spThroughputGrad)"
                    activeDot={{ r: 4, fill: '#22d3ee' }}
                  />
                </AreaChart>
              )}
            </ChartBox>
          ) : (
            <div className="flex-1 min-h-[240px] flex items-center justify-center border border-dashed border-slate-700/60 rounded-xl text-xs text-slate-500">
              Throughput chart populates automatically as media segments arrive.
            </div>
          )}

          {/* Active Manifest Quick Strip */}
          {latestManifest && (
            <div className="mt-4 p-3 rounded-xl bg-obsidian-950/70 border border-slate-800/80 flex flex-col sm:flex-row sm:items-center gap-3">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 mb-1">
                  <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 uppercase">
                    {abrSummary?.format || latestManifest.requestType}
                  </span>
                  <StatusBadge status={latestManifest.statusCode} failed={latestManifest.failed} />
                  <span className="text-[10px] text-slate-500 font-mono">
                    {formatDurationMs(latestManifest.durationMs)}
                  </span>
                  {abrSummary?.duration && (
                    <span className="text-[10px] text-slate-400 font-mono">Dur: {abrSummary.duration}</span>
                  )}
                </div>
                <div className="text-xs font-mono text-slate-300 truncate" title={latestManifest.url}>
                  {latestManifest.url}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <CopyButton text={latestManifest.url} label="URL" />
                <button
                  onClick={() => onSelectEvent(latestManifest.requestId, 'streams')}
                  className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 hover:bg-cyan-500/25 cursor-pointer"
                >
                  Inspect
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Row: Recent License Exchanges */}
      <div className="sp-panel rounded-2xl p-5">
        <SectionHeader
          title="Recent DRM License Exchanges"
          subtitle="Click any license event to decode challenge, response, CORS headers & JWT tokens"
          right={
            <button
              onClick={() => onNavigate('licenses')}
              className="inline-flex items-center gap-1 text-[11px] text-violet-300 hover:text-violet-200 cursor-pointer"
            >
              Open License Debugger <ArrowRight size={12} />
            </button>
          }
        />
        {licenses.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {licenses
              .slice(-6)
              .reverse()
              .map((lic) => (
                <button
                  key={lic.requestId}
                  onClick={() => onSelectEvent(lic.requestId, 'licenses')}
                  className="p-3 rounded-xl bg-obsidian-950/70 border border-slate-800/80 hover:border-violet-500/40 transition-all text-left cursor-pointer group"
                >
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <DRMBadge system={lic.drmSystemHint || 'Unknown'} />
                    <StatusBadge status={lic.statusCode} failed={lic.failed} errorText={lic.errorText} />
                  </div>
                  <div className="text-[11px] font-mono text-slate-300 truncate group-hover:text-white" title={lic.url}>
                    {lic.url}
                  </div>
                  <div className="flex items-center justify-between mt-2 text-[10px] text-slate-500 font-mono">
                    <span>{lic.method} · {formatDurationMs(lic.durationMs)}</span>
                    <span>{new Date(lic.timestamp).toLocaleTimeString()}</span>
                  </div>
                </button>
              ))}
          </div>
        ) : (
          <div className="text-xs text-slate-500 flex items-center gap-2 py-3">
            <Lock size={14} /> No DRM license exchanges captured yet for this session.
          </div>
        )}
      </div>
    </div>
  );
}

function KpiCard({
  icon,
  label,
  value,
  sub,
  alert = false,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  sub: string;
  alert?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={`sp-card rounded-2xl p-4 text-left transition-all ${
        onClick ? 'cursor-pointer hover:border-slate-600/80 hover:bg-obsidian-750/60' : 'cursor-default'
      } ${alert ? '!border-rose-500/35 !bg-rose-500/[0.06]' : ''}`}
    >
      <div className="flex items-center justify-between mb-2">
        <span className="text-[11px] font-medium text-slate-400">{label}</span>
        <span className="p-1.5 rounded-lg bg-obsidian-950/70 border border-slate-800">{icon}</span>
      </div>
      <div className={`text-2xl font-bold font-mono tracking-tight ${alert ? 'text-rose-300' : 'text-white'}`}>
        {value}
      </div>
      <div className={`text-[11px] mt-1 truncate ${alert ? 'text-rose-400/90' : 'text-slate-500'}`}>{sub}</div>
    </button>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-obsidian-950/70 border border-slate-800/80 rounded-lg px-2.5 py-1.5">
      <div className="text-[9px] uppercase tracking-wider text-slate-500">{label}</div>
      <div className="text-xs font-mono font-semibold text-slate-200">{value}</div>
    </div>
  );
}

function FeatureHint({ title, desc }: { title: string; desc: string }) {
  return (
    <div className="sp-card rounded-xl p-3.5">
      <div className="text-xs font-semibold text-slate-200 mb-1">{title}</div>
      <div className="text-[11px] text-slate-500 leading-relaxed">{desc}</div>
    </div>
  );
}
