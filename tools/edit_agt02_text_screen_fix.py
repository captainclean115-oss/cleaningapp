#!/usr/bin/env python3
"""Messages: fix the conversation screen.

Phase 2 made --bg transparent (the page background moved to <html>). The
conversation screen is a full-screen overlay that used var(--bg) as its
background, so the inbox list showed straight through it, under the
bubbles. Its header was still the old dark-theme bar (near-black) with
dark text on it, and the customer's bubbles were white on white.

  * overlay gets a solid white background (both the RingCentral and the
    staff chat overlays)
  * header becomes light with dark text
  * customer bubbles get a visible grey fill and border
"""
import sys
sys.path.insert(0, "tools")
from _apply_edits import apply_edits

edits = [
    ("conversation overlay opaque",
     """#rc-conv-section {
  position: fixed; inset: 0; z-index: 250;
  background: var(--bg);
  flex-direction: column;
}""",
     """#rc-conv-section, #staff-conv-section {
  position: fixed; inset: 0; z-index: 250;
  background: #FFFFFF !important; /* --bg is transparent since Phase 2; the inbox showed through */
  flex-direction: column;
}"""),

    ("conversation header light",
     """  background: rgba(15,17,23,0.95); backdrop-filter: blur(20px);
  padding: calc(var(--safe-top) + 12px) 16px 12px; border-bottom: 1px solid var(--border);""",
     """  background: #FFFFFF; color: var(--text);
  padding: calc(var(--safe-top) + 12px) 16px 12px; border-bottom: 1px solid var(--input-border);"""),

    ("customer bubble visible",
     """.conv-bubble.theirs { background: var(--surface); border: 1px solid var(--border); border-bottom-left-radius: 4px; }""",
     """.conv-bubble.theirs { background: var(--input-bg); color: var(--text); border: 1px solid var(--input-border); border-bottom-left-radius: 4px; }"""),

    ("draft area divider visible",
     """  background: var(--surface); border-top: 1px solid var(--border);
  padding: 12px 16px calc(var(--safe-bottom) + 12px);""",
     """  background: var(--surface); border-top: 1px solid var(--input-border);
  padding: 12px 16px calc(var(--safe-bottom) + 12px);"""),

    ("draft box visible",
     """  width: 100%; background: var(--surface2); border: 1px solid var(--border2);
  color: var(--text); font-family: 'DM Sans', sans-serif; font-size: 14px;
  padding: 10px 12px; border-radius: var(--radius-sm); outline: none;
  resize: none; height: 80px; margin-bottom: 8px;""",
     """  width: 100%; background: var(--input-bg); border: 1px solid var(--input-border);
  color: var(--text); font-family: 'DM Sans', sans-serif; font-size: 14px;
  padding: 10px 12px; border-radius: var(--radius-sm); outline: none;
  resize: none; height: 80px; margin-bottom: 8px;"""),
]

if __name__ == "__main__":
    apply_edits(edits)
