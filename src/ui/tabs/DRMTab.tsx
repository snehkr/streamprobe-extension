import { useMemo, useState } from 'react';
import { Shield, Lock, Box, Wrench, Plus, Trash2, AlertTriangle, Code2 } from 'lucide-react';
import type { DecodedPSSH, InitSegmentAnalysis, NetworkEvent } from '../../types/index.ts';
import { isManifestError } from '../../types/index.ts';
import { buildPsshBox, decodePsshInput, DRM_SYSTEMS } from '../../drm/pssh.ts';
import { DRM_REGISTRY } from '../../drm/registry.ts';
import { convertKeyIdFormats, formatBytes, formatHexDump, parseInputToBytes } from '../../utils/binary.ts';
import { CodeBlock, CopyButton, DRMBadge, EmptyState, PillTabs, ProtobufTree, SectionHeader } from '../components/Common.tsx';

type DrmSubTab = 'pssh' | 'init' | 'builder' | 'registry';

export function DRMTab({ events }: { events: NetworkEvent[] }) {
  const [subTab, setSubTab] = useState<DrmSubTab>('pssh');

  const collectedPssh = useMemo(() => {
    const map = new Map<string, DecodedPSSH>();
    for (const e of events) {
      if (e.parsedManifest && !isManifestError(e.parsedManifest)) {
        for (const p of e.parsedManifest.extractedPssh) {
          if (!map.has(p.psshBase64)) map.set(p.psshBase64, p);
        }
      }
      if (e.initAnalysis) {
        for (const p of e.initAnalysis.psshBoxes) {
          if (!map.has(p.psshBase64)) map.set(p.psshBase64, p);
        }
      }
    }
    return Array.from(map.values());
  }, [events]);

  const initAnalyses = useMemo(
    () => events.map((e) => e.initAnalysis).filter((a): a is InitSegmentAnalysis => Boolean(a)),
    [events]
  );

  const uniqueKids = useMemo(() => {
    const set = new Set<string>();
    for (const p of collectedPssh) p.allKids.forEach((k) => set.add(k));
    for (const ia of initAnalyses) ia.cencInfo.forEach((c) => c.defaultKid && set.add(c.defaultKid));
    return Array.from(set);
  }, [collectedPssh, initAnalyses]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PillTabs<DrmSubTab>
          active={subTab}
          onChange={setSubTab}
          tabs={[
            { id: 'pssh', label: 'Decoded PSSH Boxes', badge: collectedPssh.length },
            { id: 'init', label: 'Init Segment CENC', badge: initAnalyses.length },
            { id: 'builder', label: 'PSSH Decoder & Builder' },
            { id: 'registry', label: 'DRM UUID Registry', badge: DRM_REGISTRY.length },
          ]}
        />
        {uniqueKids.length > 0 && (
          <div className="text-[11px] text-slate-400 font-mono">
            {uniqueKids.length} unique KID{uniqueKids.length > 1 ? 's' : ''} extracted
          </div>
        )}
      </div>

      {subTab === 'pssh' && (
        <>
          {uniqueKids.length > 0 && (
            <div className="sp-panel rounded-2xl p-4">
              <SectionHeader title="All Extracted Key IDs (KID)" subtitle="Click any format to copy — UUID, Hex, Base64URL, or PlayReady mixed-endian GUID" />
              <div className="space-y-2">
                {uniqueKids.map((kid) => {
                  const conv = convertKeyIdFormats(kid);
                  return (
                    <div key={kid} className="rounded-xl bg-obsidian-950/75 border border-slate-800 p-3 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-2 text-[11px] font-mono">
                      <KidField label="UUID (Standard)" value={conv?.uuid || kid} />
                      <KidField label="Hex (32 chars)" value={conv?.hex || kid} />
                      <KidField label="Base64URL (ClearKey)" value={conv?.base64Url || '—'} />
                      <KidField label="PlayReady GUID (LE)" value={conv?.playreadyGuidUuid || '—'} />
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {collectedPssh.length > 0 ? (
            <div className="space-y-4">
              {collectedPssh.map((pssh) => (
                <DecodedPsshCard key={pssh.id + pssh.psshBase64.slice(0, 12)} pssh={pssh} />
              ))}
            </div>
          ) : (
            <EmptyState
              icon={<Shield size={22} />}
              title="No PSSH Boxes Captured Yet"
              description="Play a DRM-protected DASH/HLS stream or open the PSSH Decoder & Builder sub-tab to paste/generate any Widevine, PlayReady, or ClearKey PSSH box."
              action={
                <button
                  onClick={() => setSubTab('builder')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 text-xs font-medium hover:bg-cyan-500/25 cursor-pointer"
                >
                  <Wrench size={13} /> Open PSSH Decoder & Builder
                </button>
              }
            />
          )}
        </>
      )}

      {subTab === 'init' && (
        <div className="space-y-4">
          {initAnalyses.length > 0 ? (
            initAnalyses.map((ia, idx) => (
              <div key={idx} className="sp-panel rounded-2xl p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 mb-1">
                      <Box size={15} className="text-cyan-400 shrink-0" />
                      <span className="text-xs font-mono font-semibold text-white truncate">{ia.url}</span>
                    </div>
                    <div className="flex flex-wrap gap-2 text-[10px] font-mono text-slate-400">
                      <span>{formatBytes(ia.byteLength)}</span>
                      {ia.brands.length > 0 && <span>brands: {ia.brands.join(', ')}</span>}
                      <span className={ia.isEncrypted ? 'text-violet-300' : 'text-emerald-300'}>
                        {ia.isEncrypted ? 'Encrypted (CENC)' : 'Clear'}
                      </span>
                    </div>
                  </div>
                  <CopyButton text={ia.url} label="URL" />
                </div>

                {ia.cencInfo.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-[10px] uppercase font-semibold tracking-wider text-violet-300">
                      Encryption Metadata (sinf / frma / schm / tenc)
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {ia.cencInfo.map((c, ci) => (
                        <div key={ci} className="rounded-xl bg-obsidian-950/75 border border-slate-800 p-3 text-[11px] font-mono space-y-1.5">
                          <div className="flex items-center justify-between">
                            <span className="text-white font-semibold">{c.originalFormat || '—'} → {c.schemeType || '—'}</span>
                            <span className={`text-[10px] px-1.5 py-0.2 rounded ${c.isProtected ? 'bg-violet-500/15 text-violet-300' : 'bg-slate-800 text-slate-400'}`}>
                              {c.isProtected ? 'Protected' : 'Unprotected'}
                            </span>
                          </div>
                          {c.defaultKid && (
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-cyan-300 truncate">KID: {c.defaultKid}</span>
                              <CopyButton text={c.defaultKid} size={9} className="!p-0.5" />
                            </div>
                          )}
                          <div className="flex flex-wrap gap-3 text-[10px] text-slate-400">
                            {c.perSampleIvSize !== undefined && <span>IV size: {c.perSampleIvSize}B</span>}
                            {c.cryptByteBlock !== undefined && <span>Pattern: {c.cryptByteBlock}:{c.skipByteBlock}</span>}
                            {c.constantIvHex && <span>Const IV: {c.constantIvHex}</span>}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div>
                  <div className="text-[10px] uppercase font-semibold tracking-wider text-slate-400 mb-2">
                    ISO BMFF Box Tree ({ia.boxes.length})
                  </div>
                  <div className="flex flex-wrap gap-1.5 font-mono text-[10px]">
                    {ia.boxes.map((b, bi) => (
                      <span
                        key={bi}
                        title={`offset=${b.offset}, size=${b.size}`}
                        className={`px-2 py-0.5 rounded border ${
                          b.type === 'pssh'
                            ? 'bg-violet-500/20 text-violet-200 border-violet-500/40 font-bold'
                            : b.type === 'tenc' || b.type === 'schm' || b.type === 'sinf'
                            ? 'bg-cyan-500/15 text-cyan-200 border-cyan-500/30'
                            : 'bg-obsidian-950 text-slate-400 border-slate-800'
                        }`}
                      >
                        {b.type} <span className="opacity-60">{b.size}B</span>
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            ))
          ) : (
            <EmptyState
              icon={<Box size={22} />}
              title="No Init Segments Analyzed"
              description="Enable 'Capture Init Segments' in Settings and play an fMP4 DASH/HLS stream to automatically inspect moov, sinf, schm, tenc, and embedded PSSH boxes."
            />
          )}
        </div>
      )}

      {subTab === 'builder' && <PsshLab />}

      {subTab === 'registry' && (
        <div className="sp-panel rounded-2xl p-4 overflow-hidden">
          <SectionHeader title="Known DRM System UUIDs" subtitle="Standard W3C, DASH-IF & CENC ProtectionSystemSpecificHeader identifiers" />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {DRM_REGISTRY.map((entry) => (
              <div key={entry.uuid} className="rounded-xl bg-obsidian-950/75 border border-slate-800 p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <DRMBadge system={entry.name} />
                  <span className="text-[10px] text-slate-500">{entry.vendor}</span>
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">{entry.description}</p>
                <div className="flex items-center justify-between gap-2 bg-obsidian-900 rounded-lg px-2.5 py-1.5 border border-slate-800/80">
                  <span className="text-[11px] font-mono text-cyan-300 truncate">{entry.uuid}</span>
                  <CopyButton text={entry.uuid} size={10} className="!p-1" />
                </div>
                <div className="flex flex-wrap gap-1.5 text-[10px] font-mono">
                  {entry.keySystemId && (
                    <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">{entry.keySystemId}</span>
                  )}
                  {entry.typicalSchemes.map((s) => (
                    <span key={s} className="px-1.5 py-0.5 rounded bg-cyan-500/10 text-cyan-300 border border-cyan-500/20">
                      {s}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function DecodedPsshCard({ pssh }: { pssh: DecodedPSSH }) {
  const [showHex, setShowHex] = useState(false);
  const [showProto, setShowProto] = useState(false);

  const hexDump = useMemo(() => {
    if (!showHex) return '';
    try {
      return formatHexDump(parseInputToBytes(pssh.psshHex), 1024);
    } catch {
      return pssh.psshHex;
    }
  }, [showHex, pssh.psshHex]);

  return (
    <div className="sp-panel rounded-2xl p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <DRMBadge system={pssh.system} />
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-obsidian-950 border border-slate-800 text-slate-300">
              v{pssh.version}
            </span>
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-obsidian-950 border border-slate-800 text-slate-400">
              {pssh.boxSize} bytes (data: {pssh.dataSize}B)
            </span>
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800/80 text-slate-400 uppercase">
              {pssh.source.replace('_', ' ')}
            </span>
            {pssh.protectionScheme && (
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                {pssh.protectionScheme}
              </span>
            )}
          </div>
          <div className="text-[11px] font-mono text-slate-400">SystemID: <span className="text-slate-200">{pssh.systemId}</span></div>
        </div>
        <div className="flex items-center gap-1.5">
          <CopyButton text={pssh.psshBase64} label="Base64" />
          <CopyButton text={pssh.psshHex} label="Hex" />
        </div>
      </div>

      {pssh.error && (
        <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300 flex items-center gap-2">
          <AlertTriangle size={14} /> {pssh.error}
        </div>
      )}

      {/* Widevine Decoded Fields */}
      {pssh.widevine && (
        <div className="rounded-xl bg-violet-500/[0.06] border border-violet-500/25 p-3.5 space-y-2.5">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-violet-300 flex items-center gap-1.5">
            <Lock size={11} /> Widevine Protobuf Payload
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-[11px] font-mono">
            {pssh.widevine.algorithm && <InfoPair label="Algorithm" value={pssh.widevine.algorithm} />}
            {pssh.widevine.provider && <InfoPair label="Provider" value={pssh.widevine.provider} />}
            {pssh.widevine.contentId && <InfoPair label="Content ID" value={pssh.widevine.contentId} />}
            {pssh.widevine.protectionScheme && <InfoPair label="Scheme" value={pssh.widevine.protectionScheme} />}
            {pssh.widevine.trackType && <InfoPair label="Track Type" value={pssh.widevine.trackType} />}
            {pssh.widevine.policy && <InfoPair label="Policy" value={pssh.widevine.policy} />}
            {pssh.widevine.cryptoPeriodIndex !== undefined && (
              <InfoPair label="Crypto Period" value={String(pssh.widevine.cryptoPeriodIndex)} />
            )}
          </div>
          {pssh.widevine.rawFields.length > 0 && (
            <button
              onClick={() => setShowProto((v) => !v)}
              className="text-[11px] text-violet-300 hover:text-violet-200 inline-flex items-center gap-1 cursor-pointer"
            >
              <Code2 size={12} /> {showProto ? 'Hide' : 'Show'} Raw Protobuf Wire Fields ({pssh.widevine.rawFields.length})
            </button>
          )}
          {showProto && <ProtobufTree fields={pssh.widevine.rawFields} />}
        </div>
      )}

      {/* PlayReady Decoded WRMHEADER */}
      {pssh.playready && (
        <div className="rounded-xl bg-sky-500/[0.06] border border-sky-500/25 p-3.5 space-y-2.5">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-sky-300">
            PlayReady Object (PRO) / WRMHEADER v{pssh.playready.version || '?'}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px] font-mono">
            {pssh.playready.laUrl && <InfoPair label="LA_URL" value={pssh.playready.laUrl} copyable />}
            {pssh.playready.luiUrl && <InfoPair label="LUI_URL" value={pssh.playready.luiUrl} copyable />}
            {pssh.playready.algorithm && <InfoPair label="ALGID" value={pssh.playready.algorithm} />}
            {pssh.playready.checksum && <InfoPair label="Checksum" value={pssh.playready.checksum} copyable />}
          </div>
          <CodeBlock code={pssh.playready.rawXml} title="WRMHEADER XML" maxHeight="max-h-44" />
        </div>
      )}

      {pssh.allKids.length > 0 && (
        <div className="space-y-1">
          <div className="text-[10px] uppercase tracking-wider text-slate-500">Key IDs ({pssh.allKids.length})</div>
          <div className="flex flex-wrap gap-1.5">
            {pssh.allKids.map((k) => (
              <span key={k} className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-obsidian-950 border border-slate-800 text-[11px] font-mono text-cyan-300">
                {k}
                <CopyButton text={k} size={9} className="!p-0.5" />
              </span>
            ))}
          </div>
        </div>
      )}

      <CodeBlock code={pssh.psshBase64} title="Base64 PSSH Box" maxHeight="max-h-24" />

      <div className="flex items-center gap-3">
        <button
          onClick={() => setShowHex((v) => !v)}
          className="text-[11px] text-cyan-400 hover:text-cyan-300 cursor-pointer"
        >
          {showHex ? 'Hide' : 'Show'} Hex + ASCII Dump
        </button>
      </div>
      {showHex && <CodeBlock code={hexDump} title={`Hex Dump (${pssh.boxSize} bytes)`} maxHeight="max-h-60" />}
    </div>
  );
}

function PsshLab() {
  const [decodeInput, setDecodeInput] = useState('');
  const [decodeResult, setDecodeResult] = useState<{ pssh?: DecodedPSSH; error?: string } | null>(null);

  const [systemId, setSystemId] = useState<string>(DRM_SYSTEMS.WIDEVINE);
  const [version, setVersion] = useState<0 | 1>(0);
  const [kids, setKids] = useState<string[]>(['121a0fca-0f1b-475b-8910-297fa8e0a07e']);
  const [provider, setProvider] = useState('my_provider');
  const [contentId, setContentId] = useState('asset-001');
  const [scheme, setScheme] = useState<'cenc' | 'cbcs' | 'cens' | 'cbc1'>('cenc');
  const [playreadyLaUrl, setPlayreadyLaUrl] = useState('https://license.example.com/rightsmanager.asmx');
  const [playreadyVer, setPlayreadyVer] = useState<'4.0.0.0' | '4.2.0.0' | '4.3.0.0'>('4.3.0.0');

  const handleDecode = () => {
    try {
      const pssh = decodePsshInput(decodeInput, 'manual');
      setDecodeResult({ pssh });
    } catch (e) {
      setDecodeResult({ error: e instanceof Error ? e.message : 'Failed to decode PSSH input.' });
    }
  };

  const built = useMemo(() => {
    try {
      return {
        res: buildPsshBox({
          systemId,
          version,
          kids,
          provider,
          contentId,
          protectionScheme: scheme,
          playreadyLaUrl,
          playreadyVersion: playreadyVer,
        }),
        error: null,
      };
    } catch (e) {
      return { res: null, error: e instanceof Error ? e.message : 'Invalid parameters' };
    }
  }, [systemId, version, kids, provider, contentId, scheme, playreadyLaUrl, playreadyVer]);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
      {/* Decoder */}
      <div className="sp-panel rounded-2xl p-5 space-y-4">
        <SectionHeader title="Paste & Decode PSSH / PlayReady PRO" subtitle="Accepts Base64 or Hex string" />
        <textarea
          value={decodeInput}
          onChange={(e) => setDecodeInput(e.target.value)}
          placeholder="AAAAW3Bzc2gAAAAA7e+LqXnWSs6jyCfc1R0h7QAAADsIARIQ..."
          rows={4}
          className="w-full rounded-xl bg-obsidian-950 border border-slate-700/70 p-3 text-xs font-mono text-white placeholder-slate-600 outline-none focus:border-cyan-500"
        />
        <div className="flex gap-2">
          <button
            onClick={handleDecode}
            className="px-4 py-2 rounded-lg bg-cyan-500 text-slate-950 font-semibold text-xs hover:bg-cyan-400 transition-colors cursor-pointer"
          >
            Decode Box
          </button>
          <button
            onClick={() => {
              if (built.res) {
                setDecodeInput(built.res.base64);
                setDecodeResult({ pssh: decodePsshInput(built.res.base64, 'manual') });
              }
            }}
            className="px-3 py-2 rounded-lg bg-obsidian-800 border border-slate-700 text-slate-300 text-xs hover:text-white cursor-pointer"
          >
            Test Generated PSSH
          </button>
        </div>

        {decodeResult?.error && (
          <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
            {decodeResult.error}
          </div>
        )}
        {decodeResult?.pssh && <DecodedPsshCard pssh={decodeResult.pssh} />}
      </div>

      {/* Builder */}
      <div className="sp-panel rounded-2xl p-5 space-y-4">
        <SectionHeader title="Interactive PSSH Generator" subtitle="Build compliant v0/v1 MP4 PSSH boxes + packager snippets" />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <label className="space-y-1">
            <span className="text-[10px] uppercase tracking-wider text-slate-400">DRM System</span>
            <select
              value={systemId}
              onChange={(e) => setSystemId(e.target.value)}
              className="w-full rounded-lg bg-obsidian-950 border border-slate-700 px-2.5 py-2 text-white outline-none focus:border-cyan-500"
            >
              {DRM_REGISTRY.map((r) => (
                <option key={r.uuid} value={r.uuid}>
                  {r.name} ({r.uuid.slice(0, 8)}…)
                </option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1">
              <span className="text-[10px] uppercase tracking-wider text-slate-400">Version</span>
              <select
                value={version}
                onChange={(e) => setVersion(Number(e.target.value) as 0 | 1)}
                className="w-full rounded-lg bg-obsidian-950 border border-slate-700 px-2.5 py-2 text-white outline-none focus:border-cyan-500"
              >
                <option value={0}>v0</option>
                <option value={1}>v1 (KID list)</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[10px] uppercase tracking-wider text-slate-400">Scheme</span>
              <select
                value={scheme}
                onChange={(e) => setScheme(e.target.value as 'cenc' | 'cbcs' | 'cens' | 'cbc1')}
                className="w-full rounded-lg bg-obsidian-950 border border-slate-700 px-2.5 py-2 text-white outline-none focus:border-cyan-500"
              >
                <option value="cenc">cenc</option>
                <option value="cbcs">cbcs</option>
                <option value="cens">cens</option>
                <option value="cbc1">cbc1</option>
              </select>
            </label>
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[10px] uppercase tracking-wider text-slate-400">Key IDs (UUID or 32-char hex)</span>
            <button
              onClick={() => setKids((prev) => [...prev, ''])}
              className="text-[11px] text-cyan-400 hover:text-cyan-300 inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus size={12} /> Add KID
            </button>
          </div>
          {kids.map((kid, idx) => (
            <div key={idx} className="flex gap-2">
              <input
                value={kid}
                onChange={(e) => setKids((prev) => prev.map((k, i) => (i === idx ? e.target.value : k)))}
                placeholder="121a0fca-0f1b-475b-8910-297fa8e0a07e"
                className="flex-1 rounded-lg bg-obsidian-950 border border-slate-700 px-2.5 py-1.5 text-xs font-mono text-white outline-none focus:border-cyan-500"
              />
              {kids.length > 1 && (
                <button
                  onClick={() => setKids((prev) => prev.filter((_, i) => i !== idx))}
                  className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 cursor-pointer"
                >
                  <Trash2 size={14} />
                </button>
              )}
            </div>
          ))}
        </div>

        {systemId === DRM_SYSTEMS.WIDEVINE && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <label className="space-y-1">
              <span className="text-[10px] uppercase tracking-wider text-slate-400">Provider (optional)</span>
              <input
                value={provider}
                onChange={(e) => setProvider(e.target.value)}
                className="w-full rounded-lg bg-obsidian-950 border border-slate-700 px-2.5 py-1.5 font-mono text-white outline-none focus:border-cyan-500"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] uppercase tracking-wider text-slate-400">Content ID (optional)</span>
              <input
                value={contentId}
                onChange={(e) => setContentId(e.target.value)}
                className="w-full rounded-lg bg-obsidian-950 border border-slate-700 px-2.5 py-1.5 font-mono text-white outline-none focus:border-cyan-500"
              />
            </label>
          </div>
        )}

        {systemId === DRM_SYSTEMS.PLAYREADY && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <label className="sm:col-span-2 space-y-1">
              <span className="text-[10px] uppercase tracking-wider text-slate-400">PlayReady LA_URL</span>
              <input
                value={playreadyLaUrl}
                onChange={(e) => setPlayreadyLaUrl(e.target.value)}
                className="w-full rounded-lg bg-obsidian-950 border border-slate-700 px-2.5 py-1.5 font-mono text-white outline-none focus:border-cyan-500"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] uppercase tracking-wider text-slate-400">WRM Version</span>
              <select
                value={playreadyVer}
                onChange={(e) => setPlayreadyVer(e.target.value as '4.0.0.0' | '4.2.0.0' | '4.3.0.0')}
                className="w-full rounded-lg bg-obsidian-950 border border-slate-700 px-2.5 py-1.5 text-white outline-none focus:border-cyan-500"
              >
                <option value="4.0.0.0">4.0.0.0</option>
                <option value="4.2.0.0">4.2.0.0</option>
                <option value="4.3.0.0">4.3.0.0</option>
              </select>
            </label>
          </div>
        )}

        {built.error && (
          <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">{built.error}</div>
        )}

        {built.res && (
          <div className="space-y-3 pt-2 border-t border-slate-800">
            <CodeBlock code={built.res.base64} title={`Generated Base64 (${built.res.decoded.boxSize} bytes)`} maxHeight="max-h-24" />
            <CodeBlock code={built.res.dashSnippet} title="DASH <ContentProtection> Snippet" maxHeight="max-h-32" />
            <CodeBlock code={built.res.hlsSnippet} title="HLS #EXT-X-SESSION-KEY Snippet" maxHeight="max-h-24" />
            <CodeBlock code={built.res.shakaPackagerFlag} title="Shaka Packager Flag" maxHeight="max-h-24" />
          </div>
        )}
      </div>
    </div>
  );
}

function KidField({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-obsidian-900/90 border border-slate-800/80 rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-2 min-w-0">
      <div className="min-w-0">
        <div className="text-[9px] uppercase tracking-wider text-slate-500 font-sans">{label}</div>
        <div className="text-cyan-300 truncate">{value}</div>
      </div>
      <CopyButton text={value} size={9} className="!p-1 shrink-0" />
    </div>
  );
}

function InfoPair({ label, value, copyable = false }: { label: string; value: string; copyable?: boolean }) {
  return (
    <div className="bg-obsidian-950/75 border border-slate-800/80 rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-2 min-w-0">
      <div className="min-w-0">
        <div className="text-[9px] uppercase tracking-wider text-slate-500 font-sans">{label}</div>
        <div className="text-slate-100 truncate" title={value}>{value}</div>
      </div>
      {copyable && <CopyButton text={value} size={9} className="!p-0.5 shrink-0" />}
    </div>
  );
}
