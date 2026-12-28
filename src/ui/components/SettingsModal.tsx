import { X, Settings, ShieldCheck, Database, Keyboard, ExternalLink } from 'lucide-react';
import type { ExtensionSettings } from '../../types/index.ts';

export function SettingsModal({
  open,
  onClose,
  settings,
  onChange,
  eventCount,
  onLoadSample,
  onClearAll,
}: {
  open: boolean;
  onClose: () => void;
  settings: ExtensionSettings;
  onChange: (patch: Partial<ExtensionSettings>) => void;
  eventCount: number;
  onLoadSample: () => void;
  onClearAll: () => void;
}) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-2xl border border-slate-700/70 bg-obsidian-900 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <Settings size={17} className="text-cyan-400" />
            <div>
              <h2 className="text-sm font-semibold text-white">StreamProbe Settings</h2>
              <p className="text-[11px] text-slate-400">v2.0.0 · Developer Diagnostics & Preferences</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        <div className="p-5 space-y-5 max-h-[70vh] overflow-y-auto">
          <div className="space-y-3">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
              <Database size={12} /> Capture Engine
            </div>
            <ToggleRow
              title="Preserve Log on Navigation"
              desc="Keep captured manifests, licenses, and segments when the page reloads."
              checked={settings.preserveLog}
              onChange={(v) => onChange({ preserveLog: v })}
            />
            <ToggleRow
              title="Auto-Save JSON to Extension Storage"
              desc="Persist flattened event snapshots in chrome.storage.local."
              checked={settings.autoSaveJSON}
              onChange={(v) => onChange({ autoSaveJSON: v })}
            />
            <ToggleRow
              title="Capture Init Segments (CENC / PSSH)"
              desc="Automatically parse binary MP4 init segments for pssh, sinf, schm, and tenc boxes."
              checked={settings.captureInitSegments}
              onChange={(v) => onChange({ captureInitSegments: v })}
            />
            <ToggleRow
              title="Capture License Response Bodies"
              desc="Store real response bytes via DevTools stack without burning single-use license nonces."
              checked={settings.captureLicenseResponses}
              onChange={(v) => onChange({ captureLicenseResponses: v })}
            />
            <div className="flex items-center justify-between gap-4 py-1.5">
              <div>
                <div className="text-xs font-medium text-slate-200">Max Segment Buffer / Tab</div>
                <div className="text-[11px] text-slate-500">Manifests & DRM requests are always preserved separately.</div>
              </div>
              <select
                value={settings.maxSegments}
                onChange={(e) => onChange({ maxSegments: Number(e.target.value) })}
                className="bg-obsidian-800 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none focus:border-cyan-500"
              >
                <option value={150}>150</option>
                <option value={400}>400</option>
                <option value={800}>800</option>
                <option value={1500}>1500</option>
              </select>
            </div>
          </div>

          <div className="border-t border-slate-800 pt-4 space-y-3">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
              <ShieldCheck size={12} /> Privacy & Security
            </div>
            <ToggleRow
              title="Redact Sensitive Headers by Default"
              desc="Mask Authorization, JWTs, cookies, and custom DRM tokens in cURL, fetch(), and player snippets."
              checked={settings.redactSensitiveExports}
              onChange={(v) => onChange({ redactSensitiveExports: v })}
            />
          </div>

          <div className="border-t border-slate-800 pt-4">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5 mb-2.5">
              <Keyboard size={12} /> Keyboard Shortcuts
            </div>
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <Shortcut keys="Ctrl / ⌘ + K" label="Command Palette" />
              <Shortcut keys="1 – 6" label="Switch Tabs" />
              <Shortcut keys="Space" label="Pause / Resume" />
              <Shortcut keys="Esc" label="Close Modal" />
            </div>
          </div>

          <div className="border-t border-slate-800 pt-4 flex items-center justify-between gap-3">
            <div className="text-[11px] text-slate-400">
              Current buffer: <span className="font-mono text-white">{eventCount}</span> events
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => { onLoadSample(); onClose(); }}
                className="px-3 py-1.5 rounded-lg text-xs font-medium bg-violet-500/15 text-violet-300 border border-violet-500/30 hover:bg-violet-500/25 cursor-pointer"
              >
                Load Sample
              </button>
              <button
                onClick={() => { onClearAll(); onClose(); }}
                className="px-3 py-1.5 rounded-lg text-xs font-medium bg-rose-500/15 text-rose-300 border border-rose-500/30 hover:bg-rose-500/25 cursor-pointer"
              >
                Clear Tab Data
              </button>
            </div>
          </div>

          <div className="border-t border-slate-800 pt-4 flex flex-wrap items-center justify-between gap-3">
            <div className="text-[11px] text-slate-400">
              Built by{' '}
              <a
                href="https://github.com/SnehKr"
                target="_blank"
                rel="noreferrer"
                className="text-slate-200 font-medium hover:text-cyan-300 transition-colors"
              >
                Sneh Kr
              </a>
            </div>
            <a
              href="https://github.com/SnehKr/streamprobe-extension"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-obsidian-800 border border-slate-700/70 text-[11px] font-medium text-slate-200 hover:border-cyan-500/40 hover:text-cyan-300 transition-colors"
            >
              <ExternalLink size={12} />
              github.com/SnehKr/streamprobe-extension
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}

function ToggleRow({
  title,
  desc,
  checked,
  onChange,
}: {
  title: string;
  desc: string;
  checked: boolean;
  onChange: (val: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-1">
      <div>
        <div className="text-xs font-medium text-slate-200">{title}</div>
        <div className="text-[11px] text-slate-500">{desc}</div>
      </div>
      <button
        onClick={() => onChange(!checked)}
        className={`relative w-9 h-5 rounded-full transition-colors cursor-pointer shrink-0 ${
          checked ? 'bg-cyan-500' : 'bg-slate-700'
        }`}
      >
        <span
          className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
            checked ? 'translate-x-4' : ''
          }`}
        />
      </button>
    </div>
  );
}

function Shortcut({ keys, label }: { keys: string; label: string }) {
  return (
    <div className="flex items-center justify-between bg-obsidian-950/70 border border-slate-800 rounded-lg px-2.5 py-1.5">
      <span className="text-slate-400">{label}</span>
      <kbd className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-obsidian-800 border border-slate-700 text-cyan-300">
        {keys}
      </kbd>
    </div>
  );
}
