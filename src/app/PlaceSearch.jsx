import React, { useEffect, useRef, useState } from 'react';
import { Search, Loader, MapPin } from 'lucide-react';
import { geocodeSearch } from '../lib/geo-services.js';

// 場所検索フィールド（Nominatim, デバウンス）。選択で onSelect({label,lat,lon}) を返す。
export default function PlaceSearch({ value, onSelect, placeholder = '駅名・住所で検索', quick = [] }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const timer = useRef(null);
  const ctrl = useRef(null);

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    if (q.trim().length < 2) {
      setResults([]);
      return undefined;
    }
    timer.current = setTimeout(async () => {
      if (ctrl.current) ctrl.current.abort();
      ctrl.current = new AbortController();
      setLoading(true);
      setError(null);
      try {
        const r = await geocodeSearch(q, { signal: ctrl.current.signal });
        setResults(r);
        setOpen(true);
      } catch (e) {
        if (e.name !== 'AbortError') setError('検索できませんでした');
      } finally {
        setLoading(false);
      }
    }, 500); // Nominatim 利用規約: 1req/sec 目安
    return () => timer.current && clearTimeout(timer.current);
  }, [q]);

  function choose(place) {
    onSelect(place);
    setQ('');
    setResults([]);
    setOpen(false);
  }

  return (
    <div className="place-search">
      <div className="place-search__field">
        {loading ? <Loader size={16} className="spin" /> : <Search size={16} />}
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onFocus={() => results.length && setOpen(true)}
          placeholder={placeholder}
        />
      </div>
      {value && !q && (
        <div className="place-search__selected"><MapPin size={13} /> {value.label}</div>
      )}
      {quick.length > 0 && !q && (
        <div className="place-search__quick">
          {quick.map((a) => (
            <button type="button" key={a.type} onClick={() => choose({ label: a.label, lat: a.lat, lon: a.lon })}>
              {a.type === 'home' ? '🏠' : '🏢'} {a.label}
            </button>
          ))}
        </div>
      )}
      {error && <div className="place-search__error">{error}</div>}
      {open && results.length > 0 && (
        <ul className="place-search__list">
          {results.map((r) => (
            <li key={`${r.lat},${r.lon}`}>
              <button type="button" onClick={() => choose(r)}>
                <strong>{r.label}</strong>
                <small>{r.full}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
