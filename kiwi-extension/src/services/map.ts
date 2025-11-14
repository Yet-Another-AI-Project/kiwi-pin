import mapboxgl, { Marker } from 'mapbox-gl';
import type { KiwiConfig, LatLngLiteral } from '../types/config';

const MAPBOX_DEFAULT_STYLE = 'mapbox://styles/mapbox/streets-v12';

export async function initMap(
  config: KiwiConfig,
  element: HTMLElement,
  options?: Partial<mapboxgl.MapOptions>
): Promise<mapboxgl.Map> {
  if (!config.map.mapboxToken) {
    throw new Error('尚未配置 Mapbox Access Token');
  }

  mapboxgl.accessToken = config.map.mapboxToken;

  return new mapboxgl.Map({
    container: element,
    style: MAPBOX_DEFAULT_STYLE,
    center: [config.map.defaultCenter.lng, config.map.defaultCenter.lat],
    zoom: config.map.defaultZoom,
    cooperativeGestures: true,
    attributionControl: false,
    ...options
  });
}

export function createMarker(map: mapboxgl.Map, position: LatLngLiteral, options?: { color?: string }) {
  const marker = new Marker({
    color: options?.color ?? '#38bdf8'
  })
    .setLngLat([position.lng, position.lat])
    .addTo(map);

  return marker;
}

