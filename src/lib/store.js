// 永続化の継ぎ目（＝将来のバックエンド境界）。
// いまは localStorage 実装だが、すべて Promise を返すので、後で本物のAPI
// （認証・DB・サーバ内マッチング・生経路秘匿）に差し替えても呼び出し側は無変更。
//
// データモデル（本番の契約）:
//   User   { id, profile }
//   Profile{ displayName, emoji, color, ageBand, gender, seeking, romance, vibeTags[] }
//   Anchor { type('home'|'work'), label, lat, lon, blurRadiusM }
//   Route  { id, label, kind('morning'|'evening'|'weekend'|'other'),
//            from{label,lat,lon}, to{label,lat,lon}, polyline[[lat,lon]..],
//            distanceM, source, timeWindow{days[],start,end}, speedMpm, active }

const NS = 'machi.v1';
const K = {
  user: `${NS}.user`,
  anchors: `${NS}.anchors`,
  routes: `${NS}.routes`,
};

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}
function write(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}
function uid(prefix) {
  const rnd = (globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.floor(Math.random() * 1e9)}`);
  return `${prefix}_${rnd.slice(0, 12)}`;
}

// ---- user / profile -------------------------------------------------------
export async function loadUser() {
  return read(K.user, null);
}
export async function saveProfile(profile) {
  const existing = read(K.user, null);
  const user = existing || { id: uid('u'), createdAt: Date.now() };
  user.profile = profile;
  write(K.user, user);
  return user;
}

// ---- anchors (home / work) ------------------------------------------------
export async function loadAnchors() {
  return read(K.anchors, []);
}
export async function saveAnchor(anchor) {
  const list = read(K.anchors, []).filter((a) => a.type !== anchor.type);
  list.push({ blurRadiusM: 120, ...anchor });
  write(K.anchors, list);
  return list;
}
export async function removeAnchor(type) {
  const list = read(K.anchors, []).filter((a) => a.type !== type);
  write(K.anchors, list);
  return list;
}

// ---- routes ---------------------------------------------------------------
export async function loadRoutes() {
  return read(K.routes, []);
}
export async function upsertRoute(route) {
  const list = read(K.routes, []);
  if (route.id) {
    const i = list.findIndex((r) => r.id === route.id);
    if (i >= 0) list[i] = route;
    else list.push(route);
  } else {
    route = { ...route, id: uid('r'), active: route.active ?? true, createdAt: Date.now() };
    list.push(route);
  }
  write(K.routes, list);
  return route;
}
export async function removeRoute(id) {
  write(K.routes, read(K.routes, []).filter((r) => r.id !== id));
}
export async function setRouteActive(id, active) {
  const list = read(K.routes, []);
  const r = list.find((x) => x.id === id);
  if (r) {
    r.active = active;
    write(K.routes, list);
  }
  return r;
}

// ---- 位置同意（armed確認レーンの前提・S-2 許可UX）------------------------
// state: 'unknown'（未提示）| 'granted' | 'denied' | 'later'（あとで）
export async function getLocationConsent() {
  return read(`${NS}.loc`, { state: 'unknown' });
}
export async function setLocationConsent(state) {
  const v = { state, ts: Date.now() };
  write(`${NS}.loc`, v);
  return v;
}

// ---- つながり / メッセージ（マッチングアプリ側）--------------------------
// { [otherUserId]: { connectedAt, corner, messages: [{from:'me'|'them', text, ts}] } }
export async function getConnections() {
  return read(`${NS}.conn`, {});
}
export async function connectWith(id, meta = {}) {
  const c = read(`${NS}.conn`, {});
  if (!c[id]) c[id] = { connectedAt: Date.now(), messages: [], ...meta };
  write(`${NS}.conn`, c);
  return c;
}
export async function sendMessage(id, from, text) {
  const c = read(`${NS}.conn`, {});
  if (!c[id]) return c;
  c[id].messages.push({ from, text, ts: Date.now() });
  write(`${NS}.conn`, c);
  return c;
}

export async function resetAll() {
  [K.user, K.anchors, K.routes, `${NS}.loc`, `${NS}.conn`].forEach((k) => localStorage.removeItem(k));
}

export const DAYS = [
  { id: 'mon', label: '月' }, { id: 'tue', label: '火' }, { id: 'wed', label: '水' },
  { id: 'thu', label: '木' }, { id: 'fri', label: '金' }, { id: 'sat', label: '土' }, { id: 'sun', label: '日' },
];
export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri'];

export const ROUTE_KINDS = [
  { id: 'morning', label: '朝', emoji: '🌅', defaultStart: '08:00', defaultEnd: '08:20' },
  { id: 'evening', label: '夕', emoji: '🌇', defaultStart: '18:00', defaultEnd: '18:30' },
  { id: 'weekend', label: '週末', emoji: '🌤', defaultStart: '11:00', defaultEnd: '11:30' },
  { id: 'other', label: 'その他', emoji: '🚶', defaultStart: '12:00', defaultEnd: '12:30' },
];

export const VIBE_OPTIONS = [
  'cafe', 'bookstore', 'coffee', 'gallery', 'music', 'bakery',
  'running', 'jogging', 'camera', 'cats', 'ramen', 'morning-walk',
];
