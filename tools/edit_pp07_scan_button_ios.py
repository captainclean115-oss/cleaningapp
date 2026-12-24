#!/usr/bin/env python3
"""pp07: "Scan a check" did nothing on Tom's iPhone (2026-12-24). The button
opened the camera by clicking a hidden (display:none) file input from
script, which iPhone Safari can ignore. Now the button is a <label> for a
real file input, so tapping it opens the camera natively, no script click.
The shared camera input (crew Receive Payment) is kept off screen instead
of display:none for the same reason.
Run from anywhere: python3 tools/edit_pp07_scan_button_ios.py
"""
import os
import sys

os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
sys.path.insert(0, 'tools')
from _apply_edits import load, save, replace_once  # noqa: E402

s = load()
s = replace_once(s, """    <button id="ps-scan-btn" onclick="scanNextCheck()" type="button" style="width:100%;padding:16px;border-radius:14px;border:none;background:#15803d;color:#fff;font:700 16px 'DM Sans',sans-serif;cursor:pointer">📷 Scan a check</button>""",
"""    <label id="ps-scan-btn" for="ps-scan-input" role="button" style="display:block;box-sizing:border-box;text-align:center;width:100%;padding:16px;border-radius:14px;border:none;background:#15803d;color:#fff;font:700 16px 'DM Sans',sans-serif;cursor:pointer;-webkit-tap-highlight-color:rgba(0,0,0,0.1)">📷 Scan a check</label>
    <input type="file" id="ps-scan-input" accept="image/*" capture="environment" onchange="_ppScanInputChange(this)" style="position:absolute;left:-9999px;width:1px;height:1px;opacity:0">""", 'label button')
s = replace_once(s, """function scanNextCheck() {
  _ppCamera(function(file) {
    var item = { id: 's' + Date.now() + Math.random().toString(36).slice(2, 6), state: 'reading', thumb: null, res: null, path: null };
    try { item.thumb = URL.createObjectURL(file); } catch (e) {}
    _ppScans.unshift(item);
    _ppRenderScans();
    _ppRunScan(item, file);
  });
}""", """function _ppStartScan(file) {
  var item = { id: 's' + Date.now() + Math.random().toString(36).slice(2, 6), state: 'reading', thumb: null, res: null, path: null };
  try { item.thumb = URL.createObjectURL(file); } catch (e) {}
  _ppScans.unshift(item);
  _ppRenderScans();
  _ppRunScan(item, file);
}
function scanNextCheck() { _ppCamera(_ppStartScan); }
function _ppScanInputChange(inp) {
  var f = inp.files && inp.files[0];
  if (f) _ppStartScan(f);
  inp.value = '';
}
window._ppScanInputChange = _ppScanInputChange;""", 'start scan')
s = replace_once(s, """    inp.setAttribute('capture', 'environment');
    inp.style.display = 'none';""", """    inp.setAttribute('capture', 'environment');
    // Off screen, not display:none: iPhone Safari can ignore a script click
    // on a display:none file input.
    inp.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0';""", 'camera input offscreen')
save(s)
print('pp07 applied')
