import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import Papa from 'papaparse';
import {
  Crosshair,
  Download,
  Filter,
  LocateFixed,
  MapPinned,
  Search,
} from 'lucide-react';
import riskCsv from '../outputs_oin/risk_ranking.csv?raw';
import EncounterApp from './encounter/EncounterApp.jsx';
import ProductionApp from './app/ProductionApp.jsx';
import MatchingApp from './app/MatchingApp.jsx';
import './styles.css';

const CENTER = [35.70357, 139.75665];

const RISK_BANDS = [
  { id: 'all', label: '全て', min: 0, max: 101 },
  { id: 'high', label: '75+', min: 75, max: 101 },
  { id: 'elevated', label: '60-74', min: 60, max: 75 },
  { id: 'watch', label: '45-59', min: 45, max: 60 },
  { id: 'low', label: '<45', min: 0, max: 45 },
];

function toNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function parseRiskRows(csv) {
  const parsed = Papa.parse(csv.replace(/^\uFEFF/, ''), {
    header: true,
    skipEmptyLines: true,
  });

  return parsed.data
    .filter((row) => row.node_id && row.lat && row.lon)
    .map((row, index) => ({
      ...row,
      rank: index + 1,
      node_id: String(row.node_id),
      lat: toNumber(row.lat),
      lon: toNumber(row.lon),
      risk_score: toNumber(row.risk_score),
      S_vis: toNumber(row.S_vis),
      S_geom: toNumber(row.S_geom),
      S_conf: toNumber(row.S_conf),
      degree: toNumber(row.degree),
      sight_obstruction: toNumber(row.sight_obstruction),
      corner_setback: toNumber(row.corner_setback),
      cross_dev: toNumber(row.cross_dev),
      min_width: toNumber(row.min_width),
      ped_count: toNumber(row.ped_count),
      school_dist: toNumber(row.school_dist),
      builtup_density: toNumber(row.builtup_density),
    }))
    .sort((a, b) => b.risk_score - a.risk_score);
}

function riskColor(score) {
  if (score >= 75) return '#c63f35';
  if (score >= 60) return '#d9822b';
  if (score >= 45) return '#caa230';
  return '#2e8b57';
}

function riskLabel(score) {
  if (score >= 75) return '高リスク';
  if (score >= 60) return '注意';
  if (score >= 45) return '観察';
  return '低';
}

function formatMeters(value) {
  if (value >= 1000) return `${(value / 1000).toFixed(1)}km`;
  return `${Math.round(value)}m`;
}

function MapView({ rows, selected, onSelect }) {
  const mapElement = useRef(null);
  const mapRef = useRef(null);
  const markersRef = useRef(null);

  useEffect(() => {
    if (!mapElement.current || mapRef.current) return;

    const map = L.map(mapElement.current, {
      zoomControl: false,
      preferCanvas: true,
    }).setView(CENTER, 16);

    L.control.zoom({ position: 'bottomright' }).addTo(map);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 20,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);

    L.circle(CENTER, {
      radius: 600,
      color: '#1f6feb',
      fillColor: '#1f6feb',
      fillOpacity: 0.035,
      weight: 1,
      dashArray: '6 6',
    }).addTo(map);

    L.marker(CENTER).bindTooltip('桜蔭中学校・高等学校').addTo(map);
    markersRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const group = markersRef.current;
    if (!group) return;

    group.clearLayers();
    rows.forEach((row) => {
      const isSelected = selected?.node_id === row.node_id;
      const marker = L.circleMarker([row.lat, row.lon], {
        radius: isSelected ? 12 : 7 + row.risk_score / 18,
        color: isSelected ? '#111827' : riskColor(row.risk_score),
        fillColor: riskColor(row.risk_score),
        fillOpacity: isSelected ? 0.95 : 0.78,
        weight: isSelected ? 3 : 1.5,
      });

      marker.bindPopup(`
        <div class="map-popup">
          <strong>リスク ${row.risk_score.toFixed(1)}</strong>
          <span>${row.type} / 次数${row.degree}</span>
          <span>対象校まで ${formatMeters(row.school_dist)}</span>
          <span>${row.reason_codes || ''}</span>
        </div>
      `);
      marker.on('click', () => onSelect(row));
      marker.addTo(group);
    });
  }, [rows, selected, onSelect]);

  useEffect(() => {
    if (!mapRef.current || !selected) return;
    mapRef.current.flyTo([selected.lat, selected.lon], 18, { duration: 0.55 });
  }, [selected]);

  return <div className="map" ref={mapElement} aria-label="交差点リスクマップ" />;
}

function ScoreBar({ label, value, color }) {
  return (
    <div className="score-bar">
      <div className="score-bar__header">
        <span>{label}</span>
        <strong>{Math.round(value)}</strong>
      </div>
      <div className="score-bar__track">
        <span style={{ width: `${Math.max(4, Math.min(100, value))}%`, background: color }} />
      </div>
    </div>
  );
}

function IntersectionList({ rows, selected, onSelect }) {
  return (
    <div className="rank-list" role="list">
      {rows.map((row) => (
        <button
          type="button"
          key={row.node_id}
          className={`rank-row ${selected?.node_id === row.node_id ? 'is-selected' : ''}`}
          onClick={() => onSelect(row)}
        >
          <span className="rank-row__score" style={{ color: riskColor(row.risk_score) }}>
            {Math.round(row.risk_score)}
          </span>
          <span className="rank-row__body">
            <strong>#{row.rank} {row.type} / 次数{row.degree}</strong>
            <span>{row.worst_approach}進入・対象校まで{formatMeters(row.school_dist)}</span>
            <small>{row.archetypes === '—' ? row.reason_codes : row.archetypes}</small>
          </span>
        </button>
      ))}
    </div>
  );
}

function DetailPanel({ selected }) {
  if (!selected) {
    return (
      <section className="detail empty-state">
        <Crosshair size={18} />
        <span>交差点を選択すると、リスク理由と構造指標を表示します。</span>
      </section>
    );
  }

  return (
    <section className="detail">
      <div className="detail__main">
        <div>
          <p className="label">選択中の交差点</p>
          <h2>リスク {selected.risk_score.toFixed(1)} <span>{riskLabel(selected.risk_score)}</span></h2>
          <p className="detail__meta">
            {selected.type} / 次数{selected.degree} / 最悪進入 {selected.worst_approach}
          </p>
        </div>
        <div className="detail__distance">
          <span>対象校まで</span>
          <strong>{formatMeters(selected.school_dist)}</strong>
        </div>
      </div>

      <div className="detail__scores">
        <ScoreBar label="見通し" value={selected.S_vis} color="#c63f35" />
        <ScoreBar label="構造" value={selected.S_geom} color="#d9822b" />
        <ScoreBar label="交錯" value={selected.S_conf} color="#2f6f9f" />
      </div>

      <div className="metric-grid">
        <span><strong>{Math.round(selected.sight_obstruction * 100)}%</strong>視距遮蔽</span>
        <span><strong>{selected.cross_dev.toFixed(0)}°</strong>直交ズレ</span>
        <span><strong>{selected.min_width.toFixed(1)}m</strong>最小幅員</span>
        <span><strong>{selected.ped_count}</strong>横断歩道</span>
      </div>

      <p className="reasons">{selected.reason_codes}</p>
    </section>
  );
}

function App() {
  const rows = useMemo(() => parseRiskRows(riskCsv), []);
  const [riskBand, setRiskBand] = useState('all');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(rows[0]);
  const csvDownloadUrl = useMemo(
    () => URL.createObjectURL(new Blob([riskCsv], { type: 'text/csv;charset=utf-8' })),
    [],
  );

  const filteredRows = useMemo(() => {
    const band = RISK_BANDS.find((item) => item.id === riskBand) || RISK_BANDS[0];
    const q = query.trim().toLowerCase();

    return rows.filter((row) => {
      const inBand = row.risk_score >= band.min && row.risk_score < band.max;
      if (!inBand) return false;
      if (!q) return true;
      return [
        row.type,
        row.worst_approach,
        row.archetypes,
        row.reason_codes,
        row.confidence,
        String(row.node_id),
      ].join(' ').toLowerCase().includes(q);
    });
  }, [rows, riskBand, query]);

  const highCount = rows.filter((row) => row.risk_score >= 75).length;
  const medianScore = rows[Math.floor(rows.length / 2)]?.risk_score ?? 0;

  useEffect(() => () => URL.revokeObjectURL(csvDownloadUrl), [csvDownloadUrl]);

  function selectAndKeepVisible(row) {
    setSelected(row);
  }

  function resetView() {
    setRiskBand('all');
    setQuery('');
    setSelected(rows[0]);
  }

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <header className="app-header">
          <div className="brand">
            <MapPinned size={24} />
            <div>
              <h1>交差点リスクマップ</h1>
              <p>桜蔭中学校・高等学校 / 600m圏</p>
            </div>
          </div>
          <button className="icon-button" type="button" onClick={resetView} title="表示をリセット">
            <LocateFixed size={18} />
          </button>
        </header>

        <div className="summary-strip">
          <span><strong>{rows.length}</strong>交差点</span>
          <span><strong>{highCount}</strong>高リスク</span>
          <span><strong>{medianScore.toFixed(1)}</strong>中央値</span>
        </div>

        <div className="search-box">
          <Search size={17} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="類型・理由・ノードIDで検索"
          />
        </div>

        <section className="filter-section">
          <div className="section-title">
            <Filter size={16} />
            <span>リスク帯</span>
          </div>
          <div className="segmented">
            {RISK_BANDS.map((band) => (
              <button
                type="button"
                key={band.id}
                className={riskBand === band.id ? 'is-active' : ''}
                onClick={() => setRiskBand(band.id)}
              >
                {band.label}
              </button>
            ))}
          </div>
        </section>

        <div className="legend" aria-label="凡例">
          <span><i style={{ background: '#c63f35' }} />75+</span>
          <span><i style={{ background: '#d9822b' }} />60-74</span>
          <span><i style={{ background: '#caa230' }} />45-59</span>
          <span><i style={{ background: '#2e8b57' }} />低</span>
        </div>

        <IntersectionList rows={filteredRows} selected={selected} onSelect={selectAndKeepVisible} />
      </aside>

      <section className="workspace">
        <div className="map-toolbar">
          <div>
            <span>表示中 {filteredRows.length} / {rows.length}</span>
            <strong>{selected ? `選択: #${selected.rank} リスク${selected.risk_score.toFixed(1)}` : '未選択'}</strong>
          </div>
          <a className="export-button" href={csvDownloadUrl} download="risk_ranking.csv">
            <Download size={16} />
            CSV
          </a>
        </div>
        <MapView rows={filteredRows} selected={selected} onSelect={selectAndKeepVisible} />
        <DetailPanel selected={selected} />
      </section>
    </main>
  );
}

function Root() {
  const [mode, setMode] = useState('matching');
  return (
    <>
      <div className="mode-tabs" role="tablist">
        <button type="button" className={mode === 'matching' ? 'is-active' : ''} onClick={() => setMode('matching')}>
          マッチング
        </button>
        <button type="button" className={mode === 'app' ? 'is-active' : ''} onClick={() => setMode('app')}>
          散歩（縁メーター）
        </button>
        <button type="button" className={mode === 'risk' ? 'is-active' : ''} onClick={() => setMode('risk')}>
          角の分析
        </button>
      </div>
      {mode === 'matching' && <MatchingApp />}
      {mode === 'app' && <ProductionApp />}
      {mode === 'risk' && <App />}
      {/* EncounterApp（縁マップ・内部エンジン可視化）はコード温存・ナビ非表示 */}
      {false && <EncounterApp />}
    </>
  );
}

createRoot(document.getElementById('root')).render(<Root />);
