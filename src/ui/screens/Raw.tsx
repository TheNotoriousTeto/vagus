import { useMemo, useState } from 'preact/hooks';
import { dayStart, deviceTz } from '../../algo/time';
import type { DaySummary, RobustStat } from '../../algo/types';
import { useApp } from '../app';
import { LineChart, type LineSeries } from '../charts';
import { Card } from '../components';
import { cssVar, fmtShortDay } from '../format';

type Range = 30 | 60 | 0;

interface Spec {
  title: string;
  unit: string;
  digits: number;
  value: (d: DaySummary) => number | null;
  base: (d: DaySummary) => RobustStat | null;
  /** Map baseline median ± scale into display units (e.g. ln → ms). */
  bandMap?: (lo: number, hi: number) => [number, number];
  extra?: { label: string; value: (d: DaySummary) => number | null; color: string; pointsOnly?: boolean };
  note?: string;
}

function RawChart({ days, spec }: { days: DaySummary[]; spec: Spec }) {
  const [pick, setPick] = useState<number | null>(null);
  const xs = useMemo(() => days.map((d) => dayStart(deviceTz, d.day) / 1000 + 43200), [days]);
  const { series, band } = useMemo(() => {
    const lower: (number | null)[] = [];
    const upper: (number | null)[] = [];
    for (const d of days) {
      const b = spec.base(d);
      if (!b) {
        lower.push(null);
        upper.push(null);
        continue;
      }
      const [lo, hi] = spec.bandMap ? spec.bandMap(b.median - b.scale, b.median + b.scale) : [b.median - b.scale, b.median + b.scale];
      lower.push(lo);
      upper.push(hi);
    }
    const s: LineSeries[] = [{ label: spec.title, values: days.map(spec.value), color: cssVar('--tint') }];
    if (spec.extra) s.push({ label: spec.extra.label, values: days.map(spec.extra.value), color: spec.extra.color, pointsOnly: spec.extra.pointsOnly, width: 1.5 });
    return { series: s, band: { lower, upper, color: cssVar('--sep') } };
  }, [days, spec]);

  const sel = pick !== null ? days[pick] : null;
  const fmt = (v: number | null) => (v === null ? '—' : `${v.toFixed(spec.digits)} ${spec.unit}`);
  const b = sel ? spec.base(sel) : null;
  const bandTxt = b
    ? (() => {
        const [lo, hi] = spec.bandMap ? spec.bandMap(b.median - b.scale, b.median + b.scale) : [b.median - b.scale, b.median + b.scale];
        return `baseline ${lo.toFixed(spec.digits)}–${hi.toFixed(spec.digits)}`;
      })()
    : 'no baseline yet';

  return (
    <Card title={spec.title}>
      <div class="inspect">
        {sel ? (
          <>
            <strong>{fmtShortDay(sel.day)}</strong>
            <strong>{fmt(spec.value(sel))}</strong>
            {spec.extra && <span>{spec.extra.label}: {fmt(spec.extra.value(sel))}</span>}
            <span>{bandTxt}</span>
          </>
        ) : (
          <span>Tap the chart to inspect. Grey band = your baseline (median ± robust SD).</span>
        )}
      </div>
      <LineChart xs={xs} series={series} band={band} onPick={setPick} ariaLabel={`${spec.title} by night with baseline band`} />
      {spec.note && <p class="muted small" style={{ margin: '6px 0 0' }}>{spec.note}</p>}
    </Card>
  );
}

export function RawScreen() {
  const app = useApp();
  const [range, setRange] = useState<Range>(30);
  const days = useMemo(() => {
    const all = app.analysis?.days ?? [];
    return range ? all.slice(-range) : all;
  }, [app.analysis, range]);

  // Awake HRV readings per day (median), for the ms chart.
  const awakeByDay = useMemo(() => {
    const m = new Map<string, number[]>();
    for (const h of app.analysis?.hrv ?? []) {
      if (h.asleep || h.moving) continue;
      if (!m.has(h.day)) m.set(h.day, []);
      m.get(h.day)!.push(h.ms);
    }
    return m;
  }, [app.analysis]);

  const specs: Spec[] = useMemo(
    () => [
      {
        title: 'Overnight HRV (ms, SDNN)',
        unit: 'ms',
        digits: 0,
        value: (d) => d.night?.hrvMs ?? null,
        base: (d) => d.baselines.sleepLnHrv,
        bandMap: (lo, hi) => [Math.exp(lo), Math.exp(hi)],
        extra: {
          label: 'Awake readings (median)',
          value: (d) => {
            const xs = awakeByDay.get(d.day);
            if (!xs?.length) return null;
            const s = [...xs].sort((a, b) => a - b);
            return s[Math.floor(s.length / 2)];
          },
          color: cssVar('--accent'),
          pointsOnly: true,
        },
        note: 'Apple measures HRV as SDNN in short background readings, more often during sleep.',
      },
      {
        title: 'Overnight HRV (ln SDNN)',
        unit: '',
        digits: 2,
        value: (d) => d.night?.lnHrv ?? null,
        base: (d) => d.baselines.sleepLnHrv,
        note: 'The algorithm works in ln(SDNN) because HRV is log-normally distributed.',
      },
      {
        title: 'Resting heart rate',
        unit: 'bpm',
        digits: 0,
        value: (d) => d.night?.overnightRhr ?? null,
        base: (d) => d.baselines.overnightRhr,
        extra: { label: 'Apple daily RHR', value: (d) => d.appleRhr, color: cssVar('--accent'), pointsOnly: true },
        note: 'Line: lowest 30-min average while asleep. Dots: Apple’s daily resting HR.',
      },
      {
        title: 'Overnight heart rate (mean)',
        unit: 'bpm',
        digits: 0,
        value: (d) => d.night?.overnightHr ?? null,
        base: () => null,
      },
      {
        title: 'Respiratory rate',
        unit: '/min',
        digits: 1,
        value: (d) => d.night?.resp ?? null,
        base: (d) => d.baselines.resp,
      },
      {
        title: 'Wrist temperature (deviation)',
        unit: '°C',
        digits: 2,
        value: (d) => d.night?.wtempDev ?? null,
        base: (d) => (d.baselines.wtemp ? { median: 0, scale: d.baselines.wtemp.scale, n: d.baselines.wtemp.n } : null),
        note: 'Relative to your own baseline. Missing if your Shortcut can’t export it.',
      },
      {
        title: 'Sleep duration',
        unit: 'h',
        digits: 1,
        value: (d) => (d.night ? d.night.asleepMin / 60 : null),
        base: (d) => (d.baselines.sleepMin ? { median: d.baselines.sleepMin.median / 60, scale: d.baselines.sleepMin.scale / 60, n: d.baselines.sleepMin.n } : null),
      },
    ],
    [awakeByDay],
  );

  return (
    <main class="screen">
      <h1 class="large-title">Raw data</h1>
      <div class="row" style={{ marginBottom: 16 }}>
        {([30, 60, 0] as Range[]).map((r) => (
          <button key={r} class={`btn ${range === r ? 'primary' : ''}`} onClick={() => setRange(r)}>
            {r ? `${r} days` : 'All'}
          </button>
        ))}
      </div>
      {days.length === 0 ? (
        <div class="card empty">No data yet.</div>
      ) : (
        specs.map((s) => <RawChart key={s.title} days={days} spec={s} />)
      )}
    </main>
  );
}
