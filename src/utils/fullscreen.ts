interface FullscreenElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
  msRequestFullscreen?: () => Promise<void> | void;
}

interface FullscreenDocument extends Document {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
  msFullscreenElement?: Element | null;
}

export function isLandscapeViewport(): boolean {
  if (typeof window === 'undefined') return true;
  return window.innerWidth >= window.innerHeight;
}

export function isFullscreenActive(): boolean {
  const doc = document as FullscreenDocument;
  const standalone =
    window.matchMedia?.('(display-mode: fullscreen)').matches ||
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true;

  return Boolean(
    doc.fullscreenElement ||
      doc.webkitFullscreenElement ||
      doc.msFullscreenElement ||
      standalone
  );
}

export function supportsFullscreenApi(): boolean {
  const el = document.documentElement as FullscreenElement;
  return Boolean(
    el.requestFullscreen || el.webkitRequestFullscreen || el.msRequestFullscreen
  );
}

/**
 * Requests browser fullscreen and attempts to lock orientation to landscape.
 * Returns true if fullscreen was entered or the browser is already fullscreen/standalone.
 */
export async function enterLandscapeFullscreen(): Promise<boolean> {
  if (isFullscreenActive()) {
    tryLockLandscape();
    return true;
  }

  const el = document.documentElement as FullscreenElement;
  try {
    const req = el.requestFullscreen
      ? el.requestFullscreen({ navigationUI: 'hide' } as FullscreenOptions)
      : el.webkitRequestFullscreen
        ? Promise.resolve(el.webkitRequestFullscreen())
        : el.msRequestFullscreen
          ? Promise.resolve(el.msRequestFullscreen())
          : Promise.resolve();

    // Never hang if a browser/webview leaves requestFullscreen() unresolved
    await Promise.race([
      req,
      new Promise<void>((resolve) => window.setTimeout(resolve, 500)),
    ]);
  } catch {
    // Browser may require a direct user tap or not support Fullscreen API (e.g. iPhone Safari)
  }

  // Collapse mobile Safari address bar in landscape where possible
  window.scrollTo(0, 1);
  tryLockLandscape();

  return isFullscreenActive();
}

export function tryLockLandscape(): void {
  try {
    const orientation = screen.orientation as ScreenOrientation & {
      lock?: (orientation: string) => Promise<void>;
    };
    if (orientation?.lock) {
      void orientation.lock('landscape').catch(() => {});
    }
  } catch {
    // Ignore unsupported orientation lock
  }
}

export async function exitFullscreenSafely(): Promise<void> {
  const doc = document as FullscreenDocument;
  try {
    if (doc.fullscreenElement && doc.exitFullscreen) {
      await doc.exitFullscreen();
    } else if (doc.webkitFullscreenElement && doc.webkitExitFullscreen) {
      await doc.webkitExitFullscreen();
    }
  } catch {
    // Ignore
  }
}
