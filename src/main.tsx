import { render } from 'preact';
import { App } from './ui/app';
import './ui/styles.css';

render(<App />, document.getElementById('app')!);

// Offline viewing (production only; the dev server must always serve fresh code).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL }).catch(() => {
      /* offline mode is a nice-to-have */
    });
  });
}
