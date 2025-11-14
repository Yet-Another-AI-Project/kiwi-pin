import { create } from 'zustand';
import { nanoid } from '../utils/id';
import { STORAGE_KEYS } from '../constants/storage';
import type { Folder } from '../types/folder';
import { getFromStorage, setToStorage } from '../services/storage';

interface FolderState {
  folders: Folder[];
  loading: boolean;
  init: () => Promise<void>;
  createFolder: (name: string) => Promise<Folder>;
  updateFolder: (id: string, name: string) => Promise<void>;
  deleteFolder: (id: string) => Promise<void>;
}

async function persistFolders(folders: Folder[]) {
  await setToStorage(STORAGE_KEYS.folders, folders);
}

export const useFolderStore = create<FolderState>((set, get) => ({
  folders: [],
  loading: false,
  init: async () => {
    set({ loading: true });
    const folders = await getFromStorage<Folder[]>(STORAGE_KEYS.folders, []);
    // 如果没有文件夹，创建一个默认文件夹
    if (folders.length === 0) {
      const defaultFolder: Folder = {
        id: nanoid(),
        name: '默认文件夹',
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
      folders.push(defaultFolder);
      await persistFolders(folders);
    }
    set({ folders, loading: false });
  },
  createFolder: async (name) => {
    const folder: Folder = {
      id: nanoid(),
      name: name.trim() || '未命名文件夹',
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    const folders = [...get().folders, folder];
    set({ folders });
    await persistFolders(folders);
    return folder;
  },
  updateFolder: async (id, name) => {
    const folders = get().folders.map((folder) =>
      folder.id === id ? { ...folder, name: name.trim() || '未命名文件夹', updatedAt: Date.now() } : folder
    );
    set({ folders });
    await persistFolders(folders);
  },
  deleteFolder: async (id) => {
    const folders = get().folders.filter((folder) => folder.id !== id);
    set({ folders });
    await persistFolders(folders);
  }
}));

