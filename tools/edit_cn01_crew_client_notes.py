#!/usr/bin/env python3
"""cn01 -- employee job card: notes instead of "Upcoming cleans".

Tom: in "Tap for client details" drop the Upcoming Cleans list and show the
client's regular notes (from the client profile). A note for THIS clean
stays out of the drop-down, in a yellow box right under the address.

Run from the repo root:  python3 tools/edit_cn01_crew_client_notes.py
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _apply_edits import load, save, replace_once  # noqa: E402

c = load()

# Under the address: keep the yellow note-for-this-clean box (bigger,
# labelled); drop the grey regular-notes text there (it lives in the
# drop-down now, so the card stays short).
c = replace_once(c, """          ${perCleanNote ? `<div style="margin-top:5px;font-size:12px;color:#fbbf24;font-weight:600;line-height:1.4;white-space:pre-wrap;background:rgba(251,191,36,0.08);border:1px solid rgba(251,191,36,0.2);border-radius:6px;padding:5px 8px">⚠ <span id="pcn-top-${j.id}">${perCleanNote}</span></div>` : ''}
          ${permanentNotes ? `<div style="margin-top:4px;font-size:12px;color:var(--muted);line-height:1.4;white-space:pre-wrap" id="pn-top-${j.id}">${permanentNotes}</div>` : ''}""",
"""          ${perCleanNote ? `<div style="margin-top:8px;font-size:14px;color:#78350F;font-weight:600;line-height:1.45;white-space:pre-wrap;background:#FEF3C7;border:1px solid #FCD34D;border-radius:10px;padding:8px 10px"><div style="font-size:11px;font-weight:800;letter-spacing:.05em;text-transform:uppercase;margin-bottom:3px">⚠ ${t('cleanNotes')}</div><span id="pcn-top-${j.id}">${escapeHtml(perCleanNote)}</span></div>` : ''}""", "under-address note")

# Drop-down: regular notes always shown (or "no notes"); no duplicate of
# the per-clean note; no Upcoming Cleans list.
c = replace_once(c, """        ${perCleanNote ? `
        <div style="margin-bottom:8px;padding:10px;background:rgba(251,191,36,0.08);border:1px solid rgba(251,191,36,0.2);border-radius:8px">
          <div style="font-size:11px;color:rgba(251,191,36,0.9);font-weight:600;margin-bottom:4px">⚠ ${t('cleanNotes')}</div>
          <div style="font-size:13px;color:var(--text);line-height:1.6;white-space:pre-wrap" id="pcn-detail-${j.id}">${perCleanNote}</div>
        </div>` : ''}
        ${permanentNotes ? `
        <div style="margin-bottom:12px;padding:10px;background:var(--surface2);border-radius:8px">
          <div style="font-size:11px;color:var(--muted);font-weight:600;margin-bottom:4px">${t('regularNotes')}</div>
          <div style="font-size:13px;color:var(--text);line-height:1.6;white-space:pre-wrap" id="pn-detail-${j.id}">${permanentNotes}</div>
        </div>` : ''}""", """        <div style="margin-bottom:12px;padding:10px;background:var(--surface2);border-radius:8px">
          <div style="font-size:11px;color:var(--muted);font-weight:700;margin-bottom:4px;text-transform:uppercase;letter-spacing:.05em">📝 ${t('regularNotes')}</div>
          ${permanentNotes
            ? `<div style="font-size:14px;color:var(--text);line-height:1.6;white-space:pre-wrap" id="pn-detail-${j.id}">${escapeHtml(permanentNotes)}</div>`
            : `<div style="font-size:13px;color:var(--muted)">${t('noNotes')}</div>`}
        </div>""", "drop-down notes")

c = replace_once(c, """        ${(()=>{
          if (!clientObj) return '';
          const sched = (typeof buildSchedule === 'function') ? buildSchedule(clientObj) : [];
          if (!sched.length) return '';
          return '<div><div style="font-size:10px;color:var(--muted);text-transform:uppercase;letter-spacing:.05em;margin-bottom:6px">' + t('upcomingCleans') + '</div><div style="display:flex;flex-direction:column;gap:4px">' +
            sched.slice(0,4).map((s,si) =>
              '<div style="display:flex;align-items:center;justify-content:space-between;padding:7px 10px;background:' + (si===0?'rgba(79,142,247,0.1)':'var(--surface2)') + ';border-radius:7px;border:' + (si===0?'1px solid rgba(79,142,247,0.25)':'none') + '">' +
                '<span style="font-size:13px;font-weight:' + (si===0?'700':'500') + ';color:' + (si===0?'var(--accent)':'var(--text)') + '">' + s.label + '</span>' +
                '<span style="font-size:11px;color:var(--muted)">' + s.rel + '</span>' +
              '</div>'
            ).join('') +
          '</div></div>';
        })()}
""", """        <!-- cn01: "Upcoming cleans" list removed (Tom: notes matter more). -->
""", "remove upcoming cleans")

# Translation of notes: the per-clean drop-down copy and the grey top copy
# are gone; translate what's still on the card.
c = replace_once(c, """        if (perClean) {
          translateAndUpdateNote(perClean, _renderLang, 'pcn-top-' + j.id, 'pcn_' + jobKey);
          translateAndUpdateNote(perClean, _renderLang, 'pcn-detail-' + j.id, 'pcn_' + jobKey);
        }
        if (permanent) {
          translateAndUpdateNote(permanent, _renderLang, 'pn-top-' + j.id, 'pn_' + j.clientId);
          translateAndUpdateNote(permanent, _renderLang, 'pn-detail-' + j.id, 'pn_' + j.clientId);
        }""", """        if (perClean) {
          translateAndUpdateNote(perClean, _renderLang, 'pcn-top-' + j.id, 'pcn_' + jobKey);
        }
        if (permanent) {
          translateAndUpdateNote(permanent, _renderLang, 'pn-detail-' + j.id, 'pn_' + j.clientId);
        }""", "translate targets")

save(c)
print("cn01 applied")
