#!/usr/bin/env python3
"""pp08: "Scan a check" still did nothing on Tom's iPhone and no photo reached
storage. Make every step visible so we can see where it stops, and remove
the likely causes:
- Scanning always switches to the Scans tab (if the screen was left on
  Recorded, new scan cards went into the hidden Scans list).
- A status line under the button: "Opening camera…", "Got the photo
  (N KB). Uploading…", "Claire is reading…", or the exact error.
- The photo shrink step gives up after 8 s and uploads the original.
- "or choose a photo" link (no capture) as a second way in.
Run from anywhere: python3 tools/edit_pp08_scan_steps.py
"""
import os
import sys

os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
sys.path.insert(0, 'tools')
from _apply_edits import load, save, replace_once  # noqa: E402

s = load()
s = replace_once(s, """    <input type="file" id="ps-scan-input" accept="image/*" capture="environment" onchange="_ppScanInputChange(this)" style="position:absolute;left:-9999px;width:1px;height:1px;opacity:0">""",
"""    <input type="file" id="ps-scan-input" accept="image/*" capture="environment" onclick="_ppScanStep('Opening camera…')" onchange="_ppScanInputChange(this)" style="position:absolute;left:-9999px;width:1px;height:1px;opacity:0">
    <input type="file" id="ps-pick-input" accept="image/*" onclick="_ppScanStep('Opening photos…')" onchange="_ppScanInputChange(this)" style="position:absolute;left:-9999px;width:1px;height:1px;opacity:0">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:6px;min-height:20px">
      <div id="ps-step" style="font-size:12px;color:var(--muted)"></div>
      <label for="ps-pick-input" id="ps-pick-btn" style="font-size:12px;font-weight:700;color:var(--accent);cursor:pointer;white-space:nowrap">or choose a photo</label>
    </div>""", 'step line + pick')
s = replace_once(s, """function _ppStartScan(file) {
  var item""", """function _ppScanStep(msg, bad) {
  var el = document.getElementById('ps-step'); if (!el) return;
  el.textContent = msg || '';
  el.style.color = bad ? '#b91c1c' : 'var(--muted)';
}
window._ppScanStep = _ppScanStep;
function _ppStartScan(file) {
  try { if (_ppScanTab !== 'scans') _ppSetScanTab('scans'); } catch (e) {}
  _ppScanStep('Got the photo (' + Math.round(((file && file.size) || 0) / 1024) + ' KB). Uploading…');
  var item""", 'start scan steps')
s = replace_once(s, """function _ppScanInputChange(inp) {
  var f = inp.files && inp.files[0];
  if (f) _ppStartScan(f);
  inp.value = '';
}""", """function _ppScanInputChange(inp) {
  var f = inp.files && inp.files[0];
  try {
    if (f) _ppStartScan(f);
    else _ppScanStep('No photo came back from the camera.', true);
  } catch (e) { _ppScanStep('Didn\\'t work: ' + ((e && e.message) || e), true); }
  try { inp.value = ''; } catch (e) {}
}""", 'input change')
s = replace_once(s, """    if (!item.path) item.path = await window.PentaPayments.scanUpload(await window.PentaPayments.toJpeg(file));
    var body = { photo_path: item.path };
    if (jobId) body.job_id = jobId;
    item.state = 'reading'; _ppRenderScans();""", """    if (!item.path) {
      var small = await Promise.race([window.PentaPayments.toJpeg(file), new Promise(function(r){ setTimeout(function(){ r(null); }, 8000); })]);
      item.path = await window.PentaPayments.scanUpload(small || file);
    }
    var body = { photo_path: item.path };
    if (jobId) body.job_id = jobId;
    _ppScanStep('Claire is reading it…');
    item.state = 'reading'; _ppRenderScans();""", 'upload with timeout')
s = replace_once(s, """    item.state = 'error'; item.res = { error: (e && e.message) || String(e) };
  }
  try { _ppBatchAdd(item); } catch (e) {}""", """    item.state = 'error'; item.res = { error: (e && e.message) || String(e) };
  }
  _ppScanStep(item.state === 'error' ? 'Didn\\'t work: ' + ((item.res && item.res.error) || 'try again') : '', item.state === 'error');
  try { _ppBatchAdd(item); } catch (e) {}""", 'step after')
save(s)
print('pp08 applied')
