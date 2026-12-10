/** Home Screen (standalone) web app helpers. */

/** True when running as the installed Home Screen app rather than a Safari tab. */
export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  return nav.standalone === true || window.matchMedia?.('(display-mode: standalone)').matches === true;
}

/** iPhone/iPad Safari (iPadOS reports itself as a Mac with touch). */
export function isIosLike(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
}

const HINT_KEY = 'vagus.installHintDismissed';

export function installHintDismissed(): boolean {
  try {
    return localStorage.getItem(HINT_KEY) === '1';
  } catch {
    return false;
  }
}

export function dismissInstallHint(): void {
  try {
    localStorage.setItem(HINT_KEY, '1');
  } catch {
    /* private mode */
  }
}

/** Should the "Add to Home Screen" hint show? Only in a browser tab on iOS, once. */
export function shouldShowInstallHint(): boolean {
  return !isStandalone() && isIosLike() && !installHintDismissed();
}

/** URL that runs the "Vagus" Shortcut. */
export const SYNC_SHORTCUT_URL = `shortcuts://run-shortcut?name=${encodeURIComponent('Vagus')}`;
