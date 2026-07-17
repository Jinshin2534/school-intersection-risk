// 外部ジオサービス（すべて無料・課金なし）。
// - ジオコーディング: Nominatim (OpenStreetMap)。場所名/住所 → 座標。
// - 経路: OSRM 公開デモ（driving プロファイル＝実在街路だが徒歩最適ではない）。
// どちらも将来は自前/有料に差し替え可能。呼び出し側はこの2関数だけ見る。

const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
const OSRM = 'https://router.project-osrm.org/route/v1/driving';

// 場所検索。日本語・日本国内優先。Nominatim の利用規約に沿って呼び出しは
// UI 側でデバウンス（1req/sec 目安）する前提。
export async function geocodeSearch(query, { signal } = {}) {
  const q = query.trim();
  if (q.length < 2) return [];
  const params = new URLSearchParams({
    format: 'jsonv2',
    q,
    limit: '5',
    addressdetails: '1',
    'accept-language': 'ja',
    countrycodes: 'jp',
  });
  const res = await fetch(`${NOMINATIM}?${params}`, {
    signal,
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`ジオコーディング失敗 (${res.status})`);
  const data = await res.json();
  return data.map((d) => ({
    label: shortLabel(d),
    full: d.display_name,
    lat: Number(d.lat),
    lon: Number(d.lon),
  }));
}

function shortLabel(d) {
  const a = d.address || {};
  const name = d.name
    || a.railway || a.station
    || [a.neighbourhood, a.suburb, a.quarter].find(Boolean)
    || (d.display_name || '').split(',')[0];
  const area = [a.suburb, a.city_district, a.city, a.town].find(Boolean);
  return area && area !== name ? `${name}（${area}）` : name;
}

// 2点間の実経路ポリライン。[lat,lon] の配列と距離[m]を返す。
export async function routeBetween(from, to, { signal } = {}) {
  const coords = `${from.lon},${from.lat};${to.lon},${to.lat}`;
  const url = `${OSRM}/${coords}?overview=full&geometries=geojson`;
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`経路取得失敗 (${res.status})`);
  const data = await res.json();
  if (!data.routes?.length) throw new Error('経路が見つかりません');
  return {
    polyline: data.routes[0].geometry.coordinates.map(([lon, lat]) => [lat, lon]),
    distanceM: data.routes[0].distance,
  };
}
