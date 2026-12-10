import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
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
  /** Called with the data index nearest to a tap/drag, or null, and the tapped x value. */
  onPick?: (idx: number | null, xVal: number) => void;
  /** Receives the uPlot instance after each (re)creation. */
  onReady?: (u: uPlot) => void;
  /** Extra values that force re-creation. */
  deps?: unknown[];
  ariaLabel: string;
}

/** Minimal uPlot wrapper: responsive width, theme-aware, tap/drag to inspect. */
export function UChart({ options, data, height, onPick, onReady, deps = [], ariaLabel }: UChartProps) {
  const ref = useRef<HTMLDivElement>(null);
  const pickRef = useRef(onPick);
  pickRef.current = onPick;
  const theme = useTheme();

  useEffect(() => {
    const el = ref.current!;
    const u = new uPlot({ ...options(), width: Math.max(200, el.clientWidth), height }, data, el);
    onReady?.(u);
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth;
      if (w > 0 && Math.abs(w - u.width) > 1) u.setSize({ width: w, height });
    });
    ro.observe(el);
    const pick = (e: PointerEvent) => {
      const r = u.over.getBoundingClientRect();
      const x = e.clientX - r.left;
      if (x < 0 || x > r.width) return;
      pickRef.current?.(u.posToIdx(x), u.posToVal(x, 'x'));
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

export function axisColors() {
  return { stroke: cssVar('--text-2'), grid: cssVar('--sep') };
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
