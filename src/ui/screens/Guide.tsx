import { useMemo } from 'preact/hooks';
import guide from '../../../SHORTCUT_SETUP.md?raw';
import { useApp } from '../app';
import { renderMarkdown } from '../markdown';

/** The Shortcut setup guide, bundled so it works offline. */
export function GuideScreen() {
  const app = useApp();
  const base = `${location.origin}${import.meta.env.BASE_URL}`;
  const html = useMemo(() => renderMarkdown(guide
          .replace(/https:\/\/YOU\.github\.io\/vagus\//g, base)
          .replace(/ Replace `YOU` below with your GitHub username\./, ' The links below already point to this site.')), [base]);
  return (
    <main class="screen">
      <button class="icon-btn" style={{ fontSize: 17, paddingLeft: 0 }} onClick={() => app.setTab('settings')}>
        ‹ Settings
      </button>
      <article class="card md" dangerouslySetInnerHTML={{ __html: html }} />
    </main>
  );
}
