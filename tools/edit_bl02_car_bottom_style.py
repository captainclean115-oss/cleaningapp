#!/usr/bin/env python3
"""Tom's mock-up (IMG_1111): bigger car, no white circle, sitting at
the bottom of the house block instead of floating above it."""
import os, sys
sys.path.insert(0, os.path.dirname(__file__))
from _apply_edits import load, save, replace_once

OLD = ("      + '#cal-body .board-live-car{position:absolute;top:-12px;transform:translateX(-50%);z-index:6;width:28px;height:28px;border-radius:50%;border:1px solid rgba(0,0,0,.15);background:#fff;font-size:16px;line-height:26px;text-align:center;padding:0;cursor:pointer;box-shadow:0 1px 4px rgba(0,0,0,.25);-webkit-tap-highlight-color:transparent}'\n"
       "      + '#cal-body .board-live-car.moving{animation:boardLiveBob 1.2s ease-in-out infinite;border-color:#16a34a}'\n")
NEW = ("      + '#cal-body .board-live-car{position:absolute;bottom:0;transform:translateX(-50%);z-index:6;width:40px;height:40px;border:none;background:none;font-size:28px;line-height:40px;text-align:center;padding:0;cursor:pointer;filter:drop-shadow(0 1px 2px rgba(0,0,0,.35));-webkit-tap-highlight-color:transparent}'\n"
       "      + '#cal-body .board-live-car.moving{animation:boardLiveBob 1.2s ease-in-out infinite}'\n")

for path in ("tools/board_live_gps.js",):
    s = open(path, encoding="utf-8").read()
    assert s.count(OLD) == 1, path
    open(path, "w", encoding="utf-8").write(s.replace(OLD, NEW))
c = load()
c = replace_once(c, OLD, NEW, "car style")
save(c)
print("ok")
