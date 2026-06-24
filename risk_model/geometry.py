"""幾何コア（純関数）.

すべて投影済み（メートル単位）座標を前提にする。
方位は「コンパス方位」: 0=北(+y), 90=東(+x), 時計回り、範囲 [0,360)。

ここに集約した関数は OSM など外部入力に依存しないため、tests/test_geometry.py で
数式そのものの正しさを単体検証できる（パイプラインの信頼の土台）。
"""
from __future__ import annotations

import math
from typing import Sequence

from shapely.geometry import LineString, Polygon
from shapely.ops import substring

# ---------------------------------------------------------------------------
# 方位・角度
# ---------------------------------------------------------------------------

def bearing_deg(x0: float, y0: float, x1: float, y1: float) -> float:
    """投影座標 (x=東, y=北) で (x0,y0)→(x1,y1) のコンパス方位[deg]。"""
    dx = x1 - x0
    dy = y1 - y0
    # atan2(東成分, 北成分) で北基準・時計回りの方位になる
    return math.degrees(math.atan2(dx, dy)) % 360.0


def unit_vector(bearing: float) -> tuple[float, float]:
    """コンパス方位→単位ベクトル (dx東, dy北)。"""
    r = math.radians(bearing)
    return (math.sin(r), math.cos(r))


def angular_diff(a: float, b: float) -> float:
    """2方位の最小差 [0,180]。"""
    d = abs((a - b) % 360.0)
    return min(d, 360.0 - d)


def sorted_gaps(bearings: Sequence[float]) -> list[float]:
    """脚方位を円周上に並べたときの隣接ギャップ列（合計360）。"""
    bs = sorted(b % 360.0 for b in bearings)
    n = len(bs)
    return [(bs[(i + 1) % n] - bs[i]) % 360.0 for i in range(n)]


def angular_spacing_skew(bearings: Sequence[float]) -> float:
    """脚の等間隔配置(360/n)からの最大ズレ[deg]。0=完全に均等（直交十字など）。

    なぜ効くか: 斜め交差はギャップが不均等になり、鋭角側に肩越し死角を生む。
    """
    n = len(bearings)
    if n < 2:
        return 0.0
    ideal = 360.0 / n
    return max(abs(g - ideal) for g in sorted_gaps(bearings))


def min_leg_angle(bearings: Sequence[float]) -> float:
    """隣接脚間の最小角[deg]。小さいほど鋭角脚が存在＝死角＋急転回。"""
    if len(bearings) < 2:
        return 180.0
    return min(sorted_gaps(bearings))


def crossing_angle_deviation(bearings: Sequence[float]) -> float:
    """主交差ペアの交差角の 90° からのズレ |θ-90|[deg]（4枝向けの直交ズレ指標）。

    各脚について「最も反対向きに近い脚」をペアにして2軸を作り、軸間角を交差角とする。
    3枝など綺麗な十字でない場合は angular_spacing_skew で代替する想定。
    """
    bs = sorted(b % 360.0 for b in bearings)
    n = len(bs)
    if n < 2:
        return 0.0
    # 各脚から見て最も 180° に近い相手を探し、軸方位（0-180）を集める
    axes = []
    for i in range(n):
        best_j, best = None, 1e9
        for j in range(n):
            if i == j:
                continue
            dev = abs(angular_diff(bs[i], bs[j]) - 180.0)
            if dev < best:
                best, best_j = dev, j
        axes.append(bs[i] % 180.0)
    uniq = sorted(set(round(a, 1) for a in axes))
    if len(uniq) < 2:
        return 0.0
    # 異なる2軸間の角度の中で、90°から最も外れているものを返す
    devs = []
    for i in range(len(uniq)):
        for j in range(i + 1, len(uniq)):
            ang = angular_diff(uniq[i], uniq[j])
            ang = min(ang, 180 - ang)  # 軸なので 0-90 に畳む
            devs.append(abs(ang - 90.0))
    return min(devs) if devs else 0.0


def compass_name(bearing: float) -> str:
    """方位→8方位の日本語名（reason code 表示用）。"""
    dirs = ["北", "北東", "東", "南東", "南", "南西", "西", "北西"]
    return dirs[int((bearing % 360 + 22.5) // 45) % 8]


# ---------------------------------------------------------------------------
# 曲率・屈曲
# ---------------------------------------------------------------------------

def sinuosity(line: LineString) -> float:
    """弧長/弦長（≥1, 1=直線）。手前道路が曲がるほど大きい。"""
    coords = list(line.coords)
    if len(coords) < 2:
        return 1.0
    chord = math.dist(coords[0], coords[-1])
    if chord < 1e-6:
        return 1.0
    return line.length / chord


def total_turning(line: LineString) -> float:
    """連続セグメント間の方位変化の総和[deg]（2点直線は0）。"""
    coords = list(line.coords)
    if len(coords) < 3:
        return 0.0
    segb = [bearing_deg(coords[i][0], coords[i][1], coords[i + 1][0], coords[i + 1][1])
            for i in range(len(coords) - 1)]
    return sum(angular_diff(segb[i], segb[i + 1]) for i in range(len(segb) - 1))


def _oriented_coords(line: LineString, node_xy: tuple[float, float]) -> list:
    """coords[0] が node_xy 側になるよう向きを揃える。"""
    coords = list(line.coords)
    if math.dist(coords[0], node_xy) > math.dist(coords[-1], node_xy):
        coords = coords[::-1]
    return coords


def point_along(line: LineString, node_xy: tuple[float, float], dist: float) -> tuple[float, float]:
    """node_xy 側の端から弧長 dist[m] 進んだ点。"""
    ls = LineString(_oriented_coords(line, node_xy))
    p = ls.interpolate(min(dist, ls.length))
    return (p.x, p.y)


def leg_bearing(line: LineString, node_xy: tuple[float, float], sample: float = 15.0) -> float:
    """node から脚が出ていく方位。端点ノイズを避けるため sample[m] 先で計測。"""
    px, py = point_along(line, node_xy, sample)
    return bearing_deg(node_xy[0], node_xy[1], px, py)


def _heading(seg: LineString, a: float, b: float) -> float:
    pa, pb = seg.interpolate(a), seg.interpolate(b)
    return bearing_deg(pa.x, pa.y, pb.x, pb.y)


def leg_curvature(line: LineString, node_xy: tuple[float, float], length: float = 50.0) -> tuple[float, float]:
    """node から length[m] 区間の (sinuosity, 正味方位変化[deg])。

    正味方位変化 = 区間入口の進行方位と出口方位の差。総和(total_turning)と違い
    デジタイズ上の微小ジグザグに鈍感で、「持続的に曲がっている＝見通しを奪う」曲率だけ拾う。
    """
    coords = _oriented_coords(line, node_xy)
    ls = LineString(coords)
    seg = ls if ls.length <= length else substring(ls, 0.0, length)
    sl = seg.length
    if sl < 4.0:
        return 1.0, 0.0
    span = min(12.0, sl * 0.4)
    return sinuosity(seg), angular_diff(_heading(seg, 0.0, span), _heading(seg, sl - span, sl))


# ---------------------------------------------------------------------------
# 視距三角形（見通しの中核）
# ---------------------------------------------------------------------------

def sight_triangle(node_xy: tuple[float, float], bearing_i: float, bearing_j: float,
                   d1: float, d2: float) -> Polygon:
    """進入脚 i（長さ d1）と交差脚 j（長さ d2）が張る視距三角形。

    ここに建物/塀/植栽が入ると、交差車両の視認が遅れる＝出会い頭リスク。
    """
    ux_i, uy_i = unit_vector(bearing_i)
    ux_j, uy_j = unit_vector(bearing_j)
    p_i = (node_xy[0] + d1 * ux_i, node_xy[1] + d1 * uy_i)
    q_j = (node_xy[0] + d2 * ux_j, node_xy[1] + d2 * uy_j)
    return Polygon([node_xy, p_i, q_j])


def obstruction_ratio(triangle: Polygon, obstacles) -> float:
    """視距三角形のうち障害物に覆われる面積比 [0,1]。"""
    if obstacles is None or triangle.area < 1e-9:
        return 0.0
    try:
        inter = triangle.intersection(obstacles)
    except Exception:
        # 不正ジオメトリは buffer(0) で修復してから
        inter = triangle.buffer(0).intersection(obstacles.buffer(0))
    if inter.is_empty:
        return 0.0
    return max(0.0, min(1.0, inter.area / triangle.area))
