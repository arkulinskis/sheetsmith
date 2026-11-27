"""What lifetime access means in THIS app (Lifetime.py is the same in every app; this file is the app's own).

    APP_NAME   shown on the offer and on the Stripe receipt
    FREE       what everyone gets (shown on the offer, so people see what they keep)
    PAID       what $34 unlocks (shown on the offer); keep each line short
    CAPS       fair-use limits for lifetime buyers per month, e.g. {"scans": 20} (check with Lifetime.within_cap)
    FREE_CAPS  the same limits for free users, e.g. {"scans": 3}
Written by tools/lifetime_rollout.py from APP_MAKER/money/lifetime/plan.json; edit freely afterwards.
"""
APP_NAME = "Sheetsmith"
FREE = [
    "Try any workbook in the studio, with the live preview",
    "One saved workbook in your projects",
    "Download the app as one index.html (without macros)",
]
PAID = [
    "Unlimited saved workbooks",
    "The macro engine: the workbook's macros and events run in your app",
    "The offline LAN server: the zip with server.py for your own network",
]
CAPS = {}
FREE_CAPS = {}
