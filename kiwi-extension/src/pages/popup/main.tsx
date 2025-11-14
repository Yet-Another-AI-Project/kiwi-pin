import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import '../../styles/tailwind.css';
import { Settings } from 'lucide-react';
import { MessageType } from '../../types/messages';
import type {
  BackgroundStateResponse,
  CollectorStateChangedMessage
} from '../../types/messages';
import { sendRuntimeMessage } from '../../utils/runtime';

const PopupApp: React.FC = () => {
  const [state, setState] = useState<BackgroundStateResponse | null>(null);

  useEffect(() => {
    void sendRuntimeMessage<BackgroundStateResponse>({
      type: MessageType.RequestState
    }).then(setState);
  }, []);

  useEffect(() => {
    if (!chrome?.runtime?.onMessage) {
      return;
    }
    const handleMessage = (
      message: CollectorStateChangedMessage,
      _sender: chrome.runtime.MessageSender,
      _sendResponse: (response?: unknown) => void
    ) => {
      if (message?.type !== MessageType.CollectorStateChanged) {
        return;
      }
      const enabled = message?.payload?.enabled;
      if (typeof enabled !== 'boolean') {
        return;
      }
      setState((prev) => (prev ? { ...prev, collectorEnabled: enabled } : prev));
    };
    chrome.runtime.onMessage.addListener(handleMessage);
    return () => {
      chrome.runtime.onMessage.removeListener(handleMessage);
    };
  }, []);

  const updateCollector = async (enabled: boolean) => {
    if (!state) return;
    await sendRuntimeMessage({
      type: MessageType.ToggleCollector,
      payload: { enabled }
    });
    setState((prev) => (prev ? { ...prev, collectorEnabled: enabled } : prev));
  };

  const openOptions = () => {
    if (chrome.runtime?.openOptionsPage) {
      chrome.runtime.openOptionsPage();
      return;
    }
    void sendRuntimeMessage({ type: MessageType.OpenOptions });
  };

  const loadingCard = (
    <div className="w-[320px] border border-border-muted bg-surface-card p-5 text-sm text-text-secondary shadow-inner-card">
      <p>加载中...</p>
    </div>
  );

  if (!state) {
    return loadingCard;
  }

  return (
    <div className="w-[320px] space-y-5 border border-border-muted bg-surface-card p-5 text-sm text-text-primary shadow-soft">
      <header className="relative">
        <button
          type="button"
          className="absolute right-0 top-0 inline-flex h-8 items-center justify-center rounded-full bg-white px-3 text-text-secondary transition duration-200 ease-gentle-out hover:bg-surface-subtle hover:text-kiwi-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kiwi-primary/30"
          onClick={openOptions}
        >
          <Settings className="h-4 w-4" aria-hidden="true" />
          <span className="sr-only">打开设置</span>
        </button>
        <div className="inline-flex items-center gap-2 rounded-full bg-kiwi-muted px-3 py-1 text-xs font-semibold text-kiwi-primary">
          Kiwi Pin
        </div>
        <h1 className="text-lg mt-4 font-semibold tracking-tight">控制中心</h1>
      </header>

      <section className="kiwi-card space-y-2 p-4">
        <header className="flex items-center justify-between text-sm font-medium text-text-primary">
          <span>启用 Kiwi Pin</span>
          <span className={state.collectorEnabled ? 'text-kiwi-primary' : 'text-danger'}>
            {state.collectorEnabled ? '已启用' : '已关闭'}
          </span>
        </header>
        <button
          type="button"
          role="switch"
          aria-checked={state.collectorEnabled}
          tabIndex={0}
          onClick={() => updateCollector(!state.collectorEnabled)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              void updateCollector(!state.collectorEnabled);
            }
          }}
          className="flex items-center justify-between gap-4 rounded-xl border border-border-muted bg-white text-sm font-semibold text-text-primary transition duration-200 ease-gentle-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kiwi-primary/30"
        >
          <span
            aria-hidden="true"
            className={`relative inline-flex h-4 w-8 items-center rounded-full border-2 transition duration-200 ease-gentle-out ${
              state.collectorEnabled
                ? 'border-kiwi-primary bg-kiwi-primary/80'
                : 'border-danger bg-danger/70'
            }`}
          >
            <span
              className={`absolute h-3 w-3 rounded-full bg-white shadow-sm transition duration-200 ease-gentle-out ${
                state.collectorEnabled ? 'translate-x-4' : 'translate-x-[2px]'
              }`}
            />
          </span>
        </button>
      </section>

      <section className="kiwi-card space-y-4 p-4">
        <div className="flex items-center justify-between text-xs text-text-secondary">
          <span>收藏总数</span>
          <span className="text-sm font-semibold text-text-primary">{state.posts.length}</span>
        </div>
        <button
          className="kiwi-button-secondary w-full"
          onClick={() => sendRuntimeMessage({ type: MessageType.OpenDashboard })}
        >
          打开收藏页面
        </button>
      </section>

      <div className="rounded-xl bg-surface-subtle px-4 py-3 text-xs text-text-secondary">
        <div className="flex items-center justify-between">
          <span>缓存占用</span>
          <span className="font-medium text-text-primary">
            {(state.cacheSize / (1024 * 1024)).toFixed(1)} MB
          </span>
        </div>
      </div>
    </div>
  );
};

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <PopupApp />
  </React.StrictMode>
);

