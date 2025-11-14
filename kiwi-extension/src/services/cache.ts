import { CACHE_DIR, STORAGE_KEYS } from '../constants/storage';
import type { ImageAsset } from '../types/post';
import { getFromStorage, setToStorage } from './storage';

interface CacheMetaEntry {
  id: string;
  postId: string;
  filename: string;
  bytes: number;
  createdAt: number;
}

interface CacheMeta {
  entries: Record<string, CacheMetaEntry>;
  totalBytes: number;
}

const DEFAULT_META: CacheMeta = {
  entries: {},
  totalBytes: 0
};

async function getMeta(): Promise<CacheMeta> {
  return getFromStorage<CacheMeta>(STORAGE_KEYS.cache, DEFAULT_META);
}

async function updateMeta(meta: CacheMeta) {
  await setToStorage(STORAGE_KEYS.cache, meta);
}

async function estimateSize(url: string): Promise<number> {
  try {
    const response = await fetch(url, { method: 'HEAD' });
    const header = response.headers.get('content-length');
    return header ? Number(header) : 0;
  } catch {
    return 0;
  }
}

export async function cacheImages(
  postId: string,
  images: ImageAsset[]
): Promise<ImageAsset[]> {
  const meta = await getMeta();
  const cachedImages: ImageAsset[] = [];

  for (const image of images) {
    try {
      const bytes = await estimateSize(image.remoteUrl);
      const filename = `${CACHE_DIR}/${postId}/${image.filename}`;

      const downloadId = await new Promise<number>((resolve, reject) => {
        chrome.downloads.download(
          {
            url: image.remoteUrl,
            filename,
            conflictAction: 'overwrite',
            saveAs: false
          },
          (id) => {
            const error = chrome.runtime.lastError;
            if (error) {
              reject(error);
            } else if (typeof id === 'number') {
              resolve(id);
            } else {
              reject(new Error('Download failed to start'));
            }
          }
        );
      });

      meta.entries[image.id] = {
        id: image.id,
        postId,
        filename,
        bytes,
        createdAt: Date.now()
      };
      meta.totalBytes = Object.values(meta.entries).reduce(
        (acc, entry) => acc + entry.bytes,
        0
      );

      cachedImages.push({
        ...image,
        status: 'cached',
        localPath: `downloads://${filename}`,
        lastUpdated: Date.now()
      });

      // Attach listener to update size when download completes
      chrome.downloads.search({ id: downloadId }, (items) => {
        const error = chrome.runtime.lastError;
        if (error) {
          console.warn('download search failed', error);
          return;
        }
        const item = items[0];
        if (item && typeof item.fileSize === 'number') {
          meta.entries[image.id].bytes = item.fileSize;
          meta.totalBytes = Object.values(meta.entries).reduce(
            (acc, entry) => acc + entry.bytes,
            0
          );
          void updateMeta(meta);
        }
      });
    } catch (error) {
      console.warn('Failed to cache image', image.remoteUrl, error);
      cachedImages.push({
        ...image,
        status: 'failed',
        lastUpdated: Date.now()
      });
    }
  }

  await updateMeta(meta);
  return cachedImages;
}

export async function getCacheSize(): Promise<number> {
  const meta = await getMeta();
  return meta.totalBytes;
}

export async function clearCache(): Promise<void> {
  const meta = await getMeta();
  const downloadIds = Object.values(meta.entries).map((entry) => entry.filename);

  for (const filename of downloadIds) {
    await new Promise<void>((resolve, reject) => {
      chrome.downloads.erase({ filenameRegex: filename }, () => {
        const error = chrome.runtime.lastError;
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      });
    });
  }

  meta.entries = {};
  meta.totalBytes = 0;
  await updateMeta(meta);
}

