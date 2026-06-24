"""可視化・出力層: folium地図 / CSVランキング / GeoPackage。"""
from __future__ import annotations

import os

import folium


def _color(score: float) -> str:
    if score >= 75:
        return "#c0392b"   # 赤
    if score >= 60:
        return "#e67e22"   # 橙
    if score >= 45:
        return "#f1c40f"   # 黄
    return "#27ae60"       # 緑


def _popup_html(row) -> str:
    return f"""
    <div style="font-family:sans-serif;font-size:12px;min-width:240px">
      <b>リスク {row['risk_score']:.0f}</b> / 100 &nbsp;<span style="color:#888">[{row['type']} 次数{int(row['degree'])}]</span><br>
      見通し {row['S_vis']:.0f} ・ 構造 {row['S_geom']:.0f} ・ 交錯 {row['S_conf']:.0f}<br>
      最悪進入: <b>{row['worst_approach']}</b> ／ 信頼度: {row['confidence']}<br>
      <span style="color:#b03a2e">{row['archetypes']}</span><br>
      <span style="color:#555">{row['reason_codes']}</span>
    </div>"""


def make_map(gdf, center, path):
    m = folium.Map(location=[center[0], center[1]], zoom_start=16, tiles="cartodbpositron")
    folium.Marker(center, tooltip="エリア中心",
                  icon=folium.Icon(color="blue", icon="info-sign")).add_to(m)
    for _, row in gdf.iterrows():
        folium.CircleMarker(
            location=[row["lat"], row["lon"]],
            radius=5 + row["risk_score"] / 10.0,
            color=_color(row["risk_score"]), fill=True,
            fill_color=_color(row["risk_score"]), fill_opacity=0.75, weight=1,
            popup=folium.Popup(_popup_html(row), max_width=300),
            tooltip=f"{row['risk_score']:.0f}",
        ).add_to(m)
    # 凡例
    legend = """
    <div style="position:fixed;bottom:24px;left:24px;z-index:9999;background:white;
      padding:10px 12px;border:1px solid #ccc;border-radius:6px;font-size:12px;font-family:sans-serif">
      <b>リスクスコア</b><br>
      <span style="color:#c0392b">●</span> 75+ &nbsp;
      <span style="color:#e67e22">●</span> 60–75<br>
      <span style="color:#f1c40f">●</span> 45–60 &nbsp;
      <span style="color:#27ae60">●</span> &lt;45
    </div>"""
    m.get_root().html.add_child(folium.Element(legend))
    m.save(path)
    return path


_CSV_COLS = ["node_id", "lat", "lon", "risk_score", "S_vis", "S_geom", "S_conf",
             "type", "degree", "worst_approach", "archetypes", "confidence",
             "sight_obstruction", "corner_setback", "spacing_skew", "cross_dev",
             "min_angle", "min_width", "width_diff", "control_absence",
             "ped_count", "school_dist", "builtup_density", "reason_codes"]


def export(gdf, outdir, center):
    os.makedirs(outdir, exist_ok=True)
    html = make_map(gdf, center, os.path.join(outdir, "risk_map.html"))
    cols = [c for c in _CSV_COLS if c in gdf.columns]
    csv = os.path.join(outdir, "risk_ranking.csv")
    gdf[cols].to_csv(csv, index=False, encoding="utf-8-sig")
    gpkg = os.path.join(outdir, "intersections.gpkg")
    try:
        gdf.to_crs(4326).to_file(gpkg, driver="GPKG")
    except Exception as e:
        gpkg = f"(GeoPackage書出スキップ: {type(e).__name__})"
    return html, csv, gpkg
