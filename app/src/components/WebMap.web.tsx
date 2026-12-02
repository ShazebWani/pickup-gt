// Web-only map (react-native-maps has no web build). Uses Leaflet for the
// map and markers, with OpenFreeMap's Liberty vector style drawn by MapLibre
// underneath. OpenFreeMap is free, needs no key and allows production use. Markers are colored circles so no image assets are needed.
import React, { useEffect, useRef } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import 'maplibre-gl/dist/maplibre-gl.css';
import '@maplibre/maplibre-gl-leaflet';
import type { WebMapProps } from './WebMap.types';

export type { WebMapMarker, WebMapProps } from './WebMap.types';

export default function WebMap({ center, zoom = 15, markers, onMarkerPress, onMapPress, style }: WebMapProps & { style?: StyleProp<ViewStyle> }) {
  const containerRef = useRef<any>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const handlers = useRef({ onMarkerPress, onMapPress });
  handlers.current = { onMarkerPress, onMapPress };

  useEffect(() => {
    const el = containerRef.current as unknown as HTMLElement | null;
    if (!el || mapRef.current) return;
    // Zoom buttons top right: the map tab's title pill covers the top left.
    const map = L.map(el, { zoomControl: false, attributionControl: true }).setView(
      [center.latitude, center.longitude],
      zoom
    );
    L.control.zoom({ position: 'topright' }).addTo(map);
    // Keep the required map credit on one line on small maps.
    map.attributionControl.setPrefix(false);
    // CARTO basemaps now need an API key (every tile came back as an
    // "API KEY REQUIRED" image). The style supplies its own attribution.
    L.maplibreGL({ style: 'https://tiles.openfreemap.org/styles/liberty' }).addTo(map);
    map.on('click', (e: L.LeafletMouseEvent) => handlers.current.onMapPress?.(e.latlng.lat, e.latlng.lng));
    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    // The container can get its final size after mount; let Leaflet re-measure.
    setTimeout(() => map.invalidateSize(), 0);
    return () => {
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
    // Only create the map once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;
    layer.clearLayers();
    for (const m of markers) {
      const marker = L.circleMarker([m.latitude, m.longitude], {
        radius: 10,
        color: '#ffffff',
        weight: 3,
        fillColor: m.color ?? '#0b1f3a',
        fillOpacity: 1,
      });
      if (m.label) marker.bindTooltip(m.label, { direction: 'top', offset: [0, -10] });
      marker.on('click', (e: L.LeafletMouseEvent) => {
        L.DomEvent.stopPropagation(e);
        handlers.current.onMarkerPress?.(m.id);
      });
      marker.addTo(layer);
    }
  }, [markers]);

  return <View ref={containerRef} style={[{ flex: 1, minHeight: 200 }, style]} />;
}
