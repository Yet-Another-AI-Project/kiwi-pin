import { DEFAULT_CONFIG, migrateConfig, type KiwiConfig } from '../types/config';
import type { ParseStatus, PostItem, PostParseResult } from '../types/post';
import type { Folder } from '../types/folder';
import {
  MessageType,
  type BackgroundStateResponse,
  type ParsePostsMessage,
  type RequestMessage,
  type SearchMapPOIMessage,
  type SavePostMessage
} from '../types/messages';
import { STORAGE_KEYS } from '../constants/storage';
import { cacheImages, clearCache, getCacheSize } from '../services/cache';
import { getFromStorage, setToStorage } from '../services/storage';
import { LLMClient } from '../services/llm';
import { searchGooglePlaces } from '../services/mapsApi';

async function loadPosts(): Promise<PostItem[]> {
  return getFromStorage<PostItem[]>(STORAGE_KEYS.posts, []);
}

async function loadFolders(): Promise<Folder[]> {
  return getFromStorage<Folder[]>(STORAGE_KEYS.folders, []);
}

async function savePosts(posts: PostItem[]): Promise<void> {
  await setToStorage(STORAGE_KEYS.posts, posts);
}

async function loadConfig(): Promise<KiwiConfig> {
  const stored = await getFromStorage<Partial<KiwiConfig>>(STORAGE_KEYS.config, DEFAULT_CONFIG);
  return migrateConfig(stored);
}

type RuntimeReply = {
  ok: boolean;
  data?: unknown;
  error?: string;
};

chrome.runtime.onInstalled.addListener(() => {
  void (async () => {
    const config = await loadConfig();
    if (!config) {
      await setToStorage(STORAGE_KEYS.config, DEFAULT_CONFIG);
    }
    const enabled = await getFromStorage<boolean>(STORAGE_KEYS.enabled, true);
    await setToStorage(STORAGE_KEYS.enabled, enabled);
  })();
});

chrome.runtime.onMessage.addListener(
  (
    message: RequestMessage,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (response: RuntimeReply) => void
  ) => {
  void (async () => {
    try {
      const response = await handleMessage(message);
      sendResponse({ ok: true, data: response });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      sendResponse({ ok: false, error: message });
    }
  })();
  return true;
  }
);

async function handleMessage(message: RequestMessage) {
  switch (message.type) {
    case MessageType.SavePost:
      return savePost(message as SavePostMessage);
    case MessageType.GetFolders:
      return loadFolders();
    case MessageType.ToggleCollector:
      return toggleCollector(message.payload.enabled);
    case MessageType.RequestState:
      return getState();
    case MessageType.ParsePosts:
      return parsePosts(message as ParsePostsMessage);
    case MessageType.OpenDashboard:
      return openDashboard();
    case MessageType.CacheImages:
      return handleCacheImages(message.payload.postId, message.payload.imageUrls);
    case MessageType.GetCacheSize:
      return getCacheSize();
    case MessageType.ClearCache:
      return clearCache();
    case MessageType.OpenOptions:
      return openOptions();
    case MessageType.SearchMapPOI:
      return searchMapPOI(message as SearchMapPOIMessage);
    case MessageType.UpdateConfig:
      await setToStorage(
        STORAGE_KEYS.config,
        migrateConfig(message.payload.config as Partial<KiwiConfig>)
      );
      return { success: true };
    default:
      return null;
  }
}

async function savePost(message: SavePostMessage) {
  const { post, folderId } = message.payload;
  console.log('savePost', post, folderId);
  const posts = await loadPosts();
  const folders = await loadFolders();
  const targetFolderId = folderId || (folders.length > 0 ? folders[0].id : '');
  const postWithFolder = { ...post, folderId: targetFolderId };
  const next = [postWithFolder, ...posts.filter((item) => item.id !== post.id)];
  await savePosts(next);
  try {
    await notify(`已收藏 ${post.meta.title}`);
  } catch (error) {
    console.warn('Failed to show notification', error);
  }
  return { success: true };
}

async function toggleCollector(enabled: boolean) {
  await setToStorage(STORAGE_KEYS.enabled, enabled);
  await broadcastCollectorState(enabled);
  return enabled;
}

async function getState(): Promise<BackgroundStateResponse> {
  const [posts, config, collectorEnabled, cacheSize, folders] = await Promise.all([
    loadPosts(),
    loadConfig(),
    getFromStorage<boolean>(STORAGE_KEYS.enabled, true),
    getCacheSize(),
    loadFolders()
  ]);

  return {
    posts,
    config,
    folders,
    collectorEnabled,
    cacheSize
  };
}

async function parsePosts(message: ParsePostsMessage) {
  const posts = await loadPosts();
  const config = await loadConfig();
  const targets =
    message.payload.postIds.length > 0
      ? posts.filter((post) => message.payload.postIds.includes(post.id))
      : posts.filter((post) => post.parseStatus !== 'parsed');

  const batches = chunk(targets, config.llm.concurrency);
  const results: PostParseResult[] = [];

  const client = new LLMClient(config);

  for (const batch of batches) {
    const batchResults = await client.parsePosts(batch);
    console.log('batchResults', batchResults);

    results.push(...batchResults);
    await writeParseResults(batchResults);
  }

  return { results };
}

async function writeParseResults(results: PostParseResult[]) {
  const posts = await loadPosts();
  const next = posts.map((post) => {
    const result = results.find((item) => item.postId === post.id);
    if (!result) {
      return post;
    }
    const nextStatus: ParseStatus = result.error ? 'failed' : 'parsed';
    return {
      ...post,
      parseStatus: nextStatus,
      parseError: result.error,
      places: result.places,
      candidates: result.candidates,
      updatedAt: Date.now()
    };
  });
  await savePosts(next);
}

async function openDashboard() {
  const url = chrome.runtime.getURL('src/pages/dashboard/index.html');
  const tabs = await new Promise<chrome.tabs.Tab[]>((resolve, reject) => {
    chrome.tabs.query({ url }, (results) => {
      const error = chrome.runtime.lastError;
      if (error) {
        reject(error);
      } else {
        resolve(results);
      }
    });
  });
  const currentTab = tabs[0];
  if (currentTab?.id) {
    await new Promise<void>((resolve, reject) => {
      chrome.tabs.update(currentTab.id!, { active: true }, () => {
        const error = chrome.runtime.lastError;
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      });
    });
  } else {
    await new Promise<void>((resolve, reject) => {
      chrome.tabs.create({ url }, () => {
        const error = chrome.runtime.lastError;
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      });
    });
  }
}

async function openOptions() {
  if (chrome.runtime.openOptionsPage) {
    await new Promise<void>((resolve, reject) => {
      chrome.runtime.openOptionsPage(() => {
        const error = chrome.runtime.lastError;
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      });
    });
    return;
  }
  const url = chrome.runtime.getURL('src/pages/options/index.html');
  await new Promise<void>((resolve, reject) => {
    chrome.tabs.create({ url }, () => {
      const error = chrome.runtime.lastError;
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    });
  });
}

async function handleCacheImages(postId: string, imageUrls: string[]) {
  const posts = await loadPosts();
  const post = posts.find((item) => item.id === postId);
  if (!post) {
    throw new Error('未找到对应帖子');
  }

  const assets = await cacheImages(
    postId,
    post.content.images.filter((image) => imageUrls.includes(image.remoteUrl))
  );

  const nextPost: PostItem = {
    ...post,
    content: {
      ...post.content,
      images: post.content.images.map((image) => {
        const cached = assets.find((item) => item.id === image.id);
        return cached ?? image;
      })
    }
  };

  const next = posts.map((item) => (item.id === postId ? nextPost : item));
  await savePosts(next);
  return nextPost;
}

async function searchMapPOI(message: SearchMapPOIMessage) {
  const config = await loadConfig();
  const hints = {
    country: message.payload.country,
    region: message.payload.region,
    city: message.payload.city,
    context: message.payload.context,
    englishAlias: message.payload.englishAlias
  };
  return searchGooglePlaces(config, message.payload.query, { hints });
}

async function notify(message: string) {
  await new Promise<void>((resolve, reject) => {
    chrome.notifications.create(
      {
        type: 'basic',
        iconUrl: chrome.runtime.getURL('icons/icon_128.png'),
        title: 'Kiwi Pin',
        message
      },
      () => {
        const error = chrome.runtime.lastError;
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      }
    );
  });
}

async function broadcastCollectorState(enabled: boolean) {
  const message = {
    type: MessageType.CollectorStateChanged,
    payload: { enabled }
  };

  if (chrome.runtime?.sendMessage) {
    try {
      chrome.runtime.sendMessage(message, () => {
        const error = chrome.runtime.lastError;
        if (error && error.message && !error.message.includes('Receiving end does not exist')) {
          console.debug('Broadcast to runtime contexts failed', error);
        }
      });
    } catch (error) {
      console.debug('Broadcast to runtime contexts threw', error);
    }
  }

  if (!chrome.tabs?.query) {
    return;
  }

  let tabs: chrome.tabs.Tab[] = [];
  try {
    tabs = await new Promise<chrome.tabs.Tab[]>((resolve, reject) => {
      chrome.tabs.query({}, (results) => {
        const error = chrome.runtime.lastError;
        if (error) {
          reject(error);
        } else {
          resolve(results);
        }
      });
    });
  } catch (error) {
    console.debug('Query tabs for collector broadcast failed', error);
    return;
  }

  await Promise.all(
    tabs.map((tab) => {
      if (!tab.id) {
        return Promise.resolve();
      }
      return new Promise<void>((resolve) => {
        chrome.tabs.sendMessage(tab.id!, message, () => {
          const error = chrome.runtime.lastError;
          if (error && error.message && !error.message.includes('Receiving end does not exist')) {
            console.debug(`Broadcast to tab ${tab.id} failed`, error);
          }
          resolve();
        });
      });
    })
  );
}

function chunk<T>(items: T[], size: number): T[][] {
  if (size <= 0) return [items];
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    result.push(items.slice(i, i + size));
  }
  return result;
}

