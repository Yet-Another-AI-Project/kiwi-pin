import { create } from 'zustand';
import { DEFAULT_CONFIG, migrateConfig, type KiwiConfig } from '../types/config';
import { STORAGE_KEYS } from '../constants/storage';
import { getFromStorage, setToStorage } from '../services/storage';

interface ConfigState {
  config: KiwiConfig;
  loading: boolean;
  init: () => Promise<void>;
  updateConfig: (updater: Partial<KiwiConfig>) => Promise<void>;
  setConfig: (config: KiwiConfig) => Promise<void>;
  resetConfig: () => Promise<void>;
}

export const useConfigStore = create<ConfigState>((set, get) => ({
  config: DEFAULT_CONFIG,
  loading: false,
  init: async () => {
    set({ loading: true });
    const stored = await getFromStorage<Partial<KiwiConfig>>(STORAGE_KEYS.config, DEFAULT_CONFIG);
    const migrated = migrateConfig(stored);
    set({ config: migrated, loading: false });
  },
  updateConfig: async (updater) => {
    const current = get().config;
    const next = {
      ...current,
      ...updater,
      llm: { ...current.llm, ...updater.llm },
      map: { ...current.map, ...updater.map },
      cache: { ...current.cache, ...updater.cache }
    };
    const migrated = migrateConfig(next);
    set({ config: migrated });
    await setToStorage(STORAGE_KEYS.config, migrated);
  },
  setConfig: async (config) => {
    const migrated = migrateConfig(config);
    set({ config: migrated });
    await setToStorage(STORAGE_KEYS.config, migrated);
  },
  resetConfig: async () => {
    set({ config: DEFAULT_CONFIG });
    await setToStorage(STORAGE_KEYS.config, DEFAULT_CONFIG);
  }
}));



