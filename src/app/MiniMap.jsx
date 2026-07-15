import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

// 軽量プレビュー地図。markers=[{latlon,label,color}], polyline=[[lat,lon]..]。
// onMapClick が渡されればクリックで座標を返す（検索の補助）。
const DEFAULT_CENTER = [35.70357, 139.75665];

function pinIcon(label, color) {
  return L.divIcon({
    className: 'mm-pin',
    html: `<span style="--c:${color}">${label}</span>`,
    iconSize: [46, 22],
    iconAnchor: [23, 22],
  });
}

function qColor(q) {
  if (q >= 70) return '#b4472c';
  if (q >= 55) return '#de6b4c';
  if (q >= 40) return '#e4b363';
  return '#c9bfb2';
}

export default function MiniMap({ markers = [], polyline = null, corners = [], onMapClick = null, height = 260 }) {
  const el = useRef(null);
  const map = useRef(null);
  const layer = useRef(null);

  useEffect(() => {
    if (!el.current || map.current) return;
    const m = L.map(el.current, { zoomControl: false, preferCanvas: true }).setView(DEFAULT_CENTER, 15);
    L.control.zoom({ position: 'bottomright' }).addTo(m);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 20, attribution: '&copy; OpenStreetMap contributors',
    }).addTo(m);
    layer.current = L.layerGroup().addTo(m);
    map.current = m;
    return () => { m.remove(); map.current = null; };
  }, []);

  useEffect(() => {
    if (!map.current) return undefined;
    const handler = (e) => onMapClick && onMapClick([e.latlng.lat, e.latlng.lng]);
    map.current.on('click', handler);
    return () => map.current && map.current.off('click', handler);
  }, [onMapClick]);

  useEffect(() => {
    const lg = layer.current;
    if (!lg) return;
    lg.clearLayers();
    const bounds = [];
    if (polyline && polyline.length) {
      L.polyline(polyline, { color: '#111827', weight: 5, opacity: 0.85 }).addTo(lg);
      polyline.forEach((p) => bounds.push(p));
    }
    // 良いぶつかり角（角の質で色分け・相手不在でも表示）
    corners.forEach((c) => {
      L.circleMarker([c.lat, c.lon], {
        radius: 4 + (c.quality_score || 0) / 22,
        color: qColor(c.quality_score || 0),
        fillColor: qColor(c.quality_score || 0),
        fillOpacity: 0.75,
        weight: 1,
      }).bindTooltip(`ぶつかり角 質${Math.round(c.quality_score || 0)}`, { direction: 'top' }).addTo(lg);
    });
    markers.forEach((mk) => {
      if (!mk.latlon) return;
      L.marker(mk.latlon, { icon: pinIcon(mk.label, mk.color || '#2e8b57') }).addTo(lg);
      bounds.push(mk.latlon);
    });
    if (bounds.length === 1) map.current.setView(bounds[0], 16);
    else if (bounds.length > 1) map.current.fitBounds(L.latLngBounds(bounds).pad(0.3));
  }, [markers, polyline]);

  return <div className="mini-map" ref={el} style={{ height }} />;
}
