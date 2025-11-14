import { STORAGE_KEYS } from '../constants/storage';

export type StorageKey = keyof typeof STORAGE_KEYS;

const storageArea = chrome.storage.local;

function resolveWithRuntimeError<T>(
  resolve: (value: T) => void,
  reject: (reason?: unknown) => void,
  value: T
) {
  const error = chrome.runtime.lastError;
  if (error) {
    reject(error);
    return;
  }
  resolve(value);
}

export async function getFromStorage<T>(key: string, defaultValue: T): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    storageArea.get([key], (items) => {
      resolveWithRuntimeError(
        resolve,
        reject,
        (items[key] as T | undefined) ?? defaultValue
      );
    });
  });
}

export async function setToStorage<T>(key: string, value: T): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    storageArea.set({ [key]: value }, () => resolveWithRuntimeError(resolve, reject, undefined));
  });
}

export async function removeFromStorage(keys: string[]): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    storageArea.remove(keys, () => resolveWithRuntimeError(resolve, reject, undefined));
  });
}

export function watchStorage(
  keys: string[],
  callback: (changes: Record<string, chrome.storage.StorageChange>) => void
): () => void {
  const handler = (
    changes: Record<string, chrome.storage.StorageChange>,
    area: chrome.storage.AreaName
  ) => {
    if (area === 'local') {
      const relevant = Object.fromEntries(
        Object.entries(changes).filter(([key]) => keys.includes(key))
      );
      if (Object.keys(relevant).length > 0) {
        callback(relevant);
      }
    }
  };

  chrome.storage.onChanged.addListener(handler);
  return () => chrome.storage.onChanged.removeListener(handler);
}

export async function getAllState() {
  const keys = Object.values(STORAGE_KEYS);
  return new Promise<Record<string, unknown>>((resolve, reject) => {
    storageArea.get(keys, (items) => resolveWithRuntimeError(resolve, reject, items));
  });
}

