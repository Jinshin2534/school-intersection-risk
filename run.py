#!/usr/bin/env python
"""エントリポイント.

例:
  python run.py                                  # config.yaml のデフォルト(杉並)で試作
  python run.py --lat 35.71 --lon 139.80         # 中心座標を上書き
  python run.py --dist 800 --config config.yaml
"""
from __future__ import annotations

import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from risk_model import pipeline  # noqa: E402


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", default=os.path.join(here, "config.yaml"))
    ap.add_argument("--lat", type=float)
    ap.add_argument("--lon", type=float)
    ap.add_argument("--dist", type=float)
    ap.add_argument("--outdir", default=os.path.join(here, "outputs"))
    args = ap.parse_args()

    cfg = pipeline.load_config(args.config)
    if args.lat is not None:
        cfg["area"]["lat"] = args.lat
    if args.lon is not None:
        cfg["area"]["lon"] = args.lon
    if args.dist is not None:
        cfg["dist"] = args.dist

    pipeline.run(cfg, args.outdir)


if __name__ == "__main__":
    main()
