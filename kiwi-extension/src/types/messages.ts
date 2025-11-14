import type { KiwiConfig } from './config';
import type { PostItem, PostParseResult } from './post';
import type { Folder } from './folder';

export enum MessageType {
  ToggleCollector = 'toggle-collector',
  SavePost = 'save-post',
  RequestState = 'request-state',
  ParsePosts = 'parse-posts',
  OpenDashboard = 'open-dashboard',
  OpenOptions = 'open-options',
  SearchMapPOI = 'search-map-poi',
  CacheImages = 'cache-images',
  GetCacheSize = 'get-cache-size',
  ClearCache = 'clear-cache',
  UpdateConfig = 'update-config',
  Notify = 'notify',
  CollectorStateChanged = 'collector-state-changed',
  GetFolders = 'get-folders'
}

export interface ToggleCollectorMessage {
  type: MessageType.ToggleCollector;
  payload: { enabled: boolean };
}

export interface SavePostMessage {
  type: MessageType.SavePost;
  payload: { post: PostItem; folderId?: string };
}

export interface RequestStateMessage {
  type: MessageType.RequestState;
}

export interface ParsePostsMessage {
  type: MessageType.ParsePosts;
  payload: { postIds: string[] };
}

export interface OpenDashboardMessage {
  type: MessageType.OpenDashboard;
}

export interface OpenOptionsMessage {
  type: MessageType.OpenOptions;
}

export interface SearchMapPOIMessage {
  type: MessageType.SearchMapPOI;
  payload: {
    query: string;
    country?: string;
    region?: string;
    city?: string;
    context?: string[];
    englishAlias?: string;
  };
}

export interface CacheImagesMessage {
  type: MessageType.CacheImages;
  payload: { postId: string; imageUrls: string[] };
}

export interface GetCacheSizeMessage {
  type: MessageType.GetCacheSize;
}

export interface ClearCacheMessage {
  type: MessageType.ClearCache;
}

export interface UpdateConfigMessage {
  type: MessageType.UpdateConfig;
  payload: { config: KiwiConfig };
}

export interface NotifyMessage {
  type: MessageType.Notify;
  payload: { title: string; message: string };
}

export interface CollectorStateChangedMessage {
  type: MessageType.CollectorStateChanged;
  payload: { enabled: boolean };
}

export interface GetFoldersMessage {
  type: MessageType.GetFolders;
}

export type RequestMessage =
  | ToggleCollectorMessage
  | SavePostMessage
  | RequestStateMessage
  | ParsePostsMessage
  | OpenDashboardMessage
  | OpenOptionsMessage
  | SearchMapPOIMessage
  | CacheImagesMessage
  | GetCacheSizeMessage
  | ClearCacheMessage
  | UpdateConfigMessage
  | NotifyMessage
  | GetFoldersMessage;

export interface BackgroundStateResponse {
  posts: PostItem[];
  config: KiwiConfig;
  collectorEnabled: boolean;
  cacheSize: number;
  folders: Folder[];
}

export interface ParseResponse {
  type: MessageType.ParsePosts;
  payload: {
    results: PostParseResult[];
  };
}



