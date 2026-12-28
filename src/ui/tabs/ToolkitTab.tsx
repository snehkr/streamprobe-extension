import { useState } from 'react';
import {
  ShieldCheck,
  Cpu,
  ArrowLeftRight,
  KeyRound,
  FileCode2,
  Play,
  CheckCircle2,
  XCircle,
  RefreshCw,
} from 'lucide-react';
import type { ParsedManifest } from '../../types/index.ts';
import { probeEmeCapabilities, probeMediaCapability, type EmeProbeResult, type MediaCapResult } from '../../drm/eme.ts';
import { parseAnyManifest } from '../../parsers/index.ts';
import { convertKeyIdFormats, formatHexDump, parseInputToBytes } from '../../utils/binary.ts';
import { decodeCodec, guessMimeTypeForCodec } from '../../utils/codecs.ts';
import { formatTokenExpiry, tryDecodeBase64Json, tryDecodeJwt } from '../../utils/tokens.ts';
import { CodeBlock, CopyButton, PillTabs, SectionHeader } from '../components/Common.tsx';

type ToolTab = 'eme' | 'codec' | 'kid' | 'jwt' | 'manifest';

export function ToolkitTab() {
  const [tool, setTool] = useState<ToolTab>('eme');

  return (
    <div className="space-y-5">
      <PillTabs<ToolTab>
        active={tool}
        onChange={setTool}
        tabs={[
          { id: 'eme', label: 'EME / CDM & HDCP' },
          { id: 'codec', label: 'Codec & MediaCap' },
          { id: 'kid', label: 'KID / PR GUID' },
          { id: 'jwt', label: 'JWT & Base64' },
          { id: 'manifest', label: 'Manual Manifest' },
        ]}
      />

      {tool === 'eme' && <EmeMatrixTool />}
      {tool === 'codec' && <CodecTool />}
      {tool === 'kid' && <KidConverterTool />}
      {tool === 'jwt' && <JwtTool />}
      {tool === 'manifest' && <ManualManifestTool />}
    </div>
  );
}

function EmeMatrixTool() {
  const [loading, setLoading] = useState(false);
  const [available, setAvailable] = useState<boolean | null>(null);
  const [results, setResults] = useState<EmeProbeResult[]>([]);
  const [hdcp, setHdcp] = useState<Record<string, string>>({});
  const [schemeFilter, setSchemeFilter] = useState<'cenc' | 'cbcs'>('cenc');

  const runProbe = async () => {
    setLoading(true);
    try {
      const res = await probeEmeCapabilities();
      setAvailable(res.available);
      setResults(res.results);
      setHdcp(res.hdcpMatrix);
    } finally {
      setLoading(false);
    }
  };

  const groupedRows = (() => {
    const filtered = results.filter((r) => r.scheme === schemeFilter);
    const map = new Map<string, { label: string; displayName: string; robustness: string; items: EmeProbeResult[] }>();
    for (const r of filtered) {
      const key = `${r.keySystem}|${r.robustness}`;
      if (!map.has(key)) {
        map.set(key, {
          label: `${r.displayName} ${r.robustnessLabel}`,
          displayName: r.displayName,
          robustness: r.robustnessLabel,
          items: [],
        });
      }
      map.get(key)!.items.push(r);
    }
    return Array.from(map.values());
  })();

  const codecs = ['H.264', 'HEVC', 'VP9', 'AV1', 'AAC', 'E-AC-3'];

  return (
    <div className="sp-panel rounded-2xl p-5 space-y-5">
      <SectionHeader
        title="Live Browser EME / CDM Capability Matrix"
        subtitle="Probes navigator.requestMediaKeySystemAccess for Widevine L1–L3, PlayReady SL150–3000, FairPlay, ClearKey & HDCP output protection"
        right={
          <button
            onClick={runProbe}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-cyan-500 text-slate-950 font-semibold text-xs hover:bg-cyan-400 disabled:opacity-50 cursor-pointer"
          >
            {loading ? <RefreshCw size={13} className="animate-spin" /> : <Play size={13} />}
            {results.length ? 'Re-run Probe' : 'Run Live DRM Probe'}
          </button>
        }
      />

      {available === false && (
        <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200">
          EME (navigator.requestMediaKeySystemAccess) is unavailable in this context.
        </div>
      )}

      {results.length > 0 && (
        <>
          <div className="flex items-center justify-between gap-3">
            <PillTabs<'cenc' | 'cbcs'>
              size="xs"
              active={schemeFilter}
              onChange={setSchemeFilter}
              tabs={[
                { id: 'cenc', label: 'CENC (AES-CTR)' },
                { id: 'cbcs', label: 'CBCS (AES-CBC Pattern)' },
              ]}
            />
            <span className="text-[11px] text-slate-400">
              {results.filter((r) => r.supported && r.scheme === schemeFilter).length} supported combinations
            </span>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-left text-[11px] border-collapse">
              <thead className="bg-obsidian-800 text-slate-400 uppercase text-[10px]">
                <tr>
                  <th className="px-3 py-2.5">Key System / Robustness</th>
                  {codecs.map((c) => (
                    <th key={c} className="px-2 py-2.5 text-center">{c}</th>
                  ))}
                  <th className="px-3 py-2.5 text-center">Persistent</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {groupedRows.map((row) => {
                  const hasPersistent = row.items.some((i) => i.persistentLicenseSupported);
                  return (
                    <tr key={row.label} className="hover:bg-white/[0.02]">
                      <td className="px-3 py-2 font-medium text-slate-200 whitespace-nowrap">
                        <span className="text-white">{row.displayName}</span>{' '}
                        <span className="text-[10px] font-mono text-slate-400">{row.robustness}</span>
                      </td>
                      {codecs.map((c) => {
                        const match = row.items.find((i) => i.codecLabel === c);
                        return (
                          <td key={c} className="px-2 py-2 text-center">
                            {match?.supported ? (
                              <CheckCircle2 size={15} className="inline text-emerald-400" />
                            ) : (
                              <XCircle size={15} className="inline text-slate-700" />
                            )}
                          </td>
                        );
                      })}
                      <td className="px-3 py-2 text-center font-mono text-[10px]">
                        {hasPersistent ? (
                          <span className="text-emerald-300">YES</span>
                        ) : (
                          <span className="text-slate-600">NO</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {Object.keys(hdcp).length > 0 && (
            <div className="space-y-2 pt-2">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <ShieldCheck size={13} className="text-cyan-400" /> HDCP Output Protection Status (getStatusForPolicy)
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-9 gap-2">
                {Object.entries(hdcp).map(([ver, status]) => {
                  const ok = status === 'usable';
                  return (
                    <div
                      key={ver}
                      className={`rounded-lg border p-2 text-center text-[10px] font-mono ${
                        ok
                          ? 'bg-emerald-500/12 border-emerald-500/30 text-emerald-300'
                          : 'bg-obsidian-950/70 border-slate-800 text-slate-400'
                      }`}
                    >
                      <div className="font-bold text-white">{ver.replace('HDCP ', '')}</div>
                      <div className="truncate mt-0.5">{status}</div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}

      {results.length === 0 && !loading && (
        <div className="text-xs text-slate-500 py-8 text-center border border-dashed border-slate-800 rounded-xl">
          Click &quot;Run Live DRM Probe&quot; to test real CDM key system support in this Chrome browser.
        </div>
      )}
    </div>
  );
}

function CodecTool() {
  const [codecStr, setCodecStr] = useState('av01.0.08M.10');
  const [width, setWidth] = useState(3840);
  const [height, setHeight] = useState(2160);
  const [bitrate, setBitrate] = useState(12_000_000);
  const [fps, setFps] = useState(60);
  const [cap, setCap] = useState<MediaCapResult | null>(null);

  const info = decodeCodec(codecStr);
  const mime = guessMimeTypeForCodec(info);

  const testCap = async () => {
    const res = await probeMediaCapability({
      kind: info.kind === 'audio' ? 'audio' : 'video',
      contentType: mime,
      width,
      height,
      bitrate,
      framerate: fps,
    });
    setCap(res);
  };

  const presets = ['avc1.640028', 'hev1.2.4.L150.90', 'hvc1.1.6.L120.90', 'av01.0.08M.10', 'vp09.00.41.08', 'dvh1.05.06', 'mp4a.40.2', 'ec-3', 'ac-4', 'opus'];

  return (
    <div className="sp-panel rounded-2xl p-5 space-y-4">
      <SectionHeader title="Codec Decoder & MediaCapabilities Tester" subtitle="Inspect H.264, HEVC, AV1, VP9, Dolby Vision, AAC, E-AC-3 & AC-4 strings" />
      <div className="flex flex-wrap gap-1.5">
        {presets.map((p) => (
          <button
            key={p}
            onClick={() => { setCodecStr(p); setCap(null); }}
            className="px-2 py-1 rounded-md text-[10px] font-mono bg-obsidian-950 border border-slate-800 text-slate-300 hover:border-cyan-500/40 hover:text-cyan-300 cursor-pointer"
          >
            {p}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <input
          value={codecStr}
          onChange={(e) => setCodecStr(e.target.value)}
          className="flex-1 min-w-[200px] rounded-lg bg-obsidian-950 border border-slate-700 px-3 py-2 text-xs font-mono text-white outline-none focus:border-cyan-500"
        />
        <button
          onClick={testCap}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-cyan-500 text-slate-950 font-semibold text-xs hover:bg-cyan-400 cursor-pointer"
        >
          <Cpu size={13} /> Probe Hardware Decode
        </button>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
        <label className="space-y-1">
          <span className="text-[10px] text-slate-500 uppercase">Width</span>
          <input type="number" value={width} onChange={(e) => setWidth(Number(e.target.value))} className="w-full rounded-lg bg-obsidian-950 border border-slate-800 px-2.5 py-1.5 font-mono text-white" />
        </label>
        <label className="space-y-1">
          <span className="text-[10px] text-slate-500 uppercase">Height</span>
          <input type="number" value={height} onChange={(e) => setHeight(Number(e.target.value))} className="w-full rounded-lg bg-obsidian-950 border border-slate-800 px-2.5 py-1.5 font-mono text-white" />
        </label>
        <label className="space-y-1">
          <span className="text-[10px] text-slate-500 uppercase">Bitrate (bps)</span>
          <input type="number" value={bitrate} onChange={(e) => setBitrate(Number(e.target.value))} className="w-full rounded-lg bg-obsidian-950 border border-slate-800 px-2.5 py-1.5 font-mono text-white" />
        </label>
        <label className="space-y-1">
          <span className="text-[10px] text-slate-500 uppercase">FPS</span>
          <input type="number" value={fps} onChange={(e) => setFps(Number(e.target.value))} className="w-full rounded-lg bg-obsidian-950 border border-slate-800 px-2.5 py-1.5 font-mono text-white" />
        </label>
      </div>

      <div className="rounded-xl bg-obsidian-950/80 border border-slate-800 p-4 grid grid-cols-2 md:grid-cols-5 gap-3 text-[11px]">
        <BoxStat label="Family" value={info.family} />
        <BoxStat label="Profile" value={info.profile || '—'} />
        <BoxStat label="Level" value={info.level || '—'} />
        <BoxStat label="Bit Depth" value={info.bitDepth || '—'} />
        <BoxStat label="HDR Hint" value={info.hdrHint || 'SDR'} highlight={Boolean(info.hdrHint)} />
      </div>

      {cap && (
        <div className="grid grid-cols-3 gap-3">
          <CapBadge label="Supported" ok={cap.supported} />
          <CapBadge label="Smooth Playback" ok={cap.smooth} />
          <CapBadge label="Power Efficient (HW)" ok={cap.powerEfficient} />
        </div>
      )}
    </div>
  );
}

function KidConverterTool() {
  const [input, setInput] = useState('121a0fca-0f1b-475b-8910-297fa8e0a07e');
  const conv = convertKeyIdFormats(input);

  return (
    <div className="sp-panel rounded-2xl p-5 space-y-4">
      <SectionHeader
        title="KID / UUID / Base64 / PlayReady GUID Converter"
        subtitle="Bi-directional 16-byte Key ID conversion with Microsoft mixed-endian GUID byte swapping"
      />
      <div className="flex items-center gap-2">
        <ArrowLeftRight size={16} className="text-cyan-400 shrink-0" />
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Paste UUID, 32-char hex, Base64, or ClearKey Base64URL…"
          className="flex-1 rounded-xl bg-obsidian-950 border border-slate-700 px-3.5 py-2.5 text-xs font-mono text-white outline-none focus:border-cyan-500"
        />
      </div>

      {conv ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs font-mono">
          <ConvCard label="Standard UUID" value={conv.uuid} />
          <ConvCard label="Raw Hex (32 chars)" value={conv.hex} />
          <ConvCard label="Base64 (Standard)" value={conv.base64} />
          <ConvCard label="Base64URL (ClearKey JWK)" value={conv.base64Url} />
          <ConvCard label="PlayReady Mixed-Endian GUID" value={conv.playreadyGuidUuid} accent />
          <ConvCard label="PlayReady Base64 (<KID> value)" value={conv.playreadyBase64} accent />
        </div>
      ) : (
        <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
          Enter a valid 16-byte Key ID (UUID, 32 hex digits, or 22–24 char Base64/Base64URL).
        </div>
      )}
    </div>
  );
}

function JwtTool() {
  const [input, setInput] = useState('');
  const jwt = input.trim() ? tryDecodeJwt(input) : null;
  const b64Json = !jwt && input.trim() ? tryDecodeBase64Json(input) : null;
  const hexDump = (() => {
    if (jwt || b64Json || !input.trim()) return null;
    try {
      return formatHexDump(parseInputToBytes(input), 1024);
    } catch {
      return null;
    }
  })();

  return (
    <div className="sp-panel rounded-2xl p-5 space-y-4">
      <SectionHeader
        title="Offline JWT / Base64 JSON / Hex Inspector"
        subtitle="Paste any DRM authorization token, customdata header, or Base64 blob to inspect locally"
      />
      <textarea
        rows={4}
        value={input}
        onChange={(e) => setInput(e.target.value)}
        placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
        className="w-full rounded-xl bg-obsidian-950 border border-slate-700 p-3 text-xs font-mono text-white placeholder-slate-600 outline-none focus:border-cyan-500"
      />

      {jwt && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-cyan-300">
              <KeyRound size={14} /> Valid JWT Structure
            </span>
            {jwt.status && (
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                  jwt.status === 'expired' ? 'bg-rose-500/20 text-rose-300' : jwt.status === 'expiring_soon' ? 'bg-amber-500/20 text-amber-300' : 'bg-emerald-500/20 text-emerald-300'
                }`}
              >
                {formatTokenExpiry(jwt.expiresAt)}
              </span>
            )}
          </div>
          <CodeBlock code={JSON.stringify(jwt.header, null, 2)} title="Header" maxHeight="max-h-36" />
          <CodeBlock code={JSON.stringify(jwt.payload, null, 2)} title="Payload Claims" maxHeight="max-h-64" />
        </div>
      )}

      {b64Json && <CodeBlock code={JSON.stringify(b64Json, null, 2)} title="Decoded Base64 JSON" maxHeight="max-h-64" />}
      {hexDump && <CodeBlock code={hexDump} title="Raw Bytes Hex + ASCII Dump" maxHeight="max-h-64" />}
    </div>
  );
}

function ManualManifestTool() {
  const [text, setText] = useState('');
  const [result, setResult] = useState<{ parsed?: ParsedManifest; error?: string } | null>(null);

  const runParse = () => {
    try {
      setResult({ parsed: parseAnyManifest(text, 'https://manual.local/manifest') });
    } catch (e) {
      setResult({ error: e instanceof Error ? e.message : 'Failed to parse manifest.' });
    }
  };

  return (
    <div className="sp-panel rounded-2xl p-5 space-y-4">
      <SectionHeader
        title="Manual Manifest Analyzer"
        subtitle="Paste any raw HLS (#EXTM3U), DASH (<MPD>), or Smooth Streaming (<SmoothStreamingMedia>) document"
      />
      <textarea
        rows={8}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="#EXTM3U or <MPD ...>"
        className="w-full rounded-xl bg-obsidian-950 border border-slate-700 p-3 text-xs font-mono text-white placeholder-slate-600 outline-none focus:border-cyan-500"
      />
      <button
        onClick={runParse}
        disabled={!text.trim()}
        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-cyan-500 text-slate-950 font-semibold text-xs hover:bg-cyan-400 disabled:opacity-40 cursor-pointer"
      >
        <FileCode2 size={14} /> Parse Manifest
      </button>

      {result?.error && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">{result.error}</div>
      )}
      {result?.parsed && (
        <CodeBlock code={JSON.stringify(result.parsed, null, 2)} title={`Parsed ${result.parsed.format.toUpperCase()} Output`} maxHeight="max-h-96" />
      )}
    </div>
  );
}

function BoxStat({ label, value, highlight = false }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div>
      <div className="text-[9px] uppercase tracking-wider text-slate-500">{label}</div>
      <div className={`font-mono font-semibold mt-0.5 ${highlight ? 'text-amber-300' : 'text-white'}`}>{value}</div>
    </div>
  );
}

function CapBadge({ label, ok }: { label: string; ok: boolean }) {
  return (
    <div
      className={`rounded-xl border px-3 py-2.5 flex items-center justify-between text-xs font-medium ${
        ok ? 'bg-emerald-500/12 border-emerald-500/30 text-emerald-200' : 'bg-rose-500/10 border-rose-500/25 text-rose-300'
      }`}
    >
      <span>{label}</span>
      {ok ? <CheckCircle2 size={15} /> : <XCircle size={15} />}
    </div>
  );
}

function ConvCard({ label, value, accent = false }: { label: string; value: string; accent?: boolean }) {
  return (
    <div
      className={`rounded-xl border px-3 py-2.5 flex items-center justify-between gap-2 ${
        accent ? 'bg-sky-500/[0.06] border-sky-500/25' : 'bg-obsidian-950/75 border-slate-800'
      }`}
    >
      <div className="min-w-0">
        <div className="text-[9px] font-sans uppercase tracking-wider text-slate-500">{label}</div>
        <div className="text-slate-100 truncate mt-0.5" title={value}>{value}</div>
      </div>
      <CopyButton text={value} size={11} className="shrink-0" />
    </div>
  );
}
