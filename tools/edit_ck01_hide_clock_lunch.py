#!/usr/bin/env python3
"""ck01 -- hide the employee Clock In / Clock Out / Lunch buttons.

Tom isn't using phone clock-in (hours come from the car GPS) and the
buttons confuse employees. One flag, EMP_CLOCK_BUTTONS_ENABLED, turns them
back on later. Existing time_entries / lunch_breaks rows are untouched.

Run from the repo root:  python3 tools/edit_ck01_hide_clock_lunch.py
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _apply_edits import load, save, replace_once  # noqa: E402

c = load()

c = replace_once(c, """  // Clock button: only on today's view. Fire-and-forget the load so first
  // paint shows the cached state, then refreshes when the open-shift query
  // resolves. Hidden on past/future days (no clocking yesterday).
  var clockHost = document.getElementById('emp-clock-btn-host');
  var lunchHost = document.getElementById('emp-lunch-btn-host');
  if (clockHost) {
    if (dayOffsetMs === 0) {""", """  // Clock button: only on today's view. Fire-and-forget the load so first
  // paint shows the cached state, then refreshes when the open-shift query
  // resolves. Hidden on past/future days (no clocking yesterday).
  // ck01: hidden everywhere while EMP_CLOCK_BUTTONS_ENABLED is false.
  var clockHost = document.getElementById('emp-clock-btn-host');
  var lunchHost = document.getElementById('emp-lunch-btn-host');
  if (!EMP_CLOCK_BUTTONS_ENABLED) {
    if (clockHost) { clockHost.innerHTML = ''; clockHost.style.display = 'none'; }
    if (lunchHost) { lunchHost.innerHTML = ''; lunchHost.style.display = 'none'; }
  } else if (clockHost) {
    if (dayOffsetMs === 0) {""", "renderSchedule gate")
c = replace_once(c, """  if (lunchHost) {
    if (dayOffsetMs === 0) {
      _renderLunchButton();""", """  if (lunchHost && EMP_CLOCK_BUTTONS_ENABLED) {
    if (dayOffsetMs === 0) {
      _renderLunchButton();""", "lunch gate")
c = replace_once(c, """function empSchedGoNextWorkday() {""", """// ck01: Tom isn't using phone clock-in (hours come from the car GPS), so the
// Clock In / Clock Out / Lunch buttons are hidden from employees. Set to
// true to bring them back; nothing else changes.
var EMP_CLOCK_BUTTONS_ENABLED = false;

function empSchedGoNextWorkday() {""", "flag")

save(c)
print("ck01 applied")
