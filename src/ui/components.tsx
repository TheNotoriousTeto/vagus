import type { ComponentChildren } from 'preact';
import { useEffect } from 'preact/hooks';
import { BANDS, type Band } from '../algo/types';
import { BAND_LABEL, fmtMinutes, pct } from './format';

export function Card({ title, children, class: cls }: { title?: string; children: ComponentChildren; class?: string }) {
  return (
    <section class={`card ${cls ?? ''}`}>
      {title && <h2>{title}</h2>}
      {children}
    </section>
  );
}

export function BandDot({ band }: { band: Band | 'activity' | 'sleep' }) {
  const v = band === 'sleep' ? '--sleep-solid' : `--${band}`;
  return <span class="dot" style={{ background: `var(${v})` }} />;
}

export function BandBar({ pcts }: { pcts: Record<Band, number> }) {
  return (
    <div class="bandbar" role="img" aria-label={BANDS.map((b) => `${BAND_LABEL[b]} ${pct(pcts[b])}`).join(', ')}>
      {BANDS.map((b) => (pcts[b] > 0 ? <div key={b} style={{ width: `${pcts[b] * 100}%`, background: `var(--${b})` }} /> : null))}
    </div>
  );
}

export function BandRows({ minutes, pcts }: { minutes: Record<Band, number>; pcts: Record<Band, number> }) {
  return (
    <div class="bandrows">
      {BANDS.map((b) => [
        <span key={`${b}-l`} class="row">
          <BandDot band={b} />
          {BAND_LABEL[b]}
        </span>,
        <span key={`${b}-m`} class="num">
          {fmtMinutes(minutes[b])}
        </span>,
        <span key={`${b}-p`} class="num">
          {pct(pcts[b])}
        </span>,
      ])}
    </div>
  );
}

export function Sheet({ open, onClose, children }: { open: boolean; onClose: () => void; children: ComponentChildren }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <>
      <div class="sheet-backdrop" onClick={onClose} />
      <div class="sheet" role="dialog" aria-modal="true">
        <div class="sheet-grabber" />
        {children}
      </div>
    </>
  );
}

export function Toast({ text, error, onDone }: { text: string; error?: boolean; onDone: () => void }) {
  useEffect(() => {
    const t = setTimeout(onDone, error ? 6000 : 3500);
    return () => clearTimeout(t);
  }, [text, error, onDone]);
  return (
    <div class={`toast ${error ? 'error' : ''}`} role="status" aria-live="polite" onClick={onDone}>
      {text}
    </div>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label class="switch">
      <input type="checkbox" checked={checked} aria-label={label} onChange={(e) => onChange((e.target as HTMLInputElement).checked)} />
      <span />
    </label>
  );
}

/** Band colour key shared by the Today timeline and the Week charts. */
export function BandLegend() {
  return (
    <div class="legend tl-legend">
      {BANDS.map((b) => (
        <span key={b}>
          <span class="sw-zone" style={{ background: `var(--${b})` }} />
          {BAND_LABEL[b]}
        </span>
      ))}
    </div>
  );
}

export function Legend() {
  return (
    <div class="legend">
      {BANDS.map((b) => (
        <span key={b}>
          <BandDot band={b} />
          {BAND_LABEL[b]}
        </span>
      ))}
      <span>
        <BandDot band="activity" />
        Activity
      </span>
      <span>
        <BandDot band="sleep" />
        Sleep
      </span>
    </div>
  );
}

const ICONS: Record<string, string> = {
  today: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 2a7 7 0 0 1 7 7h-7V5Z',
  week: 'M4 20V10h3v10H4Zm6.5 0V4h3v16h-3ZM17 20v-7h3v7h-3Z',
  insights: 'M12 2a7 7 0 0 0-4 12.74V17a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1v-2.26A7 7 0 0 0 12 2Zm-3 18h6v1a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1v-1Z',
  raw: 'M3 17l5-6 4 4 5-8 4 5v4H3v1Z',
  settings:
    'M19.4 13a7.5 7.5 0 0 0 0-2l2-1.6-2-3.4-2.4 1a7.6 7.6 0 0 0-1.7-1L15 3h-4l-.4 2.6a7.6 7.6 0 0 0-1.7 1l-2.4-1-2 3.4L6.6 11a7.5 7.5 0 0 0 0 2l-2 1.6 2 3.4 2.4-1a7.6 7.6 0 0 0 1.7 1L11 21h4l.4-2.6a7.6 7.6 0 0 0 1.7-1l2.4 1 2-3.4-2.1-1.6ZM13 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7Z',
};

export type Tab = 'today' | 'week' | 'insights' | 'raw' | 'settings';
const TABS: [Tab, string][] = [
  ['today', 'Today'],
  ['week', 'Week'],
  ['insights', 'Insights'],
  ['raw', 'Raw data'],
  ['settings', 'Settings'],
];

export function TabBar({ tab, onTab }: { tab: Tab; onTab: (t: Tab) => void }) {
  return (
    <nav class="tabbar" aria-label="Sections">
      {TABS.map(([t, label]) => (
        <button key={t} class={`tab ${tab === t ? 'active' : ''}`} aria-current={tab === t ? 'page' : undefined} onClick={() => onTab(t)}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d={ICONS[t]} fill="currentColor" />
          </svg>
          {label}
        </button>
      ))}
    </nav>
  );
}
