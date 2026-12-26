"""Undo, input guards, who may do what, approvals and old data files, on the real server.py with raw requests
(what the page hides doesn't count here: only what the server refuses).

    python -I tools/testing/test_access.py   -> ACCESS OK
"""
import json
import pathlib
import sqlite3
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from apprun import Run  # noqa: E402

R = Run()
http, ok, rows, cell = R.http, R.ok, R.rows, R.cell
cols = [c["name"] for c in next(t for t in R.bp["tables"] if t["name"] == "Orders")["columns"]]
CUST, QTY, STATUS, PHONE = cols.index("Customer"), cols.index("Qty"), cols.index("Status"), cols.index("Phone")


def ops(*items, **more):
    who = more.pop("who", "Ann")
    return http("/api/ops", dict({"ops": list(items)}, **more), who)


def put(rid, ci, v, was=None, tb="Orders"):
    return dict({"t": "rset", "tb": tb, "id": rid, "ci": ci, "v": v}, **({} if was is None else {"was": {"v": was}}))


def newest(who="Ann", **q):
    return ok("/api/log?limit=1" + "".join("&%s=%s" % x for x in q.items()), who=who)["items"][0]


try:
    # 1. a data file made by the first version of the server opens unchanged
    page = R.start()
    seed = R.state()
    R.stop()
    db = sqlite3.connect(str(R.folder / "data" / "app.db"))
    built = db.execute("SELECT v FROM kv WHERE k='built'").fetchone()[0]
    db.close()
    for f in (R.folder / "data").glob("app.db*"):
        f.unlink()
    db = sqlite3.connect(str(R.folder / "data" / "app.db"))
    db.execute("CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT)")
    db.execute("CREATE TABLE log (id INTEGER PRIMARY KEY AUTOINCREMENT, rev INTEGER, at TEXT, who TEXT, text TEXT)")
    seed["tables"]["Orders"]["rows"][0]["c"][CUST] = {"v": "Kept from before"}
    db.executemany("INSERT INTO kv VALUES (?, ?)", [("state", json.dumps(seed)), ("rev", "7"), ("built", built)])
    db.execute("INSERT INTO log (rev, at, who, text) VALUES (7, '2026-01-05T10:00:00', 'Bo', 'set Orders \u203a Customer to Kept from before')")
    db.commit()
    db.close()
    page = R.start()
    assert R.state() == seed, "an old data file came out different"
    old = ok("/api/log")["items"]
    assert old[0]["who"] == "Bo" and old[0]["undo"] == 0 and http("/api/undo", {"n": old[0]["n"]})[0] == 409, "a change from before can't be undone, and says so"
    A, B, C, D = [r["id"] for r in rows("Orders")[:4]]

    # 2. the page goes out without the workbook's data
    assert "Kept from before" not in page and rows("Orders")[1]["c"][CUST]["v"] not in page and '"seed"' not in page, "data in the page"

    # 3. one edit back, once, and in the history itself
    first = cell("Orders", A, QTY)
    assert ops(put(A, QTY, 31, first))[0] == 200
    n = newest()
    assert n["undo"] and ok("/api/undo", {"n": n["n"]}, "Bo")["changed"] and cell("Orders", A, QTY) == first
    u = newest()
    assert u["text"].startswith("undid \u201cchanged Orders") and u["who"] == "Bo", u
    assert http("/api/undo", {"n": n["n"]})[0] == 409, "a change is undone once"
    assert ok("/api/undo", {"n": u["n"]})["changed"] and cell("Orders", A, QTY) == 31, "an undo can be undone"

    # 4. somebody changed the field since: the undo asks, like any other change
    ops(put(B, CUST, "One"))
    n = newest()["n"]
    ops(put(B, CUST, "Two", "One"), who="Bo")
    x = ok("/api/undo", {"n": n})
    assert x["conflicts"][0]["now"]["v"] == "Two" and x["conflicts"][0]["who"] == "Bo" and cell("Orders", B, CUST) == "Two" and x["ops"], x
    good = [dict(o, was={"v": "Two"}) for o in x["ops"]]
    assert ops(*good, undo=n)[1]["changed"] and newest()["text"].startswith("undid"), "having looked at both, the person may decide"

    # 5. a deleted row, an added row, a sheet's cell, inserted rows, a macro in one step
    before = R.state()
    ops({"t": "rdel", "tb": "Orders", "id": C})
    ok("/api/undo", {"n": newest()["n"]})
    assert R.state()["tables"] == before["tables"], "the row is back in its place"
    assert not ok("/api/backups")["deleted"], "and doesn't wait among the deleted ones"
    ops({"t": "radd", "tb": "Orders", "id": "zz1", "c": [{"v": 1}]}, put("zz1", CUST, "New"))
    n = newest(tb="Orders")
    lines = ok("/api/log?limit=2")["items"]
    add = next(x for x in lines if x["text"].startswith("added"))
    ok("/api/undo", {"n": add["n"]})
    assert "zz1" not in [r["id"] for r in rows("Orders")]
    ops({"t": "radd", "tb": "Orders", "id": "zz2", "c": [{"v": 2}]})
    n = newest()["n"]
    ops(put("zz2", CUST, "Worked on"), who="Bo")
    assert ok("/api/undo", {"n": n})["conflicts"][0]["kind"] == "edited", "a new row somebody filled in since isn't thrown away"
    ops({"t": "cell", "s": "Summary", "a": "A3", "v": "Changed", "was": {"v": "Orders taken today"}})
    n = newest()["n"]
    ops({"t": "rowsins", "s": "Summary", "r": 2, "n": 1})
    ins = newest()["n"]
    ok("/api/undo", {"n": n})
    assert R.state()["sheets"]["Summary"]["cells"]["A4"]["v"] == "Orders taken today", "the cell moved, the undo followed it"
    assert http("/api/undo", {"n": ins})[0] == 409, "rows can't be taken out from under later changes"
    before = R.state()
    ops(put(A, STATUS, "Ready"), put(B, STATUS, "Ready"), {"t": "rdel", "tb": "Orders", "id": D}, {"t": "radd", "tb": "Archive", "id": "ar1", "c": [{"v": 5}]},
        {"t": "cell", "s": "Summary", "a": "D1", "v": 5, "z": "0.00"}, macro="ArchiveDone")
    m = newest()
    assert m["kind"] == "macro:ArchiveDone" and m["undo"] == 5 and len(ok("/api/log/step?n=%d" % m["n"])["items"]) == 5, m
    ok("/api/undo", {"n": m["n"]})
    assert R.state() == before, "a macro goes back as one step, formats included"

    # 6. input guards: also for raw requests, macros and pastes; warnings can be passed, refusals can't
    guards = [{"id": "g1", "tb": "Orders", "col": "Qty", "kind": "whole", "min": 1, "max": 50, "mode": "stop"}, {"id": "g2", "tb": "Orders", "col": "Status", "kind": "oneof", "list": ["New", "Ready"], "mode": "warn"},
              {"id": "g3", "tb": "Orders", "col": "Order #", "kind": "unique", "mode": "stop"}, {"id": "g4", "tb": "Orders", "col": "Nope", "kind": "whole", "mode": "stop"}, {"id": "g5", "tb": "Orders", "col": "Customer", "kind": "filled", "mode": "off"}]
    ok("/api/conf", {"guards": guards})
    assert [g["id"] for g in ok("/api/state")["conf"]["guards"]] == ["g1", "g2", "g3", "g5"]
    now = R.state()
    for more in ({}, {"sure": True}, {"macro": "Any"}, {"undo": 99999}, {"undo": m["n"], "sure": True}):
        x = ops(put(A, QTY, 200), **more)[1]
        assert x["guards"][0]["col"] == "Qty" and "between 1 and 50" in x["guards"][0]["message"], (more, x)
    assert ops(put(A, QTY, "many"))[1]["guards"] and ops(put(A, QTY, 2.5))[1]["guards"]
    num = cell("Orders", B, 0)
    assert ops(put(A, 0, num))[1]["guards"], "a number twice"
    assert ops({"t": "radd", "tb": "Orders", "id": "p1", "c": [{"v": num}]}, {"t": "radd", "tb": "Orders", "id": "p2", "c": [{"v": 9001}, None, None, None, None, {"v": 0}]})[1]["guards"].__len__() == 2, "a paste"
    assert R.state() == now, "a refused change left something behind"
    assert ops(put(A, STATUS, "Odd"))[1]["guards"][0]["mode"] == "warn" and ops(put(A, STATUS, "Odd"), sure=True)[1]["changed"]
    assert ops(put(A, 0, num), put(B, 0, 7777))[1]["changed"], "two numbers may change places in one go"
    ok("/api/conf", {"guards": []})

    # 7. people: the page hides nothing here, these are raw requests
    x = ok("/api/people")
    assert x["on"] is False and x["here"] is True
    assert http("/api/people", {"do": "start", "name": "Olga", "code": "12"})[0] == 409 and ok("/api/people")["on"] is False, "a bad code doesn't lock anybody out"
    ok("/api/people", {"do": "start", "name": "Olga", "code": "owner-1"}, "olga")
    assert ok("/api/people", who="olga")["people"][0]["role"] == "owner", "who switches it on is in, as the owner"
    for path in ("/api/state", "/api/log", "/api/log.csv", "/api/backups", "/api/backup.json", "/api/export.xlsx", "/api/export-work.xlsx", "/api/people", "/api/week?from=2026-01-01&to=2026-12-31", "/api/info", "/api/waiting", "/api/excel"):
        assert R.raw(path, who="nobody")[0] == 401, path
    for path in ("/api/ops", "/api/undo", "/api/decide", "/api/backups/make", "/api/backups/restore", "/api/undelete", "/api/people", "/api/conf", "/api/excel"):
        assert http(path, {"ops": [], "do": "start"}, "nobody")[0] == 401, path
    gate = R.raw("/", who="nobody")[1].decode()
    assert "XLOOKUP(" not in gate.split('id="ss-data"')[1].split("</script>")[0], "formulas on the sign-in page"

    role = lambda name, **lv: ok("/api/people", {"do": "role", "role": {"name": name, "sheets": lv}}, "olga")["id"]
    add = lambda name, r: (ok("/api/people", {"do": "person", "person": {"name": name, "role": r, "code": name + "-code"}}, "olga"), ok("/api/login", {"name": name, "code": name + "-code"}, name))
    add("Sam", role("Floor", Orders=3, Menu=1))
    add("Vic", role("Viewer 2", Orders=1, Menu=1, Summary=1, Archive=1))
    add("Asa", role("Junior", Orders=2))
    add("Kim", role("Lead", Orders=4, Menu=3, Summary=1, Archive=1))
    assert http("/api/login", {"name": "Sam", "code": "wrong"}, "x")[0] == 403

    s = R.state("Sam")
    assert set(s["tables"]) == {"Orders", "Menu"} and s["sheets"]["Summary"]["cells"] == {} == s["sheets"]["Archive"]["cells"], "a closed sheet in the state"
    menu = rows("Menu", "Sam")[0]["id"]
    now = R.state("olga")
    for op in ({"t": "cell", "s": "Summary", "a": "A1", "v": 1}, {"t": "rdel", "tb": "Archive", "id": "x"}, {"t": "rowsdel", "s": "Menu", "r": 1}, {"t": "rorder", "tb": "Menu", "ids": []},
               {"t": "radd", "tb": "Archive", "id": "q", "c": []}, put(menu, 0, "Free", tb="Menu"), {"t": "cell", "s": "Nowhere", "a": "A1", "v": 1}):
        assert ops(op, who="Sam")[0] == 403, op
        assert ops(put(A, QTY, 5), op, who="Sam", macro="Trick")[0] == 403, "half of it didn't go through either"
        assert ops(op, who="Vic")[0] == 403
    assert R.state("olga") == now
    assert ops(put(A, QTY, 6), who="Sam")[1]["changed"] and newest("olga")["who"] == "Sam", "the name comes from the sign-in, not from the request"
    text = json.dumps(ok("/api/log?limit=500", who="Sam"))
    assert "Archive" not in text and "Summary" not in text and "Menu" not in json.dumps(ok("/api/log?limit=500", who="Asa")), "the history shows a closed sheet"
    assert b"Archive" not in R.raw("/api/log.csv", who="Sam")[1]
    hid = [x["n"] for x in ok("/api/log?limit=500", who="olga")["items"] if "Archive" in x["text"] or "macro" in x["kind"]]
    for n in hid:
        assert http("/api/log/step?n=%d" % n, who="Sam")[0] == 409
    for path, body in (("/api/backup.json", None), ("/api/backups/compare?id=x", None), ("/api/people", None), ("/api/backups/make", {}), ("/api/backups/restore", {"id": "x", "parts": "all"}), ("/api/conf", {"guards": []}),
                       ("/api/people", {"do": "stop"}), ("/api/people", {"do": "role", "role": {"name": "Mine", "sheets": {"Archive": 4}}}), ("/api/people", {"do": "start", "name": "Sam", "code": "12345"}), ("/api/excel", {"do": "start"})):
        for who in ("Sam", "Kim"):
            assert http(path, body, who)[0] in ((409,) if body and body.get("do") == "start" and path == "/api/people" else (403,)), (path, body, who)
    assert ok("/api/backups", who="Sam")["items"] == []
    page = R.raw("/", who="Sam")[1].decode().split('id="ss-data"')[1].split("</script>")[0]
    assert "Archived on" not in page and "Average order" not in page and "COUNTIFS(Orders[Date]" not in page, "a closed sheet in the page"
    import io, zipfile
    for path in ("/api/export.xlsx", "/api/export-work.xlsx"):
        z = zipfile.ZipFile(io.BytesIO(R.raw(path, who="Sam")[1]))
        text = "".join(z.read(n).decode("utf-8", "replace") for n in z.namelist())
        assert "Archived on" not in text and "Average order" not in text and "Sourdough" in text, path
    ops({"t": "cell", "s": "Menu", "a": "H1", "f": "Archive!F4*2", "v": 228}, who="olga")
    assert R.state("Sam")["sheets"]["Menu"]["cells"]["H1"] == {"f": "Archive!F4*2"}, "a formula's old value from a closed sheet"
    z = zipfile.ZipFile(io.BytesIO(R.raw("/api/export.xlsx", who="Sam")[1]))
    assert b"NA()" in b"".join(z.read(n) for n in z.namelist() if "worksheets/sheet" in n) and b"Archive!" not in b"".join(z.read(n) for n in z.namelist())

    # 8. changes that wait for approval
    x = ops(put(B, QTY, 9), who="Asa", batch="b-asa")[1]
    assert x["pending"] and cell("Orders", B, QTY, "olga") != 9
    assert ops(put(B, QTY, 9), who="Asa", batch="b-asa")[1]["again"], "sent twice, asked once"
    assert http("/api/decide", {"id": x["pending"], "yes": True}, "Asa")[0] == 403 and http("/api/decide", {"id": x["pending"], "yes": True}, "Sam")[0] == 403
    assert ok("/api/waiting", who="Sam")["items"] == [] and len(ok("/api/waiting", who="Kim")["items"]) == 1
    ok("/api/decide", {"id": x["pending"], "yes": True}, "Kim")
    assert cell("Orders", B, QTY, "olga") == 9 and "approved by Kim" in newest("olga")["text"] and newest("olga")["who"] == "Asa"
    assert http("/api/decide", {"id": x["pending"], "yes": True}, "olga")[0] == 409
    x = ops(put(B, QTY, 11, 9), who="Asa")[1]["pending"]
    ops(put(B, QTY, 10, 9), who="Sam")
    y = ok("/api/decide", {"id": x, "yes": True}, "Kim")
    assert y["conflicts"][0]["now"]["v"] == 10 and cell("Orders", B, QTY, "olga") == 10, "an approval doesn't write over a newer value either"
    ok("/api/decide", {"id": x, "yes": False, "note": "Sam was first"}, "Kim")
    assert next(i for i in ok("/api/waiting", who="Asa")["items"] if i["id"] == x)["note"] == "Sam was first"

    # 9. nobody is locked out, and a person who left is out at once
    me = ok("/api/people", who="olga")["people"][0]
    for d in ({"role": "team"}, {"active": False}):
        assert http("/api/people", {"do": "person", "person": dict(me, **d)}, "olga")[0] == 409
    sam = next(x for x in ok("/api/people", who="olga")["people"] if x["name"] == "Sam")
    ok("/api/people", {"do": "person", "person": dict(sam, active=False)}, "olga")
    assert http("/api/state", who="Sam")[0] == 401 and http("/api/login", {"name": "Sam", "code": "Sam-code"}, "Sam")[0] == 403
    kim = next(x for x in ok("/api/people", who="olga")["people"] if x["name"] == "Kim")
    ok("/api/people", {"do": "person", "person": dict(kim, code="new-code")}, "olga")
    assert http("/api/state", who="Kim")[0] == 401, "a new code signs the old devices out"
    ok("/api/people", {"do": "person", "person": dict(me, code="owner-2")}, "olga")
    assert http("/api/state", who="olga")[0] == 200, "except the one that changed it"

    # 10. the week, as each person may see it
    import datetime
    day = datetime.date.today()
    w = ok("/api/week?from=%s&to=%s" % (day, day), who="olga")
    assert w["tables"]["Orders"][1] > 3 and w["macros"] == {"ArchiveDone": 1} and w["undone"] >= 5 and w["copy"] == day.isoformat(), w
    assert "Archive" not in ok("/api/week?from=%s&to=%s" % (day, day), who="Asa")["tables"]
    then = ok("/api/week/then?day=%s" % day, who="Asa")["state"]
    assert list(then["tables"]) == ["Orders"]

    # 11. the way back in when all codes are lost
    R.stop()
    R.start("--roles-off")
    assert http("/api/state", who="anyone")[0] == 200 and ok("/api/people")["on"] is False
    # 12. with an owner code, only who knows it switches access on or changes guards
    R.stop()
    R.start("--owner", "7305")
    assert http("/api/people", {"do": "start", "name": "Eve", "code": "12345"}, "eve")[1].get("owner") and http("/api/conf", {"guards": []}, "eve")[1].get("owner")
    ok("/api/people", {"do": "start", "name": "Olga", "code": "owner-3", "owner": "7305"}, "olga")
    print("ACCESS OK (old data file, data-free page, undo with conflicts, rows, cells, macros in one step, guards for raw requests, roles, approvals, lock-out, the week)")
finally:
    R.close()
