import { create } from 'zustand';
import { nanoid } from '../utils/id';
import { STORAGE_KEYS } from '../constants/storage';
import type { PostFilter, PostItem, PostParseResult, ParseStatus } from '../types/post';
import { getFromStorage, setToStorage } from '../services/storage';

interface CollectionState {
  posts: PostItem[];
  filter: PostFilter;
  loading: boolean;
  collectorEnabled: boolean;
  init: () => Promise<void>;
  setCollectorEnabled: (enabled: boolean) => Promise<void>;
  savePost: (post: Omit<PostItem, 'id' | 'createdAt' | 'updatedAt'> & Partial<PostItem>) => Promise<PostItem>;
  updatePost: (post: PostItem) => Promise<void>;
  setFilter: (filter: Partial<PostFilter>) => void;
  setParseStatus: (ids: string[], status: ParseStatus) => Promise<void>;
  applyParseResults: (results: PostParseResult[]) => Promise<void>;
  removePost: (id: string) => Promise<void>;
  removePlace: (postId: string, placeId: string) => Promise<void>;
}

const DEFAULT_STATE = {
  posts: [] as PostItem[],
  filter: {} as PostFilter,
  collectorEnabled: true
};

async function persistPosts(posts: PostItem[]) {
  await setToStorage(STORAGE_KEYS.posts, posts);
}

export const useCollectionStore = create<CollectionState>((set, get) => ({
  ...DEFAULT_STATE,
  loading: false,
  init: async () => {
    set({ loading: true });
    const [posts, collectorEnabled] = await Promise.all([
      getFromStorage<PostItem[]>(STORAGE_KEYS.posts, []),
      getFromStorage<boolean>(STORAGE_KEYS.enabled, true)
    ]);
    // 迁移旧数据：为没有 folderId 的帖子添加默认 folderId
    const { useFolderStore } = await import('./useFolderStore');
    const folderStore = useFolderStore.getState();
    await folderStore.init();
    const folders = folderStore.folders;
    const defaultFolderId = folders.length > 0 ? folders[0].id : '';
    const migratedPosts = posts.map((post) => ({
      ...post,
      folderId: post.folderId || defaultFolderId
    }));
    if (migratedPosts.some((post, index) => post.folderId !== posts[index]?.folderId)) {
      await persistPosts(migratedPosts);
    }
    set({
      posts: migratedPosts,
      collectorEnabled,
      loading: false
    });
  },
  setCollectorEnabled: async (enabled) => {
    set({ collectorEnabled: enabled });
    await setToStorage(STORAGE_KEYS.enabled, enabled);
  },
  savePost: async (post) => {
    const nextPost: PostItem = {
      id: post.id ?? nanoid(),
      folderId: post.folderId ?? '',
      meta: post.meta!,
      content: post.content!,
      createdAt: post.createdAt ?? Date.now(),
      updatedAt: Date.now(),
      parseStatus: post.parseStatus ?? 'unparsed',
      parseError: post.parseError,
      places: post.places ?? [],
      candidates: post.candidates ?? []
    };

    const posts = get().posts.filter((item) => item.id !== nextPost.id);
    posts.unshift(nextPost);
    set({ posts });
    await persistPosts(posts);
    return nextPost;
  },
  updatePost: async (post) => {
    const posts = get().posts.map((item) => (item.id === post.id ? post : item));
    set({ posts });
    await persistPosts(posts);
  },
  setFilter: (filter) => {
    set({ filter: { ...get().filter, ...filter } });
  },
  setParseStatus: async (ids, status) => {
    const posts = get().posts.map((post) =>
      ids.includes(post.id) ? { ...post, parseStatus: status, updatedAt: Date.now() } : post
    );
    set({ posts });
    await persistPosts(posts);
  },
  applyParseResults: async (results) => {
    const posts = get().posts.map((post) => {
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
    set({ posts });
    await persistPosts(posts);
  },
  removePost: async (id) => {
    const posts = get().posts.filter((post) => post.id !== id);
    set({ posts });
    await persistPosts(posts);
  },
  removePlace: async (postId, placeId) => {
    const posts = get().posts.map((post) => {
      if (post.id !== postId) {
        return post;
      }
      const nextPlaces = post.places.filter((place) => place.id !== placeId);
      const nextCandidates = post.candidates.filter((candidate) => candidate.id !== placeId);
      return {
        ...post,
        places: nextPlaces,
        candidates: nextCandidates,
        updatedAt: Date.now()
      };
    });
    set({ posts });
    await persistPosts(posts);
  }
}));

