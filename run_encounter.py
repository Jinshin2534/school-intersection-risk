#!/usr/bin/env python
"""エントリポイント（『演出された偶然』MVP）.

シード経路 × 角品質から、誰がどの角で自然にすれ違えるか（縁スコア）と
各人の『今日の遭遇確率』を計算し、outputs_oin/ に書き出す。

例:
  python3 run_encounter.py
  python3 run_encounter.py --config encounter_model/config.json --outdir outputs_oin
"""
from __future__ import annotations

import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from encounter_model import pipeline  # noqa: E402


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", default=os.path.join(here, "encounter_model", "config.json"))
    ap.add_argument("--corners", default=os.path.join(here, "outputs_oin", "risk_ranking.csv"))
    ap.add_argument("--profiles", default=os.path.join(here, "seeds", "profiles.json"))
    ap.add_argument("--routes", default=os.path.join(here, "seeds", "routes.json"))
    ap.add_argument("--outdir", default=os.path.join(here, "outputs_oin"))
    args = ap.parse_args()

    cfg = pipeline.load_config(args.config)
    out_json = os.path.join(args.outdir, "encounters.json")
    out_csv = os.path.join(args.outdir, "corner_quality.csv")
    print(f"[1/2] 角カタログ + シード読込  ({args.corners})")
    pipeline.run(cfg, args.corners, args.profiles, args.routes, out_json, out_csv)
    print(f"\n完了")
    print(f"  JSON: {out_json}")
    print(f"  CSV : {out_csv}")


if __name__ == "__main__":
    main()
