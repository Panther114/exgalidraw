export const KeyForElements = "excalidraw";
export const KeyForAppState = "excalidraw-state";
export const KeyForLibraryItems = "excalidraw-libraryItems";

export function setLocalStorage(key: string, value: any): void {
  localStorage.setItem(key, JSON.stringify(value));
}

export function getLocalStorage<T = any>(key: string, defaultValue: T): T {
  const value = localStorage.getItem(key);
  if (!value) return defaultValue;
  try {
    return JSON.parse(value) as T;
  } catch {
    // A damaged entry must not stop the app. Keep it aside, since the next save replaces it.
    try { localStorage.setItem(`${key}.damaged`, value); } catch { /* No space for the copy. */ }
    return defaultValue;
  }
}

export function getLocalStorageAsync<T = any>(
  key: string,
  defaultValue: T
): Promise<T> {
  return new Promise((resolve) => {
    requestIdleCallback(() => {
      resolve(getLocalStorage(key, defaultValue));
    });
  });
}
