import React, { useState, useEffect, useRef } from 'react';
import {
  Search,
  LayoutDashboard,
  Activity,
  Shield,
  KeyRound,
  Network,
  Wrench,
  Sparkles,
  Trash2,
  Download,
  CornerDownLeft,
} from 'lucide-react';
import type { AppTab, NetworkEvent } from '../../types/index.ts';

interface CommandItem {
  id: string;
  group: string;
  title: string;
  subtitle?: string;
  icon: React.ReactNode;
  action: () => void;
}

export function CommandPalette({
  open,
  onClose,
  events,
  onNavigate,
  onSelectEvent,
  onLoadSample,
  onClear,
  onExportJson,
}: {
  open: boolean;
  onClose: () => void;
  events: NetworkEvent[];
  onNavigate: (tab: AppTab) => void;
  onSelectEvent: (requestId: string, tab: AppTab) => void;
  onLoadSample: () => void;
  onClear: () => void;
  onExportJson: () => void;
}) {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => inputRef.current?.focus(), 20);
    return () => clearTimeout(timer);
  }, [open]);

  if (!open) return null;

  const baseCommands: CommandItem[] = [
    { id: 'nav-overview', group: 'Navigate', title: 'Overview Dashboard', subtitle: 'Health, KPIs & diagnostics', icon: <LayoutDashboard size={15} />, action: () => onNavigate('overview') },
    { id: 'nav-streams', group: 'Navigate', title: 'Streams & Manifests', subtitle: 'ABR ladder, telemetry & raw XML/M3U8', icon: <Activity size={15} />, action: () => onNavigate('streams') },
    { id: 'nav-drm', group: 'Navigate', title: 'DRM & PSSH Lab', subtitle: 'Decoded PSSH, CENC boxes & builder', icon: <Shield size={15} />, action: () => onNavigate('drm') },
    { id: 'nav-licenses', group: 'Navigate', title: 'Licenses & Auth Debugger', subtitle: 'Widevine/PlayReady/ClearKey, JWT & Replay', icon: <KeyRound size={15} />, action: () => onNavigate('licenses') },
    { id: 'nav-network', group: 'Navigate', title: 'Network Inspector', subtitle: 'Filterable table, cURL & waterfall', icon: <Network size={15} />, action: () => onNavigate('network') },
    { id: 'nav-toolkit', group: 'Navigate', title: 'Dev Toolkit', subtitle: 'EME matrix, Codec tester, KID converter', icon: <Wrench size={15} />, action: () => onNavigate('toolkit') },
    { id: 'act-sample', group: 'Actions', title: 'Load Sample Multi-DRM Session', subtitle: 'Populate demo DASH, HLS, PSSH & licenses', icon: <Sparkles size={15} />, action: onLoadSample },
    { id: 'act-export', group: 'Actions', title: 'Export Session as JSON', subtitle: 'Download captured telemetry', icon: <Download size={15} />, action: onExportJson },
    { id: 'act-clear', group: 'Actions', title: 'Clear Session History', subtitle: 'Wipe all captured requests for this tab', icon: <Trash2 size={15} />, action: onClear },
  ];

  const eventCommands: CommandItem[] = events
    .filter((e) => e.requestType !== 'media_segment')
    .slice(-15)
    .reverse()
    .map((e) => ({
      id: `evt-${e.requestId}`,
      group: 'Captured Requests',
      title: e.url.split('/').pop()?.split('?')[0] || e.url,
      subtitle: `${e.requestType} · ${e.method} · ${e.statusCode || 'ERR'} · ${e.url}`,
      icon:
        e.requestType === 'drm_request' ? <KeyRound size={15} className="text-violet-400" /> : <Activity size={15} className="text-cyan-400" />,
      action: () => {
        const targetTab: AppTab =
          e.requestType === 'drm_request' || e.requestType === 'drm_request_potential'
            ? 'licenses'
            : e.requestType === 'hls_manifest' || e.requestType === 'dash_manifest' || e.requestType === 'ism_manifest'
            ? 'streams'
            : 'network';
        onSelectEvent(e.requestId, targetTab);
      },
    }));

  const q = query.trim().toLowerCase();
  const filtered = [...baseCommands, ...eventCommands].filter(
    (item) =>
      !q ||
      item.title.toLowerCase().includes(q) ||
      (item.subtitle || '').toLowerCase().includes(q) ||
      item.group.toLowerCase().includes(q)
  );

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') onClose();
    else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => Math.min(filtered.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter' && filtered[activeIdx]) {
      e.preventDefault();
      filtered[activeIdx].action();
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-20 bg-black/65 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl mx-4 rounded-2xl border border-slate-700/70 bg-obsidian-900 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="flex items-center gap-3 px-4 py-3 border-b border-slate-800">
          <Search size={16} className="text-cyan-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIdx(0);
            }}
            placeholder="Jump to tab, request, DRM tool, or action…"
            className="w-full bg-transparent text-sm text-white placeholder-slate-500 outline-none"
          />
          <kbd className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-obsidian-800 border border-slate-700 text-slate-400">
            ESC
          </kbd>
        </div>

        <div className="max-h-80 overflow-y-auto p-2 space-y-1">
          {filtered.length === 0 ? (
            <div className="text-center py-8 text-xs text-slate-500">No matching commands or requests.</div>
          ) : (
            filtered.map((item, idx) => (
              <button
                key={item.id}
                onClick={() => {
                  item.action();
                  onClose();
                }}
                onMouseEnter={() => setActiveIdx(idx)}
                className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-left transition-colors cursor-pointer ${
                  idx === activeIdx ? 'bg-cyan-500/15 text-white border border-cyan-500/25' : 'text-slate-300 border border-transparent hover:bg-white/[0.04]'
                }`}
              >
                <span className="text-slate-400 shrink-0">{item.icon}</span>
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-medium truncate">{item.title}</div>
                  {item.subtitle && <div className="text-[10px] text-slate-500 truncate">{item.subtitle}</div>}
                </div>
                <span className="text-[10px] text-slate-500 font-mono shrink-0">{item.group}</span>
                {idx === activeIdx && <CornerDownLeft size={12} className="text-cyan-400 shrink-0" />}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
