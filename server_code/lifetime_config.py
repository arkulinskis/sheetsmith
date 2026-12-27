"""What lifetime access means in THIS app (Lifetime.py is the same in every app; this file is the app's own).

    APP_NAME   shown on the offer and on the Stripe receipt
    FREE       what everyone gets (shown on the offer, so people see what they keep)
    PAID       what the one-time price unlocks (shown on the offer); keep each line short
    PRICE      the one-time price in US dollars
    CAPS       fair-use limits for lifetime buyers per month, e.g. {"scans": 20} (check with Lifetime.within_cap)
    FREE_CAPS  the same limits for free users, e.g. {"scans": 3}

$199 (2026-12-25): SpreadsheetConverter, the closest tool, lists $254 (standard) and $494 (professional) once per
developer; Glide's business plan is about $199 to $249 every month. The free workbook is complete on purpose, with
everything that protects data. The limit is checked on the server (Projects._room).
"""
APP_NAME = "Sheetsmith"
FREE = [
    "One workbook, complete: macros, network version, offline page",
    "Try and preview as many workbooks as you like",
    "The proof against Excel and the health check, for every workbook",
    "Backups, undo, people and access, input guards, conflict protection, always",
]
PAID = [
    "Every workbook you have, no limit (up to 60 at a time)",
    "The macro engine and the network version for each of them",
    "One payment. No seats, no monthly bill",
]
PRICE = 199
CAPS = {}
FREE_CAPS = {}
