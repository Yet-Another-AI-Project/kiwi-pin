import React, { useEffect, useMemo, useState } from 'react';
import ReactDOM from 'react-dom/client';
import '../../styles/tailwind.css';
import { useConfigStore } from '../../store/useConfigStore';
import { useCollectionStore } from '../../store/useCollectionStore';
import { DEFAULT_CONFIG, type KiwiConfig, type MapProvider } from '../../types/config';
import { STORAGE_KEYS } from '../../constants/storage';
import { setToStorage } from '../../services/storage';
import { MessageType } from '../../types/messages';
import { sendRuntimeMessage } from '../../utils/runtime';

const OptionsApp: React.FC = () => {
  const { config, init, setConfig, resetConfig } = useConfigStore();
  const { posts, init: initCollection } = useCollectionStore();
  const [form, setForm] = useState<KiwiConfig>(config);
  const [cacheSize, setCacheSize] = useState(0);
  const [importError, setImportError] = useState<string>();
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void init();
    void initCollection();
    void refreshCacheSize();
  }, [init, initCollection]);

  useEffect(() => {
    setForm(config);
  }, [config]);

  const refreshCacheSize = async () => {
    const size = await sendRuntimeMessage<number>({ type: MessageType.GetCacheSize });
    setCacheSize(size);
  };

  const handleLLMChange = <K extends keyof KiwiConfig['llm']>(
    key: K,
    value: KiwiConfig['llm'][K]
  ) => {
    setForm((prev) => ({
      ...prev,
      llm: {
        ...prev.llm,
        [key]: value
      }
    }));
  };

  const handleMapChange = <K extends keyof KiwiConfig['map']>(
    key: K,
    value: KiwiConfig['map'][K]
  ) => {
    setForm((prev) => ({
      ...prev,
      map: {
        ...prev.map,
        [key]: value
      }
    }));
  };

  const handleCacheChange = <K extends keyof KiwiConfig['cache']>(
    key: K,
    value: KiwiConfig['cache'][K]
  ) => {
    setForm((prev) => ({
      ...prev,
      cache: {
        ...prev.cache,
        [key]: value
      }
    }));
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      await setConfig(form);
      await sendRuntimeMessage({ type: MessageType.UpdateConfig, payload: { config: form } });
    } finally {
      setSaving(false);
    }
  };

  const handleExport = () => {
    const data = JSON.stringify({ posts, config: form }, null, 2);
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kiwi-pin-export-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImport = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as { posts?: unknown; config?: unknown };
      if (!Array.isArray(parsed.posts)) {
        throw new Error('JSON 缺少 posts 字段或格式不正确');
      }
      await setToStorage(STORAGE_KEYS.posts, parsed.posts);
      if (parsed.config) {
        await setConfig(parsed.config as KiwiConfig);
        await sendRuntimeMessage({
          type: MessageType.UpdateConfig,
          payload: { config: parsed.config as KiwiConfig }
        });
      }
      await initCollection();
      setImportError(undefined);
    } catch (error) {
      setImportError(error instanceof Error ? error.message : '导入失败');
    }
  };

  const handleClearCache = async () => {
    await sendRuntimeMessage({ type: MessageType.ClearCache });
    await refreshCacheSize();
  };

  const cacheSizeLabel = useMemo(() => {
    const mb = cacheSize / (1024 * 1024);
    if (mb < 1) return `${(cacheSize / 1024).toFixed(1)} KB`;
    return `${mb.toFixed(1)} MB`;
  }, [cacheSize]);

  return (
    <div className="min-h-screen bg-surface-base py-12 text-text-primary">
      <main className="mx-auto flex max-w-4xl flex-col gap-12 px-6">
        <header>
          <div className="inline-flex items-center gap-2 rounded-full bg-kiwi-muted px-3 py-1 text-xs font-semibold text-kiwi-primary">
            配置系统
          </div>
          <h1 className="mt-4 text-3xl font-semibold tracking-tight">Kiwi Pin 配置中心</h1>
          <p className="mt-3 text-base text-text-secondary">
            设置 LLM 接口、地图服务、缓存策略，并管理数据导入导出。
          </p>
        </header>

        <form onSubmit={handleSubmit} className="flex flex-col gap-10">
          <section className="kiwi-section space-y-6">
            <div>
              <h2 className="text-xl font-semibold text-text-primary">LLM 配置</h2>
              <p className="mt-2 text-sm text-text-secondary">
              支持兼容 OpenAI 的接口，默认使用 GPT-4o mini。配置后才能进行地点解析。
            </p>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <label className="flex flex-col gap-2 text-sm text-text-secondary">
                <span>API Base URL</span>
                <input
                  className="kiwi-input"
                  value={form.llm.baseUrl}
                  onChange={(event) => handleLLMChange('baseUrl', event.target.value)}
                  placeholder="https://api.openai.com/v1"
                />
              </label>
              <label className="flex flex-col gap-2 text-sm text-text-secondary">
                <span>Model</span>
                <input
                  className="kiwi-input"
                  value={form.llm.model}
                  onChange={(event) => handleLLMChange('model', event.target.value)}
                  placeholder="gpt-4o-mini"
                />
              </label>
              <label className="flex flex-col gap-2 text-sm text-text-secondary md:col-span-2">
                <span>API Key</span>
                <input
                  className="kiwi-input"
                  value={form.llm.apiKey}
                  onChange={(event) => handleLLMChange('apiKey', event.target.value)}
                  type="password"
                  placeholder="sk-..."
                />
              </label>
              <label className="flex flex-col gap-2 text-sm text-text-secondary">
                <span>Temperature</span>
                <input
                  type="number"
                  min={0}
                  max={1}
                  step={0.1}
                  value={form.llm.temperature}
                  onChange={(event) => handleLLMChange('temperature', Number(event.target.value))}
                  className="kiwi-input"
                />
              </label>
              <label className="flex flex-col gap-2 text-sm text-text-secondary">
                <span>TopP</span>
                <input
                  type="number"
                  min={0}
                  max={1}
                  step={0.1}
                  value={form.llm.topP}
                  onChange={(event) => handleLLMChange('topP', Number(event.target.value))}
                  className="kiwi-input"
                />
              </label>
              <label className="flex flex-col gap-2 text-sm text-text-secondary">
                <span>并发阈值</span>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={form.llm.concurrency}
                  onChange={(event) => handleLLMChange('concurrency', Number(event.target.value))}
                  className="kiwi-input"
                />
              </label>
              <label className="flex flex-col gap-2 text-sm text-text-secondary">
                <span>请求超时时间 (ms)</span>
                <input
                  type="number"
                  min={5000}
                  max={60000}
                  step={1000}
                  value={form.llm.timeoutMs}
                  onChange={(event) => handleLLMChange('timeoutMs', Number(event.target.value))}
                  className="kiwi-input"
                />
              </label>
              <label className="flex items-center gap-3 text-sm text-text-secondary md:col-span-2">
                <input
                  type="checkbox"
                  checked={form.llm.enableVision}
                  onChange={(event) => handleLLMChange('enableVision', event.target.checked)}
                  className="h-4 w-4 rounded border-border-muted text-kiwi-primary focus:ring-kiwi-primary/40"
                />
                <span>启用图片 OCR（通过多模态模型）</span>
              </label>
            </div>
          </section>

          <section className="kiwi-section space-y-6">
            <div className="flex flex-col gap-2">
              <h2 className="text-xl font-semibold text-text-primary">地图与缓存</h2>
              <p className="text-sm text-text-secondary">
                配置 Google Places API Key，并设置地图默认视角。地图底图依然使用 Mapbox，因此仍需要 Mapbox Access Token。
              </p>
            </div>
            <div className="grid gap-6 md:grid-cols-2">
              <label className="flex flex-col gap-2 text-sm text-text-secondary md:col-span-2">
                <span>Google Places API Key（用于地点搜索）</span>
                <input
                  className="kiwi-input"
                  value={form.map.googleApiKey}
                  onChange={(event) => handleMapChange('googleApiKey', event.target.value)}
                  placeholder="AIza..."
                />
              </label>
              <label className="flex flex-col gap-2 text-sm text-text-secondary md:col-span-2">
                <span>Mapbox Access Token（用于底图展示）</span>
                <input
                  className="kiwi-input"
                  value={form.map.mapboxToken}
                  onChange={(event) => handleMapChange('mapboxToken', event.target.value)}
                  placeholder="pk.eyJ1Ijo..."
                />
              </label>
              <label className="flex flex-col gap-2 text-sm text-text-secondary">
                <span>默认缩放等级</span>
                <input
                  type="number"
                  min={2}
                  max={18}
                  value={form.map.defaultZoom}
                  onChange={(event) => handleMapChange('defaultZoom', Number(event.target.value))}
                  className="kiwi-input"
                />
              </label>
              <div className="grid grid-cols-2 gap-4">
                <label className="flex flex-col gap-2 text-sm text-text-secondary">
                  <span>默认纬度</span>
                  <input
                    type="number"
                    value={form.map.defaultCenter.lat}
                    onChange={(event) =>
                      handleMapChange('defaultCenter', {
                        ...form.map.defaultCenter,
                        lat: Number(event.target.value)
                      })
                    }
                    className="kiwi-input"
                  />
                </label>
                <label className="flex flex-col gap-2 text-sm text-text-secondary">
                  <span>默认经度</span>
                  <input
                    type="number"
                    value={form.map.defaultCenter.lng}
                    onChange={(event) =>
                      handleMapChange('defaultCenter', {
                        ...form.map.defaultCenter,
                        lng: Number(event.target.value)
                      })
                    }
                    className="kiwi-input"
                  />
                </label>
              </div>
              <label className="flex flex-col gap-2 text-sm text-text-secondary">
                <span>自动清理阈值 (MB)</span>
                <input
                  type="number"
                  min={64}
                  value={form.cache.autoCleanThresholdMb}
                  onChange={(event) =>
                    handleCacheChange('autoCleanThresholdMb', Number(event.target.value))
                  }
                  className="kiwi-input"
                />
              </label>
            </div>

            <div className="flex items-center justify-between rounded-2xl border border-border-muted bg-surface-subtle p-5 text-sm text-text-secondary">
              <div>
                <p className="font-semibold text-text-primary">图片缓存占用</p>
                <p className="text-text-secondary">当前：{cacheSizeLabel}</p>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={refreshCacheSize}
                  className="kiwi-button-secondary h-10 px-4"
                >
                  刷新
                </button>
                <button
                  type="button"
                  onClick={handleClearCache}
                  className="inline-flex h-10 items-center justify-center rounded-xl bg-danger px-4 text-sm font-semibold text-white shadow-[0_10px_24px_rgba(255,107,107,0.35)] transition duration-200 ease-gentle-out hover:bg-[#ff8282] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger/20"
                >
                  清理缓存
                </button>
              </div>
            </div>
          </section>

          <section className="kiwi-section space-y-6">
            <div>
              <h2 className="text-xl font-semibold text-text-primary">数据管理</h2>
              <p className="mt-2 text-sm text-text-secondary">
              当前共收藏 <strong>{posts.length}</strong> 条帖子。可以导出备份，或导入 JSON 进行迁移。
            </p>
            </div>

            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={handleExport}
                className="kiwi-button-primary px-5"
              >
                导出 JSON
              </button>
              <label className="cursor-pointer rounded-xl border border-border-muted px-4 py-2 text-sm font-semibold text-text-secondary transition duration-200 ease-gentle-out hover:border-kiwi-primary/60 hover:text-kiwi-primary">
                导入 JSON
                <input type="file" accept="application/json" className="hidden" onChange={handleImport} />
              </label>
              <button
                type="button"
                onClick={async () => {
                  await resetConfig();
                  await sendRuntimeMessage({
                    type: MessageType.UpdateConfig,
                    payload: { config: DEFAULT_CONFIG }
                  });
                }}
                className="rounded-xl border border-border-muted px-4 py-2 text-sm font-semibold text-text-secondary transition duration-200 ease-gentle-out hover:border-danger/60 hover:text-danger"
              >
                恢复默认配置
              </button>
            </div>
            {importError && <p className="mt-2 text-sm text-danger">{importError}</p>}
          </section>

          <div className="flex justify-end">
            <button
              type="submit"
              className="kiwi-button-primary px-6 disabled:opacity-60 disabled:shadow-none"
              disabled={saving}
            >
              {saving ? '保存中...' : '保存配置'}
            </button>
          </div>
        </form>
      </main>
    </div>
  );
};

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <OptionsApp />
  </React.StrictMode>
);

