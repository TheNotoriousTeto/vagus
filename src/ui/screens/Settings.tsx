import { useEffect, useRef, useState } from 'preact/hooks';
import { deleteAllData, exportBackup, restoreBackup, sampleSpan } from '../../data/db';
import type { ImportSummary, Tag } from '../../model/types';
import { useApp } from '../app';
import { Card, Switch } from '../components';
import { EXPLAINER, fmtDateTime } from '../format';

const PHASE: Record<string, string> = { reading: 'Reading file…', parsing: 'Checking records…', writing: 'Saving…' };

function toLocalInput(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function ImportCard() {
  const app = useApp();
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<{ phase: string; fraction: number } | null>(null);
  const [result, setResult] = useState<ImportSummary | null>(null);
  return (
    <Card title="Import">
      <p class="muted small" style={{ marginTop: 0 }}>
        For backfill.txt (first run) and sync.txt (when a sync is too big for a link). Older .ndjson files work too. Pick it from iCloud Drive › Shortcuts › vagus.
      </p>
      <input
        ref={input}
        type="file"
        accept=".ndjson,.json,.txt,application/x-ndjson,text/plain"
        style={{ display: 'none' }}
        onChange={async (e) => {
          const el = e.target as HTMLInputElement;
          const f = el.files?.[0];
          el.value = '';
          if (!f) return;
          setResult(null);
          setProgress({ phase: 'reading', fraction: 0 });
          const s = await app.importFile(f, (phase, fraction) => setProgress({ phase, fraction }));
          setProgress(null);
          setResult(s);
        }}
      />
      <button class="btn primary block" disabled={progress !== null} onClick={() => input.current?.click()}>
        Import file…
      </button>
      {progress && (
        <>
          <div class="progress" role="progressbar" aria-valuenow={Math.round(progress.fraction * 100)} aria-valuemin={0} aria-valuemax={100}>
            <div style={{ width: `${Math.max(3, Math.round(progress.fraction * 100))}%` }} />
          </div>
          <div class="muted small">{PHASE[progress.phase] ?? progress.phase}</div>
        </>
      )}
      {result && (
        <p style={{ marginBottom: 0 }}>
          Imported {result.added.toLocaleString()} new record{result.added === 1 ? '' : 's'}, {result.duplicates.toLocaleString()} duplicate{result.duplicates === 1 ? '' : 's'} skipped
          {result.invalid ? `, ${result.invalid.toLocaleString()} unreadable lines ignored` : ''}.
        </p>
      )}
      {result?.rejected?.map((r) => (
        <p key={r} class="error-text small" style={{ marginBottom: 0 }}>
          Skipped {r}. Check that block in the Shortcut (setup guide, step 2) and import again.
        </p>
      ))}
    </Card>
  );
}

function StorageCard() {
  const app = useApp();
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [info, setInfo] = useState<{ count: number; span: { first: number; last: number } | null } | null>(null);
  useEffect(() => {
    navigator.storage?.persisted?.().then(setPersisted, () => setPersisted(null));
    if (app.db) Promise.all([app.db.count('samples'), sampleSpan(app.db)]).then(([count, span]) => setInfo({ count, span }));
  }, [app.db, app.hasData]);
  return (
    <Card title="Storage">
      <ul class="list">
        <li class="row between">
          <span>Records</span>
          <span class="muted">{info ? info.count.toLocaleString() : '…'}</span>
        </li>
        {info?.span && (
          <li class="row between">
            <span>Range</span>
            <span class="muted small">
              {fmtDateTime(info.span.first)} – {fmtDateTime(info.span.last)}
            </span>
          </li>
        )}
        <li class="row between">
          <span>Persistent storage</span>
          <span class={persisted ? '' : 'muted'}>{persisted === null ? 'Unknown' : persisted ? 'Granted' : 'Not granted'}</span>
        </li>
      </ul>
      {persisted === false && (
        <>
          <p class="muted small">
            Safari may delete this site’s data if you don’t open it for a while. Nothing is lost for good (Apple Health keeps your history),
            but you’d need to run Vagus Backfill again. Opening Vagus regularly and keeping a backup helps.
          </p>
          <button
            class="btn"
            onClick={async () => {
              const ok = await navigator.storage?.persist?.();
              setPersisted(!!ok);
              app.toast(ok ? 'Persistent storage granted' : 'Safari declined. It decides based on how often you use the site.');
            }}
          >
            Ask again
          </button>
        </>
      )}
    </Card>
  );
}

function TagManager() {
  const app = useApp();
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const recent = [...app.tags].sort((a, b) => b.at - a.at).slice(0, 30);
  const custom = app.tagNames.slice(6);
  return (
    <Card title="Tags">
      <div class="chips">
        {app.tagNames.map((n, i) => (
          <span key={n} class="pill" style={{ fontSize: 15, padding: '8px 12px' }}>
            {n}
            {i >= 6 && (
              <button class="icon-btn" style={{ minWidth: 28, minHeight: 28, fontSize: 16 }} aria-label={`Remove tag name ${n}`} onClick={() => app.removeTagName(n)}>
                ×
              </button>
            )}
          </span>
        ))}
      </div>
      <form
        class="row"
        style={{ marginTop: 12 }}
        onSubmit={async (e) => {
          e.preventDefault();
          await app.addTagName(name);
          setName('');
        }}
      >
        <input type="text" placeholder="New tag name" value={name} onInput={(e) => setName((e.target as HTMLInputElement).value)} />
        <button class="btn" type="submit" disabled={!name.trim()}>
          Add
        </button>
      </form>
      {custom.length === 0 && <p class="muted small">Custom names appear in the + sheet.</p>}
      {recent.length > 0 && (
        <>
          <h2 style={{ marginTop: 18 }}>Recent tags</h2>
          <ul class="list">
            {recent.map((t) => (
              <li key={t.id}>
                {editing === t.id ? (
                  <TagEditor tag={t} onDone={() => setEditing(null)} />
                ) : (
                  <button class="li-btn" onClick={() => setEditing(t.id)}>
                    <span class="grow">
                      {t.name}{' '}
                      <span class="muted small">
                        {fmtDateTime(t.at)}
                        {t.durationMin ? ` · ${t.durationMin} min` : ''}
                      </span>
                    </span>
                    <span class="muted small">Edit</span>
                  </button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

function TagEditor({ tag, onDone }: { tag: Tag; onDone: () => void }) {
  const app = useApp();
  const [at, setAt] = useState(toLocalInput(tag.at));
  const [dur, setDur] = useState(tag.durationMin ? String(tag.durationMin) : '');
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <strong>{tag.name}</strong>
      <input type="datetime-local" value={at} aria-label="Tag time" onInput={(e) => setAt((e.target as HTMLInputElement).value)} />
      <input type="number" min="0" inputMode="numeric" placeholder="Duration (min, optional)" value={dur} onInput={(e) => setDur((e.target as HTMLInputElement).value)} />
      <div class="row">
        <button
          class="btn primary"
          onClick={async () => {
            const ms = new Date(at).getTime();
            const d = Number(dur);
            const next: Tag = { id: tag.id, name: tag.name, at: Number.isFinite(ms) ? ms : tag.at };
            if (d > 0) next.durationMin = Math.round(d);
            await app.updateTag(next);
            onDone();
          }}
        >
          Save
        </button>
        <button class="btn danger" onClick={async () => { await app.removeTag(tag.id); onDone(); }}>
          Delete
        </button>
        <button class="btn" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function BackupCard() {
  const app = useApp();
  const restoreInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Card title="Backup">
      <p class="muted small" style={{ marginTop: 0 }}>
        A JSON copy of everything Vagus stores (Health records and tags). Keep it somewhere private, such as iCloud Drive. It contains your health data.
      </p>
      <div class="row wrap">
        <button
          class="btn"
          disabled={busy || !app.db}
          onClick={async () => {
            setBusy(true);
            try {
              const data = await exportBackup(app.db!);
              const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = `vagus-backup-${new Date().toISOString().slice(0, 10)}.json`;
              document.body.appendChild(a);
              a.click();
              a.remove();
              setTimeout(() => URL.revokeObjectURL(url), 10_000);
            } finally {
              setBusy(false);
            }
          }}
        >
          Export backup
        </button>
        <button class="btn" disabled={busy || !app.db} onClick={() => restoreInput.current?.click()}>
          Restore…
        </button>
      </div>
      <input
        ref={restoreInput}
        type="file"
        accept=".json,application/json"
        style={{ display: 'none' }}
        onChange={async (e) => {
          const el = e.target as HTMLInputElement;
          const f = el.files?.[0];
          el.value = '';
          if (!f || !app.db) return;
          setBusy(true);
          try {
            const r = await restoreBackup(app.db, JSON.parse(await f.text()));
            app.toast(`Restored ${r.samples.toLocaleString()} new records and ${r.tags} tags.`);
            await app.refresh();
          } catch (err) {
            app.toast(err instanceof SyntaxError ? 'That file isn’t valid JSON.' : err instanceof Error ? err.message : 'Restore failed', true);
          } finally {
            setBusy(false);
          }
        }}
      />
    </Card>
  );
}

export function SettingsScreen() {
  const app = useApp();
  return (
    <main class="screen">
      <h1 class="large-title">Settings</h1>
      <ImportCard />
      <StorageCard />
      <Card>
        <div class="row between">
          <span>
            Demo data
            <span class="muted small" style={{ display: 'block' }}>
              Synthetic 60 days. Your data is untouched.
            </span>
          </span>
          <Switch label="Demo data" checked={app.demo} onChange={(v) => app.setDemo(v)} />
        </div>
      </Card>
      <TagManager />
      <Card title="Help">
        <ul class="list">
          <li>
            <button class="li-btn" onClick={() => app.setTab('guide')}>
              <span class="grow">Shortcut setup guide</span>
              <span class="chev">›</span>
            </button>
          </li>
        </ul>
        <p class="muted small" style={{ marginBottom: 0 }}>
          {EXPLAINER} Not a medical device. All processing happens on this phone; nothing is sent anywhere.
        </p>
      </Card>
      <BackupCard />
      <Card title="Danger zone">
        <button
          class="btn danger block"
          disabled={!app.db}
          onClick={async () => {
            if (!confirm('Delete all Vagus data on this device? Records, tags and settings are removed. This can’t be undone (Apple Health is not affected).')) return;
            await deleteAllData(app.db!);
            app.toast('All data deleted.');
            await app.refresh();
          }}
        >
          Delete all data
        </button>
      </Card>
    </main>
  );
}
