import { useState, useRef, useEffect } from 'react';
import { Download, Upload, FileJson, ShieldCheck, Globe, Sparkles, ChevronDown } from 'lucide-react';

export function ExportMenu({
  hasEvents,
  onExportJSON,
  onExportRedactedJSON,
  onExportHAR,
  onImportFile,
  onLoadSample,
}: {
  hasEvents: boolean;
  onExportJSON: () => void;
  onExportRedactedJSON: () => void;
  onExportHAR: () => void;
  onImportFile: (file: File) => void;
  onLoadSample: () => void;
}) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  return (
    <div className="relative" ref={menuRef}>
      <input
        ref={fileRef}
        type="file"
        accept=".json,.har"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onImportFile(f);
          e.target.value = '';
          setOpen(false);
        }}
      />

      <button
        onClick={() => setOpen((o) => !o)}
        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-obsidian-800 hover:bg-obsidian-750 border border-slate-700/60 text-xs font-medium text-slate-200 transition-colors cursor-pointer"
      >
        <Download size={13} className="text-cyan-400" />
        <span className="hidden sm:inline">Session</span>
        <ChevronDown size={12} className="text-slate-400" />
      </button>

      {open && (
        <div className="absolute right-0 mt-1.5 w-60 rounded-xl border border-slate-700/70 bg-obsidian-900 shadow-2xl p-1.5 z-40">
          <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">Export</div>
          <MenuBtn
            disabled={!hasEvents}
            icon={<ShieldCheck size={14} className="text-emerald-400" />}
            label="Export Redacted JSON"
            sub="Masks JWTs, cookies & auth keys"
            onClick={() => { onExportRedactedJSON(); setOpen(false); }}
          />
          <MenuBtn
            disabled={!hasEvents}
            icon={<FileJson size={14} className="text-cyan-400" />}
            label="Export Full JSON"
            sub="Complete raw session payload"
            onClick={() => { onExportJSON(); setOpen(false); }}
          />
          <MenuBtn
            disabled={!hasEvents}
            icon={<Globe size={14} className="text-sky-400" />}
            label="Export HAR 1.2"
            sub="Chrome DevTools / Charles compatible"
            onClick={() => { onExportHAR(); setOpen(false); }}
          />
          <div className="my-1 border-t border-slate-800" />
          <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">Import & Demo</div>
          <MenuBtn
            icon={<Upload size={14} className="text-amber-400" />}
            label="Import JSON / HAR"
            sub="Open offline bug report"
            onClick={() => fileRef.current?.click()}
          />
          <MenuBtn
            icon={<Sparkles size={14} className="text-violet-400" />}
            label="Load Sample Session"
            sub="Demo multi-DRM DASH, HLS & PSSH"
            onClick={() => { onLoadSample(); setOpen(false); }}
          />
        </div>
      )}
    </div>
  );
}

function MenuBtn({
  icon,
  label,
  sub,
  onClick,
  disabled = false,
}: {
  icon: React.ReactNode;
  label: string;
  sub: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className="w-full flex items-start gap-2.5 px-2.5 py-2 rounded-lg text-left transition-colors cursor-pointer hover:bg-white/[0.06] disabled:opacity-40 disabled:cursor-not-allowed"
    >
      <span className="mt-0.5 shrink-0">{icon}</span>
      <div>
        <div className="text-xs font-medium text-slate-200">{label}</div>
        <div className="text-[10px] text-slate-500">{sub}</div>
      </div>
    </button>
  );
}
