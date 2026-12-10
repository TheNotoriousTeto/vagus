import { useEffect, useRef, useState } from 'preact/hooks';
import { useApp } from './app';
import { Card, Sheet } from './components';
import { dismissInstallHint, shouldShowInstallHint, SYNC_SHORTCUT_URL } from './pwa';

/**
 * Today's sync controls. "Paste new data" is prominent each time the app opens
 * or returns to the foreground (the Shortcut has just copied a sync), and
 * shrinks after a successful paste. "Sync" runs the Vagus Shortcut.
 */
export function SyncBar() {
  const app = useApp();
  const [prominent, setProminent] = useState(true);
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState(false);
  useEffect(() => setProminent(true), [app.foregroundCount]);

  const paste = async () => {
    let text: string | null = null;
    try {
      if (!navigator.clipboard?.readText) throw new Error('no clipboard API');
      text = await navigator.clipboard.readText(); // iOS shows its "Allow Paste" prompt here
    } catch {
      setSheet(true); // denied or unsupported: let the user paste by hand
      return;
    }
    setBusy(true);
    const ok = await app.importPasted(text);
    setBusy(false);
    if (ok) setProminent(false);
  };

  const runShortcut = () => {
    location.href = SYNC_SHORTCUT_URL;
  };

  return (
    <>
      {prominent ? (
        <div class="syncbar prominent">
          <button class="btn primary paste-btn" onClick={paste} disabled={busy}>
            <ClipboardIcon />
            {busy ? 'Importing…' : 'Paste new data'}
          </button>
          <button class="btn sync-btn" onClick={runShortcut} aria-label="Run the Vagus Shortcut to sync">
            <SyncIcon />
            Sync
          </button>
        </div>
      ) : (
        <div class="syncbar">
          <button class="btn small-btn" onClick={paste} disabled={busy}>
            <ClipboardIcon />
            Paste
          </button>
          <button class="btn small-btn" onClick={runShortcut} aria-label="Run the Vagus Shortcut to sync">
            <SyncIcon />
            Sync
          </button>
        </div>
      )}
      <PasteSheet
        open={sheet}
        onClose={() => setSheet(false)}
        onImported={() => {
          setSheet(false);
          setProminent(false);
        }}
      />
    </>
  );
}

/** Fallback when reading the clipboard is denied or unsupported. */
function PasteSheet({ open, onClose, onImported }: { open: boolean; onClose: () => void; onImported: () => void }) {
  const app = useApp();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (open) setTimeout(() => ref.current?.focus(), 50);
    else setText('');
  }, [open]);
  return (
    <Sheet open={open} onClose={onClose}>
      <h3 style={{ margin: '0 0 4px' }}>Paste sync data</h3>
      <p class="muted small" style={{ margin: '0 0 12px' }}>
        Vagus couldn’t read the clipboard. Tap the box, choose <strong>Paste</strong>, then Import.
      </p>
      <textarea
        ref={ref}
        class="paste-area"
        rows={5}
        placeholder="Paste here"
        value={text}
        onInput={(e) => setText((e.target as HTMLTextAreaElement).value)}
        autocomplete="off"
        autocorrect="off"
        spellcheck={false}
      />
      <button
        class="btn primary block"
        style={{ marginTop: 12 }}
        disabled={!text.trim() || busy}
        onClick={async () => {
          setBusy(true);
          const ok = await app.importPasted(text);
          setBusy(false);
          if (ok) onImported();
        }}
      >
        {busy ? 'Importing…' : 'Import'}
      </button>
    </Sheet>
  );
}

/** One-time hint in a Safari tab: install to the Home Screen. */
export function InstallHint() {
  const [show, setShow] = useState(() => shouldShowInstallHint());
  if (!show) return null;
  return (
    <div class="banner install-hint" role="note">
      <div>
        <strong>Add Vagus to your Home Screen</strong>
        Share <ShareIcon /> → Add to Home Screen.
      </div>
      <button
        class="icon-btn"
        aria-label="Dismiss"
        onClick={() => {
          dismissInstallHint();
          setShow(false);
        }}
      >
        ×
      </button>
    </div>
  );
}

/** File picker button for backfill.txt / sync.txt, with a progress bar. */
export function ImportFileButton({ label = 'Import', big = false }: { label?: string; big?: boolean }) {
  const app = useApp();
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<number | null>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        accept=".txt,.ndjson,.json,application/x-ndjson,text/plain"
        style={{ display: 'none' }}
        onChange={async (e) => {
          const el = e.target as HTMLInputElement;
          const f = el.files?.[0];
          el.value = '';
          if (!f) return;
          setProgress(0);
          const s = await app.importFile(f, (_p, fr) => setProgress(fr));
          setProgress(null);
          if (s) app.toast(`Imported ${s.added.toLocaleString()} new records, ${s.duplicates.toLocaleString()} duplicates skipped.`);
        }}
      />
      <button
        class={`btn primary ${big ? 'block' : ''}`}
        style={big ? { minHeight: 56, fontSize: 19 } : undefined}
        onClick={() => input.current?.click()}
        disabled={progress !== null}
      >
        {label}
      </button>
      {progress !== null && (
        <div class="progress">
          <div style={{ width: `${Math.round(progress * 100)}%` }} />
        </div>
      )}
    </>
  );
}

export function NoDataCard({ standalone }: { standalone: boolean }) {
  const app = useApp();
  return (
    <Card>
      <h3>Welcome to Vagus</h3>
      {standalone ? (
        <p class="muted">
          Run the <strong>Vagus Backfill</strong> Shortcut, then tap <strong>Import</strong> and pick <strong>backfill.txt</strong>.
        </p>
      ) : (
        <p class="muted">
          No data yet. Add Vagus to your Home Screen first (its storage is separate from Safari’s). Then run the{' '}
          <strong>Vagus Backfill</strong> Shortcut, tap <strong>Import</strong> and pick <strong>backfill.txt</strong>.
        </p>
      )}
      <div class="row wrap">
        <ImportFileButton />
        <button class="btn" onClick={() => app.setTab('guide')}>
          Shortcut setup guide
        </button>
        <button class="btn" onClick={() => app.setDemo(true)}>
          Try demo data
        </button>
      </div>
    </Card>
  );
}

function ClipboardIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <path
        fill="currentColor"
        d="M9 2h6a1 1 0 0 1 1 1v1h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2V3a1 1 0 0 1 1-1Zm1 2v2h4V4h-4ZM6 6v14h12V6h-2v1a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V6H6Z"
      />
    </svg>
  );
}

function SyncIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
      <path
        fill="currentColor"
        d="M12 4a8 8 0 0 1 7.4 5H17v2h6V5h-2v2.6A10 10 0 0 0 2 12h2a8 8 0 0 1 8-8Zm8 8a8 8 0 0 1-15.4 3H7v-2H1v6h2v-2.6A10 10 0 0 0 22 12h-2Z"
      />
    </svg>
  );
}

function ShareIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-label="Share" style={{ verticalAlign: '-3px' }}>
      <path fill="currentColor" d="M12 2 7.5 6.5l1.4 1.4L11 5.8V15h2V5.8l2.1 2.1 1.4-1.4L12 2ZM5 10v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V10h-3v2h1v8H7v-8h1v-2H5Z" />
    </svg>
  );
}
