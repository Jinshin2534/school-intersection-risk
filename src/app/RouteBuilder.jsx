import React, { useEffect, useState } from 'react';
import { Loader, ArrowRight, Check, X } from 'lucide-react';
import PlaceSearch from './PlaceSearch.jsx';
import MiniMap from './MiniMap.jsx';
import { routeBetween } from '../lib/geo-services.js';
import { DAYS, WEEKDAYS, ROUTE_KINDS } from '../lib/store.js';

// 経路を作る/編集する。場所検索で出発・目的を決め、実経路(OSRM)を引き、
// 曜日・時間窓・速さを設定して保存する。
export default function RouteBuilder({ anchors = [], initial = null, onSave, onCancel }) {
  const k0 = initial?.kind || 'morning';
  const kindDef = ROUTE_KINDS.find((k) => k.id === k0);
  const [kind, setKind] = useState(k0);
  const [label, setLabel] = useState(initial?.label || '朝の通勤');
  const [from, setFrom] = useState(initial?.from || null);
  const [to, setTo] = useState(initial?.to || null);
  const [polyline, setPolyline] = useState(initial?.polyline || null);
  const [distanceM, setDistanceM] = useState(initial?.distanceM || null);
  const [days, setDays] = useState(initial?.timeWindow?.days || WEEKDAYS);
  const [start, setStart] = useState(initial?.timeWindow?.start || kindDef.defaultStart);
  const [end, setEnd] = useState(initial?.timeWindow?.end || kindDef.defaultEnd);
  const [speed, setSpeed] = useState(initial?.speedMpm || 78);
  const [routing, setRouting] = useState(false);
  const [error, setError] = useState(null);

  // 出発・目的が揃ったら実経路を取得
  useEffect(() => {
    if (!from || !to) return undefined;
    let cancelled = false;
    setRouting(true);
    setError(null);
    routeBetween(from, to)
      .then((r) => {
        if (cancelled) return;
        setPolyline(r.polyline);
        setDistanceM(r.distanceM);
      })
      .catch((e) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setRouting(false));
    return () => { cancelled = true; };
  }, [from, to]);

  function pickKind(kd) {
    setKind(kd.id);
    setStart(kd.defaultStart);
    setEnd(kd.defaultEnd);
    setLabel({ morning: '朝の通勤', evening: '夕方の帰り道', weekend: '週末の散歩', other: '経路' }[kd.id]);
  }
  function toggleDay(id) {
    setDays((d) => (d.includes(id) ? d.filter((x) => x !== id) : [...d, id]));
  }

  const canSave = from && to && polyline && days.length > 0;

  function save() {
    if (!canSave) return;
    onSave({
      ...(initial || {}),
      label, kind, from, to, polyline, distanceM, source: 'osrm',
      timeWindow: { days, start, end }, speedMpm: Number(speed),
      active: initial?.active ?? true,
    });
  }

  const quick = anchors.map((a) => ({ type: a.type, label: a.label, lat: a.lat, lon: a.lon }));

  return (
    <div className="route-builder">
      <div className="rb-head">
        <h2>{initial ? '経路を編集' : '経路を登録'}</h2>
        <button type="button" className="icon-button" onClick={onCancel} title="閉じる"><X size={18} /></button>
      </div>

      <div className="rb-kind">
        {ROUTE_KINDS.map((kd) => (
          <button type="button" key={kd.id} className={kind === kd.id ? 'is-active' : ''} onClick={() => pickKind(kd)}>
            <span>{kd.emoji}</span>{kd.label}
          </button>
        ))}
      </div>

      <label className="rb-label">経路の名前
        <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="例: 朝の通勤" />
      </label>

      <div className="rb-endpoints">
        <div>
          <span className="rb-cap">出発地</span>
          <PlaceSearch value={from} onSelect={setFrom} quick={quick} placeholder="駅名・住所で検索" />
        </div>
        <ArrowRight size={18} className="rb-arrow" />
        <div>
          <span className="rb-cap">目的地</span>
          <PlaceSearch value={to} onSelect={setTo} quick={quick} placeholder="駅名・住所で検索" />
        </div>
      </div>

      <div className="rb-map-wrap">
        <MiniMap
          markers={[
            from && { latlon: [from.lat, from.lon], label: '出発', color: '#2e8b57' },
            to && { latlon: [to.lat, to.lon], label: '目的地', color: '#c63f35' },
          ].filter(Boolean)}
          polyline={polyline}
          height={230}
        />
        <div className="rb-map-status">
          {routing ? <><Loader size={14} className="spin" /> 経路を取得中…</>
            : error ? `経路取得に失敗: ${error}`
              : polyline ? `実経路 ${(distanceM / 1000).toFixed(2)}km（OSRM・車道ベース）`
                : '出発地と目的地を選ぶと実経路を引きます'}
        </div>
      </div>

      <div className="rb-when">
        <span className="rb-cap">曜日</span>
        <div className="rb-days">
          {DAYS.map((d) => (
            <button type="button" key={d.id} className={days.includes(d.id) ? 'is-active' : ''} onClick={() => toggleDay(d.id)}>{d.label}</button>
          ))}
        </div>
      </div>

      <div className="rb-times">
        <label>出発時刻（早）<input type="time" value={start} onChange={(e) => setStart(e.target.value)} /></label>
        <label>出発時刻（遅）<input type="time" value={end} onChange={(e) => setEnd(e.target.value)} /></label>
        <label>歩く速さ(m/分)<input type="number" min="40" max="120" value={speed} onChange={(e) => setSpeed(e.target.value)} /></label>
      </div>

      <div className="rb-actions">
        <button type="button" className="rb-cancel" onClick={onCancel}>キャンセル</button>
        <button type="button" className="rb-save" onClick={save} disabled={!canSave}>
          <Check size={16} /> {initial ? '更新' : '登録'}
        </button>
      </div>
    </div>
  );
}
