"""geometry.py の数式単体テスト（外部データ非依存）。

実行: .venv/bin/python tests/test_geometry.py
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from shapely.geometry import LineString, Polygon, box  # noqa: E402

from risk_model import geometry as g  # noqa: E402


def approx(a, b, tol=1e-6):
    return abs(a - b) <= tol


def test_bearing():
    assert approx(g.bearing_deg(0, 0, 0, 1), 0.0)      # 北
    assert approx(g.bearing_deg(0, 0, 1, 0), 90.0)     # 東
    assert approx(g.bearing_deg(0, 0, 0, -1), 180.0)   # 南
    assert approx(g.bearing_deg(0, 0, -1, 0), 270.0)   # 西
    assert approx(g.bearing_deg(0, 0, 1, 1), 45.0)     # 北東


def test_unit_vector():
    dx, dy = g.unit_vector(90)
    assert approx(dx, 1.0) and approx(dy, 0.0, 1e-9)
    dx, dy = g.unit_vector(0)
    assert approx(dx, 0.0, 1e-9) and approx(dy, 1.0)


def test_angular_diff():
    assert approx(g.angular_diff(350, 10), 20.0)
    assert approx(g.angular_diff(10, 350), 20.0)
    assert approx(g.angular_diff(0, 180), 180.0)


def test_spacing_skew_even_cross():
    # 直交十字 → ズレ0
    assert approx(g.angular_spacing_skew([0, 90, 180, 270]), 0.0)


def test_spacing_skew_skewed_cross():
    # 0,60,180,240 → ギャップ[60,120,60,120], ideal 90 → 最大ズレ30
    assert approx(g.angular_spacing_skew([0, 60, 180, 240]), 30.0)


def test_min_leg_angle():
    assert approx(g.min_leg_angle([0, 60, 180, 240]), 60.0)
    assert approx(g.min_leg_angle([0, 90, 180, 270]), 90.0)


def test_crossing_angle_deviation():
    # 直交十字 → 直交ズレ0
    assert approx(g.crossing_angle_deviation([0, 90, 180, 270]), 0.0, 1e-6)
    # 斜め十字 0/70/180/250（軸 0 と 70 → 交差角70 → ズレ20）
    assert approx(g.crossing_angle_deviation([0, 70, 180, 250]), 20.0, 1e-6)


def test_sinuosity():
    assert approx(g.sinuosity(LineString([(0, 0), (10, 0)])), 1.0)
    # L字 (0,0)->(10,0)->(10,10): 弧長20, 弦長 14.142 → 1.414
    assert approx(g.sinuosity(LineString([(0, 0), (10, 0), (10, 10)])), 20 / math.hypot(10, 10), 1e-6)


def test_total_turning():
    assert approx(g.total_turning(LineString([(0, 0), (10, 0)])), 0.0)
    # L字は90度折れ
    assert approx(g.total_turning(LineString([(0, 0), (10, 0), (10, 10)])), 90.0, 1e-6)


def test_leg_bearing_sampled():
    # 東向きに伸びる脚 → 方位90。手前に小さなノイズがあってもsample先で安定
    line = LineString([(0, 0), (1, 0.3), (30, 0)])
    assert abs(g.leg_bearing(line, (0, 0), sample=15) - 90) < 5


def test_sight_triangle_area_and_obstruction():
    node = (0.0, 0.0)
    tri = g.sight_triangle(node, bearing_i=0, bearing_j=90, d1=10, d2=10)
    assert approx(tri.area, 50.0, 1e-6)            # 直角二等辺 10x10/2
    # box(0,0,5,5) は三角形 x+y<=10 内に完全包含 → 面積25 → 比0.5
    assert approx(g.obstruction_ratio(tri, box(0, 0, 5, 5)), 0.5, 1e-6)
    # 障害物なし → 0
    assert approx(g.obstruction_ratio(tri, None), 0.0)
    # 三角形外の障害物 → 0
    assert approx(g.obstruction_ratio(tri, box(20, 20, 25, 25)), 0.0)


def test_compass_name():
    assert g.compass_name(0) == "北"
    assert g.compass_name(90) == "東"
    assert g.compass_name(180) == "南"
    assert g.compass_name(45) == "北東"


def run():
    fns = [v for k, v in sorted(globals().items()) if k.startswith("test_") and callable(v)]
    failed = 0
    for fn in fns:
        try:
            fn()
            print(f"PASS {fn.__name__}")
        except AssertionError as e:
            failed += 1
            print(f"FAIL {fn.__name__}: {e!r}")
        except Exception as e:
            failed += 1
            print(f"ERROR {fn.__name__}: {type(e).__name__}: {e}")
    print(f"\n{len(fns) - failed}/{len(fns)} passed")
    return failed


if __name__ == "__main__":
    sys.exit(1 if run() else 0)
