import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ReactDOM from 'react-dom/client';
import '../../styles/tailwind.css';
import 'mapbox-gl/dist/mapbox-gl.css';
import { useCollectionStore } from '../../store/useCollectionStore';
import { useConfigStore } from '../../store/useConfigStore';
import { useFolderStore } from '../../store/useFolderStore';
import type { Folder } from '../../types/folder';
import type {
  ParsedPlace,
  PlaceCandidate,
  PostFilter,
  PostItem,
  PostParseResult
} from '../../types/post';
import { MessageType } from '../../types/messages';
import { initMap, createMarker } from '../../services/map';
import { sendRuntimeMessage } from '../../utils/runtime';
import mapboxgl from 'mapbox-gl';
import { Settings, Trash2, X, ArrowLeft, Navigation } from 'lucide-react';

type ReviewPlaceDraft = {
  id: string;
  base: ParsedPlace;
  suggestions: PlaceCandidate[];
  selection: PlaceCandidate | null;
  loading: boolean;
  error?: string;
};

type ReviewPostDraft = {
  postId: string;
  error?: string;
  places: ReviewPlaceDraft[];
};

function uniqueCandidates(candidates: PlaceCandidate[]): PlaceCandidate[] {
  const map = new Map<string, PlaceCandidate>();
  candidates.forEach((candidate) => {
    if (!candidate?.id) return;
    if (!map.has(candidate.id)) {
      map.set(candidate.id, candidate);
    }
  });
  return Array.from(map.values());
}

function getGoogleMapsNavigationUrl(lat: number, lng: number): string {
  // 使用坐标作为目的地，确保导航准确性
  // Google Maps导航URL格式: https://www.google.com/maps/dir/?api=1&destination=lat,lng
  const destination = `${lat},${lng}`;
  return `https://www.google.com/maps/dir/?api=1&destination=${destination}`;
}

const DashboardApp: React.FC = () => {
  const {
    posts,
    init: initCollection,
    applyParseResults,
    setParseStatus,
    filter,
    setFilter,
    removePost,
    removePlace
  } = useCollectionStore();
  const { config, init: initConfig } = useConfigStore();
  const { folders, init: initFolders, createFolder, updateFolder, deleteFolder } = useFolderStore();
  const [view, setView] = useState<'folders' | 'folder-content'>('folders');
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'posts' | 'places'>('posts');
  const [selected, setSelected] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [showMissingKeys, setShowMissingKeys] = useState(false);
  const [mapReady, setMapReady] = useState(false);
  const [showFolderDialog, setShowFolderDialog] = useState(false);
  const [editingFolder, setEditingFolder] = useState<Folder | null>(null);
  const [newFolderName, setNewFolderName] = useState('');
  const mapRef = useRef<HTMLDivElement | null>(null);
  const mapInstance = useRef<mapboxgl.Map | null>(null);
  const markersRef = useRef<mapboxgl.Marker[]>([]);
  const [reviewDraft, setReviewDraft] = useState<ReviewPostDraft[] | null>(null);
  const [pendingParseIds, setPendingParseIds] = useState<string[]>([]);

  const hasLLMKey = Boolean(config.llm.apiKey?.trim());
  const hasMapboxToken = Boolean(config.map.mapboxToken?.trim());
  const hasGoogleKey = Boolean(config.map.googleApiKey?.trim());
  const missingKeys: string[] = [];
  if (!hasLLMKey) {
    missingKeys.push('LLM API Key');
  }
  if (!hasMapboxToken) {
    missingKeys.push('Mapbox Access Token');
  }
  if (!hasGoogleKey) {
    missingKeys.push('Google Places API Key');
  }

  useEffect(() => {
    void initCollection();
    void initConfig();
    void initFolders();
  }, [initCollection, initConfig, initFolders]);

  const handleFolderClick = (folderId: string) => {
    setCurrentFolderId(folderId);
    setView('folder-content');
    setSelected([]); // 清空选择
  };

  const handleBackToFolders = () => {
    setView('folders');
    setCurrentFolderId(null);
    setSelected([]);
  };

  useEffect(() => {
    if (missingKeys.length === 0 && showMissingKeys) {
      setShowMissingKeys(false);
    }
  }, [missingKeys.length, showMissingKeys]);

  const openOptionsPage = () => {
    if (typeof chrome !== 'undefined' && chrome.runtime?.openOptionsPage) {
      chrome.runtime.openOptionsPage();
      return;
    }
    const optionsUrl =
      typeof chrome !== 'undefined' && chrome.runtime?.getURL
        ? chrome.runtime.getURL('src/pages/options/index.html')
        : 'src/pages/options/index.html';
    window.open(optionsUrl, '_blank', 'noopener');
  };

  useEffect(() => {
    if (!mapRef.current || mapInstance.current || !config.map.mapboxToken || view !== 'folder-content' || !currentFolderId) {
      return;
    }

    let cancelled = false;

    void initMap(config, mapRef.current)
      .then((map) => {
        if (cancelled) {
          if ('remove' in map) {
            (map as mapboxgl.Map).remove();
          }
          return;
        }
        mapInstance.current = map;
        if ('addControl' in map) {
          // Mapbox
          const mapboxMap = map as mapboxgl.Map;
          mapboxMap.addControl(new mapboxgl.NavigationControl({ visualizePitch: true }), 'top-right');
          if (mapboxMap.isStyleLoaded()) {
            setMapReady(true);
          } else {
            mapboxMap.once('load', () => setMapReady(true));
          }
        } else {
          // Google Maps - already handled by initMap
          setMapReady(true);
        }
      })
      .catch((error) => {
        console.error('初始化地图失败', error);
      });

    return () => {
      cancelled = true;
    };
  }, [config.map, view, currentFolderId]);

  useEffect(() => {
    if ((!config.map.mapboxToken || view !== 'folder-content') && mapInstance.current) {
      markersRef.current.forEach((marker) => marker.remove());
      markersRef.current = [];
      if ('remove' in mapInstance.current) {
        (mapInstance.current as mapboxgl.Map).remove();
      }
      mapInstance.current = null;
      setMapReady(false);
    }
  }, [config.map.mapboxToken, view]);

  const currentFolderPosts = useMemo(() => {
    if (!currentFolderId) return [];
    return posts.filter((post) => post.folderId === currentFolderId);
  }, [posts, currentFolderId]);

  // 计算每个文件夹的统计信息
  const folderStats = useMemo(() => {
    const stats: Record<string, { posts: number; places: number }> = {};
    folders.forEach((folder) => {
      const folderPosts = posts.filter((post) => post.folderId === folder.id);
      const totalPlaces = folderPosts.reduce((sum, post) => sum + post.places.length, 0);
      stats[folder.id] = {
        posts: folderPosts.length,
        places: totalPlaces
      };
    });
    return stats;
  }, [folders, posts]);

  useEffect(() => {
    return () => {
      markersRef.current.forEach((marker) => marker.remove());
      mapInstance.current?.remove();
      markersRef.current = [];
      mapInstance.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapInstance.current;
    if (!map || !mapReady) {
      return;
    }

    markersRef.current.forEach((marker) => marker.remove());
    markersRef.current = [];

    const entries = currentFolderPosts.flatMap((post) =>
      post.places.map((place) => ({ post, place }))
    );
    const validEntries = entries.filter(
      ({ place }) => place.lat !== undefined && place.lng !== undefined
    );

    if (validEntries.length === 0) {
      map.jumpTo({
        center: [config.map.defaultCenter.lng, config.map.defaultCenter.lat],
        zoom: config.map.defaultZoom
      });
      return;
    }

    validEntries.forEach(({ post, place }) => {
      const marker = createMarker(map, {
        lat: place.lat!,
        lng: place.lng!
      });
      const descriptionHtml = place.description
        ? `<p style="margin:0 0 4px;font-size:12px;color:#475569">${place.description}</p>`
        : place.note
        ? `<p style="margin:0 0 4px;font-size:12px;color:#64748b">${place.note}</p>`
        : '';
      const postTitleHtml = post.meta.url
        ? `<a href="${post.meta.url}" target="_blank" rel="noopener noreferrer" style="color:#475569;text-decoration:none;border-bottom:1px solid #475569;transition:color 0.2s" onmouseover="this.style.color='#88c06a';this.style.borderBottomColor='#88c06a'" onmouseout="this.style.color='#475569';this.style.borderBottomColor='#475569'">${post.meta.title}</a>`
        : `<p style="margin:0 0 4px;font-size:12px;color:#475569">${post.meta.title}</p>`;
      const navUrl = getGoogleMapsNavigationUrl(place.lat!, place.lng!);
      const popup = new mapboxgl.Popup({
        closeButton: false,
        closeOnClick: false,
        offset: 0,
        anchor: 'top'
      }).setHTML(
        `<div style="max-width:240px;padding-top:15px">
          <h4 style="margin:0 0 4px;font-size:14px">${place.name}</h4>
          ${postTitleHtml}
          ${descriptionHtml}
          <p style="margin:0;font-size:12px;color:#64748b">${place.formattedAddress ?? ''}</p>
          <a href="${navUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-flex;align-items:center;gap:4px;margin-top:8px;padding:6px 12px;background:#88c06a;color:white;text-decoration:none;border-radius:6px;font-size:12px;font-weight:500;transition:background 0.2s" onmouseover="this.style.background='#7ab05a'" onmouseout="this.style.background='#88c06a'">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0">
              <polygon points="3 11 22 2 13 21 11 13 3 11"></polygon>
            </svg>
            导航
          </a>
        </div>`
      );
      
      marker.setPopup(popup);
      
      const markerElement = marker.getElement();
      markerElement.style.cursor = 'pointer';
      markerElement.style.zIndex = '1000';
      
      let hoverTimeout: NodeJS.Timeout | null = null;
      let isHovering = false;
      
      const showPopup = () => {
        isHovering = true;
        if (hoverTimeout) {
          clearTimeout(hoverTimeout);
          hoverTimeout = null;
        }
        if (!popup.isOpen()) {
          popup.addTo(map);
        }
      };
      
      const hidePopupDelayed = () => {
        isHovering = false;
        if (hoverTimeout) {
          clearTimeout(hoverTimeout);
        }
        hoverTimeout = setTimeout(() => {
          // 检查是否还在 hover 状态
          if (!isHovering && popup.isOpen()) {
            popup.remove();
          }
        }, 300);
      };
      
      // Marker hover 事件
      markerElement.addEventListener('mouseenter', showPopup);
      markerElement.addEventListener('mouseleave', hidePopupDelayed);
      
      // Popup hover 事件 - 在 popup 打开时绑定
      const bindPopupEvents = () => {
        const popupElement = popup.getElement();
        if (popupElement) {
          // 确保 popup 可以接收鼠标事件
          popupElement.style.pointerEvents = 'auto';
          popupElement.style.zIndex = '1001';
          
          // 绑定事件（每次打开都重新绑定，因为 popup 可能被移除和重新创建）
          const handlePopupEnter = () => {
            isHovering = true;
            if (hoverTimeout) {
              clearTimeout(hoverTimeout);
              hoverTimeout = null;
            }
          };
          
          const handlePopupLeave = () => {
            hidePopupDelayed();
          };
          
          popupElement.addEventListener('mouseenter', handlePopupEnter);
          popupElement.addEventListener('mouseleave', handlePopupLeave);
        }
      };
      
      // 当 popup 打开时绑定事件
      popup.on('open', bindPopupEvents);
      
      markersRef.current.push(marker);
    });

    if (validEntries.length === 1) {
      const [{ place }] = validEntries;
      map.flyTo({
        center: [place.lng!, place.lat!],
        zoom: Math.max(config.map.defaultZoom, 12),
        essential: true
      });
      return;
    }

    const bounds = new mapboxgl.LngLatBounds();
    validEntries.forEach(({ place }) => {
      bounds.extend([place.lng!, place.lat!]);
    });
    map.fitBounds(bounds, {
      padding: 60,
      maxZoom: 14,
      duration: 0
    });
  }, [currentFolderPosts, config.map, mapReady]);

  const filteredPosts = useMemo(() => {
    return currentFolderPosts.filter((post) => {
      if (filter.query) {
        const q = filter.query.toLowerCase();
        const matched =
          post.meta.title.toLowerCase().includes(q) ||
          post.meta.tags.some((tag) => tag.toLowerCase().includes(q)) ||
          (post.meta.author ?? '').toLowerCase().includes(q);
        if (!matched) return false;
      }
      if (filter.status && filter.status !== 'all') {
        if (post.parseStatus !== filter.status) return false;
      }
      return true;
    });
  }, [currentFolderPosts, filter]);

  const postsById = useMemo(() => {
    return posts.reduce<Record<string, PostItem>>((acc, post) => {
      acc[post.id] = post;
      return acc;
    }, {});
  }, [posts]);

  const parseInReview = reviewDraft !== null;

  const createReviewDraft = useCallback((results: PostParseResult[]): ReviewPostDraft[] => {
    return results.map((result) => ({
      postId: result.postId,
      error: result.error,
      places: result.places.map((place) => ({
        id: place.id,
        base: place,
        suggestions: [],
        selection: null,
        loading: false
      }))
    }));
  }, []);

  const toggleSelected = (postId: string, selectedState: boolean) => {
    setSelected((current) => {
      if (selectedState) {
        return current.includes(postId) ? current : [...current, postId];
      }
      return current.filter((id) => id !== postId);
    });
  };

  const onParse = async () => {
    const targets = selected;
    if (targets.length === 0) return;
    if (missingKeys.length > 0) {
      setShowMissingKeys(true);
      return;
    }
    setLoading(true);
    await setParseStatus(targets, 'parsing');
    setPendingParseIds(targets);
    try {
      const response = await sendRuntimeMessage<{ results: PostParseResult[] }>({
        type: MessageType.ParsePosts,
        payload: { postIds: targets }
      });
      const draft = createReviewDraft(response.results);
      setReviewDraft(draft);
      setSelected([]);
    } catch (error) {
      console.error(error);
      await setParseStatus(targets, 'failed');
      setPendingParseIds([]);
    } finally {
      setLoading(false);
    }
  };

  const updatePlaceDraft = useCallback(
    (
      postId: string,
      placeId: string,
      updater: (place: ReviewPlaceDraft) => ReviewPlaceDraft
    ) => {
      setReviewDraft((current) => {
        if (!current) {
          return current;
        }
        return current.map((postDraft) => {
          if (postDraft.postId !== postId) {
            return postDraft;
          }
          return {
            ...postDraft,
            places: postDraft.places.map((place) =>
              place.id === placeId ? updater(place) : place
            )
          };
        });
      });
    },
    []
  );

  const handleSearchPlace = useCallback(
    async (postId: string, placeId: string, place: ParsedPlace) => {
      const trimmed = place.name.trim();
      if (!trimmed) return;
      updatePlaceDraft(postId, placeId, (place) => ({
        ...place,
        loading: true,
        error: undefined
      }));
      try {
        const contextSet = new Set<string>();
        [place.city, place.region, place.country].forEach((item) => {
          if (item) contextSet.add(item);
        });
        (place.context ?? []).forEach((item) => {
          if (item) contextSet.add(item);
        });
        const englishAlias = place.englishAlias?.trim();
        if (englishAlias) {
          contextSet.add(englishAlias);
        }
        if (place.note) {
          place.note
            .split(/[\s,/、，；;|]+/)
            .map((item) => item.trim())
            .filter(Boolean)
            .slice(0, 4)
            .forEach((item) => contextSet.add(item));
        }
        if (place.description) {
          place.description
            .split(/[\s,/、，；;|]+/)
            .map((item) => item.trim())
            .filter(Boolean)
            .slice(0, 4)
            .forEach((item) => contextSet.add(item));
        }
        const context = Array.from(contextSet).filter(Boolean);
        const suggestions = await sendRuntimeMessage<PlaceCandidate[]>({
          type: MessageType.SearchMapPOI,
          payload: {
            query: trimmed,
            country: place.country,
            region: place.region,
            city: place.city,
            context: context.length > 0 ? context : undefined,
            englishAlias
          }
        });
        updatePlaceDraft(postId, placeId, (place) => ({
          ...place,
          loading: false,
          suggestions,
          error: suggestions.length === 0 ? '未找到匹配地点，可尝试调整关键词。' : undefined
        }));
      } catch (error) {
        updatePlaceDraft(postId, placeId, (place) => ({
          ...place,
          loading: false,
          suggestions: [],
          error: error instanceof Error ? error.message : '搜索失败，请稍后重试'
        }));
      }
    },
    [updatePlaceDraft]
  );

  const handleSelectCandidate = useCallback(
    (postId: string, placeId: string, candidate: PlaceCandidate | null) => {
      updatePlaceDraft(postId, placeId, (place) => ({
        ...place,
        selection: candidate
      }));
    },
    [updatePlaceDraft]
  );

  const handleCancelReview = useCallback(async () => {
    if (pendingParseIds.length > 0) {
      await setParseStatus(pendingParseIds, 'unparsed');
    }
    setReviewDraft(null);
    setPendingParseIds([]);
    setSelected([]);
  }, [pendingParseIds, setParseStatus]);

  const handleConfirmReview = useCallback(async () => {
    if (!reviewDraft) return;
    const finalResults: PostParseResult[] = reviewDraft.map((postDraft) => {
      const finalPlaces = postDraft.places
        .filter((placeDraft) => placeDraft.selection)
        .map((placeDraft) => ({
          ...placeDraft.selection!,
          id: placeDraft.selection!.id,
          note: placeDraft.base.note,
          description:
            placeDraft.base.description ??
            placeDraft.selection?.description ??
            placeDraft.base.note,
          source: 'map-search' as const
        }));

      const candidatePool: PlaceCandidate[] = [];
      postDraft.places.forEach((placeDraft) => {
        if (placeDraft.suggestions?.length) {
          candidatePool.push(...placeDraft.suggestions);
        }
        if (placeDraft.selection) {
          candidatePool.push({
            ...placeDraft.selection,
            description:
              placeDraft.base.description ??
              placeDraft.selection.description ??
              placeDraft.base.note
          });
        }
      });

      return {
        postId: postDraft.postId,
        places: finalPlaces,
        candidates: uniqueCandidates(candidatePool),
        error: postDraft.error
      };
    });

    await applyParseResults(finalResults);
    if (pendingParseIds.length > 0) {
      await setParseStatus(pendingParseIds, 'parsed');
    }
    setReviewDraft(null);
    setPendingParseIds([]);
    setSelected([]);
  }, [applyParseResults, pendingParseIds, reviewDraft, setParseStatus]);

  return (
    <>
      <div className="flex h-screen overflow-hidden bg-surface-base text-text-primary">
      <aside className="flex h-full w-[420px] flex-col gap-6 overflow-y-auto border-r border-border-muted bg-surface-card/90 px-7 py-8 backdrop-blur-md">
        <header className="relative">
          <button
            type="button"
            className="absolute right-0 top-0 inline-flex h-9 w-9 items-center justify-center rounded-full border border-border-muted bg-white text-text-secondary transition duration-200 ease-gentle-out hover:border-kiwi-primary/60 hover:text-kiwi-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kiwi-primary/30"
            onClick={openOptionsPage}
            aria-label="打开设置中心"
          >
            <Settings className="h-4 w-4" aria-hidden="true" />
          </button>
          <div className="inline-flex items-center gap-2 rounded-full bg-kiwi-muted px-3 py-1 text-xs font-semibold text-kiwi-primary">
            控制台
          </div>
          <h1 className="mt-3 text-2xl font-semibold tracking-tight text-text-primary">Kiwi Pin 收藏</h1>
          <p className="mt-2 text-sm text-text-secondary">
            管理小红书帖子、批量解析地点，并同步至地图。
          </p>
        </header>

        {view === 'folders' ? (
          <>
            {/* 文件夹列表视图 */}
            <div className="space-y-2 flex-1">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-text-primary">文件夹</h2>
                <button
                  type="button"
                  onClick={() => {
                    setEditingFolder(null);
                    setNewFolderName('');
                    setShowFolderDialog(true);
                  }}
                  className="text-xs text-kiwi-primary hover:text-kiwi-primary/80 font-medium"
                >
                  + 新建
                </button>
              </div>
              <div className="space-y-1 flex-1 overflow-y-auto">
                {folders.map((folder) => {
                  const stats = folderStats[folder.id] || { posts: 0, places: 0 };
                  return (
                    <div
                      key={folder.id}
                      className="group flex items-center gap-2 rounded-lg px-3 py-2 text-sm transition bg-surface-subtle text-text-secondary hover:bg-surface-muted hover:text-text-primary cursor-pointer"
                      onClick={() => handleFolderClick(folder.id)}
                    >
                      <div className="flex-1 min-w-0">
                        <div className="truncate">{folder.name}</div>
                        <div className="text-xs text-text-secondary/70 mt-0.5">
                          {stats.posts} 帖子 · {stats.places} 地点
                        </div>
                      </div>
                      <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditingFolder(folder);
                          setNewFolderName(folder.name);
                          setShowFolderDialog(true);
                        }}
                        className="opacity-70 hover:opacity-100"
                        title="重命名"
                      >
                        <Settings className="h-3 w-3" />
                      </button>
                      {folders.length > 1 && (
                        <button
                          type="button"
                          onClick={async (e) => {
                            e.stopPropagation();
                            if (confirm(`确定要删除文件夹"${folder.name}"吗？`)) {
                              await deleteFolder(folder.id);
                            }
                          }}
                          className="opacity-70 hover:opacity-100"
                          title="删除"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </div>
                  );
                })}
              </div>
            </div>
          </>
        ) : (
          <>
            {/* 文件夹内容视图 */}
            {currentFolderId && (
              <div className="flex flex-col flex-1 min-h-0">
                <div className="flex items-center gap-2 mb-4">
                  <button
                    type="button"
                    onClick={handleBackToFolders}
                    className="inline-flex items-center justify-center h-8 w-8 rounded-lg border border-border-muted bg-white text-text-secondary hover:bg-surface-muted hover:text-text-primary transition"
                    title="返回文件夹列表"
                  >
                    <ArrowLeft className="h-4 w-4" />
                  </button>
                  <h2 className="text-sm font-semibold text-text-primary flex-1 truncate">
                    {folders.find((f) => f.id === currentFolderId)?.name || '未知文件夹'}
                  </h2>
                </div>

                <div className="flex gap-2 mb-4">
                  <button
                    onClick={() => setActiveTab('posts')}
                    className={`flex-1 rounded-xl py-2 text-sm font-medium transition duration-200 ease-gentle-out ${
                      activeTab === 'posts'
                        ? 'bg-kiwi-primary text-white shadow-[0_12px_24px_rgba(136,192,106,0.26)]'
                        : 'bg-surface-subtle text-text-secondary hover:text-text-primary'
                    }`}
                  >
                    帖子列表
                  </button>
                  <button
                    onClick={() => setActiveTab('places')}
                    className={`flex-1 rounded-xl py-2 text-sm font-medium transition duration-200 ease-gentle-out ${
                      activeTab === 'places'
                        ? 'bg-kiwi-primary text-white shadow-[0_12px_24px_rgba(136,192,106,0.26)]'
                        : 'bg-surface-subtle text-text-secondary hover:text-text-primary'
                    }`}
                  >
                    地点列表
                  </button>
                </div>

                {activeTab === 'posts' && (
                  <div className="space-y-3 mb-4">
                    <input
                      type="search"
                      placeholder="搜索标题、标签或作者..."
                      className="kiwi-input"
                      value={filter.query ?? ''}
                      onChange={(event) => setFilter({ query: event.target.value })}
                    />
                    <select
                      value={filter.status ?? 'all'}
                      onChange={(event) => setFilter({ status: event.target.value as PostFilter['status'] })}
                      className="kiwi-select"
                    >
                      <option value="all">全部解析状态</option>
                      <option value="unparsed">未解析</option>
                      <option value="parsing">解析中</option>
                      <option value="parsed">已解析</option>
                      <option value="failed">解析失败</option>
                    </select>
                  </div>
                )}

                {activeTab === 'posts' ? (
                  <div className="hide-scrollbar flex-1 space-y-3 overflow-y-auto pr-1 min-h-0">
            {filteredPosts.map((post) => (
              <article
                key={post.id}
                className={`kiwi-card kiwi-card--interactive mt-2 p-5 transition ${
                  selected.includes(post.id) ? 'ring-2 ring-kiwi-primary/40' : ''
                }`}
              >
                <header className="flex items-start gap-3">
                  <label className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      className="kiwi-radio mt-1"
                      checked={selected.includes(post.id)}
                      onChange={(event) => toggleSelected(post.id, event.target.checked)}
                    />
                    <div>
                      <h2 className="text-base font-semibold text-text-primary">
                        {post.meta.url ? (
                          <a
                            href={post.meta.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="hover:text-kiwi-primary transition-colors"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {post.meta.title}
                          </a>
                        ) : (
                          post.meta.title
                        )}
                      </h2>
                      <p className="mt-1 text-xs text-text-secondary/80">
                        {post.meta.author ?? '未知作者'}
                      </p>
                      <p className="mt-1 text-xs text-text-secondary/80">
                        {new Date(post.createdAt).toLocaleString()}
                      </p>
                    </div>
                  </label>
                </header>
                <p className="mt-3 line-clamp-3 text-sm text-text-secondary">
                  {post.content.text?.slice(0, 160) ?? '（无正文）'}
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {post.meta.tags.map((tag) => (
                    <span
                      key={tag}
                      className="kiwi-chip"
                    >
                      #{tag}
                    </span>
                  ))}
                </div>
                <footer className="mt-4 flex items-center gap-2 text-xs text-text-secondary">
                  <span className="inline-flex items-center rounded-full bg-kiwi-muted px-2 py-1 text-[11px] font-medium text-kiwi-primary">
                    解析状态：{post.parseStatus}
                  </span>
                  {post.places.length > 0 && (
                    <span className="inline-flex items-center rounded-full bg-kiwi-muted px-2 py-1 text-[11px] font-medium text-kiwi-primary">
                      地点：{post.places.length}
                    </span>
                  )}
                </footer>
                <div className="mt-4">
                  <button
                    type="button"
                    className="kiwi-button-ghost h-9 w-full justify-center bg-danger/10 text-xs font-semibold text-danger hover:bg-danger/15 hover:text-danger focus-visible:ring-danger/30"
                    onClick={async () => {
                      await removePost(post.id);
                      setSelected((current) => current.filter((id) => id !== post.id));
                    }}
                  >
                    删除帖子
                  </button>
                </div>
              </article>
            ))}
            {filteredPosts.length === 0 && (
              <p className="mt-12 text-center text-sm text-text-secondary">暂无收藏内容</p>
            )}
          </div>
        ) : (
          <div className="hide-scrollbar flex-1 space-y-3 overflow-y-auto pr-1">
            {currentFolderPosts.flatMap((post) =>
              post.places.map((place) => (
                <div
                  key={`${post.id}-${place.id}`}
                  className={`kiwi-card p-4 ${
                    place.lat !== undefined && place.lng !== undefined
                      ? 'cursor-pointer transition hover:shadow-md'
                      : ''
                  }`}
                  onClick={() => {
                    if (place.lat !== undefined && place.lng !== undefined && mapInstance.current && mapReady) {
                      mapInstance.current.flyTo({
                        center: [place.lng, place.lat],
                        zoom: Math.max(config.map.defaultZoom, 14),
                        essential: true
                      });
                    }
                  }}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex-1">
                      <h3 className="text-sm font-semibold text-text-primary">{place.name}</h3>
                      {place.formattedAddress && (
                        <p className="mt-1 text-xs text-text-secondary">{place.formattedAddress}</p>
                      )}
                      {(place.description ?? place.note) && (
                        <p className="mt-2 text-xs text-text-secondary">
                          {place.description ?? place.note}
                        </p>
                      )}
                      <p className="mt-2 text-xs text-text-secondary">
                        来源：
                        {post.meta.url ? (
                          <a
                            href={post.meta.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-kiwi-primary hover:underline"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {post.meta.title}
                          </a>
                        ) : (
                          post.meta.title
                        )}
                      </p>
                      <p className="mt-2 text-xs text-text-secondary">
                        置信度 {(place.confidence * 100).toFixed(0)}%
                      </p>
                      {place.lat !== undefined && place.lng !== undefined && (
                        <a
                          href={getGoogleMapsNavigationUrl(place.lat, place.lng)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 mt-3 px-3 py-1.5 bg-kiwi-primary text-white text-xs font-medium rounded-lg hover:bg-kiwi-primary/90 transition-colors"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Navigation className="h-3.5 w-3.5" aria-hidden="true" />
                          导航
                        </a>
                      )}
                    </div>
                    <button
                      type="button"
                      className="kiwi-button-ghost inline-flex h-8 items-center justify-center gap-1 px-3 text-xs font-semibold text-danger hover:bg-danger/10 hover:text-danger focus-visible:ring-danger/30"
                      onClick={(e) => {
                        e.stopPropagation();
                        removePlace(post.id, place.id);
                      }}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ))
            )}
            {currentFolderPosts.every((post) => post.places.length === 0) && (
              <p className="mt-12 text-center text-sm text-text-secondary">暂无地点数据</p>
            )}
          </div>
        )}

                {activeTab === 'posts' && (
                  <div className="flex gap-3 mt-4">
                    <button
                      className="kiwi-button-primary w-full flex-1 disabled:opacity-60 disabled:shadow-none"
                      onClick={onParse}
                      disabled={loading || parseInReview || selected.length === 0}
                    >
                      {loading ? '解析中...' : `解析选中（${selected.length}）`}
                    </button>
                    <button
                      className="kiwi-button-secondary w-full flex-1 disabled:opacity-50"
                      onClick={() => setSelected([])}
                      disabled={selected.length === 0}
                    >
                      清空选择
                    </button>
                  </div>
                )}
                {missingKeys.length > 0 && showMissingKeys && (
                  <div className="mt-3 rounded-2xl border border-amber-200 bg-amber-50/80 p-5 text-sm text-amber-900 shadow-inner-card">
                    <p className="font-medium">尚未配置以下信息，无法解析帖子：</p>
                    <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-amber-800">
                      {missingKeys.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                    <button
                      className="kiwi-button-secondary mt-4 h-9 px-4 text-xs font-semibold text-amber-900 hover:text-amber-900/80"
                      onClick={openOptionsPage}
                      type="button"
                    >
                      前往设置
                    </button>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </aside>

      <main className="relative h-full flex-1">
        {view === 'folder-content' && currentFolderId ? (
          <div className="absolute inset-0">
            <div ref={mapRef} className="h-full w-full rounded-none" />
            {(!hasMapboxToken || !mapReady) && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-surface-base/95 px-6 text-center backdrop-blur-sm">
              <div className="space-y-2">
                <p className="text-base font-semibold text-text-primary">
                  {!hasMapboxToken ? '尚未配置 Mapbox Access Token' : '地图加载中...'}
                </p>
                <p className="text-sm text-text-secondary">
                  {!hasMapboxToken
                    ? '配置 Mapbox Access Token 后即可在此查看地点分布。'
                    : '如果加载时间过长，请刷新页面或稍后重试。'}
                </p>
              </div>
              <button
                className="kiwi-button-primary px-5"
                type="button"
                onClick={openOptionsPage}
              >
                前往设置页面
              </button>
            </div>
          )}
          </div>
        ) : (
          <div className="absolute inset-0 flex items-center justify-center bg-surface-base">
            <p className="text-text-secondary">请选择一个文件夹查看内容</p>
          </div>
        )}
      </main>
    </div>

      {/* 文件夹对话框 */}
      {showFolderDialog && (
        <div className="fixed inset-0 z-[2147483647] flex items-center justify-center bg-[rgba(15,23,42,0.45)] px-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-lg">
            <h3 className="text-lg font-semibold text-text-primary mb-4">
              {editingFolder ? '重命名文件夹' : '新建文件夹'}
            </h3>
            <input
              type="text"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  if (newFolderName.trim()) {
                    if (editingFolder) {
                      updateFolder(editingFolder.id, newFolderName);
                    } else {
                      createFolder(newFolderName);
                    }
                    setShowFolderDialog(false);
                    setNewFolderName('');
                    setEditingFolder(null);
                  }
                } else if (e.key === 'Escape') {
                  setShowFolderDialog(false);
                  setNewFolderName('');
                  setEditingFolder(null);
                }
              }}
              placeholder="文件夹名称"
              className="kiwi-input w-full mb-4"
              autoFocus
            />
            <div className="flex gap-3 justify-end">
              <button
                type="button"
                onClick={() => {
                  setShowFolderDialog(false);
                  setNewFolderName('');
                  setEditingFolder(null);
                }}
                className="kiwi-button-secondary px-4"
              >
                取消
              </button>
              <button
                type="button"
                onClick={async () => {
                  if (newFolderName.trim()) {
                    if (editingFolder) {
                      await updateFolder(editingFolder.id, newFolderName);
                    } else {
                      const folder = await createFolder(newFolderName);
                      setCurrentFolderId(folder.id);
                    }
                    setShowFolderDialog(false);
                    setNewFolderName('');
                    setEditingFolder(null);
                  }
                }}
                className="kiwi-button-primary px-4"
                disabled={!newFolderName.trim()}
              >
                {editingFolder ? '保存' : '创建'}
              </button>
            </div>
          </div>
        </div>
      )}

      {reviewDraft !== null && (
        <ParseReviewModal
          drafts={reviewDraft}
          postsById={postsById}
          onClose={handleCancelReview}
          onConfirm={handleConfirmReview}
          onSearch={handleSearchPlace}
          onSelect={handleSelectCandidate}
        />
      )}
    </>
  );
};

type ParseReviewModalProps = {
  drafts: ReviewPostDraft[];
  postsById: Record<string, PostItem>;
  onSearch: (postId: string, placeId: string, place: ParsedPlace) => Promise<void>;
  onSelect: (postId: string, placeId: string, candidate: PlaceCandidate | null) => void;
  onClose: () => void;
  onConfirm: () => void;
};

const ParseReviewModal: React.FC<ParseReviewModalProps> = ({
  drafts,
  postsById,
  onSearch,
  onSelect,
  onClose,
  onConfirm
}) => {
  const selectedCount = drafts.reduce((total, postDraft) => {
    return (
      total +
      postDraft.places.filter((place) => place.selection !== null && place.selection !== undefined)
        .length
    );
  }, 0);
  return (
    <div className="fixed inset-0 z-[2147483646] flex items-center justify-center bg-[rgba(15,23,42,0.45)] px-4 py-10">
      <div className="relative w-full max-w-4xl overflow-hidden rounded-3xl bg-white shadow-[0_28px_80px_rgba(15,23,42,0.25)]">
        <div className="max-h-[80vh] overflow-y-auto px-8 py-7 hide-scrollbar">
          <header className="mb-6 flex items-start justify-between gap-4">
            <div>
              <h2 className="text-xl font-semibold text-text-primary">确认地点信息</h2>
              <p className="mt-1 text-sm text-text-secondary">
                AI 已提取潜在地点，请逐条确认并通过地图搜索选择最合适的 POI。
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="kiwi-button-ghost flex h-8 w-8 items-center justify-center rounded-full text-text-tertiary hover:text-text-primary focus-visible:ring-kiwi-primary/30"
              aria-label="关闭"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </header>

          <div className="space-y-6">
            {drafts.map((postDraft) => {
              const post = postsById[postDraft.postId];
              return (
                <section
                  key={postDraft.postId}
                  className="rounded-2xl border border-border-muted bg-surface-card p-6 shadow-inner-card"
                >
                  <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
                    <div>
                      <h3 className="text-lg font-semibold text-text-primary">
                        {post?.meta.title ?? '未知帖子'}
                      </h3>
                      <p className="text-xs text-text-secondary">
                        {post?.meta.author ?? '未知作者'} ·{' '}
                        {post ? new Date(post.createdAt).toLocaleString() : ''}
                      </p>
                    </div>
                    <div className="text-xs text-text-secondary">
                      已识别 {postDraft.places.length} 个地点
                    </div>
                  </div>
                  {postDraft.error && (
                    <p className="mt-3 rounded-xl border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
                      解析失败：{postDraft.error}
                    </p>
                  )}
                  <div className="mt-5 space-y-4">
                    {postDraft.places.length === 0 ? (
                      <p className="rounded-xl border border-border-muted bg-white px-4 py-5 text-sm text-text-secondary">
                        未识别到地点，可稍后手动添加或重新解析。
                      </p>
                    ) : (
                      postDraft.places.map((placeDraft) => (
                        <article
                          key={placeDraft.id}
                          className="rounded-2xl border border-border-muted bg-white p-5 shadow-inner-card"
                        >
                          <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                            <div>
                              <h4 className="text-base font-semibold text-text-primary">
                                {placeDraft.base.name}
                              </h4>
                              {placeDraft.base.description && (
                                <p className="mt-1 text-xs text-text-secondary">
                                  描述：{placeDraft.base.description}
                                </p>
                              )}
                              {placeDraft.base.note &&
                                placeDraft.base.note !== placeDraft.base.description && (
                                  <p className="mt-1 text-xs text-text-tertiary">
                                    线索：{placeDraft.base.note}
                                  </p>
                                )}
                            </div>
                            <div className="flex items-center gap-2 text-xs text-text-secondary">
                              置信度 {(placeDraft.base.confidence * 100).toFixed(0)}%
                            </div>
                          </div>

                          <div className="mt-4 flex flex-wrap items-center gap-3">
                            <button
                              type="button"
                              onClick={() =>
                                onSearch(postDraft.postId, placeDraft.id, placeDraft.base)
                              }
                              className="kiwi-button-secondary h-9 px-4 text-xs disabled:opacity-60"
                              disabled={placeDraft.loading}
                            >
                              {placeDraft.loading ? '搜索中...' : '搜索地图 POI'}
                            </button>
                            {placeDraft.selection && (
                              <span className="rounded-full bg-kiwi-muted px-3 py-1 text-xs font-semibold text-kiwi-primary">
                                已选择：{placeDraft.selection.name}
                              </span>
                            )}
                            {placeDraft.error && (
                              <span className="text-xs text-danger">{placeDraft.error}</span>
                            )}
                          </div>

                          {placeDraft.suggestions.length > 0 && (
                            <div className="mt-4 space-y-2">
                              {placeDraft.suggestions.map((candidate) => (
                                <label
                                  key={candidate.id}
                                  className={`flex cursor-pointer flex-col rounded-xl border px-4 py-3 text-sm transition duration-200 ease-gentle-out ${
                                    placeDraft.selection?.id === candidate.id
                                      ? 'border-kiwi-primary bg-kiwi-muted/40'
                                      : 'border-border-muted hover:border-kiwi-primary/50'
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-3">
                                    <div className="font-semibold text-text-primary">
                                      {candidate.name}
                                    </div>
                                    <input
                                      type="radio"
                                      className="h-4 w-4 accent-kiwi-primary"
                                      checked={placeDraft.selection?.id === candidate.id}
                                      onChange={() =>
                                        onSelect(postDraft.postId, placeDraft.id, candidate)
                                      }
                                    />
                                  </div>
                                  {candidate.formattedAddress && (
                                    <p className="mt-1 text-xs text-text-secondary">
                                      {candidate.formattedAddress}
                                    </p>
                                  )}
                                  {candidate.lat !== undefined && candidate.lng !== undefined && (
                                    <p className="mt-1 text-xs text-text-tertiary">
                                      坐标：{candidate.lat.toFixed(4)}, {candidate.lng.toFixed(4)}
                                    </p>
                                  )}
                                </label>
                              ))}
                              <button
                                type="button"
                                className="kiwi-button-ghost h-8 px-3 text-xs"
                                onClick={() => onSelect(postDraft.postId, placeDraft.id, null)}
                              >
                                清除已选
                              </button>
                            </div>
                          )}
                        </article>
                      ))
                    )}
                  </div>
                </section>
              );
            })}
          </div>
        </div>
        <div className="flex items-center justify-end gap-3 border-t border-border-muted bg-surface-subtle px-8 py-4">
          <button
            type="button"
            className="kiwi-button-primary h-10 px-6 text-sm disabled:opacity-50 disabled:shadow-none"
            onClick={selectedCount > 0 ? onConfirm : undefined}
            disabled={selectedCount === 0}
          >
            保存{selectedCount > 0 ? `（已选 ${selectedCount} 个）` : ''}
          </button>
        </div>
      </div>
    </div>
  );
};

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <DashboardApp />
  </React.StrictMode>
);

