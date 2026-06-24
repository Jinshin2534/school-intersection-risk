"""特徴量組み立て層.

統合済み交差点ノードごとに、構造・見通し・交錯の生特徴量を計算して
GeoDataFrame（1行=1交差点）にまとめる。approach（進入脚）非対称も最悪脚で集約。
"""
from __future__ import annotations

import geopandas as gpd
import pandas as pd
from shapely import STRtree
from shapely.geometry import LineString, Point

from . import geometry as gm

# 次数→車両交錯点（交通工学の概算）
_CONFLICT_POINTS = {3: 9, 4: 32, 5: 60, 6: 90}
# highway クラス既定幅員[m]（width/lanes タグ欠損時のフォールバック）
_WIDTH_TABLE = {"motorway": 12, "trunk": 11, "primary": 9, "secondary": 8,
                "tertiary": 6.5, "unclassified": 4.5, "residential": 4.0,
                "living_street": 3.5, "service": 3.0, "road": 4.0}


def _first(v):
    """リスト→先頭、欠損(None/NaN)→None に正規化。

    OSMタグの欠損は pandas 上で NaN で返るため、None チェックだけだと
    float(str(nan))=nan として漏れる。pd.isna で確実に欠損扱いにする。
    """
    if isinstance(v, list):
        v = v[0] if v else None
    if v is None:
        return None
    try:
        if pd.isna(v):
            return None
    except (TypeError, ValueError):
        return v
    return v


def _parse_width(attrs) -> tuple[float, bool]:
    """(幅員[m], 既定値で埋めたか) を返す。width→lanes→highwayクラスの順。"""
    w = _first(attrs.get("width"))
    if w is not None:
        try:
            return float(str(w).split()[0].replace(",", ".")), False
        except Exception:
            pass
    ln = _first(attrs.get("lanes"))
    if ln is not None:
        try:
            return float(ln) * 3.0, False
        except Exception:
            pass
    hw = _first(attrs.get("highway"))
    return _WIDTH_TABLE.get(hw, 4.0), True


def classify_type(degree: int, bearings) -> str:
    """次数と脚方位から交差点形状を分類。"""
    if degree <= 2:
        return "through"
    if degree == 3:
        # 2脚がほぼ一直線(≈180°) → T字（残り1脚がステム）
        opp = any(abs(gm.angular_diff(bearings[i], bearings[j]) - 180) < 25
                  for i in range(3) for j in range(i + 1, 3))
        if opp:
            return "T"
        gaps = gm.sorted_gaps(bearings)
        if all(abs(gp - 120) < 35 for gp in gaps):
            return "Y"
        return "T_skew"
    if degree == 4:
        return "cross_skew" if gm.angular_spacing_skew(bearings) > 35 else "cross"
    return "multi"


def _legs_for_nodes(edges: gpd.GeoDataFrame):
    """node_id -> [(neighbor, geometry, attrs), ...]（隣接ノード単位で最短脚に集約）。"""
    e = edges.reset_index()
    legs: dict[int, dict] = {}
    for row in e.itertuples(index=False):
        d = row._asdict()
        u, v = d.get("u"), d.get("v")
        geom = d.get("geometry")
        if geom is None or u is None or v is None:
            continue
        length = geom.length
        for a, b in ((u, v), (v, u)):
            if a == b:
                continue  # self loop
            slot = legs.setdefault(a, {})
            if b not in slot or length < slot[b][0]:
                slot[b] = (length, geom, d)
    # 隣接ノード単位の dict を list に
    return {nid: [(nb, val[1], val[2]) for nb, val in slot.items()] for nid, slot in legs.items()}


def build_features(nodes, edges, crs, buildings, obstacles_union,
                   schools, crossings, control, cfg) -> gpd.GeoDataFrame:
    d1 = cfg["sight"]["d1"]
    d2 = cfg["sight"]["d2"]
    r_density = cfg["radii"]["builtup_density"]
    r_control = cfg["radii"]["control"]
    r_crossing = cfg["radii"]["crossing"]

    # 建物 STRtree（セットバック最短距離・建蔽率用）
    bgeoms = list(buildings.geometry.values) if buildings is not None else []
    btree = STRtree(bgeoms) if bgeoms else None

    sgeoms = list(schools.values) if schools is not None else []
    stree = STRtree(sgeoms) if sgeoms else None
    target_school_pt = None
    area = cfg.get("area", {})
    if area.get("lat") is not None and area.get("lon") is not None:
        target_school_pt = gpd.GeoSeries(
            [Point(float(area["lon"]), float(area["lat"]))],
            crs=4326,
        ).to_crs(crs).iloc[0]
    cross_pts = list(crossings.values) if crossings is not None else []
    ctree = STRtree(cross_pts) if cross_pts else None
    ctrl_pts = list(control.values) if control is not None else []
    ctrltree = STRtree(ctrl_pts) if ctrl_pts else None

    legs_map = _legs_for_nodes(edges)
    nodes_ll = nodes.to_crs(4326)

    rows = []
    for nid, nrow in nodes.iterrows():
        legs = legs_map.get(nid, [])
        node_xy = (nrow.geometry.x, nrow.geometry.y)
        # 脚方位・曲率・幅員
        bearings, sinus, turns, widths, w_defaulted, hw_classes = [], [], [], [], [], []
        for nb, geom, attrs in legs:
            if not isinstance(geom, LineString):
                continue
            bearings.append(gm.leg_bearing(geom, node_xy, sample=cfg["sight"]["bearing_sample"]))
            s, t = gm.leg_curvature(geom, node_xy, length=cfg["radii"]["curvature"])
            sinus.append(s)
            turns.append(t)
            w, dfl = _parse_width(attrs)
            widths.append(w)
            w_defaulted.append(dfl)
            hw_classes.append(_first(attrs.get("highway")))
        degree = len(bearings)
        if degree < 3:
            continue  # 行き止まり・通過点は交差点でない

        itype = classify_type(degree, bearings)
        spacing_skew = gm.angular_spacing_skew(bearings)
        min_angle = gm.min_leg_angle(bearings)
        cross_dev = gm.crossing_angle_deviation(bearings)
        approach_sinu = max(sinus) if sinus else 1.0
        approach_bend = max(turns) if turns else 0.0
        min_w, max_w = min(widths), max(widths)
        width_diff = max_w - min_w
        width_defaulted = any(w_defaulted)

        # 視距三角形 遮蔽（脚ごと→最悪脚で集約）
        node_pt = Point(node_xy)
        local_obs = None
        if obstacles_union is not None:
            local_obs = obstacles_union.intersection(node_pt.buffer(max(d1, d2) + 8))
            if local_obs.is_empty:
                local_obs = None
        sight_per_leg = []
        for i in range(degree):
            best = 0.0
            for j in range(degree):
                if i == j:
                    continue
                tri = gm.sight_triangle(node_xy, bearings[i], bearings[j], d1, d2)
                r = gm.obstruction_ratio(tri, local_obs)
                if r > best:
                    best = r
            sight_per_leg.append(best)
        sight_obstruction = max(sight_per_leg) if sight_per_leg else 0.0
        worst_i = sight_per_leg.index(sight_obstruction) if sight_per_leg else 0
        worst_from = gm.compass_name(bearings[worst_i]) if bearings else "—"

        # 角の建物セットバック（最短距離）
        if btree is not None:
            idx = btree.query_nearest(node_pt)
            idx = int(idx[0]) if hasattr(idx, "__len__") and len(idx) else int(idx)
            corner_setback = float(node_pt.distance(bgeoms[idx]))
            has_building_info = True
        else:
            corner_setback = 999.0
            has_building_info = False

        # 沿道建蔽率（半径内の建物面積比）
        if btree is not None:
            buf = node_pt.buffer(r_density)
            cand = btree.query(buf, predicate="intersects")
            area = sum(bgeoms[int(k)].intersection(buf).area for k in cand)
            builtup_density = area / buf.area
        else:
            builtup_density = 0.0

        # 交通制御の有無
        control_absence = 1.0
        if ctrltree is not None and len(ctrl_pts):
            cand = ctrltree.query(node_pt.buffer(r_control), predicate="intersects")
            control_absence = 0.0 if len(cand) else 1.0

        # 横断歩道数（近傍）
        ped_count = 0
        if ctree is not None:
            cand = ctree.query(node_pt.buffer(r_crossing), predicate="intersects")
            ped_count = int(len(cand))

        # 対象校までの距離。area.lat/lon がある場合は、周辺の別学校ではなく
        # 評価対象校そのものへの近接性として扱う。
        if target_school_pt is not None:
            school_dist = float(node_pt.distance(target_school_pt))
            school_found = True
        elif stree is not None and len(sgeoms):
            sidx = stree.query_nearest(node_pt)
            sidx = int(sidx[0]) if hasattr(sidx, "__len__") and len(sidx) else int(sidx)
            school_dist = float(node_pt.distance(sgeoms[sidx]))
            school_found = True
        else:
            school_dist = 9999.0
            school_found = False

        conflict_points = _CONFLICT_POINTS.get(degree, 90 + (degree - 6) * 20 if degree > 6 else 9)
        # 自転車混在: v0は住宅地混在を既定。脚が幹線(primary/secondary)主体なら緩める。
        big = [h in ("primary", "secondary", "trunk") for h in hw_classes if h]
        cycle_mixing = 0.5 if big and all(big) else 1.0

        llrow = nodes_ll.loc[nid]
        rows.append({
            "node_id": nid,
            "lat": llrow.geometry.y, "lon": llrow.geometry.x,
            "degree": degree, "type": itype,
            "spacing_skew": spacing_skew, "min_angle": min_angle, "cross_dev": cross_dev,
            "approach_sinu": approach_sinu, "approach_bend": approach_bend,
            "min_width": min_w, "max_width": max_w, "width_diff": width_diff,
            "width_defaulted": width_defaulted,
            "sight_obstruction": sight_obstruction, "worst_from": worst_from,
            "corner_setback": corner_setback, "has_building_info": has_building_info,
            "builtup_density": builtup_density,
            "control_absence": control_absence,
            "ped_count": ped_count,
            "school_dist": school_dist, "school_found": school_found,
            "conflict_points": conflict_points,
            "cycle_mixing": cycle_mixing,
            "geometry": nrow.geometry,
        })

    gdf = gpd.GeoDataFrame(rows, geometry="geometry", crs=crs)
    return gdf
