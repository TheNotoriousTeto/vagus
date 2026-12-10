import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { BIN_MS, LOW_CONFIDENCE } from '../algo/config';
import type { Bin } from '../algo/types';
import type { Tag } from '../model/types';
import { cssVar } from './format';

/** Bumps when the system switches light/dark so charts redraw with the new tokens. */
export function useTheme(): number {
  const [v, setV] = useState(0);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const on = () => setV((x) => x + 1);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return v;
}

interface UChartProps {
  /** Builds options (without width/height). Called on (re)creation. */
  options: () => Omit<uPlot.Options, 'width' | 'height'>;
  data: uPlot.AlignedData;
  height: number;
  /** Called with the data index nearest to a tap/drag, or null. */
  onPick?: (idx: number | null) => void;
  /** Extra values that force re-creation. */
  deps?: unknown[];
  ariaLabel: string;
}

/** Minimal uPlot wrapper: responsive width, theme-aware, tap/drag to inspect. */
export function UChart({ options, data, height, onPick, deps = [], ariaLabel }: UChartProps) {
  const ref = useRef<HTMLDivElement>(null);
  const pickRef = useRef(onPick);
  pickRef.current = onPick;
  const theme = useTheme();

  useEffect(() => {
    const el = ref.current!;
    const u = new uPlot({ ...options(), width: Math.max(200, el.clientWidth), height }, data, el);
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth;
      if (w > 0 && Math.abs(w - u.width) > 1) u.setSize({ width: w, height });
    });
    ro.observe(el);
    const pick = (e: PointerEvent) => {
      const r = u.over.getBoundingClientRect();
      const x = e.clientX - r.left;
      if (x < 0 || x > r.width) return;
      pickRef.current?.(u.posToIdx(x));
    };
    const move = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' || e.buttons) pick(e);
    };
    u.over.addEventListener('pointerdown', pick);
    u.over.addEventListener('pointermove', move);
    return () => {
      ro.disconnect();
      u.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme, height, data, ...deps]);

  return <div class="chart" ref={ref} role="img" aria-label={ariaLabel} />;
}

function axisColors() {
  return { stroke: cssVar('--text-2'), grid: cssVar('--sep') };
}

const hourLabel = (secs: number) => {
  const d = new Date(secs * 1000);
  return String(d.getHours()).padStart(2, '0');
};

/** Daily 5-min stress timeline. */
export function DayTimeline({
  bins,
  dayStartMs,
  tags,
  selected,
  onPick,
}: {
  bins: Bin[];
  dayStartMs: number;
  tags: Tag[];
  selected: number | null;
  onPick: (i: number | null) => void;
}) {
  const data = useMemo<uPlot.AlignedData>(
    () => [bins.map((b) => (b.t + BIN_MS / 2) / 1000), bins.map((b) => b.score)],
    [bins],
  );
  const selRef = useRef(selected);
  selRef.current = selected;
  const plotRef = useRef<uPlot | null>(null);
  useEffect(() => {
    plotRef.current?.redraw(false, false);
  }, [selected]);

  const options = (): Omit<uPlot.Options, 'width' | 'height'> => {
    const c = axisColors();
    const colors = {
      rest: cssVar('--rest'),
      low: cssVar('--low'),
      medium: cssVar('--medium'),
      high: cssVar('--high'),
      activity: cssVar('--activity'),
      sleep: cssVar('--sleep'),
      tag: cssVar('--tint'),
      text: cssVar('--text'),
    };
    const x0 = dayStartMs / 1000;
    const x1 = x0 + 86400;
    return {
      legend: { show: false },
      cursor: { show: false },
      select: { show: false, left: 0, top: 0, width: 0, height: 0 },
      scales: { x: { time: true, range: [x0, x1] }, y: { range: [0, 100] } },
      axes: [
        {
          stroke: c.stroke,
          grid: { show: false },
          ticks: { show: false },
          splits: () => [0, 6, 12, 18, 24].map((h) => x0 + h * 3600),
          values: (_u, splits) => splits.map(hourLabel),
          size: 24,
          font: '12px -apple-system, system-ui',
        },
        {
          stroke: c.stroke,
          grid: { stroke: c.grid, width: 0.5 },
          ticks: { show: false },
          splits: () => [0, 25, 50, 75, 100],
          size: 30,
          font: '11px -apple-system, system-ui',
        },
      ],
      series: [{}, { paths: () => null, points: { show: false } }],
      hooks: {
        init: [(u) => void (plotRef.current = u)],
        draw: [
          (u) => {
            const ctx = u.ctx;
            const { left, top, width, height } = u.bbox;
            const bottom = top + height;
            ctx.save();
            ctx.beginPath();
            ctx.rect(left, top, width, height);
            ctx.clip();
            const xp = (ms: number) => u.valToPos(ms / 1000, 'x', true);
            const yp = (v: number) => u.valToPos(v, 'y', true);
            for (const b of bins) {
              const a = xp(b.t);
              const w = Math.max(1, xp(b.t + BIN_MS) - a);
              if (b.label === 'sleep') {
                ctx.fillStyle = colors.sleep;
                ctx.fillRect(a, top, w, height);
              } else if (b.label === 'workout' || b.label === 'active') {
                ctx.globalAlpha = b.recovery ? 0.55 : 1;
                ctx.fillStyle = colors.activity;
                const y = yp(30);
                ctx.fillRect(a, y, w, bottom - y);
                ctx.globalAlpha = 1;
              }
              if (b.score !== null && b.band) {
                ctx.globalAlpha = b.conf < LOW_CONFIDENCE ? 0.35 : 1;
                ctx.fillStyle = colors[b.band];
                const y = yp(Math.max(b.score, 2));
                ctx.fillRect(a, y, w, bottom - y);
                ctx.globalAlpha = 1;
              }
            }
            // Tags: a marker on top, plus a translucent span for durations.
            const dpr = devicePixelRatio || 1;
            for (const t of tags) {
              const x = xp(t.at);
              ctx.fillStyle = colors.tag;
              if (t.durationMin) {
                ctx.globalAlpha = 0.12;
                ctx.fillRect(x, top, xp(t.at + t.durationMin * 60_000) - x, height);
                ctx.globalAlpha = 1;
              }
              ctx.beginPath();
              ctx.moveTo(x - 5 * dpr, top);
              ctx.lineTo(x + 5 * dpr, top);
              ctx.lineTo(x, top + 8 * dpr);
              ctx.closePath();
              ctx.fill();
            }
            const sel = selRef.current;
            if (sel !== null && bins[sel]) {
              const x = xp(bins[sel].t + BIN_MS / 2);
              ctx.strokeStyle = colors.text;
              ctx.lineWidth = 1 * dpr;
              ctx.setLineDash([3 * dpr, 3 * dpr]);
              ctx.beginPath();
              ctx.moveTo(x, top);
              ctx.lineTo(x, bottom);
              ctx.stroke();
            }
            ctx.restore();
          },
        ],
      },
    };
  };

  return (
    <UChart
      options={options}
      data={data}
      height={190}
      onPick={onPick}
      deps={[tags, dayStartMs]}
      ariaLabel="Stress timeline for the day, in 5-minute bars coloured by stress band"
    />
  );
}

export interface LineSeries {
  label: string;
  values: (number | null)[];
  color: string;
  /** Draw points only (no line). */
  pointsOnly?: boolean;
  width?: number;
}

/** Time-series line chart with an optional baseline band (lower/upper) drawn behind. */
export function LineChart({
  xs,
  series,
  band,
  height = 170,
  onPick,
  yLabel,
  ariaLabel,
}: {
  /** Epoch seconds. */
  xs: number[];
  series: LineSeries[];
  band?: { lower: (number | null)[]; upper: (number | null)[]; color: string };
  height?: number;
  onPick?: (i: number | null) => void;
  yLabel?: (v: number) => string;
  ariaLabel: string;
}) {
  const data = useMemo<uPlot.AlignedData>(() => {
    const cols: (number | null)[][] = [];
    if (band) cols.push(band.lower, band.upper);
    for (const s of series) cols.push(s.values);
    return [xs, ...cols] as uPlot.AlignedData;
  }, [xs, series, band]);

  const options = (): Omit<uPlot.Options, 'width' | 'height'> => {
    const c = axisColors();
    const s: uPlot.Series[] = [{}];
    if (band) {
      s.push({ stroke: 'transparent', points: { show: false } }, { stroke: 'transparent', points: { show: false } });
    }
    for (const ls of series) {
      s.push({
        stroke: ls.pointsOnly ? 'transparent' : ls.color,
        width: ls.width ?? 2,
        spanGaps: false,
        points: ls.pointsOnly
          ? { show: true, size: 5, fill: ls.color, stroke: ls.color }
          : { show: xs.length < 40, size: 5, fill: ls.color, stroke: ls.color },
      });
    }
    return {
      legend: { show: false },
      cursor: { show: false },
      select: { show: false, left: 0, top: 0, width: 0, height: 0 },
      scales: { x: { time: true } },
      bands: band ? [{ series: [2, 1], fill: band.color }] : [],
      axes: [
        {
          stroke: c.stroke,
          grid: { show: false },
          ticks: { show: false },
          size: 24,
          font: '11px -apple-system, system-ui',
          values: (_u, splits) =>
            splits.map((v) => new Date(v * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })),
        },
        {
          stroke: c.stroke,
          grid: { stroke: c.grid, width: 0.5 },
          ticks: { show: false },
          size: 40,
          font: '11px -apple-system, system-ui',
          values: yLabel ? (_u, splits) => splits.map(yLabel) : undefined,
        },
      ],
      series: s,
    };
  };

  return <UChart options={options} data={data} height={height} onPick={onPick} ariaLabel={ariaLabel} />;
}
