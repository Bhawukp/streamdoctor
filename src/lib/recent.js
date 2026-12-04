// Tiny localStorage-backed store for recent cases, read via useSyncExternalStore (hydration-safe).
const KEY = "streamdoctor:recent";
const EVENT = "streamdoctor:recent-change";
const EMPTY = [];
let cacheRaw = null;
let cacheValue = EMPTY;

export function subscribeRecent(callback) {
  window.addEventListener("storage", callback);
  window.addEventListener(EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(EVENT, callback);
  };
}

export function getRecent() {
  let raw = null;
  try {
    raw = window.localStorage.getItem(KEY);
  } catch {
    return EMPTY;
  }
  if (raw === cacheRaw) return cacheValue;
  cacheRaw = raw;
  try {
    cacheValue = raw ? JSON.parse(raw) : EMPTY;
  } catch {
    cacheValue = EMPTY;
  }
  return cacheValue;
}

export const getRecentServer = () => EMPTY;

export function addRecent(entry) {
  const next = [entry, ...getRecent().filter((r) => r.url !== entry.url)].slice(0, 6);
  write(next);
}

export function clearRecent() {
  write([]);
}

function write(list) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(list));
    window.dispatchEvent(new Event(EVENT));
  } catch {
    // Storage disabled (private mode): recent cases just won't persist.
  }
}
