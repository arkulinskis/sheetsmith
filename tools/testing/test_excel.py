"""Working in Excel and back: copies that come back, and the file that stays in step (server.py). No Excel needed:
the files are changed here the way Excel changes them.

    python -I tools/testing/test_excel.py   -> EXCEL OK
"""
import base64
import io
import pathlib
import re
import sys
import time
import zipfile

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from apprun import Run  # noqa: E402

R = Run()
ok, http, rows, cell = R.ok, R.http, R.rows, R.cell


def change(data, **sheets):
    """sheets: sheet1=function(xml) -> xml, or table1, workbook..."""
    a, out = zipfile.ZipFile(io.BytesIO(data)), io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as b:
        for n in a.namelist():
            x, key = a.read(n), ("/" + n).rsplit("/", 1)[1][:-4]
            b.writestr(n, sheets[key](x.decode("utf-8")).encode("utf-8") if key in sheets else x)
    return out.getvalue()


def put(ref, v):
    """Type a value in a cell."""
    new = '<c r="%s"><v>%s</v></c>' % (ref, v) if isinstance(v, (int, float)) else '<c r="%s" t="inlineStr"><is><t>%s</t></is></c>' % (ref, v)

    def f(x):
        n = int(re.sub(r"\D", "", ref))
        if re.search(r'<c r="%s"[ />]' % ref, x):
            return re.sub(r'<c r="%s"(?: [^>]*)?(?:/>|>.*?</c>)' % ref, new, x, count=1)
        if '<row r="%d">' % n in x:
            return re.sub(r'(<row r="%d">.*?)</row>' % n, lambda m: m.group(1) + new + "</row>", x, count=1)
        return x.replace("</sheetData>", '<row r="%d">%s</row></sheetData>' % (n, new))
    return f


def both(*fs):
    def f(x):
        for g in fs:
            x = g(x)
        return x
    return f


copy = lambda who="Ann": R.raw("/api/export-work.xlsx", who=who)[1]
bring = lambda data, who="Ann": http("/api/excel", {"do": "bring", "file": base64.b64encode(data).decode()}, who)
take = lambda x, keep=None, who="Ann": ok("/api/excel", {"do": "take", "key": x["key"], "keep": keep or {}}, who)
try:
    R.start()
    first = R.state()
    A, B, C = [r["id"] for r in rows("Orders")[:3]]
    data = copy()

    # 1. nothing changed in Excel = nothing changes here
    x = bring(data)[1]
    assert (x["adds"], x["changes"], x["deletes"], x["notes"]) == (0, 0, 0, []), x
    assert take(x)["taken"] == 0 and R.state() == first

    # 2. a value, a new row, a row taken out, a loose cell, a formula
    def cut(x):  # delete the row of C (sheet row 7) the way Excel does: the rows below move up (18 is the totals row)
        x = re.sub(r'<row r="7">.*?</row>', "", x)
        up = lambda m: str(int(m.group(0)) - 1) if 7 < int(m.group(0)) < 18 else m.group(0)
        x = re.sub(r'(?<=<row r=")\d+', up, x)
        return re.sub(r'(?<=<c r=")([A-Z]+)(\d+)', lambda m: m.group(1) + (str(int(m.group(2)) - 1) if 7 < int(m.group(2)) < 18 else m.group(2)), x)
    work = change(data, sheet1=both(put("C5", "From Excel"), put("F6", 44), cut, put("A17", 9900), put("C17", "Brand new"), put("K17", "typed below")), sheet3=put("D2", 12.5))
    x = bring(work)[1]
    assert (x["adds"], x["changes"], x["deletes"]) == (1, 3, 1) and x["conflicts"] == [] and R.state() == first, x
    assert take(x)["taken"] == 5
    now = R.state()
    assert cell("Orders", A, 2) == "From Excel" and cell("Orders", B, 5) == 44 and C not in [r["id"] for r in rows("Orders")] and rows("Orders")[-1]["c"][2]["v"] == "Brand new" and now["sheets"]["Summary"]["cells"]["D2"]["v"] == 12.5
    log = ok("/api/log?limit=10")["items"]
    assert all(i["text"].endswith("(in Excel)") and i["who"] == "Ann" and i["undo"] for i in log[:5]), log[:5]

    # 3. the same file a second time changes nothing and doubles nothing
    x = bring(work)[1]
    assert (x["adds"], x["changes"], x["deletes"]) == (0, 0, 0), x
    # and the first copy, changed further by hand, only brings what is new
    x = bring(change(work, sheet1=put("K5", "later")))[1]
    assert (x["adds"], x["changes"], x["deletes"]) == (0, 1, 0), x
    take(x)

    # 4. somebody changed the same thing in the app: nothing is written over
    data = copy()
    ok("/api/ops", {"ops": [{"t": "rset", "tb": "Orders", "id": A, "ci": 2, "v": "Changed by Bo"}, {"t": "rset", "tb": "Orders", "id": B, "ci": 5, "v": 45}]}, "Bo")
    x = bring(change(data, sheet1=both(put("C5", "Changed in Excel"), put("F6", 46), put("K6", "fine"))))[1]
    assert len(x["conflicts"]) == 2 and x["conflicts"][0]["who"] == "Bo" and cell("Orders", A, 2) == "Changed by Bo", x
    y = take(x)
    assert y["again"] and cell("Orders", A, 2) == "Changed by Bo" and cell("Orders", B, 10) != "fine", "undecided: nothing at all is taken"
    i, j = [str(c["i"]) for c in x["conflicts"]]
    y = take(x, {i: "app", j: "excel"})
    assert cell("Orders", A, 2) == "Changed by Bo" and cell("Orders", B, 5) == 46 and cell("Orders", B, 10) == "fine", y

    # 5. input guards hold for Excel too
    ok("/api/conf", {"guards": [{"id": "g", "tb": "Orders", "col": "Qty", "kind": "whole", "min": 1, "max": 50, "mode": "stop"}]})
    x = bring(change(copy(), sheet1=both(put("F5", 500), put("K5", "still comes in"))))[1]
    assert x["guards"][0]["col"] == "Qty"
    y = take(x)
    assert y["left"] == 1 and cell("Orders", A, 5) != 500 and cell("Orders", A, 10) == "still comes in"
    ok("/api/conf", {"guards": []})

    # 6. files that say nothing: another workbook, a damaged one, a table that lost its ids, a copied row
    assert http("/api/excel", {"do": "bring", "file": base64.b64encode(R.raw("/api/export.xlsx")[1]).decode()})[0] == 409
    for bad in (b"", b"PK\x03\x04 not a workbook", copy()[:4000]):
        assert bring(bad)[0] == 409, bad[:20]
    x = bring(change(copy(), table1=lambda t: t.replace('name="Row id"', 'name="Other"')))[1]
    assert "lost its hidden" in x["notes"][0] and x["deletes"] == 0, "a lost column isn't a table full of deleted rows"
    x = bring(change(copy(), table1=lambda t: t.replace('name="Customer"', 'name="Client"')))[1]
    assert "Customer" in x["notes"][0] and x["changes"] == 0, x
    n = len(rows("Orders"))
    idv = rows("Orders")[0]["id"]
    end = 4 + n

    def twin(x):
        m = re.search(r'<row r="5">.*?</row>', x).group(0)
        x = re.sub(r'(?<=[A-Z"])%d(?=")' % (end + 1), str(end + 2), x)  # the totals row moves down
        return x.replace("</sheetData>", m.replace('r="5"', 'r="%d"' % (end + 1)).replace('5" ', '%d" ' % (end + 1)).replace('5">', '%d">' % (end + 1)) + "</sheetData>")
    x = bring(change(copy(), sheet1=twin, table1=lambda t: re.sub(r'<table [^>]*>', lambda m: re.sub(r'A4:L\d+', 'A4:L%d' % (end + 2), m.group(0)), t)))[1]
    assert (x["adds"], x["deletes"], x["changes"]) == (1, 0, 0), "a row copied in Excel is a new row: %s" % x

    # 7. the file that stays in step
    x = ok("/api/excel", {"do": "start"}, "Ann")
    path = pathlib.Path(x["path"])
    assert x["say"] == "fresh" and path.is_file()

    def until(f, what):
        for _ in range(100):
            x = ok("/api/excel")
            if f(x):
                return x
            time.sleep(0.25)
        raise AssertionError("%s: %s" % (what, x))

    ok("/api/ops", {"ops": [{"t": "rset", "tb": "Orders", "id": B, "ci": 2, "v": "Written to the file"}]}, "Bo")
    old = path.read_bytes()
    until(lambda x: path.read_bytes() != old, "the file follows the app")
    lock = path.with_name("~$" + path.name)
    lock.write_bytes(b"x")  # somebody has it open in Excel
    old = path.read_bytes()
    ok("/api/ops", {"ops": [{"t": "rset", "tb": "Orders", "id": B, "ci": 5, "v": 12}]}, "Bo")
    until(lambda x: x["say"] == "open", "open in Excel")
    time.sleep(7)
    assert path.read_bytes() == old, "an open file was written over"
    path.write_bytes(change(old, sheet1=put("C5", "Saved in Excel")))
    until(lambda x: cell("Orders", A, 2) == "Saved in Excel", "a save in Excel arrives by itself")
    assert cell("Orders", B, 5) == 12, "and the older quantity in the file doesn't come back"
    path.write_bytes(change(path.read_bytes(), sheet1=put("F6", 13)))
    x = until(lambda x: x["say"] == "decide", "the same field on both sides waits for a decision")
    assert cell("Orders", B, 5) == 12 and ok("/api/state")["excel"] == "decide"
    ok("/api/excel", {"do": "decide", "keep": {str(x["ask"]["conflicts"][0]["i"]): "app"}}, "Ann")
    assert cell("Orders", B, 5) == 12
    held = path.read_bytes()
    lock.unlink()
    until(lambda x: x["say"] == "fresh" and path.read_bytes() != held, "closed: the file is brought up to date")
    good = path.read_bytes()
    path.write_bytes(b"not a workbook")
    until(lambda x: x["say"] == "unreadable", "a broken file")
    time.sleep(3)
    assert path.read_bytes() == b"not a workbook", "a file nobody could read was written over"
    R.stop()
    path.write_bytes(change(good, sheet1=put("C6", "While it was off")))
    R.start()
    until(lambda x: cell("Orders", B, 2) == "While it was off", "saved while the server was off")
    x = until(lambda x: x["say"] == "fresh", "in step again")

    def empty(x):
        return re.sub(r'<row r="(?:[6-9]|1[0-6])">.*?</row>', "", x)
    n = len(rows("Orders"))
    path.write_bytes(change(path.read_bytes(), sheet1=empty))
    x = until(lambda x: x["say"] == "decide", "many deleted rows wait")
    assert len(rows("Orders")) == n and x["ask"]["deletes"] == 11, x
    x = ok("/api/excel", {"do": "fresh"}, "Ann")
    assert x["say"] == "fresh" and len(list(path.parent.glob("*yours*"))) == 1 and len(rows("Orders")) == n, "the person's own file is kept"
    ok("/api/excel", {"do": "stop"})
    assert path.is_file()

    # 8. with People and access on: nobody brings in more than they may change
    ok("/api/people", {"do": "start", "name": "Olga", "code": "owner-1"}, "olga")
    r = ok("/api/people", {"do": "role", "role": {"name": "Floor", "sheets": {"Orders": 3, "Menu": 1}}}, "olga")["id"]
    ok("/api/people", {"do": "person", "person": {"name": "Sam", "role": r, "code": "sam-code"}}, "olga")
    ok("/api/login", {"name": "Sam", "code": "sam-code"}, "Sam")
    mine = copy("Sam")
    assert bring(change(mine, sheet2=put("C4", 1)), "Sam")[0] == 403 and bring(change(copy("olga"), sheet3=put("D2", 1)), "Sam")[0] == 403
    x = bring(change(mine, sheet1=put("C5", "By Sam")), "Sam")[1]
    assert http("/api/excel", {"do": "take", "key": x["key"]}, "olga")[0] == 409, "someone else's file"
    take(x, who="Sam")
    assert cell("Orders", A, 2, "olga") == "By Sam" and ok("/api/excel", who="Sam")["on"] is False
    print("EXCEL OK (copies back, twice, conflicts, guards, lost columns, copied rows, the file in step, open, broken, mass deletes, access)")
finally:
    R.close()
