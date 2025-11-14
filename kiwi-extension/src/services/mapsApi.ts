import type { KiwiConfig } from '../types/config';
import type { PlaceCandidate } from '../types/post';

type MapboxContextItem = {
  id: string;
  text?: string;
  short_code?: string;
};

type MapboxFeature = {
  id: string;
  text?: string;
  place_name?: string;
  center?: [number, number];
  properties?: {
    address?: string;
    category?: string;
  };
  place_type?: string[];
  relevance?: number;
  context?: MapboxContextItem[];
};

type MapboxResponse = {
  features: MapboxFeature[];
};

const MAPBOX_GEOCODING_ENDPOINT = 'https://api.mapbox.com/geocoding/v5/mapbox.places';

function parseFeature(
  feature: MapboxFeature,
  query: string,
  index: number,
  englishAlias?: string
): PlaceCandidate | null {
  if (!feature.id || !feature.place_name || !feature.center) {
    return null;
  }

  const [lng, lat] = feature.center;
  const name = feature.text ?? feature.place_name ?? query;
  const confidence = feature.relevance !== undefined ? Math.min(Math.max(feature.relevance, 0), 1) : 0.7;
  const contexts = feature.context ?? [];
  const getContextText = (prefix: string) =>
    contexts.find((item) => item.id?.startsWith(`${prefix}.`))?.text?.trim();

  const country = getContextText('country');
  const region =
    getContextText('region') ?? getContextText('province') ?? getContextText('state');
  const city =
    getContextText('place') ??
    getContextText('locality') ??
    getContextText('district') ??
    getContextText('neighborhood');

  return {
    id: `mapbox-${feature.id}-${index}`,
    name,
    formattedAddress: feature.place_name,
    lat,
    lng,
    type: feature.place_type?.[0] ?? feature.properties?.category,
    confidence,
    source: 'map-search',
    country,
    region,
    city,
    context: [feature.properties?.address, getContextText('district'), getContextText('neighborhood')]
      .map((item) => item?.trim())
      .filter((item): item is string => !!item),
    englishAlias:
      englishAlias && /[A-Za-z]/.test(englishAlias) ? englishAlias : undefined
  };
}

type MapboxQueryOptions = {
  types?: string;
  proximity?: { lng: number; lat: number };
  limit?: number;
  language?: string;
};

async function fetchMapboxFeatures(
  accessToken: string,
  query: string,
  { types, proximity, limit = 5, language }: MapboxQueryOptions
): Promise<MapboxFeature[]> {
  const encodedQuery = encodeURIComponent(query);
  const url = new URL(`${MAPBOX_GEOCODING_ENDPOINT}/${encodedQuery}.json`);
  url.searchParams.set('access_token', accessToken);
  url.searchParams.set('limit', String(limit));
  if (language) {
    url.searchParams.set('language', language);
  } else {
    url.searchParams.set('language', 'zh');
  }
  url.searchParams.set('autocomplete', 'true');
  if (types) {
    url.searchParams.set('types', types);
  }
  if (proximity) {
    url.searchParams.set('proximity', `${proximity.lng},${proximity.lat}`);
  }

  const response = await fetch(url.toString());
  if (!response.ok) {
    throw new Error(`Mapbox Geocoding 接口请求失败，状态码 ${response.status}`);
  }
  const data = (await response.json()) as MapboxResponse;
  if (!Array.isArray(data.features)) {
    return [];
  }
  return data.features;
}

export async function searchMapboxPlaces(
  config: KiwiConfig,
  query: string,
  options?: {
    limit?: number;
    hints?: {
      country?: string;
      region?: string;
      city?: string;
      context?: string[];
      englishAlias?: string;
    };
  }
): Promise<PlaceCandidate[]> {
  if (!config.map.mapboxToken) {
    throw new Error('尚未配置 Mapbox Access Token');
  }
  const trimmed = query.trim();
  if (!trimmed) {
    return [];
  }

  const limit = options?.limit ?? 5;
  const hints = options?.hints;
  const englishAlias = hints?.englishAlias?.trim();
  const hasLocationHints =
    !!(hints?.country && hints.country.trim()) ||
    !!(hints?.region && hints.region.trim()) ||
    !!(hints?.city && hints.city.trim());

  const baseOptions: MapboxQueryOptions = {
    types: 'poi,neighborhood,place,locality',
    limit,
    proximity:
      !hasLocationHints && config.map.defaultCenter
        ? { lng: config.map.defaultCenter.lng, lat: config.map.defaultCenter.lat }
        : undefined
  };

  const queryVariants = buildQueryVariants(trimmed, englishAlias, hints);

  const tryFetch = async (
    variant: string,
    opts: MapboxQueryOptions
  ): Promise<PlaceCandidate[]> => {
    const features = await fetchMapboxFeatures(config.map.mapboxToken, variant, opts);
    return features
      .map((feature, index) => parseFeature(feature, variant, index, englishAlias))
      .filter(Boolean) as PlaceCandidate[];
  };

  for (const variant of queryVariants) {
    const language = getPreferredLanguage(variant);
    const candidates = await tryFetch(variant, { ...baseOptions, language });
    if (candidates.length > 0) {
      return candidates;
    }
  }

  for (const variant of queryVariants) {
    const language = getPreferredLanguage(variant);
    const candidates = await tryFetch(variant, {
      limit,
      types: 'poi,neighborhood,place,locality',
      proximity: undefined,
      language
    });
    if (candidates.length > 0) {
      return candidates;
    }
  }

  return [];
}

function normalizeContextValue(value?: string): string | undefined {
  if (!value) return undefined;
  return value.replace(/[，,]/g, ' ').trim();
}

function buildQueryVariants(
  query: string,
  englishAlias: string | undefined,
  hints?: {
    country?: string;
    region?: string;
    city?: string;
    context?: string[];
  }
): string[] {
  const base = query.trim();
  const variants = new Set<string>();
  const country = normalizeContextValue(hints?.country);
  const region = normalizeContextValue(hints?.region);
  const city = normalizeContextValue(hints?.city);
  const alias = englishAlias?.trim();

  const contextValues = (hints?.context ?? [])
    .map(normalizeContextValue)
    .filter((item): item is string => !!item);

  const hierarchicalParts = [city, region, country].filter((item): item is string => !!item);

  if (alias) {
    if (hierarchicalParts.length > 0) {
      variants.add([alias, ...hierarchicalParts].join(' ').trim());
      variants.add(
        [alias, hierarchicalParts.filter((_, idx) => idx < 2).join(' ')].join(' ').trim()
      );
    }
    if (city) {
      variants.add([alias, city].join(' ').trim());
    }
    contextValues.slice(0, 2).forEach((item) => {
      variants.add([alias, item].join(' ').trim());
    });
    variants.add(alias);
  }

  if (hierarchicalParts.length > 0) {
    variants.add([base, ...hierarchicalParts].join(' ').trim());
    variants.add(
      [base, hierarchicalParts.filter((_, idx) => idx < 2).join(' ')].join(' ').trim()
    );
  }

  if (city) {
    variants.add([base, city].join(' ').trim());
  }
  if (region) {
    variants.add([base, region].join(' ').trim());
  }
  if (country) {
    variants.add([base, country].join(' ').trim());
  }

  contextValues.slice(0, 2).forEach((item) => {
    variants.add([base, item].join(' ').trim());
  });

  variants.add(base);

  return Array.from(variants).filter((item) => item.length > 0).slice(0, 5);
}

function getPreferredLanguage(variant: string): string | undefined {
  const hasLatin = /[A-Za-z]/.test(variant);
  const hasCjk = /[\u4e00-\u9fff]/.test(variant);
  if (hasLatin && !hasCjk) {
    return 'en';
  }
  if (hasCjk && !hasLatin) {
    return 'zh';
  }
  return undefined;
}

type GoogleGeometry = {
  location?: {
    lat: number;
    lng: number;
  };
};

type GooglePlusCode = {
  compound_code?: string;
};

type GooglePlaceResult = {
  place_id?: string;
  name?: string;
  formatted_address?: string;
  geometry?: GoogleGeometry;
  types?: string[];
  rating?: number;
  user_ratings_total?: number;
  plus_code?: GooglePlusCode;
};

type GooglePlacesResponse = {
  status: string;
  results: GooglePlaceResult[];
  error_message?: string;
};

const GOOGLE_PLACES_TEXT_ENDPOINT =
  'https://maps.googleapis.com/maps/api/place/textsearch/json';

function parseGooglePlace(
  result: GooglePlaceResult,
  index: number,
  englishAlias?: string
): PlaceCandidate | null {
  if (!result.name || !result.geometry?.location) {
    return null;
  }
  const { lat, lng } = result.geometry.location;
  if (typeof lat !== 'number' || typeof lng !== 'number') {
    return null;
  }

  const confidence = result.rating
    ? Math.min(1, 0.5 + result.rating / 10)
    : 0.7;
  const { country, region, city } = extractLocationFromAddress(result.formatted_address ?? '');

  const context = [
    ...(result.types ?? []).map((type) => type.replace(/_/g, ' ')),
    result.plus_code?.compound_code
  ]
    .map((item) => item?.trim())
    .filter((item): item is string => !!item);

  const bestAlias =
    englishAlias && /[A-Za-z]/.test(englishAlias) ? englishAlias : undefined;

  return {
    id: `google-${result.place_id ?? index}`,
    name: result.name,
    formattedAddress: result.formatted_address,
    lat,
    lng,
    type: result.types?.[0],
    confidence,
    source: 'map-search',
    country,
    region,
    city,
    context,
    englishAlias: bestAlias
  };
}

function extractLocationFromAddress(address: string): {
  country?: string;
  region?: string;
  city?: string;
} {
  if (!address) {
    return {};
  }
  const normalized = address.replace(/\s+/g, ' ').trim();
  const parts = normalized.split(/[，,]/).map((part) => part.trim()).filter(Boolean);
  if (parts.length >= 3) {
    return {
      country: parts[parts.length - 1],
      region: parts[parts.length - 2],
      city: parts[parts.length - 3]
    };
  }
  if (parts.length === 2) {
    return {
      country: parts[parts.length - 1],
      city: parts[0]
    };
  }
  return {};
}

async function fetchGooglePlaces(
  apiKey: string,
  query: string,
  language = 'zh-CN'
): Promise<GooglePlaceResult[]> {
  const url = new URL(GOOGLE_PLACES_TEXT_ENDPOINT);
  url.searchParams.set('query', query);
  url.searchParams.set('key', apiKey);
  url.searchParams.set('language', language);

  const response = await fetch(url.toString());
  if (!response.ok) {
    throw new Error(`Google Places 接口请求失败，状态码 ${response.status}`);
  }
  const data = (await response.json()) as GooglePlacesResponse;
  if (data.status === 'OK') {
    return data.results ?? [];
  }
  if (data.status === 'ZERO_RESULTS') {
    return [];
  }
  const message = data.error_message ? `：${data.error_message}` : '';
  throw new Error(`Google Places 返回状态 ${data.status}${message}`);
}

export async function searchGooglePlaces(
  config: KiwiConfig,
  query: string,
  options?: {
    limit?: number;
    hints?: {
      country?: string;
      region?: string;
      city?: string;
      context?: string[];
      englishAlias?: string;
    };
  }
): Promise<PlaceCandidate[]> {
  if (!config.map.googleApiKey) {
    throw new Error('尚未配置 Google Places API Key');
  }
  const trimmed = query.trim();
  if (!trimmed) {
    return [];
  }

  const limit = options?.limit ?? 5;
  const hints = options?.hints;
  const englishAlias = hints?.englishAlias?.trim();
  const queryVariants = buildQueryVariants(trimmed, englishAlias, hints);

  for (const variant of queryVariants) {
    const language = 'zh-CN';
    const results = await fetchGooglePlaces(config.map.googleApiKey, variant, language);
    if (results.length === 0) {
      continue;
    }
    const candidates = results
      .slice(0, limit)
      .map((result, index) => parseGooglePlace(result, index, englishAlias))
      .filter(Boolean) as PlaceCandidate[];
    if (candidates.length > 0) {
      return candidates;
    }
  }

  return [];
}

