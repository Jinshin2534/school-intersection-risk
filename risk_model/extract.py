"""OSM 抽出層.

役割:
  - drive 道路網を取得 → メートル系へ投影 → 交差点ノードを統合(consolidation)
  - 障害物（建物/塀/植栽）を取得 → 投影 → 視距計算用の union ジオメトリ化
  - POI（学校/横断歩道/交通制御）を取得 → 投影点群化

osmnx 2.1 系の API を使用。データが無いタグは InsufficientResponseError 等で落ちるため
すべて握りつぶして空を返す（PoCはOSM欠損が前提）。
"""
from __future__ import annotations

import warnings

import geopandas as gpd
import osmnx as ox
from shapely.geometry import MultiPolygon, Polygon
from shapely.ops import unary_union

warnings.filterwarnings("ignore")
ox.settings.use_cache = True
ox.settings.log_console = False
ox.settings.requests_timeout = 180


# ---------------------------------------------------------------------------
# 道路網
# ---------------------------------------------------------------------------

def fetch_network(center: tuple[float, float], dist: float, consolidate_tol: float = 12.0):
    """drive 網を取得・投影・交差点統合し、(graph, nodes_gdf, edges_gdf, crs) を返す。

    consolidation により、複線道路や近接ノードを実交差点1つに束ねる（角度計算の前提）。
    """
    G = ox.graph_from_point(center, dist=dist, dist_type="bbox",
                            network_type="drive", simplify=True)
    Gp = ox.project_graph(G)  # 自動でUTM(メートル)へ
    Gc = ox.consolidate_intersections(
        Gp, tolerance=consolidate_tol, rebuild_graph=True,
        dead_ends=False, reconnect_edges=True,
    )
    nodes, edges = ox.graph_to_gdfs(Gc, nodes=True, edges=True, fill_edge_geometry=True)
    return Gc, nodes, edges, nodes.crs


# ---------------------------------------------------------------------------
# 障害物（見通しを遮る）
# ---------------------------------------------------------------------------

def _safe_features(center, dist, tags):
    """features_from_point の安全版。無ければ None。"""
    try:
        gdf = ox.features_from_point(center, tags=tags, dist=dist)
        return gdf if len(gdf) else None
    except Exception:
        return None


def _polygons_only(gdf, crs):
    """(Multi)Polygon だけを投影して返す。"""
    if gdf is None:
        return None
    g = gdf.to_crs(crs)
    g = g[g.geometry.notna() & ~g.geometry.is_empty]
    g = g[g.geometry.geom_type.isin(["Polygon", "MultiPolygon"])]
    return g if len(g) else None


def fetch_obstacles(center, dist, crs):
    """建物ポリゴン GeoDataFrame と、視線を遮る障害物の union を返す。

    障害物 = 建物 ∪ 塀/フェンス/生垣(線をバッファ) ∪ 樹林/並木/公園(面)。
    塀や生垣も運転者目線高さの視線を遮るため含める。
    """
    bld = _polygons_only(_safe_features(center, dist, {"building": True}), crs)

    pieces = []
    if bld is not None:
        pieces.extend(list(bld.geometry.values))

    # 塀・フェンス・生垣・擁壁: 線形が多い → 0.4m バッファで面化
    barr = _safe_features(center, dist, {"barrier": ["wall", "fence", "hedge", "retaining_wall"]})
    if barr is not None:
        b = barr.to_crs(crs)
        for geom in b.geometry.values:
            if geom is None or geom.is_empty:
                continue
            if "Line" in geom.geom_type:
                pieces.append(geom.buffer(0.4))
            elif "Polygon" in geom.geom_type:
                pieces.append(geom)

    # 樹林・並木・公園など面的植栽
    veg = _safe_features(center, dist, {"natural": ["wood", "scrub", "tree_row"],
                                        "landuse": "forest", "leisure": "park"})
    if veg is not None:
        v = veg.to_crs(crs)
        for geom in v.geometry.values:
            if geom is None or geom.is_empty:
                continue
            if "Line" in geom.geom_type:
                pieces.append(geom.buffer(1.5))
            elif "Polygon" in geom.geom_type:
                pieces.append(geom)

    union = unary_union(pieces) if pieces else None
    if union is not None and union.geom_type not in ("Polygon", "MultiPolygon"):
        # 線が混じった場合に備え面のみ残す
        if hasattr(union, "geoms"):
            polys = [g for g in union.geoms if "Polygon" in g.geom_type]
            union = unary_union(polys) if polys else None
    return bld, union


# ---------------------------------------------------------------------------
# POI（学校/横断歩道/交通制御）
# ---------------------------------------------------------------------------

def _points(gdf, crs):
    """任意ジオメトリを投影し代表点(centroid)の GeoSeries にする。"""
    if gdf is None:
        return None
    g = gdf.to_crs(crs)
    g = g[g.geometry.notna() & ~g.geometry.is_empty]
    if not len(g):
        return None
    return gpd.GeoSeries(g.geometry.centroid.values, crs=crs)


def fetch_pois(center, dist, crs):
    """(schools, crossings, control) の投影点群を返す。"""
    schools = _points(_safe_features(center, dist, {"amenity": "school"}), crs)
    crossings = _points(_safe_features(center, dist, {"highway": "crossing"}), crs)
    control = _points(_safe_features(center, dist,
                                     {"highway": ["stop", "give_way", "traffic_signals"]}), crs)
    return schools, crossings, control
