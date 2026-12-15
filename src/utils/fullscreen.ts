interface FullscreenElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
  msRequestFullscreen?: () => Promise<void> | void;
  mozRequestFullScreen?: () => Promise<void> | void;
}

interface FullscreenDocument extends Document {
  webkitFullscreenElement?: Element | null;
  webkitFullscreenEnabled?: boolean;
  webkitExitFullscreen?: () => Promise<void> | void;
  msFullscreenElement?: Element | null;
  msExitFullscreen?: () => Promise<void> | void;
  mozFullScreenElement?: Element | null;
  mozCancelFullScreen?: () => Promise<void> | void;
}

export interface FullscreenToggleResult {
  ok: boolean;
  active: boolean;
  unsupported?: boolean;
  message?: string;
}

const IOS_FULLSCREEN_TIP =
  'Vollbild auf iPhone/iPad: Tippe auf „Teilen“ → „Zum Home-Bildschirm“ für echtes Vollbild!';

export function isLandscapeViewport(): boolean {
  if (typeof window === 'undefined') return true;
  return window.innerWidth >= window.innerHeight;
}

export function isFullscreenActive(): boolean {
  if (typeof document === 'undefined' || typeof window === 'undefined') return false;
  const doc = document as FullscreenDocument;
  const standalone =
    window.matchMedia?.('(display-mode: fullscreen)').matches ||
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true;

  return Boolean(
    doc.fullscreenElement ||
      doc.webkitFullscreenElement ||
      doc.msFullscreenElement ||
      doc.mozFullScreenElement ||
      standalone
  );
}

function getRequestMethod(
  el: FullscreenElement | null
): (() => Promise<void> | void) | null {
  if (!el) return null;
  if (typeof el.requestFullscreen === 'function') {
    return () => el.requestFullscreen({ navigationUI: 'hide' } as FullscreenOptions);
  }
  if (typeof el.webkitRequestFullscreen === 'function') {
    return () => el.webkitRequestFullscreen!();
  }
  if (typeof el.msRequestFullscreen === 'function') {
    return () => el.msRequestFullscreen!();
  }
  if (typeof el.mozRequestFullScreen === 'function') {
    return () => el.mozRequestFullScreen!();
  }
  return null;
}

export function isFullscreenSupported(): boolean {
  if (typeof document === 'undefined') return false;
  const doc = document as FullscreenDocument;
  if (doc.fullscreenEnabled === false && doc.webkitFullscreenEnabled === false) {
    return false;
  }
  const root = document.documentElement as FullscreenElement | null;
  const body = document.body as FullscreenElement | null;
  return Boolean(getRequestMethod(root) || getRequestMethod(body));
}

/** Backwards-compatible alias for isFullscreenSupported(). */
export function supportsFullscreenApi(): boolean {
  return isFullscreenSupported();
}

function invokeFullscreenSync(): Promise<void> | null {
  const root = document.documentElement as FullscreenElement | null;
  const body = document.body as FullscreenElement | null;
  const primary = getRequestMethod(root);
  const fallback = getRequestMethod(body);

  if (primary) {
    try {
      const res = primary();
      return Promise.resolve(res);
    } catch {
      // Fall through to document.body synchronously
    }
  }
  if (fallback) {
    try {
      const res = fallback();
      return Promise.resolve(res);
    } catch {
      return null;
    }
  }
  return null;
}

function invokeExitFullscreenSync(): Promise<void> | null {
  const doc = document as FullscreenDocument;
  try {
    if (doc.fullscreenElement && typeof doc.exitFullscreen === 'function') {
      return Promise.resolve(doc.exitFullscreen());
    }
    if (doc.webkitFullscreenElement && typeof doc.webkitExitFullscreen === 'function') {
      return Promise.resolve(doc.webkitExitFullscreen());
    }
    if (doc.msFullscreenElement && typeof doc.msExitFullscreen === 'function') {
      return Promise.resolve(doc.msExitFullscreen());
    }
    if (doc.mozFullScreenElement && typeof doc.mozCancelFullScreen === 'function') {
      return Promise.resolve(doc.mozCancelFullScreen());
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Toggles browser fullscreen synchronously from a user click/tap handler.
 * Invokes requestFullscreen/exitFullscreen BEFORE any await so browsers accept the user gesture.
 */
export async function toggleFullscreen(): Promise<FullscreenToggleResult> {
  if (typeof document === 'undefined') {
    return { ok: false, active: false, unsupported: true };
  }

  const doc = document as FullscreenDocument;
  const hasNativeFsElement = Boolean(
    doc.fullscreenElement ||
      doc.webkitFullscreenElement ||
      doc.msFullscreenElement ||
      doc.mozFullScreenElement
  );

  // If already in native fullscreen -> exit synchronously
  if (hasNativeFsElement) {
    const exitPromise = invokeExitFullscreenSync();
    if (exitPromise) {
      try {
        await Promise.race([
          exitPromise,
          new Promise<void>((resolve) => window.setTimeout(resolve, 500)),
        ]);
      } catch {
        // Ignore exit errors
      }
    }
    const active = isFullscreenActive();
    return { ok: !active, active };
  }

  // Already running in PWA standalone fullscreen (cannot toggle out via API)
  if (isFullscreenActive()) {
    return { ok: true, active: true };
  }

  if (!isFullscreenSupported()) {
    return {
      ok: false,
      active: false,
      unsupported: true,
      message: IOS_FULLSCREEN_TIP,
    };
  }

  // CRITICAL: invoke requestFullscreen synchronously before any await
  const reqPromise = invokeFullscreenSync();
  if (!reqPromise) {
    return {
      ok: false,
      active: false,
      unsupported: true,
      message: IOS_FULLSCREEN_TIP,
    };
  }

  try {
    await Promise.race([
      reqPromise,
      new Promise<void>((resolve) => window.setTimeout(resolve, 550)),
    ]);
  } catch {
    // Some browsers reject if documentElement fails -> try body once
    const bodyReq = getRequestMethod(document.body as FullscreenElement | null);
    if (bodyReq) {
      try {
        await Promise.race([
          Promise.resolve(bodyReq()),
          new Promise<void>((resolve) => window.setTimeout(resolve, 400)),
        ]);
      } catch {
        // Ignore
      }
    }
  }

  if (isLandscapeViewport()) {
    tryLockLandscape();
  }

  const active = isFullscreenActive();
  return active
    ? { ok: true, active: true }
    : {
        ok: false,
        active: false,
        message: 'Vollbild konnte nicht aktiviert werden — bitte erneut tippen.',
      };
}

/**
 * Subscribes to fullscreen state changes across standard and vendor-prefixed events.
 * Returns an unsubscribe cleanup function.
 */
export function subscribeFullscreenChange(
  cb: (active: boolean) => void
): () => void {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return () => {};
  }

  let last = isFullscreenActive();
  const handle = () => {
    const next = isFullscreenActive();
    if (next !== last) {
      last = next;
      cb(next);
    }
  };

  document.addEventListener('fullscreenchange', handle);
  document.addEventListener('webkitfullscreenchange', handle);
  document.addEventListener('MSFullscreenChange', handle);
  document.addEventListener('mozfullscreenchange', handle);
  window.addEventListener('resize', handle);

  return () => {
    document.removeEventListener('fullscreenchange', handle);
    document.removeEventListener('webkitfullscreenchange', handle);
    document.removeEventListener('MSFullscreenChange', handle);
    document.removeEventListener('mozfullscreenchange', handle);
    window.removeEventListener('resize', handle);
  };
}

/**
 * Requests browser fullscreen synchronously and attempts to lock orientation to landscape.
 * Returns true if fullscreen was entered or the browser is already fullscreen/standalone.
 */
export async function enterLandscapeFullscreen(): Promise<boolean> {
  if (isFullscreenActive()) {
    tryLockLandscape();
    return true;
  }

  const reqPromise = invokeFullscreenSync();
  if (reqPromise) {
    try {
      await Promise.race([
        reqPromise,
        new Promise<void>((resolve) => window.setTimeout(resolve, 500)),
      ]);
    } catch {
      // Browser may require a direct user tap or not support Fullscreen API (e.g. iPhone Safari)
    }
  }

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
  const exitPromise = invokeExitFullscreenSync();
  if (exitPromise) {
    try {
      await exitPromise;
    } catch {
      // Ignore
    }
  }
}

/** Alias matching exitFullscreenSafe naming convention. */
export const exitFullscreenSafe = exitFullscreenSafely;
