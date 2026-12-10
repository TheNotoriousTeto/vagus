import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { CALIBRATION_MIN_DAYS, CALIBRATION_MIN_NIGHTS, LOW_CONFIDENCE } from '../../algo/config';
import { addDays, dayStart, deviceTz } from '../../algo/time';
import type { Bin, NightContext } from '../../algo/types';
import { gapMessage } from '../../data/continuity';
import { useApp } from '../app';
import { DayTimeline } from '../charts';
import { BandBar, BandRows, Card, Legend } from '../components';
import {
  BAND_LABEL,
  EXPLAINER,
  fmtAgo,
  fmtDateTime,
  fmtDay,
  fmtMinutes,
  fmtTime,
  labelText,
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

function BinInfo({ bin }: { bin: Bin | null }) {
  if (!bin) return <div class="inspect">Tap or drag on the chart to inspect.</div>;
  const time = fmtTime(bin.t);
  if (bin.score !== null && bin.band) {
    return (
      <div class="inspect">
        <strong>{time}</strong>
        <strong class={`band-${bin.band}`}>
          {bin.score} {BAND_LABEL[bin.band]}
        </strong>
        <span>confidence {pct(bin.conf)}</span>
        {bin.hr !== null && <span>· {Math.round(bin.hrSmooth ?? bin.hr)} bpm</span>}
      </div>
    );
  }
  const reason = bin.noScore === 'calibrating' ? 'Calibrating' : labelText(bin.label, bin.recovery);
  return (
    <div class="inspect">
      <strong>{time}</strong>
      <span>{reason}</span>
      {bin.hr !== null && <span>· {Math.round(bin.hr)} bpm</span>}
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
  const [sel, setSel] = useState<number | null>(null);
  useEffect(() => setSel(null), [day]);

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

  const fileInput = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<number | null>(null);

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
      {app.fileMode && (
        <Card>
          <h3>This sync was too big for a link</h3>
          <p class="muted small">The Shortcut saved it (sync.txt or backfill.txt) in iCloud Drive › Shortcuts › vagus.</p>
          <input
            ref={fileInput}
            type="file"
            accept=".ndjson,.json,.txt,application/x-ndjson,text/plain"
            style={{ display: 'none' }}
            onChange={async (e) => {
              const f = (e.target as HTMLInputElement).files?.[0];
              if (!f) return;
              setProgress(0);
              const s = await app.importFile(f, (_p, fr) => setProgress(fr));
              setProgress(null);
              if (s) app.toast(`Imported ${s.added.toLocaleString()} new records, ${s.duplicates.toLocaleString()} duplicates skipped.`);
            }}
          />
          <button class="btn primary block" style={{ minHeight: 56, fontSize: 19 }} onClick={() => fileInput.current?.click()}>
            Import sync file
          </button>
          {progress !== null && (
            <div class="progress">
              <div style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
          )}
        </Card>
      )}
      {!app.hasData && !app.demo && !app.analyzing && (
        <Card>
          <h3>Welcome to Vagus</h3>
          <p class="muted">
            No data yet. Build the two Shortcuts, run <strong>Vagus Backfill</strong>, then import backfill.txt in Settings.
            After that, open Vagus with the “Vagus” Shortcut icon to sync.
          </p>
          <div class="row wrap">
            <button class="btn primary" onClick={() => app.setTab('guide')}>
              Shortcut setup guide
            </button>
            <button class="btn" onClick={() => app.setDemo(true)}>
              Try demo data
            </button>
          </div>
        </Card>
      )}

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
          <BinInfo bin={sel !== null ? bins[sel] ?? null : null} />
          <DayTimeline bins={bins} dayStartMs={dayStartMs} tags={dayTags} selected={sel} onPick={setSel} />
          <Legend />
          <p class="muted small" style={{ margin: '6px 0 0' }}>
            Faded bars = low confidence (no recent HRV reading). Gaps = no data (e.g. charging). ▼ = tag.
          </p>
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
