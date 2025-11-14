export type ImageCacheStatus = 'pending' | 'cached' | 'failed';

export interface ImageAsset {
  id: string;
  remoteUrl: string;
  filename: string;
  localPath?: string;
  status: ImageCacheStatus;
  lastUpdated: number;
}

export interface PlaceCandidate {
  id: string;
  name: string;
  type?: string;
  formattedAddress?: string;
  lat?: number;
  lng?: number;
  confidence: number;
  source: 'ai' | 'manual' | 'map-search';
  country?: string;
  region?: string;
  city?: string;
  context?: string[];
  englishAlias?: string;
  description?: string;
}

export interface ParsedPlace extends PlaceCandidate {
  note?: string;
}

export type ParseStatus = 'unparsed' | 'parsing' | 'parsed' | 'failed';

export interface PostMeta {
  id: string;
  title: string;
  author?: string;
  url?: string;
  tags: string[];
  publishedAt?: string;
}

export interface PostContent {
  html?: string;
  text?: string;
  images: ImageAsset[];
}

export interface PostItem {
  id: string;
  folderId: string;
  meta: PostMeta;
  content: PostContent;
  createdAt: number;
  updatedAt: number;
  parseStatus: ParseStatus;
  parseError?: string;
  places: ParsedPlace[];
  candidates: PlaceCandidate[];
}

export interface PostParseResult {
  postId: string;
  places: ParsedPlace[];
  candidates: PlaceCandidate[];
  error?: string;
}

export interface PostFilter {
  query?: string;
  tag?: string;
  status?: ParseStatus | 'all';
}

