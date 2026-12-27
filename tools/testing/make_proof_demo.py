"""Makes theme/assets/ss-proof-demo.json: the floor quote example with answers calculated by real Excel, for the landing page.
Needs Windows with Excel and pywin32; it opens its own Excel and closes only that one. Run it again only when the quote example changes:

    python tools/testing/make_proof_demo.py
"""
import datetime as dt
import json
import os
import pathlib
import shutil
import sys
import tempfile

import win32com.client

ROOT = pathlib.Path(__file__).resolve().parents[2]
tmp = pathlib.Path(tempfile.mkdtemp(prefix="ss-demo-"))
shutil.copytree(ROOT / "server_code", tmp / "app")
(tmp / "app" / "__init__.py").write_text("")
os.environ["ANVIL_APP_YAML"] = str(ROOT / "anvil.yaml")
sys.path[:0] = [str(ROOT / "tools" / "testing" / "mock"), str(tmp)]
from app import Blueprint, SampleBooks, WorkbookReader  # noqa: E402

OUT = ["B11", "B12", "B13", "B14", "B15", "B16", "B18"]
WIDTHS, LENGTHS, FLOORS, DISCOUNTS = [3.2, 4.2, 5.5, 7.35], [2.8, 3.6, 6.15], ["Oak plank", "Maple strip", "Vinyl plank", "Porcelain tile", "Cork", "Laminate"], [0, 0.05, 0.125]
src = tmp / "quote.xlsm"
src.write_bytes(SampleBooks.build("quote")[1])
xl = win32com.client.DispatchEx("Excel.Application")
xl.DisplayAlerts, xl.AutomationSecurity, xl.EnableEvents = False, 3, False
try:
    wb = xl.Workbooks.Open(str(src))
    s, answers = wb.Worksheets("Quote"), {}
    read = lambda: [s.Range(a).Value2 for a in OUT]
    first = read()
    for w in WIDTHS:
        for n in LENGTHS:
            for f in FLOORS:
                for d in DISCOUNTS:
                    s.Range("B4").Value, s.Range("B5").Value, s.Range("B6").Value, s.Range("B8").Value = w, n, f, d
                    xl.Calculate()
                    answers["%s|%s|%s|%s" % (json.dumps(w), json.dumps(n), f, json.dumps(d))] = read()
    build = xl.Version + " " + str(xl.Build)
    wb.Close(False)
finally:
    xl.Quit()
bp = Blueprint.analyze(WorkbookReader.read_workbook(src.read_bytes(), "Northgate Floors quote.xlsm"))
slim = {"file": {}, "app": {"title": bp["app"]["title"], "screens": []}, "styles": bp["styles"], "names": bp["names"], "vba": [], "warnings": [], "tables": [t for t in bp["tables"] if t["name"] == "Prices"],
        "sheets": [{"name": s["name"], "cells": s["cells"]} for s in bp["sheets"] if s["name"] != "Quotes"]}
(ROOT / "theme" / "assets" / "ss-proof-demo.json").write_bytes(json.dumps(
    {"when": dt.date.today().isoformat(), "excel": build, "cells": OUT, "widths": WIDTHS, "lengths": LENGTHS, "floors": FLOORS, "discounts": DISCOUNTS, "answers": answers, "bp": slim}, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
print("stored for SampleBooks.quote:", dict(zip(OUT, first)))
print(len(answers), "answers")
shutil.rmtree(tmp, ignore_errors=True)
