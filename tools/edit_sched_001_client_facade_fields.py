#!/usr/bin/env python3
"""Scheduling Intelligence Engine, Phase 1, Step 2 -- wire the new
client columns (migrations 129/130, and the long-unwired
preferred_team_id) into PentaClients' _transformRow/_transformRowForWrite.
Previously these columns were silently dropped by the facade -- nothing
read or wrote them anywhere in the app."""
import sys
sys.path.insert(0, "tools")
from _apply_edits import apply_edits

edits = [
    (
        "read: add pref_team_id + 3 hard/soft flags + roster_verified to _transformRow",
        "      // PR #88 — Cancel Client flow (migration 092).\n"
        "      cancellation_reason: r.cancellation_reason || null,\n"
        "      cancellation_notes: r.cancellation_notes || null,\n"
        "      cancelled_at: r.cancelled_at || null,\n"
        "      cancelled_by: r.cancelled_by || null\n"
        "    };\n"
        "  }\n",
        "      // PR #88 — Cancel Client flow (migration 092).\n"
        "      cancellation_reason: r.cancellation_reason || null,\n"
        "      cancellation_notes: r.cancellation_notes || null,\n"
        "      cancelled_at: r.cancelled_at || null,\n"
        "      cancelled_by: r.cancelled_by || null,\n"
        "      // Scheduling Intelligence Engine Phase 1 (migrations 129/130).\n"
        "      // pref_team_id was a real DB column (preferred_team_id) with zero\n"
        "      // JS wiring before this -- never read or written anywhere.\n"
        "      pref_team_id: r.preferred_team_id || null,\n"
        "      pref_time_is_hard: !!r.preferred_time_is_hard,\n"
        "      pref_day_is_hard: !!r.preferred_day_is_hard,\n"
        "      pref_team_is_hard: !!r.preferred_team_is_hard,\n"
        "      // Whether this client is in Tom's authoritative xlsx roster --\n"
        "      // independent of `status` (operational active/paused/inactive).\n"
        "      // Set only by the one-off xlsx-audit script, never by this app's\n"
        "      // own write path.\n"
        "      roster_verified: !!r.roster_verified\n"
        "    };\n"
        "  }\n",
    ),
    (
        "write: add pref_team_id + 3 hard/soft flags to _transformRowForWrite",
        "    if (H.call(src, 'cancellation_reason')) out.cancellation_reason = src.cancellation_reason == null ? null : src.cancellation_reason;\n"
        "    if (H.call(src, 'cancellation_notes'))  out.cancellation_notes  = src.cancellation_notes == null ? null : src.cancellation_notes;\n"
        "    if (H.call(src, 'cancelled_at'))        out.cancelled_at        = src.cancelled_at == null ? null : src.cancelled_at;\n",
        "    if (H.call(src, 'cancellation_reason')) out.cancellation_reason = src.cancellation_reason == null ? null : src.cancellation_reason;\n"
        "    if (H.call(src, 'cancellation_notes'))  out.cancellation_notes  = src.cancellation_notes == null ? null : src.cancellation_notes;\n"
        "    if (H.call(src, 'cancelled_at'))        out.cancelled_at        = src.cancelled_at == null ? null : src.cancelled_at;\n"
        "    // Scheduling Intelligence Engine Phase 1 (migrations 129/130).\n"
        "    if (H.call(src, 'pref_team_id'))      out.preferred_team_id      = src.pref_team_id == null || src.pref_team_id === '' ? null : src.pref_team_id;\n"
        "    if (H.call(src, 'pref_time_is_hard')) out.preferred_time_is_hard = !!src.pref_time_is_hard;\n"
        "    if (H.call(src, 'pref_day_is_hard'))  out.preferred_day_is_hard  = !!src.pref_day_is_hard;\n"
        "    if (H.call(src, 'pref_team_is_hard')) out.preferred_team_is_hard = !!src.pref_team_is_hard;\n",
    ),
]

apply_edits(edits)
