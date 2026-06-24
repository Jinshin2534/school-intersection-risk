"""パイプライン: OSM抽出 → 特徴量 → スコア → 出力 を通す。"""
from __future__ import annotations

import os
import time

import yaml

from . import extract, features, score, viz


def load_config(path):
    with open(path, encoding="utf-8") as f:
        return yaml.safe_load(f)


def run(cfg, outdir):
    center = (cfg["area"]["lat"], cfg["area"]["lon"])
    t0 = time.time()
    print(f"[1/4] OSM道路網取得・統合  center={center} dist={cfg['dist']}m")
    _, nodes, edges, crs = extract.fetch_network(center, cfg["dist"], cfg["consolidate_tol"])
    print(f"      投影CRS={crs.to_string()}  ノード{len(nodes)}  エッジ{len(edges)}")

    print("[2/4] 障害物・POI取得")
    buildings, obstacles = extract.fetch_obstacles(center, cfg["dist"], crs)
    schools, crossings, control = extract.fetch_pois(center, cfg["dist"], crs)
    nb = 0 if buildings is None else len(buildings)
    print(f"      建物{nb}  学校{0 if schools is None else len(schools)}  "
          f"横断歩道{0 if crossings is None else len(crossings)}  "
          f"制御{0 if control is None else len(control)}")

    print("[3/4] 特徴量計算")
    feats = features.build_features(nodes, edges, crs, buildings, obstacles,
                                    schools, crossings, control, cfg)
    if "school_dist" in feats.columns and cfg.get("dist") is not None:
        before = len(feats)
        feats = feats[feats["school_dist"] <= float(cfg["dist"])].copy()
        if len(feats) != before:
            print(f"      対象校から{cfg['dist']}m以内に絞り込み: {before} → {len(feats)}")
    print(f"      評価対象交差点(次数≥3): {len(feats)}")

    print("[4/4] スコアリング・出力")
    scored = score.score_dataframe(feats, cfg)
    html, csv, gpkg = viz.export(scored, outdir, center)

    dt = time.time() - t0
    print(f"\n完了 ({dt:.1f}s)")
    print(f"  地図: {html}")
    print(f"  CSV : {csv}")
    print(f"  GPKG: {gpkg}")
    _print_top(scored, cfg.get("top_n", 12))
    return scored


def _print_top(scored, n):
    print(f"\n=== 上位{n}交差点 ===")
    cols = scored.head(n)
    for rank, (_, r) in enumerate(cols.iterrows(), 1):
        print(f"\n#{rank}  リスク {r['risk_score']:.0f}  "
              f"[{r['type']} 次数{int(r['degree'])}]  "
              f"見通し{r['S_vis']:.0f}/構造{r['S_geom']:.0f}/交錯{r['S_conf']:.0f}  "
              f"信頼度{r['confidence']}")
        print(f"     最悪進入 {r['worst_approach']}  ({r['lat']:.5f},{r['lon']:.5f})")
        if r["archetypes"] != "—":
            print(f"     類型: {r['archetypes']}")
        print(f"     理由: {r['reason_codes']}")
