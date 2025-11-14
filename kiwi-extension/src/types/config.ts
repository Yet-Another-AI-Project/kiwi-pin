export interface LLMConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  temperature: number;
  topP: number;
  timeoutMs: number;
  concurrency: number;
  enableVision: boolean;
}

export interface LatLngLiteral {
  lat: number;
  lng: number;
}

export interface MapConfig {
  googleApiKey: string;
  mapboxToken: string;
  defaultZoom: number;
  defaultCenter: LatLngLiteral;
}

export interface CacheConfig {
  autoCleanThresholdMb: number;
}

export interface KiwiConfig {
  llm: LLMConfig;
  map: MapConfig;
  cache: CacheConfig;
}

export const DEFAULT_CONFIG: KiwiConfig = {
  llm: {
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'gpt-4o-mini',
    temperature: 0.2,
    topP: 0.9,
    timeoutMs: 30000,
    concurrency: 5,
    enableVision: true
  },
  map: {
    googleApiKey: '',
    mapboxToken: '',
    defaultZoom: 5,
    defaultCenter: { lat: 39.9042, lng: 116.4074 }
  },
  cache: {
    autoCleanThresholdMb: 512
  }
};

export function migrateConfig(raw?: Partial<KiwiConfig>): KiwiConfig {
  const input = raw ?? {};
  const mapInput = (input as Partial<KiwiConfig> | undefined)?.map ?? {};
  const googleApiKeyRaw = (mapInput as { googleApiKey?: unknown }).googleApiKey;
  const googleApiKey = typeof googleApiKeyRaw === 'string' ? googleApiKeyRaw : '';
  const mapboxTokenRaw = (mapInput as { mapboxToken?: unknown }).mapboxToken;
  const mapboxToken =
    typeof mapboxTokenRaw === 'string'
      ? mapboxTokenRaw
      : (mapInput as { apiKey?: string }).apiKey ?? '';
  const zoomRaw = (mapInput as { defaultZoom?: unknown }).defaultZoom;
  const defaultZoom =
    typeof zoomRaw === 'number' ? zoomRaw : DEFAULT_CONFIG.map.defaultZoom;
  const defaultCenterRaw = (mapInput as { defaultCenter?: LatLngLiteral }).defaultCenter;
  const defaultCenter: LatLngLiteral = {
    lat:
      typeof defaultCenterRaw?.lat === 'number'
        ? defaultCenterRaw.lat
        : DEFAULT_CONFIG.map.defaultCenter.lat,
    lng:
      typeof defaultCenterRaw?.lng === 'number'
        ? defaultCenterRaw.lng
        : DEFAULT_CONFIG.map.defaultCenter.lng
  };

  return {
    llm: { ...DEFAULT_CONFIG.llm, ...(input.llm ?? {}) },
    map: {
      googleApiKey,
      mapboxToken,
      defaultZoom,
      defaultCenter
    },
    cache: { ...DEFAULT_CONFIG.cache, ...(input.cache ?? {}) }
  };
}

