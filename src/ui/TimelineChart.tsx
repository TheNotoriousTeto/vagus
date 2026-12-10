import type uPlot from 'uplot';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { BIN_MS, LOW_CONFIDENCE } from '../algo/config';
import { BANDS, type Band, type Bin } from '../algo/types';
import type { Tag } from '../model/types';
import { axisColors, UChart } from './charts';
import { BAND_LABEL, cssVar, fmtTime, pct } from './format';
import { binState, hourTicks, monotoneTangents, type Span, type TimelineModel } from './timeline';

/** Layout in CSS px. */
const PAD_TOP = 22; // room for the "Now" label and tag markers
const PAD_RIGHT = 54; // Rest / Low / Medium / High labels
const LANE_H = 9;
const LANE_GAP = 5;
const LANES_TOP_GAP = 12;
const LANES_H = LANES_TOP_GAP + LANE_H * 2 + LANE_GAP;
const HEIGHT = 236;
const ZONES: [Band, number, number][] = [
  ['rest', 0, 25],
  ['low', 25, 50],
  ['medium', 50, 75],
  ['high', 75, 100],
];

interface Props {
  bins: Bin[];
  model: TimelineModel;
  win: Span;
  dayStartMs: number;
  now: number;
  tags: Tag[];
}

/** Today's timeline: stress line over band zones, Sleep/Activity lanes, gaps, Now, tap-to-inspect tooltip. */
export function TimelineChart({ bins, model, win, dayStartMs, now, tags }: Props) {
  const [sel, setSel] = useState<number | null>(null);
  const selRef = useRef(sel);
  selRef.current = sel;
  const plot = useRef<uPlot | null>(null);
  const wrap = useRef<HTMLDivElement>(null);

  useEffect(() => setSel(null), [win.start, win.end, bins]);
  useEffect(() => plot.current?.redraw(false, false), [sel]);
  // Tap anywhere else to dismiss the tooltip.
  useEffect(() => {
    if (sel === null) return;
    const off = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setSel(null);
    };
    document.addEventListener('pointerdown', off);
    return () => document.removeEventListener('pointerdown', off);
  }, [sel]);

  const data = useMemo<uPlot.AlignedData>(
    () => [bins.map((b) => (b.t + BIN_MS / 2) / 1000), bins.map((b) => b.score ?? 0)],
    [bins],
  );

  const options = (): Omit<uPlot.Options, 'width' | 'height'> => {
    const ax = axisColors();
    const dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const col = {
      rest: cssVar('--rest'),
      low: cssVar('--low'),
      medium: cssVar('--medium'),
      high: cssVar('--high'),
      text: cssVar('--text'),
      text2: cssVar('--text-2'),
      sep: cssVar('--sep'),
      card: cssVar('--card'),
      sleep: cssVar('--sleep-solid'),
      activity: cssVar('--activity'),
      workout: cssVar('--workout'),
      hr: cssVar('--hr-line'),
      tag: cssVar('--tint'),
    };
    const ticks = hourTicks(win, dayStartMs);
    const hrLo = model.hrRange ? Math.floor((model.hrRange[0] - 5) / 10) * 10 : 40;
    const hrHi = model.hrRange ? Math.ceil((model.hrRange[1] + 5) / 10) * 10 : 120;

    return {
      legend: { show: false },
      cursor: { show: false },
      select: { show: false, left: 0, top: 0, width: 0, height: 0 },
      padding: [PAD_TOP, PAD_RIGHT, 0, 12],
      scales: { x: { time: true, range: [win.start / 1000, win.end / 1000] }, y: { range: [0, 100] } },
      axes: [
        {
          stroke: ax.stroke,
          grid: { show: false },
          ticks: { show: false },
          splits: () => ticks.map((t) => t / 1000),
          values: (_u, splits) => splits.map((v) => String(new Date(v * 1000).getHours()).padStart(2, '0')),
          size: 22,
          gap: 4,
          font: '12px -apple-system, system-ui',
        },
        { show: false },
      ],
      series: [{}, { paths: () => null, points: { show: false } }],
      hooks: {
        draw: [
          (u) => {
            const ctx = u.ctx;
            const dpr = devicePixelRatio || 1;
            const { left, top, width, height } = u.bbox;
            const right = left + width;
            const lanesTop = top + height - LANES_H * dpr + LANES_TOP_GAP * dpr;
            const sTop = top;
            const sBottom = top + height - LANES_H * dpr;
            const sH = sBottom - sTop;
            const xp = (ms: number) => u.valToPos(ms / 1000, 'x', true);
            const ys = (v: number) => sBottom - (v / 100) * sH;
            const yh = (bpm: number) => sBottom - ((bpm - hrLo) / (hrHi - hrLo)) * sH;
            const font = (px: number, w = 500) => `${w} ${px * dpr}px -apple-system, system-ui, sans-serif`;
            const sleepY = lanesTop;
            const actY = lanesTop + (LANE_H + LANE_GAP) * dpr;

            ctx.save();

            // ---- Background: band zones (stress) or a plain grid (heart rate).
            if (model.mode === 'stress') {
              for (const [band, lo, hi] of ZONES) {
                ctx.globalAlpha = dark ? 0.1 : 0.07;
                ctx.fillStyle = col[band];
                ctx.fillRect(left, ys(hi), width, ys(lo) - ys(hi));
                ctx.globalAlpha = 1;
                ctx.font = font(11, 600);
                ctx.fillStyle = col[band];
                ctx.textBaseline = 'middle';
                ctx.textAlign = 'left';
                ctx.fillText(BAND_LABEL[band], right + 8 * dpr, (ys(lo) + ys(hi)) / 2);
              }
              ctx.strokeStyle = col.sep;
              ctx.lineWidth = 1;
              for (const v of [25, 50, 75]) {
                ctx.beginPath();
                ctx.moveTo(left, Math.round(ys(v)) + 0.5);
                ctx.lineTo(right, Math.round(ys(v)) + 0.5);
                ctx.stroke();
              }
            } else {
              ctx.strokeStyle = col.sep;
              ctx.lineWidth = 1;
              ctx.font = font(11);
              ctx.fillStyle = col.text2;
              ctx.textBaseline = 'middle';
              ctx.textAlign = 'left';
              const step = hrHi - hrLo > 60 ? 20 : 10;
              for (let v = hrLo; v <= hrHi; v += step) {
                const y = Math.round(yh(v)) + 0.5;
                ctx.beginPath();
                ctx.moveTo(left, y);
                ctx.lineTo(right, y);
                ctx.stroke();
                ctx.fillText(`${v}`, right + 8 * dpr, y);
              }
              ctx.fillText('bpm', right + 8 * dpr, sTop - 12 * dpr);
            }

            // ---- Lanes: labels, tracks, sleep, activity, no-data hatching.
            ctx.font = font(10, 600);
            ctx.textBaseline = 'middle';
            ctx.fillStyle = col.text2;
            ctx.fillText('Sleep', right + 8 * dpr, sleepY + (LANE_H * dpr) / 2);
            ctx.fillText('Activity', right + 8 * dpr, actY + (LANE_H * dpr) / 2);
            ctx.save();
            ctx.beginPath();
            ctx.rect(left, top - PAD_TOP * dpr, width, height + PAD_TOP * dpr);
            ctx.clip();
            const r = (LANE_H * dpr) / 2;
            const lane = (y: number, a: number, b: number) => {
              const w = Math.max(2 * dpr, b - a);
              ctx.beginPath();
              ctx.roundRect(a, y, w, LANE_H * dpr, Math.min(r, w / 2));
              ctx.fill();
            };
            ctx.fillStyle = col.sep;
            ctx.globalAlpha = 0.5;
            lane(sleepY, left, right);
            lane(actY, left, right);
            ctx.globalAlpha = 1;
            ctx.fillStyle = col.sleep;
            for (const s of model.sleep) lane(sleepY, xp(s.start), xp(s.end));
            for (const a of model.activity) {
              ctx.fillStyle = a.workout ? col.workout : col.activity;
              lane(actY, xp(a.start), xp(a.end));
            }
            const hatch = hatchPattern(ctx, col.text2, dpr);
            for (const g of model.gaps) {
              const a = xp(g.start);
              const w = xp(g.end) - a;
              ctx.fillStyle = col.card;
              ctx.fillRect(a, sleepY - 2 * dpr, w, LANE_H * 2 * dpr + LANE_GAP * dpr + 4 * dpr);
              if (hatch) ctx.fillStyle = hatch;
              ctx.globalAlpha = 0.55;
              ctx.fillRect(a, sleepY - 2 * dpr, w, LANE_H * 2 * dpr + LANE_GAP * dpr + 4 * dpr);
              ctx.globalAlpha = 1;
            }

            // ---- Main line (clipped to the plot area).
            ctx.beginPath();
            ctx.rect(left, sTop, width, sH);
            ctx.clip();
            if (model.mode === 'stress') {
              const grad = ctx.createLinearGradient(0, ys(100), 0, ys(0));
              const stops: [number, Band][] = [
                [100, 'high'],
                [75.5, 'medium'],
                [50.5, 'low'],
                [25.5, 'rest'],
              ];
              stops.forEach(([v, b], k) => {
                const f = (100 - v) / 100;
                if (k > 0) grad.addColorStop(f, col[stops[k - 1][1]]);
                grad.addColorStop(f, col[b]);
              });
              grad.addColorStop(1, col.rest);
              for (const seg of model.segments) {
                const pts = extend(seg.map((p) => ({ x: xp(p.x), y: ys(p.score), low: p.low, band: p.band })), xp(BIN_MS) - xp(0));
                const m = monotoneTangents(
                  pts.map((p) => p.x),
                  pts.map((p) => p.y),
                );
                // Fill under the line in each bin's band colour.
                ctx.save();
                ctx.beginPath();
                curve(ctx, pts, m, 0, pts.length - 1, true);
                ctx.lineTo(pts[pts.length - 1].x, sBottom);
                ctx.lineTo(pts[0].x, sBottom);
                ctx.closePath();
                ctx.clip();
                // One rect per run of same band + confidence, on whole pixels: overlapping translucent slices would show seams.
                const edge = (k: number) => Math.round(k === 0 ? pts[0].x : k === pts.length ? pts[k - 1].x : (pts[k - 1].x + pts[k].x) / 2);
                let k0 = 0;
                for (let k = 1; k <= pts.length; k++) {
                  if (k < pts.length && pts[k].band === pts[k0].band && pts[k].low === pts[k0].low) continue;
                  ctx.globalAlpha = pts[k0].low ? (dark ? 0.16 : 0.12) : dark ? 0.38 : 0.3;
                  ctx.fillStyle = col[pts[k0].band];
                  ctx.fillRect(edge(k0), sTop, edge(k) - edge(k0), sH);
                  k0 = k;
                }
                ctx.globalAlpha = 1;
                ctx.restore();
                // Line: solid, or dashed and thinner where confidence is low.
                ctx.strokeStyle = grad;
                ctx.lineJoin = 'round';
                ctx.lineCap = 'round';
                let k = 0;
                while (k < pts.length - 1) {
                  const low = pts[k].low || pts[k + 1].low;
                  let j = k + 1;
                  while (j < pts.length - 1 && (pts[j].low || pts[j + 1].low) === low) j++;
                  ctx.beginPath();
                  curve(ctx, pts, m, k, j, true);
                  ctx.lineWidth = (low ? 1.5 : 2.25) * dpr;
                  ctx.setLineDash(low ? [3.5 * dpr, 3 * dpr] : []);
                  ctx.stroke();
                  k = j;
                }
                ctx.setLineDash([]);
              }
            } else {
              ctx.strokeStyle = col.hr;
              ctx.lineWidth = 1.75 * dpr;
              ctx.lineJoin = 'round';
              for (const seg of model.hrSegments) {
                const pts = extend(seg.map((p) => ({ x: xp(p.x), y: yh(p.hr), low: false, band: 'rest' as Band })), xp(BIN_MS) - xp(0));
                const m = monotoneTangents(
                  pts.map((p) => p.x),
                  pts.map((p) => p.y),
                );
                ctx.beginPath();
                curve(ctx, pts, m, 0, pts.length - 1, true);
                ctx.stroke();
              }
            }
            ctx.restore();

            // ---- Tags: marker on top, translucent span for durations.
            ctx.save();
            ctx.beginPath();
            ctx.rect(left, top - PAD_TOP * dpr, width, height + PAD_TOP * dpr);
            ctx.clip();
            for (const t of tags) {
              const x = xp(t.at);
              ctx.fillStyle = col.tag;
              if (t.durationMin) {
                ctx.globalAlpha = 0.1;
                ctx.fillRect(x, sTop, xp(t.at + t.durationMin * 60_000) - x, sH);
                ctx.globalAlpha = 1;
              }
              ctx.beginPath();
              ctx.moveTo(x - 5 * dpr, sTop - 9 * dpr);
              ctx.lineTo(x + 5 * dpr, sTop - 9 * dpr);
              ctx.lineTo(x, sTop - 1 * dpr);
              ctx.closePath();
              ctx.fill();
            }

            // ---- "Now" marker.
            if (now >= win.start && now <= win.end) {
              const x = Math.round(xp(now)) + 0.5;
              ctx.strokeStyle = col.text2;
              ctx.lineWidth = 1 * dpr;
              ctx.beginPath();
              ctx.moveTo(x, sTop);
              ctx.lineTo(x, top + height);
              ctx.stroke();
              ctx.font = font(11, 600);
              const label = 'Now';
              const tw = ctx.measureText(label).width + 10 * dpr;
              const lx = Math.min(Math.max(x - tw / 2, left), right - tw);
              ctx.fillStyle = col.text2;
              ctx.beginPath();
              ctx.roundRect(lx, sTop - 19 * dpr, tw, 16 * dpr, 8 * dpr);
              ctx.fill();
              ctx.fillStyle = col.card;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(label, lx + tw / 2, sTop - 11 * dpr);
            }

            // ---- Selection: vertical rule and a dot on the line.
            const s = selRef.current;
            if (s !== null && bins[s]) {
              const b = bins[s];
              const x = xp(b.t + BIN_MS / 2);
              ctx.strokeStyle = col.text;
              ctx.globalAlpha = 0.6;
              ctx.lineWidth = 1 * dpr;
              ctx.beginPath();
              ctx.moveTo(x, sTop);
              ctx.lineTo(x, top + height);
              ctx.stroke();
              ctx.globalAlpha = 1;
              const y =
                model.mode === 'stress' && b.score !== null
                  ? ys(b.score)
                  : model.mode === 'hr' && (b.hrSmooth ?? b.hr) !== null && b.label !== 'unknown'
                    ? yh((b.hrSmooth ?? b.hr)!)
                    : null;
              if (y !== null) {
                ctx.beginPath();
                ctx.arc(x, y, 5 * dpr, 0, Math.PI * 2);
                ctx.fillStyle = model.mode === 'stress' && b.band ? col[b.band] : col.hr;
                ctx.fill();
                ctx.lineWidth = 2 * dpr;
                ctx.strokeStyle = col.card;
                ctx.stroke();
              }
            }
            ctx.restore();
            ctx.restore();
          },
        ],
      },
    };
  };

  const pick = (idx: number | null, xVal: number) => {
    if (idx === null || !bins[idx]) return setSel(null);
    const b = bins[idx];
    if (b.t >= now) return setSel(null); // the future isn't "no data"
    // Tapping past the last bin (e.g. the future) shouldn't select a far-away bin.
    if (Math.abs(b.t + BIN_MS / 2 - xVal * 1000) > BIN_MS * 2) return setSel(null);
    setSel(idx);
  };

  // Tooltip position (CSS px within the wrapper), snapped to the bin.
  let tip: { left: number } | null = null;
  const u = plot.current;
  if (sel !== null && bins[sel] && u) {
    const dpr = devicePixelRatio || 1;
    const x = u.valToPos((bins[sel].t + BIN_MS / 2) / 1000, 'x') + u.bbox.left / dpr;
    tip = { left: x };
  }

  return (
    <div class="timeline" ref={wrap}>
      <UChart
        options={options}
        data={data}
        height={HEIGHT}
        onPick={pick}
        onReady={(p) => (plot.current = p)}
        deps={[tags, dayStartMs, win.start, win.end, now, model]}
        ariaLabel={
          model.mode === 'stress'
            ? 'Stress over the day as a line over Rest, Low, Medium and High zones, with sleep and activity lanes below'
            : 'Heart rate over the day; stress starts after calibration'
        }
      />
      {tip && sel !== null && bins[sel] && <Tooltip bin={bins[sel]} left={tip.left} mode={model.mode} wrap={wrap.current} />}
    </div>
  );
}

/** Floating readout beside the finger: on the side with more room, so the selected point stays visible. */
function Tooltip({ bin, left, mode, wrap }: { bin: Bin; left: number; mode: 'stress' | 'hr'; wrap: HTMLDivElement | null }) {
  const W = 160;
  const width = wrap?.clientWidth ?? 380;
  const max = width - W - 4;
  const x = Math.max(4, Math.min(max, left > (width - PAD_RIGHT) / 2 ? left - W - 12 : left + 12));
  const hr = bin.label !== 'unknown' ? (bin.hrSmooth ?? bin.hr) : null;
  return (
    <div class="tl-tip" style={{ left: `${x}px`, width: `${W}px` }} role="status" aria-live="polite">
      <div class="tl-tip-time">
        {fmtTime(bin.t)}–{fmtTime(bin.t + BIN_MS)}
      </div>
      {bin.score !== null && bin.band ? (
        <>
          <div class={`tl-tip-score band-${bin.band}`}>
            {bin.score} <span>{BAND_LABEL[bin.band]}</span>
          </div>
          <div class="tl-tip-meta">
            Confidence {pct(bin.conf)}
            {bin.conf < LOW_CONFIDENCE ? ' (low)' : ''}
          </div>
        </>
      ) : mode === 'hr' && hr !== null ? (
        <div class="tl-tip-score">
          {Math.round(hr)} <span>bpm</span>
        </div>
      ) : null}
      <div class="tl-tip-meta">
        {binState(bin)}
        {mode === 'stress' && hr !== null ? ` · ${Math.round(hr)} bpm` : ''}
      </div>
    </div>
  );
}

type P = { x: number; y: number; low: boolean; band: Band };

/** Extend a run by half a bin on each side so single bins show as a short plateau. */
function extend(pts: P[], binPx: number): P[] {
  if (pts.length === 0) return pts;
  const h = binPx / 2;
  return [{ ...pts[0], x: pts[0].x - h }, ...pts, { ...pts[pts.length - 1], x: pts[pts.length - 1].x + h }];
}

/** Monotone cubic from point a to b (inclusive). */
function curve(ctx: CanvasRenderingContext2D, p: P[], m: number[], a: number, b: number, move: boolean) {
  if (move) ctx.moveTo(p[a].x, p[a].y);
  for (let i = a; i < b; i++) {
    const dx = (p[i + 1].x - p[i].x) / 3;
    ctx.bezierCurveTo(p[i].x + dx, p[i].y + m[i] * dx, p[i + 1].x - dx, p[i + 1].y - m[i + 1] * dx, p[i + 1].x, p[i + 1].y);
  }
}

function hatchPattern(ctx: CanvasRenderingContext2D, color: string, dpr: number): CanvasPattern | null {
  const s = Math.round(6 * dpr);
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const g = c.getContext('2d');
  if (!g) return null;
  g.strokeStyle = color;
  g.lineWidth = Math.max(1, dpr * 0.9);
  g.beginPath();
  g.moveTo(0, s);
  g.lineTo(s, 0);
  g.moveTo(-s / 2, s / 2);
  g.lineTo(s / 2, -s / 2);
  g.moveTo(s / 2, s + s / 2);
  g.lineTo(s + s / 2, s / 2);
  g.stroke();
  return ctx.createPattern(c, 'repeat');
}

/** Legend for the timeline (and the band swatches shared with Week). */
export function TimelineLegend({ mode }: { mode: 'stress' | 'hr' }) {
  return (
    <div class="legend tl-legend">
      {mode === 'stress' &&
        BANDS.map((b) => (
          <span key={b}>
            <span class="sw-zone" style={{ background: `var(--${b})` }} />
            {BAND_LABEL[b]}
          </span>
        ))}
      {mode === 'stress' && (
        <span>
          <svg width="22" height="8" aria-hidden="true">
            <line x1="1" y1="4" x2="21" y2="4" stroke="var(--text-2)" stroke-width="1.5" stroke-dasharray="3.5 3" />
          </svg>
          Low confidence
        </span>
      )}
      <span>
        <span class="sw-lane" style={{ background: 'var(--sleep-solid)' }} />
        Sleep
      </span>
      <span>
        <span class="sw-lane" style={{ background: 'var(--activity)' }} />
        Activity
      </span>
      <span>
        <span class="sw-lane" style={{ background: 'var(--workout)' }} />
        Workout
      </span>
      <span>
        <span class="sw-lane sw-hatch" />
        No data
      </span>
      <span>
        <span style={{ color: 'var(--tint)' }}>▼</span> Tag
      </span>
    </div>
  );
}
