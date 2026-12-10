import { useState } from 'preact/hooks';
import { addDays, weekStart } from '../../algo/time';
import { BANDS, type Band } from '../../algo/types';
import { bandOf } from '../../algo/stress';
import { useApp } from '../app';
import { BandBar, BandLegend, BandRows, Card } from '../components';
import { BAND_LABEL, EXPLAINER, fmtMonthDay, fmtWeekday, pct } from '../format';

export function WeekScreen() {
  const app = useApp();
  const [start, setStart] = useState(weekStart(app.selectedDay));
  const thisWeek = weekStart(app.today);
  const week = app.analysis?.weeks.find((w) => w.start === start) ?? null;
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i)).map((d) => {
    const s = app.analysis?.days.find((x) => x.day === d);
    return { day: d, score: s?.score ?? null, band: s?.band ?? null, bandPct: s?.bandPct ?? null, bandMin: s?.bandMin ?? null, calibrating: s?.calibrating ?? false };
  });
  const totalMin: Record<Band, number> = { rest: 0, low: 0, medium: 0, high: 0 };
  for (const d of days) if (d.bandMin) for (const b of BANDS) totalMin[b] += d.bandMin[b];

  const deltaText = (() => {
    const p = week?.prev;
    if (!p || p.deltaAvg === null) return null;
    if (p.deltaAvg === 0) return 'Same as last week';
    return `${Math.abs(p.deltaAvg)} ${p.deltaAvg > 0 ? 'higher' : 'lower'} than last week (${p.avg})`;
  })();

  return (
    <main class="screen">
      <h1 class="large-title">Week</h1>
      <div class="datebar">
        <button class="icon-btn" aria-label="Previous week" onClick={() => setStart(addDays(start, -7))}>
          ‹
        </button>
        <span style={{ fontWeight: 600 }}>
          {fmtMonthDay(start)} – {fmtMonthDay(addDays(start, 6))}
        </span>
        <button class="icon-btn" aria-label="Next week" disabled={start >= thisWeek} onClick={() => setStart(addDays(start, 7))}>
          ›
        </button>
      </div>

      <Card>
        {week?.avg != null ? (
          <>
            <div class="hero">
              <span class={`hero-num band-${bandOf(week.avg)}`}>{week.avg}</span>
              <span class={`hero-band band-${bandOf(week.avg)}`}>{BAND_LABEL[bandOf(week.avg)]} · weekly average</span>
            </div>
            {deltaText && <p class="muted" style={{ margin: '8px 0 0' }}>{deltaText}</p>}
            {week.prev?.deltaHighPct != null && (
              <p class="muted small" style={{ margin: '4px 0 0' }}>
                Time in High: {pct(week.bandPct.high)} ({week.prev.deltaHighPct >= 0 ? '+' : '−'}
                {Math.round(Math.abs(week.prev.deltaHighPct) * 100)} pts vs last week)
              </p>
            )}
          </>
        ) : (
          <div class="empty">No stress readings this week.</div>
        )}
      </Card>
      <p class="explainer">{EXPLAINER}</p>

      <Card title="Daily average">
        <div class="wk-chart">
          <div class="wk-plot">
            <div class="wk-zones" aria-hidden="true">
              {(['high', 'medium', 'low', 'rest'] as const).map((b) => (
                <div key={b} style={{ background: `color-mix(in srgb, var(--${b}) 9%, transparent)` }} />
              ))}
            </div>
            <div class="weekbars">
              {days.map((d) => (
                <button
                  key={d.day}
                  class={`weekbar ${d.day === app.selectedDay ? 'selected' : ''}`}
                  aria-label={`${d.day}: ${d.score === null ? 'no data' : `${d.score}, ${BAND_LABEL[d.band ?? bandOf(d.score)]}`}`}
                  onClick={() => {
                    app.setSelectedDay(d.day);
                    app.setTab('today');
                  }}
                  disabled={d.day > app.today}
                >
                  <span class="bar" style={{ height: `${d.score ?? 0}%`, background: d.band ? `var(--${d.band})` : 'transparent' }}>
                    <span class="val">{d.score ?? (d.calibrating ? '…' : '–')}</span>
                  </span>
                </button>
              ))}
            </div>
          </div>
          <div class="wk-labels" aria-hidden="true">
            {(['high', 'medium', 'low', 'rest'] as const).map((b) => (
              <span key={b} class={`band-${b}`}>
                {BAND_LABEL[b]}
              </span>
            ))}
          </div>
        </div>
        <div class="wk-days">
          {days.map((d) => (
            <span key={d.day} class={d.day === app.selectedDay ? 'selected' : ''}>
              {fmtWeekday(d.day)}
            </span>
          ))}
        </div>
        <BandLegend />
        <p class="muted small" style={{ margin: '10px 0 0' }}>
          Tap a day to open it.
        </p>
      </Card>

      <Card title="Time in each band, per day">
        <div class="stackcol">
          {days.map((d) => (
            <div key={d.day} style={{ textAlign: 'center' }}>
              <div class="stack" aria-label={d.bandPct ? BANDS.map((b) => `${BAND_LABEL[b]} ${pct(d.bandPct![b])}`).join(', ') : 'no data'}>
                {d.bandPct &&
                  BANDS.map((b) => <div key={b} style={{ height: `${d.bandPct![b] * 100}%`, background: `var(--${b})` }} />)}
              </div>
              <div class="small muted" style={{ marginTop: 6 }}>
                {fmtWeekday(d.day)}
              </div>
            </div>
          ))}
        </div>
      </Card>

      {week && week.scoredMin > 0 && (
        <Card title="Whole week">
          <BandBar pcts={week.bandPct} />
          <BandRows minutes={totalMin} pcts={week.bandPct} />
        </Card>
      )}
    </main>
  );
}
