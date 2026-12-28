import { useState, useEffect, useMemo } from 'react';
import { Activity, KeyRound, Shield, Trash2, Copy, Check, AlertTriangle, Terminal, ExternalLink } from 'lucide-react';
import logoPath from './assets/logo.png';
import type { DRMSystemName, ExtensionSettings, NetworkEvent } from './types/index.ts';
import { DEFAULT_SETTINGS, isManifestError } from './types/index.ts';
import { getDRMStyle } from './drm/registry.ts';

function App() {
  const [events, setEvents] = useState<NetworkEvent[]>([]);
  const [settings, setSettings] = useState<ExtensionSettings>(DEFAULT_SETTINGS);
  const [tabId, setTabId] = useState<number>(-1);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (typeof chrome === 'undefined' || !chrome.runtime) return;

    const loadForTab = (tid: number) => {
      setTabId(tid);
      chrome.runtime.sendMessage({ type: 'get_history', tabId: tid }, (res) => {
        if (res?.history) setEvents(res.history);
        if (res?.settings) setSettings({ ...DEFAULT_SETTINGS, ...res.settings });
      });
    };

    if (chrome.tabs?.query) {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        loadForTab(tabs[0]?.id ?? -1);
      });
    } else {
      loadForTab(-1);
    }

    const listener = (msg: { type?: string; data?: NetworkEvent; tabId?: number }) => {
      if ((msg.type === 'network_event_update' || msg.type === 'network_event') && msg.data) {
        setEvents((prev) => {
          const incoming = msg.data!;
          const idx = prev.findIndex((e) => e.requestId === incoming.requestId);
          if (idx !== -1) {
            const copy = [...prev];
            copy[idx] = incoming;
            return copy;
          }
          return [...prev, incoming].slice(-200);
        });
      }
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => chrome.runtime.onMessage.removeListener(listener);
  }, []);

  const updateSetting = (patch: Partial<ExtensionSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      if (typeof chrome !== 'undefined' && chrome.runtime) {
        chrome.runtime.sendMessage({ type: 'update_settings', settings: next });
      }
      return next;
    });
  };

  const handleClear = () => {
    setEvents([]);
    if (typeof chrome !== 'undefined' && chrome.runtime) {
      chrome.runtime.sendMessage({ type: 'clear_history', tabId });
    }
  };

  const copyText = (key: string, text: string) => {
    navigator.clipboard.writeText(text).then(() => {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1400);
    }).catch(() => {});
  };

  const stats = useMemo(() => {
    const streams = events.filter(
      (e) => e.requestType === 'hls_manifest' || e.requestType === 'dash_manifest' || e.requestType === 'ism_manifest'
    );
    const drmReqs = events.filter((e) => e.requestType === 'drm_request');
    const errors = events.filter((e) => e.failed || (e.statusCode !== undefined && e.statusCode >= 400)).length;
    const psshSet = new Set<string>();
    const drmSystems = new Set<DRMSystemName>();

    for (const s of streams) {
      if (s.parsedManifest && !isManifestError(s.parsedManifest)) {
        s.parsedManifest.extractedPssh.forEach((p) => psshSet.add(p.psshBase64));
        s.parsedManifest.drmSystems.forEach((d) => drmSystems.add(d));
      }
    }
    for (const d of drmReqs) if (d.drmSystemHint) drmSystems.add(d.drmSystemHint);
    for (const e of events) {
      e.initAnalysis?.psshBoxes.forEach((p) => {
        psshSet.add(p.psshBase64);
        if (p.system !== 'Unknown') drmSystems.add(p.system);
      });
    }

    return {
      streams,
      drmReqs,
      errors,
      psshList: Array.from(psshSet),
      drmSystems: Array.from(drmSystems),
    };
  }, [events]);

  return (
    <div className="w-[380px] min-h-[420px] bg-obsidian-950 text-slate-200 flex flex-col sp-grid-bg">
      {/* Header */}
      <header className="px-4 py-3 border-b border-slate-800/80 bg-obsidian-900/90 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <img src={logoPath} alt="StreamProbe" className="w-7 h-7 rounded-lg" />
          <div>
            <h1 className="text-sm font-bold tracking-tight bg-gradient-to-r from-cyan-300 to-sky-400 bg-clip-text text-transparent">
              StreamProbe
            </h1>
            <p className="text-[10px] text-slate-500 font-mono">
              {tabId >= 0 ? `Tab #${tabId}` : 'All Tabs'} · {events.length} events
            </p>
          </div>
        </div>
        <button
          onClick={handleClear}
          title="Clear tab events"
          className="p-1.5 rounded-lg bg-obsidian-800 border border-slate-700/60 text-slate-400 hover:text-rose-300 hover:border-rose-500/40 cursor-pointer transition-colors"
        >
          <Trash2 size={13} />
        </button>
      </header>

      <div className="p-4 space-y-4 flex-1">
        {/* KPI Row */}
        <div className="grid grid-cols-4 gap-2">
          <MiniKpi label="Streams" value={stats.streams.length} color="text-cyan-300" />
          <MiniKpi label="PSSH" value={stats.psshList.length} color="text-violet-300" />
          <MiniKpi label="Licenses" value={stats.drmReqs.length} color="text-sky-300" />
          <MiniKpi label="Errors" value={stats.errors} color={stats.errors > 0 ? 'text-rose-400' : 'text-emerald-300'} />
        </div>

        {/* Detected DRM Chips */}
        {stats.drmSystems.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] uppercase tracking-wider text-slate-500 mr-1">DRM:</span>
            {stats.drmSystems.map((sys) => {
              const st = getDRMStyle(sys);
              return (
                <span
                  key={sys}
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-semibold ${st.bgClass} ${st.colorClass} ${st.borderClass}`}
                >
                  <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: st.accentHex }} />
                  {sys}
                </span>
              );
            })}
          </div>
        )}

        {/* Quick Toggles */}
        <div className="flex items-center gap-2 text-[10px]">
          <QuickToggle
            label="Auto-Save JSON"
            active={settings.autoSaveJSON}
            onClick={() => updateSetting({ autoSaveJSON: !settings.autoSaveJSON })}
          />
          <QuickToggle
            label="Preserve Log"
            active={settings.preserveLog}
            onClick={() => updateSetting({ preserveLog: !settings.preserveLog })}
          />
        </div>

        {/* Recent Streams */}
        <section>
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-300 mb-2">
            <Activity size={13} className="text-cyan-400" />
            Recent Streams
          </div>
          {stats.streams.length > 0 ? (
            <div className="space-y-2">
              {stats.streams
                .slice(-3)
                .reverse()
                .map((s) => {
                  const fmt = s.requestType === 'hls_manifest' ? 'HLS' : s.requestType === 'dash_manifest' ? 'DASH' : 'ISM';
                  const psshCount =
                    s.parsedManifest && !isManifestError(s.parsedManifest)
                      ? s.parsedManifest.extractedPssh.length
                      : 0;
                  return (
                    <div key={s.requestId} className="rounded-xl bg-obsidian-900/90 border border-slate-800 p-2.5 text-[11px]">
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                            {fmt}
                          </span>
                          {psshCount > 0 && (
                            <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-violet-500/15 text-violet-300">
                              {psshCount} PSSH
                            </span>
                          )}
                        </div>
                        <button
                          onClick={() => copyText(s.requestId, s.url)}
                          className="text-slate-400 hover:text-cyan-300 cursor-pointer"
                          title="Copy manifest URL"
                        >
                          {copiedKey === s.requestId ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
                        </button>
                      </div>
                      <div className="font-mono text-[10px] text-slate-300 truncate" title={s.url}>{s.url}</div>
                    </div>
                  );
                })}
            </div>
          ) : (
            <div className="text-[11px] text-slate-500 bg-obsidian-900/50 border border-dashed border-slate-800 rounded-xl p-3 text-center">
              No manifests detected in this tab yet.
            </div>
          )}
        </section>

        {/* Recent DRM Licenses */}
        <section>
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-300">
              <KeyRound size={13} className="text-violet-400" />
              Recent Licenses
            </div>
            {stats.psshList.length > 0 && (
              <button
                onClick={() => copyText('pssh-0', stats.psshList[0])}
                className="inline-flex items-center gap-1 text-[10px] text-cyan-400 hover:text-cyan-300 cursor-pointer"
              >
                {copiedKey === 'pssh-0' ? <Check size={10} /> : <Shield size={10} />}
                {copiedKey === 'pssh-0' ? 'Copied PSSH' : 'Copy PSSH'}
              </button>
            )}
          </div>
          {stats.drmReqs.length > 0 ? (
            <div className="space-y-1.5">
              {stats.drmReqs
                .slice(-3)
                .reverse()
                .map((d) => {
                  const err = d.failed || (d.statusCode !== undefined && d.statusCode >= 400);
                  return (
                    <div key={d.requestId} className="rounded-xl bg-obsidian-900/90 border border-slate-800 p-2.5 text-[10px]">
                      <div className="flex items-center justify-between mb-1">
                        <span className="font-semibold text-violet-300">{d.drmSystemHint || 'DRM'}</span>
                        <span className={`font-mono ${err ? 'text-rose-400 flex items-center gap-1' : 'text-emerald-400'}`}>
                          {err && <AlertTriangle size={10} />}
                          {d.statusCode || 'ERR'}
                        </span>
                      </div>
                      <div className="font-mono text-slate-400 truncate" title={d.url}>{d.url}</div>
                    </div>
                  );
                })}
            </div>
          ) : (
            <div className="text-[11px] text-slate-500 bg-obsidian-900/50 border border-dashed border-slate-800 rounded-xl p-3 text-center">
              No license requests intercepted yet.
            </div>
          )}
        </section>
      </div>

      {/* Footer CTA */}
      <footer className="px-4 py-2.5 border-t border-slate-800/80 bg-obsidian-900/85 text-center space-y-1">
        <p className="text-[11px] text-slate-400 inline-flex items-center gap-1.5">
          <Terminal size={12} className="text-cyan-400" />
          Open DevTools (<kbd className="font-mono text-cyan-300">F12</kbd>) → <strong>StreamProbe</strong> for full debugger
        </p>
        <div className="flex items-center justify-center gap-2 text-[10px] text-slate-500">
          <span>
            by{' '}
            <a
              href="https://github.com/SnehKr"
              target="_blank"
              rel="noreferrer"
              className="text-slate-300 hover:text-cyan-300 transition-colors"
            >
              Sneh Kr
            </a>
          </span>
          <span>·</span>
          <a
            href="https://github.com/SnehKr/streamprobe-extension"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-slate-400 hover:text-cyan-300 transition-colors"
          >
            <ExternalLink size={10} />
            GitHub
          </a>
        </div>
      </footer>
    </div>
  );
}

function MiniKpi({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <div className="rounded-xl bg-obsidian-900/90 border border-slate-800 px-2 py-2 text-center">
      <div className={`text-lg font-bold font-mono leading-tight ${color}`}>{value}</div>
      <div className="text-[9px] uppercase tracking-wider text-slate-500 mt-0.5">{label}</div>
    </div>
  );
}

function QuickToggle({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className={`flex-1 flex items-center justify-between px-2.5 py-1.5 rounded-lg border cursor-pointer transition-colors ${
        active
          ? 'bg-cyan-500/12 border-cyan-500/35 text-cyan-200'
          : 'bg-obsidian-900/80 border-slate-800 text-slate-400 hover:text-white'
      }`}
    >
      <span>{label}</span>
      <span className={`w-2 h-2 rounded-full ${active ? 'bg-cyan-400' : 'bg-slate-600'}`} />
    </button>
  );
}

export default App;
