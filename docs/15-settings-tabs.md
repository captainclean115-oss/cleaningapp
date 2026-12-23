# Settings tabs (st01, 2026-12-23)

The home icon "Admin" is now **Settings** with a gear icon. The screen has five tabs; the last tab used is remembered, and a tab with nothing the person can use (plan or permission) is hidden.

| Tab | What's in it |
|---|---|
| Company | Plan, price per cleaner hour, payroll target + employer taxes, payroll, pay week, offices & depots, scheduling rules |
| Connect | Texting, GPS, Grokbot (MaidsCore), API keys, Claire's agents |
| Onboard | Import clients, import staff, employee handbook, Maids import |
| Team | Hours report, employee banners, preview as employee |
| More | Show / hide icons, data tools (projection, sqft check, GPS cutover, write queue) |

Moved out of Settings:
- **Client health scoring settings** sit behind the gear in Churn Risk. The Churn icon now opens the real Churn Risk screen (it used to open a demo).
- **Schedule audit** opens from the "Schedule audit" button in Open Items.

Every section kept its ids and handlers; `tools/edit_st01_settings_tabs.py` moved the blocks whole. Tests: `tests/settings-tabs.playwright.test.js`, `tests/admin-cleanup.test.js`.
