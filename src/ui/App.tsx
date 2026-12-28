import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  LayoutDashboard,
  Activity,
  Shield,
  KeyRound,
  Network,
  Wrench,
  Search,
  Pause,
  Play,
  Trash2,
  Settings,
  PanelLeftClose,
  PanelLeftOpen,
  Lock,
  Sparkles,
  CheckCircle2,
  XCircle,
  ExternalLink,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import logoPath from '../assets/logo.png';
import type { AppTab, DRMSystemName, ExtensionSettings, NetworkEvent } from '../types/index.ts';
import { DEFAULT_SETTINGS, isManifestError } from '../types/index.ts';
import { computeDiagnostics } from '../utils/diagnostics.ts';
import { exportAsHAR, exportAsJSON, importSessionData, triggerDownload } from '../utils/exporters.ts';
import { generateSampleSession } from '../utils/sampleData.ts';
import { OverviewTab } from './tabs/OverviewTab.tsx';
import { StreamsTab } from './tabs/StreamsTab.tsx';
import { DRMTab } from './tabs/DRMTab.tsx';
import { LicensesTab } from './tabs/LicensesTab.tsx';
import { NetworkTab } from './tabs/NetworkTab.tsx';
import { ToolkitTab } from './tabs/ToolkitTab.tsx';
import { CommandPalette } from './components/CommandPalette.tsx';
import { ExportMenu } from './components/ExportMenu.tsx';
import { SettingsModal } from './components/SettingsModal.tsx';

const TAB_ORDER: AppTab[] = ['overview', 'streams', 'drm', 'licenses', 'network', 'toolkit'];

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('overview');
  const [events, setEvents] = useState<NetworkEvent[]>([]);
  const [settings, setSettings] = useState<ExtensionSettings>(DEFAULT_SETTINGS);
  const [recording, setRecording] = useState(true);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(null);

  const recordingRef = useRef(recording);
  const preserveLogRef = useRef(settings.preserveLog);
  useEffect(() => { recordingRef.current = recording; }, [recording]);
  useEffect(() => { preserveLogRef.current = settings.preserveLog; }, [settings.preserveLog]);

  const showToast = useCallback((msg: string, kind: 'ok' | 'err' = 'ok') => {
    setToast({ msg, kind });
    setTimeout(() => setToast((t) => (t?.msg === msg ? null : t)), 2800);
  }, []);

  const updateSettings = useCallback((patch: Partial<ExtensionSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      if (typeof chrome !== 'undefined' && chrome.runtime) {
        chrome.runtime.sendMessage({ type: 'update_settings', settings: next });
      }
      return next;
    });
  }, []);

  // Chrome DevTools wiring
  useEffect(() => {
    if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.devtools) return;

    const tabId = chrome.devtools.inspectedWindow.tabId;
    const port = chrome.runtime.connect({ name: 'streamprobe-panel' });
    port.postMessage({ name: 'init', tabId });

    const mergeEvent = (incoming: NetworkEvent) => {
      if (!recordingRef.current) return;
      setEvents((prev) => {
        const idx = prev.findIndex((e) => e.requestId === incoming.requestId);
        if (idx !== -1) {
          const copy = [...prev];
          copy[idx] = incoming;
          return copy;
        }
        return [...prev, incoming];
      });
    };

    const portListener = (msg: { type?: string; data?: NetworkEvent }) => {
      if ((msg.type === 'network_event' || msg.type === 'network_event_update') && msg.data) {
        mergeEvent(msg.data);
      }
    };
    port.onMessage.addListener(portListener);

    chrome.runtime.sendMessage({ type: 'get_history', tabId }, (res) => {
      if (res?.settings) setSettings({ ...DEFAULT_SETTINGS, ...res.settings });
      if (Array.isArray(res?.history)) setEvents(res.history);
    });

    const navListener = () => {
      if (preserveLogRef.current) return;
      setEvents([]);
      setSelectedRequestId(null);
      chrome.runtime.sendMessage({ type: 'clear_history', tabId });
    };
    chrome.devtools.network.onNavigated.addListener(navListener);

    const reqFinishedListener = (request: chrome.devtools.network.Request) => {
      if (!recordingRef.current) return;
      const url = request.request.url;
      const urlLower = url.toLowerCase();
      let pathname = urlLower;
      try {
        pathname = new URL(url).pathname.toLowerCase();
      } catch {
        // ignore
      }

      const resMime = (request.response?.content?.mimeType || '').toLowerCase();
      const isManifest =
        pathname.endsWith('.m3u8') ||
        pathname.endsWith('.m3u') ||
        pathname.endsWith('.mpd') ||
        pathname.includes('.ism/manifest') ||
        resMime.includes('mpegurl') ||
        resMime.includes('dash+xml') ||
        resMime.includes('ms-sstr+xml');

      const isInit =
        /\.(mp4|m4s|cmfv|cmfa)$/i.test(pathname) &&
        (/init|header|setup|_0\.m4s|seg_0\b/i.test(pathname) ||
          (pathname.endsWith('.mp4') && (request.response?.content?.size || 0) < 64_000));

      const isLicense =
        /(widevine|playready|fairplay|clearkey|license|acquire|rightsmanager|getlicense|keydelivery|drmtoday|axdrm|pallycon|ezdrm|buydrm|vudrm|expressplay)/i.test(
          urlLower
        ) || request.request.method === 'POST';

      if (isManifest || isInit || isLicense) {
        request.getContent((content, encoding) => {
          chrome.runtime.sendMessage({
            type: 'enrich_from_devtools',
            tabId,
            url,
            content: content || undefined,
            encoding: encoding || undefined,
            timings: request.timings,
            time: request.time,
            transferSize: (request.response as unknown as { _transferSize?: number })?._transferSize,
            responseSize: request.response?.content?.size,
            mimeType: request.response?.content?.mimeType,
            status: request.response?.status,
            statusText: request.response?.statusText,
          });
        });
      }
    };
    chrome.devtools.network.onRequestFinished.addListener(reqFinishedListener);

    return () => {
      port.onMessage.removeListener(portListener);
      port.disconnect();
      chrome.devtools.network.onNavigated.removeListener(navListener);
      chrome.devtools.network.onRequestFinished.removeListener(reqFinishedListener);
    };
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT');

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
        return;
      }
      if (e.key === 'Escape') {
        setPaletteOpen(false);
        setSettingsOpen(false);
        return;
      }
      if (typing || paletteOpen || settingsOpen) return;

      if (e.key >= '1' && e.key <= '6') {
        setActiveTab(TAB_ORDER[Number(e.key) - 1]);
      } else if (e.code === 'Space') {
        e.preventDefault();
        setRecording((r) => !r);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [paletteOpen, settingsOpen]);

  const handleClear = useCallback(() => {
    setEvents([]);
    setSelectedRequestId(null);
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.devtools) {
      chrome.runtime.sendMessage({ type: 'clear_history', tabId: chrome.devtools.inspectedWindow.tabId });
    }
    showToast('Session cleared');
  }, [showToast]);

  const handleLoadSample = useCallback(() => {
    setEvents(generateSampleSession());
    setSelectedRequestId(null);
    showToast('Loaded multi-DRM sample session');
  }, [showToast]);

  const handleMarkAsDrm = useCallback(
    (requestId: string, drmSystem?: DRMSystemName, unmark?: boolean) => {
      setEvents((prev) =>
        prev.map((e) =>
          e.requestId === requestId
            ? {
                ...e,
                requestType: unmark ? 'drm_request_potential' : 'drm_request',
                drmSystemHint: unmark ? undefined : drmSystem,
                manualDrmOverride: !unmark,
              }
            : e
        )
      );
      if (typeof chrome !== 'undefined' && chrome.runtime && chrome.devtools) {
        chrome.runtime.sendMessage({
          type: 'mark_as_drm',
          requestId,
          drmSystem,
          unmark,
          tabId: chrome.devtools.inspectedWindow.tabId,
        });
      }
      showToast(unmark ? 'Removed DRM tag' : `Tagged as ${drmSystem || 'DRM'} license`);
    },
    [showToast]
  );

  const handleImportFile = useCallback(
    (file: File) => {
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const imported = importSessionData(String(reader.result || ''));
          setEvents(imported);
          setSelectedRequestId(null);
          showToast(`Imported ${imported.length} events`);
        } catch (err) {
          showToast(err instanceof Error ? err.message : 'Import failed', 'err');
        }
      };
      reader.readAsText(file);
    },
    [showToast]
  );

  const handleSelectEvent = useCallback((requestId: string, tab: AppTab) => {
    setSelectedRequestId(requestId);
    setActiveTab(tab);
  }, []);

  // Live sidebar badges
  const stats = useMemo(() => {
    const manifests = events.filter(
      (e) => e.requestType === 'hls_manifest' || e.requestType === 'dash_manifest' || e.requestType === 'ism_manifest'
    );
    const licenses = events.filter((e) => e.requestType === 'drm_request');
    const psshSet = new Set<string>();
    for (const m of manifests) {
      if (m.parsedManifest && !isManifestError(m.parsedManifest)) {
        m.parsedManifest.extractedPssh.forEach((p) => psshSet.add(p.psshBase64));
      }
    }
    for (const e of events) e.initAnalysis?.psshBoxes.forEach((p) => psshSet.add(p.psshBase64));
    const errors = events.filter((e) => e.failed || (e.statusCode !== undefined && e.statusCode >= 400)).length;
    const health = computeDiagnostics(events);
    return {
      manifests: manifests.length,
      pssh: psshSet.size,
      licenses: licenses.length,
      errors,
      healthIssues: health.errorCount + health.warningCount,
    };
  }, [events]);

  const isSampleMode = events.length > 0 && events.every((e) => e.isSample);

  const navItems: { id: AppTab; label: string; icon: React.ReactNode; badge?: number; alert?: boolean }[] = [
    { id: 'overview', label: 'Overview', icon: <LayoutDashboard size={17} />, badge: stats.healthIssues || undefined, alert: stats.healthIssues > 0 },
    { id: 'streams', label: 'Streams', icon: <Activity size={17} />, badge: stats.manifests || undefined },
    { id: 'drm', label: 'DRM & PSSH', icon: <Shield size={17} />, badge: stats.pssh || undefined },
    { id: 'licenses', label: 'Licenses', icon: <KeyRound size={17} />, badge: stats.licenses || undefined },
    { id: 'network', label: 'Network', icon: <Network size={17} />, badge: events.length || undefined, alert: stats.errors > 0 },
    { id: 'toolkit', label: 'Dev Toolkit', icon: <Wrench size={17} /> },
  ];

  const pageMeta: Record<AppTab, { title: string; subtitle: string }> = {
    overview: { title: 'Overview', subtitle: 'Stream health telemetry, automated DRM checks & diagnostics' },
    streams: { title: 'Streams & Manifests', subtitle: 'Real segment throughput, ABR ladder & raw manifest explorer' },
    drm: { title: 'DRM & PSSH Lab', subtitle: 'Widevine protobuf, PlayReady PRO/WRMHEADER, CENC boxes & generator' },
    licenses: { title: 'Licenses & Auth Debugger', subtitle: 'Challenge/response decoder, JWT expiry, CORS audit & Replay Lab' },
    network: { title: 'Network Inspector', subtitle: 'Searchable stream traffic, waterfall timing & cURL/fetch generator' },
    toolkit: { title: 'Developer Toolkit', subtitle: 'Live EME/CDM matrix, HDCP check, Codec tester & KID converter' },
  };

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-obsidian-950 text-slate-200 sp-grid-bg">
      {/* Sidebar */}
      <aside
        className={`shrink-0 flex flex-col border-r border-slate-800/80 bg-obsidian-900/90 backdrop-blur transition-all duration-200 ${
          settings.sidebarCollapsed ? 'w-16' : 'w-52'
        }`}
      >
        <div className="h-14 px-3.5 flex items-center justify-between border-b border-slate-800/80">
          <div className="flex items-center gap-2.5 min-w-0">
            <img src={logoPath} alt="StreamProbe" className="w-7 h-7 rounded-lg shrink-0" />
            {!settings.sidebarCollapsed && (
              <div className="min-w-0">
                <div className="text-sm font-bold tracking-tight bg-gradient-to-r from-cyan-300 to-sky-400 bg-clip-text text-transparent">
                  StreamProbe
                </div>
                <div className="text-[9px] uppercase tracking-widest text-slate-500 font-mono">v2.0 DevTools</div>
              </div>
            )}
          </div>
          <button
            onClick={() => updateSettings({ sidebarCollapsed: !settings.sidebarCollapsed })}
            title={settings.sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="p-1 rounded-md text-slate-500 hover:text-white hover:bg-white/[0.06] cursor-pointer hidden md:inline-flex"
          >
            {settings.sidebarCollapsed ? <PanelLeftOpen size={14} /> : <PanelLeftClose size={14} />}
          </button>
        </div>

        <nav className="flex-1 p-2.5 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                title={item.label}
                className={`relative w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium transition-all cursor-pointer ${
                  active
                    ? 'bg-cyan-500/12 text-cyan-200 border border-cyan-500/30 shadow-[0_0_20px_rgba(34,211,238,0.1)]'
                    : 'text-slate-400 border border-transparent hover:text-white hover:bg-white/[0.04]'
                } ${settings.sidebarCollapsed ? 'justify-center' : ''}`}
              >
                <span className={active ? 'text-cyan-400' : 'text-slate-400'}>{item.icon}</span>
                {!settings.sidebarCollapsed && <span className="flex-1 text-left truncate">{item.label}</span>}
                {!settings.sidebarCollapsed && item.badge !== undefined && (
                  <span
                    className={`text-[10px] font-mono px-1.5 py-0.2 rounded-full ${
                      item.alert
                        ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                        : active
                        ? 'bg-cyan-400/20 text-cyan-200'
                        : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
                {settings.sidebarCollapsed && item.alert && (
                  <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-rose-400" />
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-2.5 border-t border-slate-800/80 space-y-1">
          <button
            onClick={() => setSettingsOpen(true)}
            title="Settings"
            className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium text-slate-400 hover:text-white hover:bg-white/[0.04] cursor-pointer ${
              settings.sidebarCollapsed ? 'justify-center' : ''
            }`}
          >
            <Settings size={16} />
            {!settings.sidebarCollapsed && <span>Settings</span>}
          </button>
          <a
            href="https://github.com/SnehKr/streamprobe-extension"
            target="_blank"
            rel="noreferrer"
            title="Sneh Kr — github.com/SnehKr/streamprobe-extension"
            className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-xl text-[11px] text-slate-500 hover:text-cyan-300 hover:bg-white/[0.03] transition-colors ${
              settings.sidebarCollapsed ? 'justify-center' : ''
            }`}
          >
            <ExternalLink size={14} className="shrink-0" />
            {!settings.sidebarCollapsed && (
              <span className="truncate">by <span className="text-slate-300 font-medium">Sneh Kr</span> · GitHub</span>
            )}
          </a>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Top Command Bar */}
        <header className="h-14 shrink-0 px-5 border-b border-slate-800/80 bg-obsidian-900/75 backdrop-blur flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-sm font-bold text-white truncate">{pageMeta[activeTab].title}</h1>
            <p className="text-[11px] text-slate-400 truncate hidden sm:block">{pageMeta[activeTab].subtitle}</p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Quick Search / Command Palette Trigger */}
            <button
              onClick={() => setPaletteOpen(true)}
              className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-obsidian-950/90 border border-slate-700/70 text-[11px] text-slate-400 hover:text-white hover:border-slate-500 cursor-pointer"
            >
              <Search size={12} className="text-cyan-400" />
              <span className="hidden md:inline">Quick Jump</span>
              <kbd className="text-[9px] font-mono px-1 py-0.2 rounded bg-obsidian-800 border border-slate-700 text-slate-400 hidden lg:inline">
                Ctrl K
              </kbd>
            </button>

            {/* Preserve Log Toggle */}
            <button
              onClick={() => updateSettings({ preserveLog: !settings.preserveLog })}
              title="Keep logs across page navigations"
              className={`hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium cursor-pointer transition-colors ${
                settings.preserveLog
                  ? 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                  : 'bg-obsidian-800 text-slate-400 border-slate-700/60 hover:text-white'
              }`}
            >
              <Lock size={11} />
              <span>Preserve</span>
            </button>

            {/* Record / Pause */}
            <button
              onClick={() => setRecording((r) => !r)}
              title={recording ? 'Pause capture (Space)' : 'Resume capture (Space)'}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium cursor-pointer transition-colors ${
                recording
                  ? 'bg-emerald-500/12 text-emerald-300 border-emerald-500/30'
                  : 'bg-slate-800 text-slate-300 border-slate-700 hover:text-white'
              }`}
            >
              {recording ? (
                <>
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  <Pause size={11} />
                  <span className="hidden sm:inline">Live</span>
                </>
              ) : (
                <>
                  <Play size={11} />
                  <span className="hidden sm:inline">Paused</span>
                </>
              )}
            </button>

            <ExportMenu
              hasEvents={events.length > 0}
              onExportJSON={() => {
                triggerDownload(`streamprobe-full-${Date.now()}.json`, exportAsJSON(events, false));
                showToast('Exported full JSON');
              }}
              onExportRedactedJSON={() => {
                triggerDownload(`streamprobe-redacted-${Date.now()}.json`, exportAsJSON(events, true));
                showToast('Exported redacted JSON');
              }}
              onExportHAR={() => {
                triggerDownload(`streamprobe-${Date.now()}.har`, exportAsHAR(events, settings.redactSensitiveExports), 'application/json');
                showToast('Exported HAR 1.2');
              }}
              onImportFile={handleImportFile}
              onLoadSample={handleLoadSample}
            />

            <button
              onClick={handleClear}
              title="Clear session"
              className="p-1.5 rounded-lg bg-obsidian-800 hover:bg-rose-500/15 border border-slate-700/60 hover:border-rose-500/35 text-slate-400 hover:text-rose-300 cursor-pointer transition-colors"
            >
              <Trash2 size={14} />
            </button>
          </div>
        </header>

        {/* Demo Banner */}
        {isSampleMode && (
          <div className="px-5 py-1.5 bg-violet-500/12 border-b border-violet-500/25 flex items-center justify-between gap-2 text-[11px] text-violet-200">
            <span className="inline-flex items-center gap-1.5">
              <Sparkles size={12} className="text-violet-300" />
              Viewing sample multi-DRM session data (Widevine, PlayReady SOAP Fault, ClearKey JWK, JWT &amp; ABR ladder).
            </span>
            <button onClick={handleClear} className="text-[11px] font-semibold underline hover:text-white cursor-pointer">
              Clear Demo
            </button>
          </div>
        )}

        {/* Scrollable Content */}
        <main className="flex-1 overflow-y-auto p-5">
          <div className="max-w-[1600px] mx-auto">
            <AnimatePresence mode="wait">
              <motion.div
                key={activeTab}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.16, ease: 'easeOut' }}
              >
                {activeTab === 'overview' && (
                  <OverviewTab
                    events={events}
                    onNavigate={setActiveTab}
                    onSelectEvent={handleSelectEvent}
                    onLoadSample={handleLoadSample}
                  />
                )}
                {activeTab === 'streams' && (
                  <StreamsTab
                    events={events}
                    selectedRequestId={selectedRequestId}
                    onSelectRequestId={setSelectedRequestId}
                  />
                )}
                {activeTab === 'drm' && <DRMTab events={events} />}
                {activeTab === 'licenses' && (
                  <LicensesTab
                    events={events}
                    selectedRequestId={selectedRequestId}
                    onSelectRequestId={setSelectedRequestId}
                    redactByDefault={settings.redactSensitiveExports}
                    onMarkAsDrm={handleMarkAsDrm}
                  />
                )}
                {activeTab === 'network' && (
                  <NetworkTab
                    events={events}
                    selectedRequestId={selectedRequestId}
                    onSelectRequestId={setSelectedRequestId}
                    redactByDefault={settings.redactSensitiveExports}
                    onMarkAsDrm={handleMarkAsDrm}
                  />
                )}
                {activeTab === 'toolkit' && <ToolkitTab />}
              </motion.div>
            </AnimatePresence>
          </div>
        </main>
      </div>

      {/* Modals & Toast */}
      {paletteOpen && (
        <CommandPalette
          open={paletteOpen}
          onClose={() => setPaletteOpen(false)}
          events={events}
          onNavigate={setActiveTab}
          onSelectEvent={handleSelectEvent}
          onLoadSample={handleLoadSample}
          onClear={handleClear}
          onExportJson={() => triggerDownload(`streamprobe-${Date.now()}.json`, exportAsJSON(events, settings.redactSensitiveExports))}
        />
      )}

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onChange={updateSettings}
        eventCount={events.length}
        onLoadSample={handleLoadSample}
        onClearAll={handleClear}
      />

      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            className={`fixed bottom-5 right-5 z-50 inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border shadow-2xl text-xs font-medium ${
              toast.kind === 'err'
                ? 'bg-rose-950/95 border-rose-500/40 text-rose-200'
                : 'bg-obsidian-800/95 border-cyan-500/35 text-cyan-100'
            }`}
          >
            {toast.kind === 'err' ? <XCircle size={14} className="text-rose-400" /> : <CheckCircle2 size={14} className="text-cyan-400" />}
            {toast.msg}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
