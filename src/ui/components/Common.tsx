import React, { useState, useRef, useEffect } from 'react';
import { Check, Copy, ChevronRight, ChevronDown, AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';
import type { DecodedProtobufField, DiagnosticSeverity, DRMSystemName } from '../../types/index.ts';
import { getDRMStyle } from '../../drm/registry.ts';

export function CopyButton({
  text,
  label,
  className = '',
  size = 13,
}: {
  text: string;
  label?: string;
  className?: string;
  size?: number;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = (e: React.MouseEvent) => {
    e.stopPropagation();
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    }).catch(() => {});
  };

  return (
    <button
      onClick={handleCopy}
      title={copied ? 'Copied!' : label || 'Copy to clipboard'}
      className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-[11px] font-medium transition-all cursor-pointer border ${
        copied
          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
          : 'bg-obsidian-750/90 text-slate-300 border-slate-700/60 hover:bg-obsidian-700 hover:text-white hover:border-slate-500/60'
      } ${className}`}
    >
      {copied ? <Check size={size} /> : <Copy size={size} />}
      {label && <span>{copied ? 'Copied' : label}</span>}
    </button>
  );
}

export function DRMBadge({ system, compact = false }: { system: DRMSystemName | string; compact?: boolean }) {
  const style = getDRMStyle(system);
  return (
    <span
      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-semibold tracking-wide whitespace-nowrap ${style.bgClass} ${style.colorClass} ${style.borderClass}`}
    >
      <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: style.accentHex }} />
      {compact ? style.shortName : system}
    </span>
  );
}

export function StatusBadge({
  status,
  failed,
  errorText,
}: {
  status?: number;
  failed?: boolean;
  errorText?: string;
}) {
  if (failed || status === 0) {
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30 text-[10px] font-mono font-semibold whitespace-nowrap">
        {errorText ? errorText.replace('net::', '') : 'ERR'}
      </span>
    );
  }
  if (!status) {
    return (
      <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-slate-500/15 text-slate-400 border border-slate-500/25 text-[10px] font-mono">
        Pending
      </span>
    );
  }
  const color =
    status >= 500
      ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
      : status >= 400
      ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
      : status >= 300
      ? 'bg-sky-500/15 text-sky-300 border-sky-500/30'
      : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';

  return (
    <span className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-mono font-semibold ${color}`}>
      {status}
    </span>
  );
}

export function SeverityIcon({ severity, size = 15 }: { severity: DiagnosticSeverity; size?: number }) {
  if (severity === 'error') return <XCircle size={size} className="text-rose-400 shrink-0" />;
  if (severity === 'warning') return <AlertTriangle size={size} className="text-amber-400 shrink-0" />;
  if (severity === 'pass') return <CheckCircle2 size={size} className="text-emerald-400 shrink-0" />;
  return <Info size={size} className="text-sky-400 shrink-0" />;
}

export function HealthGauge({ score, grade, label }: { score: number; grade: string; label: string }) {
  const radius = 56;
  const stroke = 10;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, score));
  const offset = circumference - (clamped / 100) * circumference;

  const strokeColor =
    clamped >= 90 ? '#34d399' : clamped >= 75 ? '#22d3ee' : clamped >= 55 ? '#fbbf24' : '#fb7185';
  const glowColor =
    clamped >= 90
      ? 'rgba(52,211,153,0.3)'
      : clamped >= 75
      ? 'rgba(34,211,238,0.28)'
      : clamped >= 55
      ? 'rgba(251,191,36,0.28)'
      : 'rgba(251,113,133,0.3)';

  return (
    <div className="relative flex items-center justify-center w-36 h-36 shrink-0">
      <svg className="w-full h-full -rotate-90" viewBox="0 0 140 140">
        <circle
          cx="70"
          cy="70"
          r={radius}
          fill="none"
          stroke="rgba(148,163,184,0.12)"
          strokeWidth={stroke}
        />
        <circle
          cx="70"
          cy="70"
          r={radius}
          fill="none"
          stroke={strokeColor}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          style={{
            transition: 'stroke-dashoffset 600ms cubic-bezier(0.22, 1, 0.36, 1)',
            filter: `drop-shadow(0 0 8px ${glowColor})`,
          }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-3xl font-bold font-mono tracking-tight text-white">
          {Math.round(clamped)}
          <span className="text-sm text-slate-400">%</span>
        </span>
        <span className="text-[10px] font-semibold uppercase tracking-widest mt-0.5" style={{ color: strokeColor }}>
          {grade} · {label}
        </span>
      </div>
    </div>
  );
}

export function CodeBlock({
  code,
  title,
  maxHeight = 'max-h-72',
  lineNumbers = false,
}: {
  code: string;
  title?: string;
  maxHeight?: string;
  lineNumbers?: boolean;
}) {
  const lines = lineNumbers ? code.split('\n') : [];
  return (
    <div className="rounded-lg border border-slate-700/50 bg-obsidian-950/90 overflow-hidden">
      {title && (
        <div className="flex items-center justify-between px-3 py-1.5 bg-obsidian-800/80 border-b border-slate-700/40">
          <span className="text-[11px] font-medium text-slate-400 font-mono">{title}</span>
          <CopyButton text={code} label="Copy" size={11} className="!py-0.5 !px-1.5" />
        </div>
      )}
      <div className={`overflow-auto p-3 font-mono text-[11px] leading-relaxed text-slate-300 ${maxHeight}`}>
        {lineNumbers ? (
          <table className="w-full border-collapse">
            <tbody>
              {lines.map((line, idx) => (
                <tr key={idx} className="hover:bg-white/[0.03]">
                  <td className="pr-3 text-right select-none text-slate-600 align-top w-8">{idx + 1}</td>
                  <td className="whitespace-pre text-slate-200">{line || ' '}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <pre className="whitespace-pre-wrap break-all">{code}</pre>
        )}
      </div>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-12 px-6 rounded-xl border border-dashed border-slate-700/60 bg-obsidian-900/40">
      <div className="w-12 h-12 rounded-2xl bg-obsidian-800 border border-slate-700/60 flex items-center justify-center text-slate-400 mb-3 shadow-inner">
        {icon}
      </div>
      <h3 className="text-sm font-semibold text-slate-200 mb-1">{title}</h3>
      <p className="text-xs text-slate-400 max-w-md leading-relaxed">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ProtobufTree({ fields, depth = 0 }: { fields: DecodedProtobufField[]; depth?: number }) {
  const [openIndices, setOpenIndices] = useState<Set<number>>(() => new Set([0, 1, 2]));

  const toggle = (idx: number) => {
    setOpenIndices((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  return (
    <div className={`space-y-1 font-mono text-[11px] ${depth > 0 ? 'pl-4 border-l border-slate-700/50 ml-2 mt-1' : ''}`}>
      {fields.map((f, idx) => {
        const isNested = Array.isArray(f.value);
        const isOpen = openIndices.has(idx);
        return (
          <div key={`${f.fieldNumber}-${f.offset}-${idx}`} className="rounded bg-obsidian-950/70 border border-slate-800/80 px-2.5 py-1.5">
            <div
              className={`flex items-start gap-2 ${isNested ? 'cursor-pointer select-none' : ''}`}
              onClick={() => isNested && toggle(idx)}
            >
              {isNested ? (
                <span className="text-slate-500 mt-0.5 shrink-0">
                  {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                </span>
              ) : (
                <span className="w-3 shrink-0" />
              )}
              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="text-cyan-400 font-semibold">#{f.fieldNumber}</span>
                  {f.hint && (
                    <span className="text-[10px] px-1.5 py-0.2 rounded bg-violet-500/15 text-violet-300 border border-violet-500/25">
                      {f.hint}
                    </span>
                  )}
                  <span className="text-[10px] text-slate-500">
                    {f.wireTypeName} · {f.length}B @{f.offset}
                  </span>
                </div>
                {!isNested && (
                  <div className="text-slate-200 break-all mt-0.5">
                    {f.utf8Preview ? (
                      <span className="text-emerald-300">&quot;{f.utf8Preview}&quot;</span>
                    ) : (
                      <span>{String(f.value)}</span>
                    )}
                  </div>
                )}
              </div>
              {!isNested && (
                <CopyButton
                  text={f.utf8Preview ?? f.hexPreview ?? String(f.value)}
                  size={10}
                  className="!p-1 shrink-0"
                />
              )}
            </div>
            {isNested && isOpen && (
              <ProtobufTree fields={f.value as DecodedProtobufField[]} depth={depth + 1} />
            )}
          </div>
        );
      })}
    </div>
  );
}

export function SectionHeader({
  title,
  subtitle,
  right,
}: {
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
      <div>
        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">{title}</h3>
        {subtitle && <p className="text-[11px] text-slate-500 mt-0.5">{subtitle}</p>}
      </div>
      {right}
    </div>
  );
}

export function PillTabs<T extends string>({
  tabs,
  active,
  onChange,
  size = 'sm',
}: {
  tabs: { id: T; label: string; badge?: number | string }[];
  active: T;
  onChange: (id: T) => void;
  size?: 'xs' | 'sm';
}) {
  return (
    <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-obsidian-950/80 border border-slate-800/80">
      {tabs.map((t) => {
        const isActive = t.id === active;
        return (
          <button
            key={t.id}
            onClick={() => onChange(t.id)}
            className={`inline-flex items-center gap-1.5 rounded-md font-medium transition-all cursor-pointer whitespace-nowrap ${
              size === 'xs' ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1.5 text-xs'
            } ${
              isActive
                ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 shadow-sm'
                : 'text-slate-400 border border-transparent hover:text-slate-200 hover:bg-white/[0.04]'
            }`}
          >
            {t.label}
            {t.badge !== undefined && (
              <span
                className={`text-[10px] font-mono px-1.5 py-0.2 rounded-full ${
                  isActive ? 'bg-cyan-400/20 text-cyan-200' : 'bg-slate-800 text-slate-400'
                }`}
              >
                {t.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Measures container dimensions via ResizeObserver and renders a Recharts
 * chart with explicit positive pixel width/height to avoid Recharts v3's
 * ResponsiveContainer (-1 x -1) console warning inside Chrome DevTools.
 */
export function ChartBox({
  height,
  className = '',
  children,
}: {
  height: number;
  className?: string;
  children: (size: { width: number; height: number }) => React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const update = () => {
      const rect = el.getBoundingClientRect();
      const w = Math.floor(rect.width);
      const h = Math.floor(rect.height || height);
      if (w > 0 && h > 0) {
        setSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
      }
    };

    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [height]);

  return (
    <div ref={ref} style={{ height }} className={`w-full min-w-0 overflow-hidden ${className}`}>
      {size.width > 0 && size.height > 0 ? children(size) : null}
    </div>
  );
}
