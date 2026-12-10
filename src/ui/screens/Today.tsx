import { useEffect, useMemo, useState } from 'preact/hooks';
import { CALIBRATION_MIN_DAYS, CALIBRATION_MIN_NIGHTS, LOW_CONFIDENCE } from '../../algo/config';
import { addDays, dayStart, deviceTz } from '../../algo/time';
import type { Bin, DaySummary, NightContext } from '../../algo/types';
import { gapMessage } from '../../data/continuity';
import type { Tag } from '../../model/types';
import { useApp } from '../app';
import { BandBar, BandRows, Card } from '../components';
import { TimelineChart, TimelineLegend } from '../TimelineChart';
import { buildTimeline, defaultWindowIndex, RANGE_LABEL, rangeWindow, windowCount, type RangeKey } from '../timeline';
import { isStandalone } from '../pwa';
import { ImportFileButton, InstallHint, NoDataCard, SyncBar } from '../sync';
import {
  BAND_LABEL,
  EXPLAINER,
  fmtAgo,
  fmtDateTime,
  fmtDay,
  fmtMinutes,
  fmtTime,
  pct,
  signed,
} from '../format';

export function DateBar({ day, onDay, max }: { day: string; onDay: (d: string) => void; max: string }) {
  return (
    <div class="datebar">
      <button class="icon-btn" aria-label="Previous day" onClick={() => onDay(addDays(day, -1))}>
        ‹
      </button>
      <label>
        {fmtDay(day)}
        <input
          type="date"
          value={day}
          max={max}
          aria-label="Pick a date"
          onChange={(e) => {
            const v = (e.target as HTMLInputElement).value;
            if (v) onDay(v);
          }}
        />
      </label>
      <button class="icon-btn" aria-label="Next day" disabled={day >= max} onClick={() => onDay(addDays(day, 1))}>
        ›
      </button>
    </div>
  );
}

function NightCard({ night }: { night: NightContext }) {
  const rows: [string, string, string | null][] = [
    ['Sleep', fmtMinutes(night.asleepMin), night.delta.sleepMin === null ? null : `${signed(Math.round(night.delta.sleepMin))} min`],
    [
      'Overnight HRV',
      night.hrvMs === null ? '—' : `${Math.round(night.hrvMs)} ms`,
      night.delta.lnHrv === null ? null : `${signed(Math.round((Math.exp(night.delta.lnHrv) - 1) * 100))}%`,
    ],
    [
      'Overnight resting HR',
      night.overnightRhr === null ? '—' : `${Math.round(night.overnightRhr)} bpm`,
      night.delta.overnightRhr === null ? null : `${signed(night.delta.overnightRhr, 1)} bpm`,
    ],
    ['Respiratory rate', night.resp === null ? '—' : `${night.resp.toFixed(1)} /min`, night.delta.resp === null ? null : signed(night.delta.resp, 1)],
    ['Wrist temperature', night.wtempDev === null ? '—' : `${signed(night.wtempDev, 2)} °C`, null],
  ];
  return (
    <Card title="Last night (recovery context)">
      {night.illness && (
        <div class="banner">
          <strong>Possible illness/strain pattern</strong>
          Overnight resting HR{night.elevated.resp ? ', breathing rate' : ''}
          {night.elevated.wtemp ? ' and wrist temperature' : ''} were above your baseline together. This is a physiological
          pattern, not a diagnosis. It’s a likely explanation for higher stress readings today.
        </div>
      )}
      <ul class="list">
        {rows.map(([k, v, d]) => (
          <li key={k} class="row between">
            <span>{k}</span>
            <span>
              {v} {d && <span class="muted small">({d} vs baseline)</span>}
            </span>
          </li>
        ))}
      </ul>
      <p class="muted small" style={{ margin: '8px 0 0' }}>
        Shown separately from the stress score.
      </p>
    </Card>
  );
}

export function TodayScreen() {
  const app = useApp();
  const { analysis, selectedDay: day, today } = app;
  const bins = app.binsByDay.get(day) ?? [];
  const summary = analysis?.days.find((d) => d.day === day) ?? null;

  const dayStartMs = dayStart(deviceTz, day);
  const dayTags = useMemo(
    () => app.tags.filter((t) => t.at >= dayStartMs && t.at < dayStartMs + 86_400_000),
    [app.tags, dayStartMs],
  );

  // Hero: latest bin for today, else the daily score.
  const latest = day === today && analysis?.latest?.day === today ? analysis.latest : null;
  const heroScore = latest?.score ?? summary?.score ?? null;
  const heroBand = latest?.band ?? summary?.band ?? null;
  const heroConf = latest ? latest.conf : summary?.meanConf ?? 0;

  const standalone = useMemo(isStandalone, []);

  const gap = app.gap && !app.demo ? gapMessage(app.gap, fmtDateTime) : null;

  return (
    <main class="screen">
      <h1 class="large-title">Stress</h1>
      {app.demo && (
        <div class="banner">
          <strong>Demo data</strong>Synthetic data. Turn off in Settings to see yours.
        </div>
      )}
      {gap && (
        <div class="banner" role="alert">
          <strong>{gap.title}: run Vagus Backfill</strong>
          {gap.body}
        </div>
      )}
      <InstallHint />
      {app.fileMode && (
        <Card>
          <h3>Import the file the Shortcut saved</h3>
          <p class="muted small">Pick sync.txt or backfill.txt in iCloud Drive › Shortcuts › vagus.</p>
          <ImportFileButton label="Import file" big />
        </Card>
      )}
      {!app.hasData && !app.demo && !app.analyzing && <NoDataCard standalone={standalone} />}
      <SyncBar />

      <DateBar day={day} onDay={app.setSelectedDay} max={today} />

      <Card>
        {app.analyzing && !analysis ? (
          <div class="empty">Analysing…</div>
        ) : summary?.calibrating ? (
          <div>
            <div class="hero-num muted" style={{ fontSize: 34 }}>
              Calibrating
            </div>
            <p class="muted small">
              Learning your baseline: {summary.baselines.nights} of {CALIBRATION_MIN_NIGHTS} nights, {summary.baselines.restDays} of{' '}
              {CALIBRATION_MIN_DAYS} days so far. Running Vagus Backfill makes this immediate.
            </p>
          </div>
        ) : heroScore !== null && heroBand ? (
          <div>
            <div class="hero">
              <span class={`hero-num band-${heroBand}`}>{heroScore}</span>
              <span class={`hero-band band-${heroBand}`}>{BAND_LABEL[heroBand]}</span>
            </div>
            <div class="row wrap" style={{ marginTop: 8 }}>
              <span class="pill">{latest ? `Latest · ${fmtTime(latest.t)}` : 'Daily average'}</span>
              <span class="pill" style={heroConf < LOW_CONFIDENCE ? { opacity: 0.7 } : undefined}>
                Confidence {pct(heroConf)}
              </span>
              {latest && summary?.score !== null && summary && <span class="pill">Day avg {summary.score}</span>}
            </div>
          </div>
        ) : (
          <div class="empty">No stress readings for this day.</div>
        )}
        <p class="muted small" style={{ margin: '10px 0 0' }}>
          {app.lastSync ? `Last synced ${fmtAgo(app.lastSync)}` : 'Not synced yet'}
        </p>
      </Card>
      <p class="explainer">{EXPLAINER}</p>

      {bins.length > 0 && (
        <Card title="Timeline">
          <TimelineSection bins={bins} summary={summary} dayStartMs={dayStartMs} isToday={day === today} tags={dayTags} />
        </Card>
      )}

      {summary && summary.scoredMin > 0 && (
        <Card title="Time in each band">
          <BandBar pcts={summary.bandPct} />
          <BandRows minutes={summary.bandMin} pcts={summary.bandPct} />
          <p class="muted small" style={{ margin: '10px 0 0' }}>
            Measured at rest: {fmtMinutes(summary.scoredMin)} · Activity {fmtMinutes(summary.activityMin)} · Sleep{' '}
            {fmtMinutes(summary.sleepMin)} · No data {fmtMinutes(summary.unknownMin)}
          </p>
        </Card>
      )}

      {summary && summary.peaks.length > 0 && (
        <Card title="Peaks">
          <ul class="list">
            {summary.peaks.map((p) => (
              <li key={p.start} class="row between">
                <span>
                  {fmtTime(p.start)}–{fmtTime(p.end)}
                </span>
                <strong class={p.mean > 75 ? 'band-high' : 'band-medium'}>avg {p.mean}</strong>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {summary?.night && <NightCard night={summary.night} />}

      {dayTags.length > 0 && (
        <Card title="Tags">
          <ul class="list">
            {dayTags.map((t) => (
              <li key={t.id} class="row between">
                <span>
                  {t.name} <span class="muted small">{fmtTime(t.at)}{t.durationMin ? ` · ${t.durationMin} min` : ''}</span>
                </span>
                <button class="btn danger" onClick={() => app.removeTag(t.id)} aria-label={`Delete tag ${t.name}`}>
                  Delete
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <button class="fab" aria-label="Add a tag" onClick={app.openTagSheet}>
        +
      </button>
    </main>
  );
}

const RANGES: RangeKey[] = ['24h', '12h', '6h', 'waking'];

function TimelineSection({
  bins,
  summary,
  dayStartMs,
  isToday,
  tags,
}: {
  bins: Bin[];
  summary: DaySummary | null;
  dayStartMs: number;
  isToday: boolean;
  tags: Tag[];
}) {
  const [range, setRange] = useState<RangeKey>('24h');
  // "Now" ticks every minute while the screen is open.
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  const [index, setIndex] = useState(() => defaultWindowIndex(range, dayStartMs, bins, now));
  useEffect(() => setIndex(defaultWindowIndex(range, dayStartMs, bins, Date.now())), [range, dayStartMs, bins]);

  const nowBin = Math.floor(now / 300_000);
  const model = useMemo(
    () => buildTimeline(bins, { calibrating: summary?.calibrating ?? false, now: nowBin * 300_000 + 300_000 }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bins, summary?.calibrating, nowBin],
  );
  const win = rangeWindow(range, index, dayStartMs, bins, now);
  const n = windowCount(range);

  return (
    <>
      {model.mode === 'stress' && summary && summary.score !== null && summary.band ? (
        <div class="tl-summary">
          <div>
            <div class="tl-avg">
              <span class={`band-${summary.band}`}>{summary.score}</span>
              <span class={`tl-avg-band band-${summary.band}`}>{BAND_LABEL[summary.band]}</span>
            </div>
            <div class="muted small">{isToday ? 'Average so far today' : 'Average for the day'}</div>
          </div>
          <div class="tl-mini" aria-label="Time in each band">
            <BandBar pcts={summary.bandPct} />
            <div class="tl-mini-labels small muted">
              {(['rest', 'low', 'medium', 'high'] as const).map((b) => (
                <span key={b} class={`band-${b}`}>{pct(summary.bandPct[b])}</span>
              ))}
            </div>
          </div>
        </div>
      ) : model.mode === 'hr' ? (
        <div class="tl-summary">
          <div class="muted small">
            <strong style={{ color: 'var(--text)' }}>Heart rate</strong> (stress starts after calibration)
          </div>
        </div>
      ) : null}

      <div class="tl-controls">
        <div class="seg" role="radiogroup" aria-label="Time range">
          {RANGES.map((r) => (
            <button key={r} role="radio" aria-checked={range === r} class={range === r ? 'on' : ''} onClick={() => setRange(r)}>
              {RANGE_LABEL[r]}
            </button>
          ))}
        </div>
        {n > 1 && (
          <div class="tl-step">
            <button class="icon-btn" aria-label="Earlier" disabled={index <= 0} onClick={() => setIndex(index - 1)}>
              ‹
            </button>
            <span class="small">
              {fmtHour(win.start)}–{fmtHour(win.end)}
            </span>
            <button class="icon-btn" aria-label="Later" disabled={index >= n - 1} onClick={() => setIndex(index + 1)}>
              ›
            </button>
          </div>
        )}
      </div>

      <TimelineChart bins={bins} model={model} win={win} dayStartMs={dayStartMs} now={now} tags={tags} />
      <TimelineLegend mode={model.mode} />
      <p class="muted small" style={{ margin: '6px 0 0' }}>
        {model.mode === 'stress'
          ? 'Tap or drag to inspect. Dashed line: low confidence (no recent HRV reading). The line breaks during sleep, activity and when there’s no data (e.g. charging).'
          : 'Tap or drag to inspect. Vagus needs a few nights and days to learn your baseline before it scores stress.'}
      </p>
    </>
  );
}

const fmtHour = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`.replace(/^00:00$/, '00:00');
};
