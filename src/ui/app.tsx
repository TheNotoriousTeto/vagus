import { createContext } from 'preact';
import { useCallback, useContext, useEffect, useMemo, useState } from 'preact/hooks';
import { dayKey, deviceTz } from '../algo/time';
import type { Analysis, Bin } from '../algo/types';
import { CONTINUITY_KEY, detectGap, fillsGap, type ContinuityGap } from '../data/continuity';
import { deleteTag, getMeta, listTags, openVagusDB, putTag, sampleSpan, setMeta, type VagusDB } from '../data/db';
import { handleIncomingHash, importClipboardText, summaryText } from '../data/importer';
import { parseHash } from '../data/payload';
import { DEFAULT_TAG_NAMES, type ImportSummary, type Tag } from '../model/types';
import { Sheet, TabBar, Toast, type Tab } from './components';
import { fmtTime } from './format';
import { importFileInWorker, requestAnalysis } from './workerClient';
import { TodayScreen } from './screens/Today';
import { WeekScreen } from './screens/Week';
import { InsightsScreen } from './screens/Insights';
import { RawScreen } from './screens/Raw';
import { SettingsScreen } from './screens/Settings';
import { GuideScreen } from './screens/Guide';

export interface AppState {
  db: VagusDB | null;
  analysis: Analysis | null;
  binsByDay: Map<string, Bin[]>;
  analyzing: boolean;
  demo: boolean;
  tags: Tag[];
  tagNames: string[];
  lastSync: number | null;
  hasData: boolean;
  gap: ContinuityGap | null;
  fileMode: boolean;
  today: string;
  selectedDay: string;
  setSelectedDay: (d: string) => void;
  setTab: (t: Tab | 'guide') => void;
  toast: (text: string, error?: boolean) => void;
  refresh: () => Promise<void>;
  setDemo: (v: boolean) => Promise<void>;
  addTag: (name: string, at?: number, durationMin?: number) => Promise<void>;
  updateTag: (t: Tag) => Promise<void>;
  removeTag: (id: string) => Promise<void>;
  addTagName: (name: string) => Promise<void>;
  removeTagName: (name: string) => Promise<void>;
  importFile: (file: File, onProgress: (phase: string, fraction: number) => void) => Promise<ImportSummary | null>;
  /** Import pasted/clipboard text. Shows the toast itself; returns true on success. */
  importPasted: (text: string) => Promise<boolean>;
  /** Bumps each time the app opens or comes back to the foreground. */
  foregroundCount: number;
  openTagSheet: () => void;
}

const Ctx = createContext<AppState | null>(null);
export const useApp = () => useContext(Ctx)!;

const today = () => dayKey(deviceTz, Date.now());

export function App() {
  const [db, setDb] = useState<VagusDB | null>(null);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [analyzing, setAnalyzing] = useState(true);
  const [demo, setDemoState] = useState(false);
  const [tags, setTags] = useState<Tag[]>([]);
  const [customNames, setCustomNames] = useState<string[]>([]);
  const [lastSync, setLastSync] = useState<number | null>(null);
  const [hasData, setHasData] = useState(false);
  const [gap, setGap] = useState<ContinuityGap | null>(null);
  const [fileMode, setFileMode] = useState(false);
  const [tab, setTabState] = useState<Tab | 'guide'>('today');
  const [selectedDay, setSelectedDay] = useState(today());
  const [toastMsg, setToastMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const [tagSheet, setTagSheet] = useState(false);
  const [foregroundCount, setForegroundCount] = useState(0);

  // The Shortcut copies the sync to the clipboard and then opens the app, so
  // every return to the foreground re-offers "Paste new data".
  useEffect(() => {
    let last = 0;
    const bump = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - last < 500) return; // focus + visibilitychange fire together
      last = now;
      setForegroundCount((n) => n + 1);
    };
    document.addEventListener('visibilitychange', bump);
    window.addEventListener('focus', bump);
    window.addEventListener('pageshow', bump);
    return () => {
      document.removeEventListener('visibilitychange', bump);
      window.removeEventListener('focus', bump);
      window.removeEventListener('pageshow', bump);
    };
  }, []);

  const toast = useCallback((text: string, error?: boolean) => setToastMsg({ text, error }), []);
  const setTab = useCallback((t: Tab | 'guide') => {
    setTabState(t);
    window.scrollTo(0, 0);
  }, []);

  const loadMeta = useCallback(async (d: VagusDB) => {
    setTags(await listTags(d));
    setCustomNames((await getMeta<string[]>(d, 'customTags')) ?? []);
    const last = await getMeta<ImportSummary>(d, 'lastImport');
    setLastSync(last?.at ?? null);
    setGap((await getMeta<ContinuityGap>(d, CONTINUITY_KEY)) ?? null);
    setHasData((await d.count('samples')) > 0);
  }, []);

  const analyzeNow = useCallback(async (isDemo: boolean) => {
    setAnalyzing(true);
    try {
      setAnalysis(await requestAnalysis(isDemo));
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Analysis failed', true);
    } finally {
      setAnalyzing(false);
    }
  }, [toast]);

  /** Consume #d= / #file=1: import, strip the hash, check continuity. Returns true if data was added. */
  const processHash = useCallback(
    async (d: VagusDB): Promise<boolean> => {
      const hash = location.hash;
      const action = parseHash(hash);
      if (action.kind === 'none') return false;
      const spanBefore = await sampleSpan(d);
      const outcome = await handleIncomingHash(d, hash, () =>
        history.replaceState(null, '', location.pathname + location.search),
      );
      if (outcome.kind === 'imported') {
        toast(summaryText(outcome.summary));
        const g = detectGap(spanBefore, outcome.summary.firstStart, Date.now());
        if (g) await setMeta(d, CONTINUITY_KEY, g);
        return outcome.summary.added > 0 || g !== null;
      }
      if (outcome.kind === 'error') toast(outcome.message, true);
      else if (outcome.kind === 'file') setFileMode(true);
      return false;
    },
    [toast],
  );

  // ---- Startup: open DB, consume the hash, check continuity, analyze.
  useEffect(() => {
    (async () => {
      const d = await openVagusDB();
      setDb(d);
      const isDemo = (await getMeta<boolean>(d, 'demoMode')) ?? false;
      setDemoState(isDemo);
      await processHash(d);
      try {
        if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
      } catch {
        /* not supported */
      }
      await loadMeta(d);
      await analyzeNow(isDemo);
    })();
  }, [analyzeNow, loadMeta, processHash]);

  // Safari may reuse an open Vagus tab when the Shortcut opens a new #d= link:
  // that only changes the hash (no reload), so handle it here too.
  useEffect(() => {
    if (!db) return;
    const onHash = async () => {
      const action = parseHash(location.hash);
      if (action.kind === 'none') return;
      await processHash(db);
      setTabState('today');
      await loadMeta(db);
      await analyzeNow(demo);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [db, demo, processHash, loadMeta, analyzeNow]);

  // Keep "today" current if the page stays open past midnight.
  const [todayKey, setTodayKey] = useState(today());
  useEffect(() => {
    const t = setInterval(() => setTodayKey(today()), 60_000);
    return () => clearInterval(t);
  }, []);

  const refresh = useCallback(async () => {
    if (!db) return;
    await loadMeta(db);
    await analyzeNow(demo);
  }, [db, demo, loadMeta, analyzeNow]);

  const binsByDay = useMemo(() => {
    const m = new Map<string, Bin[]>();
    for (const b of analysis?.bins ?? []) {
      if (!m.has(b.day)) m.set(b.day, []);
      m.get(b.day)!.push(b);
    }
    return m;
  }, [analysis]);

  const tagNames = useMemo(() => [...DEFAULT_TAG_NAMES, ...customNames.filter((n) => !(DEFAULT_TAG_NAMES as readonly string[]).includes(n))], [customNames]);

  const state: AppState = {
    db,
    analysis,
    binsByDay,
    analyzing,
    demo,
    tags,
    tagNames,
    lastSync: demo ? Date.now() : lastSync,
    hasData,
    gap,
    fileMode,
    today: todayKey,
    selectedDay,
    setSelectedDay,
    setTab,
    toast,
    refresh,
    setDemo: async (v) => {
      if (!db) return;
      await setMeta(db, 'demoMode', v);
      setDemoState(v);
      await analyzeNow(v);
    },
    addTag: async (name, at = Date.now(), durationMin) => {
      if (!db) return;
      const tag: Tag = { id: crypto.randomUUID(), name, at };
      if (durationMin) tag.durationMin = durationMin;
      await putTag(db, tag);
      setTags(await listTags(db));
      toast(`Tagged “${name}” at ${fmtTime(at)}`);
    },
    updateTag: async (t) => {
      if (!db) return;
      await putTag(db, t);
      setTags(await listTags(db));
    },
    removeTag: async (id) => {
      if (!db) return;
      await deleteTag(db, id);
      setTags(await listTags(db));
    },
    addTagName: async (name) => {
      if (!db) return;
      const n = name.trim().toLowerCase();
      if (!n || tagNames.includes(n)) return;
      const next = [...customNames, n];
      await setMeta(db, 'customTags', next);
      setCustomNames(next);
    },
    removeTagName: async (name) => {
      if (!db) return;
      const next = customNames.filter((n) => n !== name);
      await setMeta(db, 'customTags', next);
      setCustomNames(next);
    },
    importFile: async (file, onProgress) => {
      if (!db) return null;
      try {
        const summary = await importFileInWorker(file, onProgress);
        const g = await getMeta<ContinuityGap>(db, CONTINUITY_KEY);
        if (g && fillsGap(g, summary.firstStart, summary.lastStart)) await db.delete('meta', CONTINUITY_KEY);
        setFileMode(false);
        if (summary.rejected?.length) toast(`Some data was skipped: ${summary.rejected.join(' ')}`, true);
        await loadMeta(db);
        await analyzeNow(demo);
        return summary;
      } catch (e) {
        toast(e instanceof Error ? e.message : 'Import failed', true);
        return null;
      }
    },
    importPasted: async (text) => {
      if (!db) return false;
      try {
        const spanBefore = await sampleSpan(db);
        const summary = await importClipboardText(db, text);
        toast(summaryText(summary));
        const g = detectGap(spanBefore, summary.firstStart, Date.now());
        if (g) await setMeta(db, CONTINUITY_KEY, g);
        await loadMeta(db);
        await analyzeNow(demo);
        return true;
      } catch (e) {
        toast(e instanceof Error ? e.message : 'Import failed', true);
        return false;
      }
    },
    foregroundCount,
    openTagSheet: () => setTagSheet(true),
  };

  return (
    <Ctx.Provider value={state}>
      {tab === 'today' && <TodayScreen />}
      {tab === 'week' && <WeekScreen />}
      {tab === 'insights' && <InsightsScreen />}
      {tab === 'raw' && <RawScreen />}
      {tab === 'settings' && <SettingsScreen />}
      {tab === 'guide' && <GuideScreen />}
      <TabBar tab={tab === 'guide' ? 'settings' : tab} onTab={setTab} />
      <TagSheet open={tagSheet} onClose={() => setTagSheet(false)} />
      {toastMsg && <Toast text={toastMsg.text} error={toastMsg.error} onDone={() => setToastMsg(null)} />}
    </Ctx.Provider>
  );
}

/** "+" sheet: one tap on a tag name records it now. */
function TagSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const app = useApp();
  const [custom, setCustom] = useState('');
  return (
    <Sheet open={open} onClose={onClose}>
      <h3 style={{ margin: '0 0 4px' }}>Add a tag</h3>
      <p class="muted small" style={{ margin: '0 0 14px' }}>
        Recorded now. Tags label the charts and power Insights; they don’t change the stress score.
      </p>
      <div class="chips">
        {app.tagNames.map((n) => (
          <button
            key={n}
            class="chip"
            onClick={async () => {
              await app.addTag(n);
              onClose();
            }}
          >
            {n}
          </button>
        ))}
      </div>
      <form
        class="row"
        style={{ marginTop: 16 }}
        onSubmit={async (e) => {
          e.preventDefault();
          const n = custom.trim().toLowerCase();
          if (!n) return;
          await app.addTagName(n);
          await app.addTag(n);
          setCustom('');
          onClose();
        }}
      >
        <input type="text" placeholder="Custom tag" value={custom} onInput={(e) => setCustom((e.target as HTMLInputElement).value)} />
        <button class="btn primary" type="submit" disabled={!custom.trim()}>
          Add
        </button>
      </form>
    </Sheet>
  );
}
