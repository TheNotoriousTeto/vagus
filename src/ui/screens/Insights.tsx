import { useMemo, useState } from 'preact/hooks';
import { computeInsights, INSIGHT_RULES, type Insight } from '../../algo/insights';
import { deviceTz } from '../../algo/time';
import { bandOf } from '../../algo/stress';
import { useApp } from '../app';
import { Card, Sheet } from '../components';
import { fmtShortDay } from '../format';

function Detail({ insight, onClose }: { insight: Insight; onClose: () => void }) {
  const app = useApp();
  const groups = insight.labelB ? (['A', 'B'] as const) : (['A'] as const);
  return (
    <Sheet open onClose={onClose}>
      <h3 style={{ margin: '0 0 6px' }}>{insight.title}</h3>
      <p class="muted small" style={{ margin: '0 0 12px' }}>
        {insight.stats}
      </p>
      {groups.map((g) => {
        const rows = insight.rows.filter((r) => r.group === g);
        const avg = Math.round(rows.reduce((s, r) => s + r.score, 0) / rows.length);
        return (
          <div key={g} style={{ marginBottom: 14 }}>
            <h2 style={{ fontSize: 13, color: 'var(--text-2)', textTransform: 'uppercase', margin: '8px 0' }}>
              {g === 'A' ? insight.labelA : insight.labelB} · avg {avg}
            </h2>
            <ul class="list">
              {rows.map((r) => (
                <li key={r.day}>
                  <button
                    class="li-btn"
                    onClick={() => {
                      app.setSelectedDay(r.day);
                      app.setTab('today');
                      onClose();
                    }}
                  >
                    <span class="grow">
                      {fmtShortDay(r.day)} {r.note && <span class="muted small">· {r.note}</span>}
                    </span>
                    <strong class={`band-${bandOf(r.score)}`}>{r.score}</strong>
                    <span class="chev">›</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </Sheet>
  );
}

export function InsightsScreen() {
  const app = useApp();
  const [open, setOpen] = useState<Insight | null>(null);
  const result = useMemo(
    () => (app.analysis ? computeInsights(app.analysis.days, app.analysis.bins, app.tags, deviceTz) : null),
    [app.analysis, app.tags],
  );

  return (
    <main class="screen">
      <h1 class="large-title">Insights</h1>
      <p class="subtitle">From your own data. Shown only when both groups have enough days and the difference is meaningful.</p>
      {!result ? (
        <div class="card empty">Analysing…</div>
      ) : (
        <>
          {result.insights.length === 0 ? (
            <Card>
              <p class="muted" style={{ margin: 0 }}>
                No clear patterns yet ({result.usableDays} usable days). That’s a valid result too: nothing stood out above the noise.
              </p>
            </Card>
          ) : (
            <Card>
              <ul class="list">
                {result.insights.map((i) => (
                  <li key={i.id}>
                    <button class="li-btn" onClick={() => setOpen(i)}>
                      <span class="grow">
                        <span style={{ display: 'block', fontWeight: 500 }}>{i.title}</span>
                        <span class="muted small">{i.stats}</span>
                      </span>
                      <span class="chev">›</span>
                    </button>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {result.noEffect.length > 0 && (
            <Card title="Checked, no clear difference">
              <ul class="list">
                {result.noEffect.map((p) => (
                  <li key={p.id} class="row between">
                    <span>{p.label}</span>
                    <span class="muted small" style={{ textAlign: 'right' }}>
                      {p.stats}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {result.pending.length > 0 && (
            <Card title="Waiting for more data">
              <ul class="list">
                {result.pending.map((p) => (
                  <li key={p.id} class="row between">
                    <span>{p.label}</span>
                    <span class="muted small" style={{ textAlign: 'right' }}>
                      {p.need}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <p class="explainer">
            How this works: {result.checked} fixed comparisons are checked (no searching for thresholds). A finding needs a difference of
            at least {INSIGHT_RULES.MIN_DIFF} points and an effect size d ≥ {INSIGHT_RULES.MIN_D}. Days still calibrating or with under 2 h
            of rest readings are left out. These are correlations in your data, not causes.
          </p>
        </>
      )}
      {open && <Detail insight={open} onClose={() => setOpen(null)} />}
    </main>
  );
}
