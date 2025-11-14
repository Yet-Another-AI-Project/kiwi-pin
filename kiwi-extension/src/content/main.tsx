import { createRoot } from 'react-dom/client';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PostItem } from '../types/post';
import {
  MessageType,
  type BackgroundStateResponse,
  type CollectorStateChangedMessage
} from '../types/messages';
import { nanoid } from '../utils/id';
import { slugify } from '../utils/string';
import { sendRuntimeMessage } from '../utils/runtime';
import { Settings } from 'lucide-react';

type CollectorState = {
  enabled: boolean;
  cacheSize: number;
};

const DETAIL_COLLECTOR_FLAG = 'data-kiwi-pin-detail-bound';
const DETAIL_WRAPPER_ATTRIBUTE = 'data-kiwi-pin-detail-wrapper';
const NOTE_URL_REGEX = /\/explore\/([0-9a-z]+)/i;
const PUBLISH_KEYWORD_REGEX =
  /(昨天|今天|前天|刚刚|\d+\s*(?:分钟前|小时前|天前|月前|年前)|\d{4}[./-]\d{1,2}[./-]\d{1,2}|[0-9]{1,2}月[0-9]{1,2}日)/;
const CLOCK_REGEX = /\b\d{1,2}:\d{2}\b/;

function extractNoteIdFromUrl(url: string): string | null {
  const match = NOTE_URL_REGEX.exec(url);
  return match?.[1] ?? null;
}

function stripSuffix(text: string, suffix: string): string {
  return text.endsWith(suffix) ? text.slice(0, -suffix.length) : text;
}

function pickFirstText(root: ParentNode, selectors: string[]): string | undefined {
  for (const selector of selectors) {
    const nodes = root.querySelectorAll<HTMLElement>(selector);
    for (const node of nodes) {
      const text = (node.textContent ?? '').trim();
      if (text) {
        return text;
      }
    }
  }
  return undefined;
}

function getMetaContent(attribute: 'name' | 'property', value: string): string | undefined {
  const meta = document.querySelector<HTMLMetaElement>(`meta[${attribute}="${value}"]`);
  const content = meta?.content?.trim();
  return content || undefined;
}

function getDocumentTitleFallback(): string | undefined {
  const title = document.title?.trim();
  if (!title) {
    return undefined;
  }
  const cleaned = stripSuffix(title, ' - 小红书').trim();
  return cleaned || title;
}

function normaliseHashtag(raw: string): string {
  return raw.replace(/^[#＃]+/, '').replace(/[＃#]+$/, '').trim();
}

function collectHashtags(element: HTMLElement, contentText?: string): string[] {
  const hashtagSet = new Set<string>();
  const tagSelectors = [
    'a[href*="/search_result?keyword="]',
    '.tag',
    '.note-tag',
    '.keyword',
    '.hashtag'
  ];
  element.querySelectorAll<HTMLElement>(tagSelectors.join(',')).forEach((node) => {
    const raw = node.textContent?.trim();
    if (!raw) return;
    const normalised = normaliseHashtag(raw);
    if (normalised) {
      hashtagSet.add(normalised);
    }
  });
  if (hashtagSet.size === 0 && contentText) {
    const inlineMatches = contentText.match(/[#＃]([^\s#＃]+)/g);
    inlineMatches?.forEach((token) => {
      const normalised = normaliseHashtag(token);
      if (normalised) {
        hashtagSet.add(normalised);
      }
    });
  }
  return Array.from(hashtagSet);
}

function collectPostImages(
  element: HTMLElement,
  title: string,
  postId: string
): PostItem['content']['images'] {
  const seen = new Set<string>();
  const results: PostItem['content']['images'] = [];
  element.querySelectorAll<HTMLImageElement>('img').forEach((img, index) => {
    const url =
      img.getAttribute('src') ?? img.getAttribute('data-src') ?? img.getAttribute('data-origin-src');
    if (!url || url.startsWith('data:')) {
      return;
    }
    if (seen.has(url)) {
      return;
    }
    if (/avatar|icon|logo|badge|button|placeholder|emoji|watermark/i.test(url)) {
      return;
    }
    seen.add(url);
    const filename = `${slugify(title)}-${index}.jpg`;
    results.push({
      id: `${postId}-image-${index}`,
      remoteUrl: url,
      filename,
      status: 'pending',
      lastUpdated: Date.now()
    });
  });
  return results;
}

function getCanonicalUrl(): string {
  try {
    const url = new URL(window.location.href);
    // 保留完整的URL，包括查询参数，但去掉hash
    return `${url.origin}${url.pathname}${url.search}`;
  } catch {
    return window.location.href.split('#')[0];
  }
}

async function requestInitialState(): Promise<CollectorState & { folders: Array<{ id: string; name: string }> }> {
  const state = await sendRuntimeMessage<BackgroundStateResponse>({
    type: MessageType.RequestState
  });
  return {
    enabled: state.collectorEnabled,
    cacheSize: state.cacheSize,
    folders: state.folders || []
  };
}

function extractPostFromElement(element: HTMLElement): PostItem | null {
  if (!element) {
    return null;
  }

  const id =
    element.getAttribute('data-note-id') ??
    element.getAttribute('data-id') ??
    element.dataset?.noteId ??
    extractNoteIdFromUrl(window.location.href) ??
    nanoid();

  const titleSelectors = ['.title', '.note-title', '[class*="title"]', 'h1', 'h2'];
  let title =
    pickFirstText(element, titleSelectors) ??
    getMetaContent('property', 'og:title') ??
    getDocumentTitleFallback() ??
    '未命名帖子';

  const authorSelectors = [
    '.author-wrapper .info .name',
    '.author-wrapper .info',
    '.author .name',
    '.author .info',
    '.nickname',
    '.user-name',
    '.userInfo .name',
    '[rel="author"]',
    '[class*="user"] [class*="name"]'
  ];
  const author =
    pickFirstText(element, authorSelectors) ?? getMetaContent('name', 'author') ?? undefined;

  const contentSelectors = [
    '.desc',
    '.note-desc',
    '.note-content',
    '[class*="desc"]',
    '[class*="content"]',
    'article'
  ];
  let contentText = pickFirstText(element, contentSelectors) ?? '';
  if (!contentText) {
    const metaDescription =
      getMetaContent('property', 'og:description') ?? getMetaContent('name', 'description');
    if (metaDescription) {
      contentText = metaDescription;
    }
  }
  contentText = contentText.trim();

  const tags = collectHashtags(element, contentText);
  const images = collectPostImages(element, title, id);
  const canonicalUrl = getCanonicalUrl();

  return {
    id,
    folderId: '', // 将在保存时设置
    meta: {
      id,
      title,
      author,
      tags,
      url: canonicalUrl
    },
    content: {
      text: contentText,
      html: element.innerHTML,
      images
    },
    createdAt: Date.now(),
    updatedAt: Date.now(),
    parseStatus: 'unparsed',
    places: [],
    candidates: []
  };
}

function isNoteDetailPage(): boolean {
  return NOTE_URL_REGEX.test(window.location.pathname);
}

function findDetailRoot(): HTMLElement | null {
  const selectors = ['#noteContainer', '.note-container', '[data-note-id]', '[class*="note"]'];
  for (const selector of selectors) {
    const candidate = document.querySelector<HTMLElement>(selector);
    if (!candidate) {
      continue;
    }
    if (candidate.querySelector('.title, .note-title, h1, h2')) {
      return candidate;
    }
  }
  return null;
}

async function showFolderSelector(): Promise<string | null> {
  return new Promise((resolve) => {
    const folders = requestInitialState().then((state) => state.folders || []);
    const overlay = document.createElement('div');
    overlay.style.cssText =
      'position:fixed;inset:0;background:rgba(0,0,0,0.5);z-index:999999;display:flex;align-items:center;justify-content:center';
    const dialog = document.createElement('div');
    dialog.style.cssText =
      'background:white;border-radius:12px;padding:24px;max-width:400px;width:90%;box-shadow:0 20px 60px rgba(0,0,0,0.3)';
    dialog.innerHTML = '<h3 style="margin:0 0 16px;font-size:16px;font-weight:600">选择文件夹</h3><div id="folder-list" style="max-height:300px;overflow-y:auto"></div><button id="cancel-btn" style="margin-top:16px;padding:8px 16px;border:none;background:#f0f0f0;border-radius:6px;cursor:pointer">取消</button>';
    overlay.appendChild(dialog);
    document.body.appendChild(overlay);

    const cancelBtn = dialog.querySelector('#cancel-btn') as HTMLButtonElement;
    const folderList = dialog.querySelector('#folder-list') as HTMLDivElement;

    folders.then((foldersList) => {
      if (foldersList.length === 0) {
        resolve(null);
        document.body.removeChild(overlay);
        return;
      }
      foldersList.forEach((folder: { id: string; name: string }) => {
        const item = document.createElement('div');
        item.style.cssText =
          'padding:12px;border-radius:8px;cursor:pointer;margin-bottom:8px;transition:background 0.2s';
        item.textContent = folder.name;
        item.addEventListener('mouseenter', () => {
          item.style.background = '#f5f5f5';
        });
        item.addEventListener('mouseleave', () => {
          item.style.background = 'transparent';
        });
        item.addEventListener('click', () => {
          resolve(folder.id);
          document.body.removeChild(overlay);
        });
        folderList.appendChild(item);
      });
    });

    cancelBtn.addEventListener('click', () => {
      resolve(null);
      document.body.removeChild(overlay);
    });
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) {
        resolve(null);
        document.body.removeChild(overlay);
      }
    });
  });
}

function createCollectButton(target: HTMLElement): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'kiwi-pin-detail-btn';
  button.textContent = '+Pin';
  button.title = '添加到 Kiwi Pin 收藏夹';
  button.addEventListener('click', async (event) => {
    event.preventDefault();
    event.stopPropagation();
    const post = extractPostFromElement(target);
    if (!post) {
      showToast('未能识别帖子内容，请尝试刷新页面。');
      return;
    }
    try {
      const folderId = await showFolderSelector();
      if (folderId === null) {
        return; // 用户取消
      }
      await sendRuntimeMessage({
        type: MessageType.SavePost,
        payload: { post, folderId }
      });
      showToast('已添加到 Kiwi Pin');
    } catch (error) {
      console.error(error);
      showToast(error instanceof Error ? error.message : '保存失败');
    }
  });
  return button;
}

function attachDetailPageButton(enabled: boolean) {
  if (!enabled || !isNoteDetailPage()) {
    return;
  }
  const detailRoot = findDetailRoot();
  if (!detailRoot) {
    return;
  }
  if (
    detailRoot.getAttribute(DETAIL_COLLECTOR_FLAG) === 'true' ||
    detailRoot.querySelector('.kiwi-pin-detail-btn-wrapper')
  ) {
    detailRoot.setAttribute(DETAIL_COLLECTOR_FLAG, 'true');
    return;
  }

  const wrapper = document.createElement('div');
  wrapper.className = 'kiwi-pin-detail-btn-wrapper';
  wrapper.setAttribute(DETAIL_WRAPPER_ATTRIBUTE, 'true');
  const button = createCollectButton(detailRoot);
  wrapper.appendChild(button);
  
  // 创建 tooltip 并添加到 body，确保在最上层
  const tooltip = document.createElement('div');
  tooltip.className = 'kiwi-pin-detail-tooltip';
  tooltip.textContent = '添加到 Kiwi Pin 收藏夹';
  document.body.appendChild(tooltip);
  
  // 处理 hover 显示 tooltip
  let hoverTimeout: NodeJS.Timeout | null = null;
  const updateTooltipPosition = () => {
    const rect = button.getBoundingClientRect();
    // 先获取 tooltip 的尺寸（如果已显示）
    tooltip.style.visibility = 'hidden';
    tooltip.style.display = 'block';
    tooltip.style.opacity = '0';
    const tooltipRect = tooltip.getBoundingClientRect();
    const tooltipHeight = tooltipRect.height || 32; // 默认高度约 32px
    tooltip.style.left = `${rect.left + rect.width / 2}px`;
    tooltip.style.top = `${rect.top - tooltipHeight - 10}px`;
    tooltip.style.visibility = 'visible';
  };
  
  const showTooltip = () => {
    if (hoverTimeout) {
      clearTimeout(hoverTimeout);
      hoverTimeout = null;
    }
    // 先设置位置
    updateTooltipPosition();
    // 然后显示
    requestAnimationFrame(() => {
      tooltip.style.opacity = '1';
      tooltip.style.transform = 'translateX(-50%) translateY(0)';
    });
  };
  
  const hideTooltip = () => {
    tooltip.style.opacity = '0';
    tooltip.style.transform = 'translateX(-50%) translateY(4px)';
    hoverTimeout = setTimeout(() => {
      tooltip.style.display = 'none';
    }, 200);
  };
  
  wrapper.addEventListener('mouseenter', showTooltip);
  wrapper.addEventListener('mouseleave', hideTooltip);
  
  // 滚动时更新 tooltip 位置
  const handleScroll = () => {
    if (tooltip.style.display === 'block' && tooltip.style.opacity === '1') {
      updateTooltipPosition();
    }
  };
  window.addEventListener('scroll', handleScroll, true);
  
  // 当 wrapper 被移除时，也移除 tooltip
  const observer = new MutationObserver(() => {
    if (!document.body.contains(wrapper)) {
      if (document.body.contains(tooltip)) {
        document.body.removeChild(tooltip);
      }
      observer.disconnect();
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });

  const targetNode = detailRoot.querySelector('#detail-title');
  if (targetNode?.parentElement) {
    targetNode.parentElement.insertBefore(wrapper, targetNode.nextSibling);
  }

  detailRoot.setAttribute(DETAIL_COLLECTOR_FLAG, 'true');
}

function attachCollectButtons(enabled: boolean) {
  if (!enabled) {
    return;
  }
  attachDetailPageButton(enabled);
}

function showToast(text: string) {
  const el = document.createElement('div');
  el.className = 'kiwi-pin-toast';
  el.textContent = text;
  document.body.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(6px)';
  }, 2400);
  setTimeout(() => {
    el.remove();
  }, 3000);
}

const observer = new MutationObserver((_mutations, obs) => {
  const enabled = obs === observer ? currentEnabled : true;
  attachCollectButtons(enabled);
});

let currentEnabled = true;

function setupObserver(enabled: boolean) {
  currentEnabled = enabled;
  if (enabled) {
    observer.observe(document.body, {
      childList: true,
      subtree: true
    });
    attachCollectButtons(enabled);
  } else {
    observer.disconnect();
    document.querySelectorAll<HTMLElement>(`[${DETAIL_COLLECTOR_FLAG}="true"]`).forEach((detail) => {
      detail.removeAttribute(DETAIL_COLLECTOR_FLAG);
    });
    document
      .querySelectorAll<HTMLElement>(`[${DETAIL_WRAPPER_ATTRIBUTE}="true"]`)
      .forEach((wrapper) => wrapper.remove());
  }
}

type DockSide = 'left' | 'right';

type FloatingPosition = {
  side: DockSide;
  top: number;
};

const POSITION_STORAGE_KEY = 'kiwi-pin-floating-position';
const FLOATING_MARGIN = 24;
const DOCK_OFFSET = 0;
const DEFAULT_FAB_HEIGHT = 96;

function loadSavedPosition(): FloatingPosition {
  if (typeof window === 'undefined') {
    return { side: 'right', top: 240 };
  }
  try {
    const raw = localStorage.getItem(POSITION_STORAGE_KEY);
    if (!raw) {
      return {
        side: 'right',
        top: Math.max(FLOATING_MARGIN, window.innerHeight - 180)
      };
    }
    const parsed = JSON.parse(raw) as FloatingPosition;
    if (parsed?.side === 'left' || parsed?.side === 'right') {
      const safeTop = Number.isFinite(parsed.top) ? parsed.top : 240;
      return {
        side: parsed.side,
        top: clampTop(safeTop, DEFAULT_FAB_HEIGHT)
      };
    }
    return { side: 'right', top: 240 };
  } catch (error) {
    console.warn('Failed to load Kiwi Pin position', error);
    return { side: 'right', top: 240 };
  }
}

function savePosition(position: FloatingPosition) {
  try {
    localStorage.setItem(POSITION_STORAGE_KEY, JSON.stringify(position));
  } catch (error) {
    console.warn('Failed to persist Kiwi Pin position', error);
  }
}

function clampTop(top: number, height: number) {
  if (typeof window === 'undefined') return top;
  const maxTop = Math.max(FLOATING_MARGIN, window.innerHeight - height - FLOATING_MARGIN);
  return Math.min(Math.max(top, FLOATING_MARGIN), maxTop);
}

const FloatingControls: React.FC = () => {
  const [state, setState] = useState<CollectorState>({ enabled: true, cacheSize: 0 });
  const [busy, setBusy] = useState(false);
  const [position, setPosition] = useState<FloatingPosition>(() => loadSavedPosition());
  const [dragging, setDragging] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [dragPosition, setDragPosition] = useState<{ top: number; left: number } | null>(null);
  const dragMetaRef = useRef<{
    offsetX: number;
    offsetY: number;
    height: number;
    width: number;
    latestTop: number;
    latestLeft: number;
    moved: boolean;
  } | null>(null);
  const fabRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const justDraggedRef = useRef(false);

  useEffect(() => {
    void requestInitialState()
      .then((initial) => {
        setState(initial);
        setupObserver(initial.enabled);
      })
      .catch((error) => {
        console.error(error);
        setupObserver(true);
      });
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
      if (typeof enabled !== 'boolean' || enabled === currentEnabled) {
        return;
      }
      setupObserver(enabled);
      setState((prev) => ({ ...prev, enabled }));
    };
    chrome.runtime.onMessage.addListener(handleMessage);
    return () => {
      chrome.runtime.onMessage.removeListener(handleMessage);
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const rect = fabRef.current?.getBoundingClientRect();
    if (!rect) return;
    setPosition((prev) => {
      const nextTop = clampTop(prev.top, rect.height || DEFAULT_FAB_HEIGHT);
      if (nextTop === prev.top) return prev;
      return { ...prev, top: nextTop };
    });
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleResize = () => {
      setPosition((prev) => {
        const height = fabRef.current?.getBoundingClientRect().height ?? 96;
        const nextTop = clampTop(prev.top, height);
        if (nextTop === prev.top) return prev;
        const next = { ...prev, top: nextTop };
        savePosition(next);
        return next;
      });
    };
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node | null;
      const path =
        typeof event.composedPath === 'function'
          ? (event.composedPath() as EventTarget[])
          : [];
      const clickedInside =
        (target && (fabRef.current?.contains(target) || menuRef.current?.contains(target))) ||
        (fabRef.current !== null && path.includes(fabRef.current)) ||
        (menuRef.current !== null && path.includes(menuRef.current));
      if (clickedInside) {
        return;
      }
      setMenuOpen(false);
    };
    window.addEventListener('mousedown', handleClickOutside);
    return () => {
      window.removeEventListener('mousedown', handleClickOutside);
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    savePosition(position);
  }, [position.side, position.top]);

  const toggle = useCallback(async () => {
    if (justDraggedRef.current) {
      justDraggedRef.current = false;
      return;
    }
    setBusy(true);
    const next = !state.enabled;
    try {
      await sendRuntimeMessage({
        type: MessageType.ToggleCollector,
        payload: { enabled: next }
      });
      setState((prev) => ({ ...prev, enabled: next }));
      setupObserver(next);
    } catch (error) {
      console.error(error);
      showToast(error instanceof Error ? error.message : '切换失败');
    } finally {
      setBusy(false);
    }
  }, [state.enabled]);

  const openDashboard = useCallback(async () => {
    await sendRuntimeMessage({ type: MessageType.OpenDashboard });
  }, []);

  const openOptions = useCallback(() => {
    if (chrome.runtime?.openOptionsPage) {
      chrome.runtime.openOptionsPage();
      return;
    }
    void sendRuntimeMessage({ type: MessageType.OpenOptions });
  }, []);

  const refreshCacheSize = useCallback(async () => {
    const size = await sendRuntimeMessage<number>({ type: MessageType.GetCacheSize });
    setState((prev) => ({ ...prev, cacheSize: size }));
  }, []);

  const logoUrl = useMemo(() => chrome.runtime.getURL('icons/icon_48.png'), []);

  const handlePointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (target.closest('.kiwi-pin-fab__menu')) {
      return;
    }
    const rect = fabRef.current?.getBoundingClientRect();
    if (!rect) {
      return;
    }
    setMenuOpen(false);
    justDraggedRef.current = false;
    dragMetaRef.current = {
      offsetX: event.clientX - rect.left,
      offsetY: event.clientY - rect.top,
      height: rect.height,
      width: rect.width,
      latestTop: rect.top,
      latestLeft: rect.left,
      moved: false
    };
    setDragging(false);

    const handlePointerMove = (moveEvent: PointerEvent) => {
      const meta = dragMetaRef.current;
      if (!meta) return;
      const nextTop = clampTop(moveEvent.clientY - meta.offsetY, meta.height || DEFAULT_FAB_HEIGHT);
      const nextLeft = moveEvent.clientX - meta.offsetX;
      meta.latestTop = nextTop;
      meta.latestLeft = nextLeft;
      meta.moved = true;
      justDraggedRef.current = true;
      moveEvent.preventDefault();
      setDragging(true);
      setDragPosition({ top: nextTop, left: nextLeft });
    };

    const handlePointerUp = () => {
      const meta = dragMetaRef.current;
      dragMetaRef.current = null;
      window.removeEventListener('pointermove', handlePointerMove);
      const didMove = meta?.moved ?? false;
      setDragPosition(null);
      setDragging(false);
      if (!meta || !didMove) {
        justDraggedRef.current = false;
        return;
      }
      const centerX = (meta.latestLeft ?? 0) + meta.width / 2;
      const side: DockSide = centerX > window.innerWidth / 2 ? 'right' : 'left';
      const finalTop = clampTop(meta.latestTop, meta.height || DEFAULT_FAB_HEIGHT);
      setPosition({ side, top: finalTop });
      justDraggedRef.current = true;
      // clear flag shortly after to avoid indefinite suppression if user doesn't click
      setTimeout(() => {
        justDraggedRef.current = false;
      }, 0);
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp, { once: true });
    window.addEventListener('pointercancel', handlePointerUp, { once: true });
  }, []);

  const menuVisible = menuOpen && !dragging;

  const fabStyle = useMemo<React.CSSProperties>(() => {
    if (dragPosition) {
      return {
        top: `${dragPosition.top}px`,
        left: `${dragPosition.left}px`
      };
    }
    const base: React.CSSProperties = {
      top: `${position.top}px`
    };
    if (position.side === 'right') {
      base.right = `${DOCK_OFFSET}px`;
      base.left = 'auto';
    } else {
      base.left = `${DOCK_OFFSET}px`;
      base.right = 'auto';
    }
    return base;
  }, [dragPosition, position.side, position.top]);

  return (
    <div className="kiwi-pin-container">
      <div
        ref={fabRef}
        className={[
          'kiwi-pin-fab',
          `kiwi-pin-fab--dock-${position.side}`,
          state.enabled ? 'kiwi-pin-fab--enabled' : 'kiwi-pin-fab--disabled',
          dragging ? 'kiwi-pin-fab--dragging' : 'kiwi-pin-fab--docked'
        ]
          .filter(Boolean)
          .join(' ')}
        style={fabStyle}
        onPointerDown={handlePointerDown}
        onPointerEnter={() => setMenuOpen(true)}
      >
        <button
          className="kiwi-pin-fab__button"
          onClick={toggle}
          disabled={busy}
          title={state.enabled ? '点击关闭 Kiwi Pin' : '点击开启 Kiwi Pin'}
          type="button"
        >
          <img className="kiwi-pin-fab__logo" src={logoUrl} alt="Kiwi Pin" />
          <span className="kiwi-pin-fab__indicator" aria-hidden="true" />
        </button>
        <div
          ref={menuRef}
          className={[
            'kiwi-pin-fab__menu',
            menuVisible ? 'kiwi-pin-fab__menu--visible' : ''
          ]
            .filter(Boolean)
            .join(' ')}
          onPointerEnter={() => setMenuOpen(true)}
        >
          <div className="kiwi-pin-fab__menu-header">
            <span>{state.enabled ? 'Kiwi Pin 已开启' : 'Kiwi Pin 已关闭'}</span>
            <div className="kiwi-pin-fab__menu-meta">
              <div
                className="kiwi-pin-fab__menu-settings"
                onClick={openOptions}
                aria-label="打开设置中心"
              >
                <Settings className="h-3 w-3" aria-hidden="true" />
              </div>
            </div>
          </div>
          <nav className="kiwi-pin-fab__menu-actions">
          <div className="kiwi-pin-fab__section">
            <button type="button" onClick={openDashboard}>
              收藏夹
            </button>
          </div>
          <div className="kiwi-pin-fab__section">
            <button type="button" onClick={refreshCacheSize}>
              刷新缓存大小 {(state.cacheSize / (1024 * 1024)).toFixed(1)}MB
            </button>
          </div>
          </nav>
        </div>
      </div>
    </div>
  );
};

function mount() {
  const containerId = 'kiwi-pin-root';
  if (document.getElementById(containerId)) return;

  const host = document.createElement('div');
  host.id = containerId;
  host.style.zIndex = String(Number.MAX_SAFE_INTEGER);
  host.style.pointerEvents = 'auto';
  host.style.contain = 'layout style paint';
  const shadow = host.attachShadow({ mode: 'open' });
  const mountPoint = document.createElement('div');
  shadow.appendChild(mountPoint);

  const style = document.createElement('link');
  style.rel = 'stylesheet';
  style.href = chrome.runtime.getURL('content/style.css');
  shadow.appendChild(style);

  const root = createRoot(mountPoint);
  root.render(<FloatingControls />);

  document.body.appendChild(host);
}

mount();

