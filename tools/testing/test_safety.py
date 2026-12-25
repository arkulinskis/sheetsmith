"""Nobody's work gets lost: two people, weak Wi-Fi, restores, damaged copies, a full disk, on the real server.py.

    python -I tools/testing/test_safety.py   -> SAFETY OK

Builds the Juniper Bakery example, starts its server and talks to it the way the app does.
"""
import json
import os
import pathlib
import re
import shutil
import socket
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request

HERE = pathlib.Path(__file__).resolve().parent
PROJECT = HERE.parents[1]
tmp = pathlib.Path(tempfile.mkdtemp(prefix="ss-safety-"))
shutil.copytree(PROJECT / "server_code", tmp / "app")
(tmp / "app" / "__init__.py").write_text("")
os.environ["ANVIL_APP_YAML"] = str(PROJECT / "anvil.yaml")
sys.path[:0] = [str(HERE / "mock"), str(tmp)]
from app import Blueprint, SampleBooks, WorkbookReader  # noqa: E402

fname, data = SampleBooks.build("bakery")
bp = Blueprint.analyze(WorkbookReader.read_workbook(data, fname))
(tmp / "bp.json").write_text(json.dumps(bp), encoding="utf-8")
(tmp / "settings.json").write_text(json.dumps({"title": "Safety"}), encoding="utf-8")
r = subprocess.run(["node", str(HERE / "build_app.js"), str(tmp / "bp.json"), str(tmp / "out"), str(tmp / "settings.json")], capture_output=True, text=True, encoding="utf-8")
assert '"ok":true' in r.stdout, r.stdout + r.stderr
folder = tmp / "out" / "safety"
copies = folder / "data" / "backups"
S = {}


def start(*args):
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    S["p"] = subprocess.Popen([sys.executable, "-X", "utf8", "server.py", "--port", str(port), "--no-browser", "--host", "127.0.0.1", *args], cwd=str(folder),
                              stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8")
    S["base"] = "http://127.0.0.1:%d" % port
    for _ in range(80):
        try:
            return urllib.request.urlopen(S["base"] + "/", timeout=1).read()
        except Exception:
            if S["p"].poll() is not None:
                raise SystemExit("server.py stopped: " + S["p"].stdout.read())
            time.sleep(0.1)
    raise SystemExit("server.py didn't start")


def stop(hard=False):
    (S["p"].kill if hard else S["p"].terminate)()
    S["p"].wait(timeout=10)


def http(path, body=None, who="", ctype="application/json"):
    h = {"Content-Type": ctype, "X-Who": who, "X-Client": "c" + who.lower()}
    req = urllib.request.Request(S["base"] + path, data=json.dumps(body).encode() if body is not None else None, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=10) as x:
            return x.status, json.loads(x.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}")


def state():
    return http("/api/state")[1]


def orders(s=None):
    return (s or state())["state"]["tables"]["Orders"]["rows"]


def cell(row_id, ci, s=None):
    c = next(x for x in orders(s) if x["id"] == row_id)["c"]
    return (c[ci] or {}).get("v") if ci < len(c) else None


cols = [c["name"] for c in next(t for t in bp["tables"] if t["name"] == "Orders")["columns"]]
CUST, QTY, STATUS, NO = cols.index("Customer") if "Customer" in cols else 2, 5, 9, 0
start()
try:
    s0 = state()
    A, B, C = [r["id"] for r in orders(s0)[:3]]
    was = lambda ci, i=A: {"v": cell(i, ci, s0)}

    # 1. two people, the same field: the second save is refused and nothing of it is applied
    code, one = http("/api/ops", {"base": s0["rev"], "batch": "b1", "ops": [{"t": "rset", "tb": "Orders", "id": A, "ci": STATUS, "v": "Baking", "was": was(STATUS)}]}, "Sam")
    assert code == 200 and "conflicts" not in one
    code, two = http("/api/ops", {"base": s0["rev"], "batch": "b2", "ops": [
        {"t": "rset", "tb": "Orders", "id": A, "ci": QTY, "v": 99, "was": was(QTY)}, {"t": "rset", "tb": "Orders", "id": A, "ci": STATUS, "v": "Late", "was": was(STATUS)}]}, "Priya")
    c = two["conflicts"]
    assert len(c) == 1 and c[0]["now"]["v"] == "Baking" and c[0]["who"] == "Sam" and c[0]["at"], c
    assert cell(A, STATUS) == "Baking" and cell(A, QTY) == cell(A, QTY, s0), "a refused save leaves nothing half done"
    assert cell(A, STATUS, two) == "Baking", "and brings the newest data with it"
    # she decides: her version wins, knowingly
    code, three = http("/api/ops", {"base": two["rev"], "batch": "b3", "ops": [{"t": "rset", "tb": "Orders", "id": A, "ci": STATUS, "v": "Late", "was": {"v": "Baking"}}]}, "Priya")
    assert "conflicts" not in three and cell(A, STATUS) == "Late"

    # 2. two people, different fields of one record: both are kept. Same answer twice: no quarrel
    http("/api/ops", {"base": 1, "batch": "b4", "ops": [{"t": "rset", "tb": "Orders", "id": B, "ci": STATUS, "v": "Baking", "was": was(STATUS, B)}]}, "Sam")
    code, x = http("/api/ops", {"base": 1, "batch": "b5", "ops": [{"t": "rset", "tb": "Orders", "id": B, "ci": QTY, "v": 77, "was": was(QTY, B)}]}, "Priya")
    assert "conflicts" not in x and cell(B, QTY) == 77 and cell(B, STATUS) == "Baking"
    code, x = http("/api/ops", {"base": 1, "batch": "b6", "ops": [{"t": "rset", "tb": "Orders", "id": B, "ci": STATUS, "v": "Baking", "was": was(STATUS, B)}]}, "Priya")
    assert "conflicts" not in x, "both typed the same: fine"

    # 3. numbers and blanks compare by value; a cell on a sheet is protected too
    code, x = http("/api/ops", {"base": 1, "batch": "b7", "ops": [{"t": "rset", "tb": "Orders", "id": B, "ci": QTY, "v": 78, "was": {"v": 77.0}}]}, "Sam")
    assert "conflicts" not in x
    http("/api/ops", {"base": 1, "batch": "b8", "ops": [{"t": "cell", "s": "Summary", "a": "H9", "v": "first", "was": {}}]}, "Sam")
    code, x = http("/api/ops", {"base": 1, "batch": "b9", "ops": [{"t": "cell", "s": "Summary", "a": "H9", "v": "second", "was": {"v": None}}]}, "Priya")
    assert x["conflicts"][0]["now"]["v"] == "first" and x["conflicts"][0]["who"] == "Sam", x["conflicts"]
    assert [o["a"] for o in x["conflicts"]] == ["H9"]

    # 4. weak Wi-Fi: the same batch sent twice is done once (row inserts would move the whole sheet twice)
    n0 = state()
    batch = {"base": n0["rev"], "batch": "rows1", "ops": [{"t": "rowsins", "s": "Summary", "r": 1, "n": 1}]}
    http("/api/ops", batch, "Sam")
    after = state()
    code, again = http("/api/ops", batch, "Sam")
    assert again.get("again") and state()["rev"] == after["rev"] and state()["state"] == after["state"]

    # 5. two new orders at the same moment never get the same number
    base = [r["c"][NO]["v"] for r in orders()]
    nxt = max(base) + 1
    res = {}

    def new_order(name):
        res[name] = http("/api/ops", {"base": 1, "batch": "new" + name, "ops": [{"t": "radd", "tb": "Orders", "id": "n" + name, "c": [None] * len(cols)}, {"t": "rset", "tb": "Orders", "id": "n" + name, "ci": NO, "v": nxt, "seq": True}]}, name)[1]
    ts = [threading.Thread(target=new_order, args=("P%d" % i,)) for i in range(8)]
    [t.start() for t in ts]
    [t.join() for t in ts]
    nums = [r["c"][NO]["v"] for r in orders()]
    assert len(nums) == len(set(nums)) == len(base) + 8, sorted(nums)
    assert sum(len(v["renumbered"]) for v in res.values()) == 7, "seven people are told their number changed"

    # 6. sixty saves at once on sixty different things: none is lost
    def bump(i):
        http("/api/ops", {"base": 1, "batch": "par%d" % i, "ops": [{"t": "cell", "s": "Summary", "a": "K%d" % (i + 20), "v": i, "was": {}}]}, "T%d" % i)
    ts = [threading.Thread(target=bump, args=(i,)) for i in range(60)]
    [t.start() for t in ts]
    [t.join() for t in ts]
    cells = state()["state"]["sheets"]["Summary"]["cells"]
    assert all(cells["K%d" % (i + 20)]["v"] == i for i in range(60))

    # 7. editing a record someone deleted; bringing it back where it was
    pos = [r["id"] for r in orders()].index(C)
    whole = next(r for r in orders() if r["id"] == C)
    http("/api/ops", {"base": 1, "batch": "del", "ops": [{"t": "rdel", "tb": "Orders", "id": C}]}, "Sam")
    code, x = http("/api/ops", {"base": 1, "batch": "late", "ops": [{"t": "rset", "tb": "Orders", "id": C, "ci": QTY, "v": 5, "was": was(QTY, C)}]}, "Priya")
    g = x["conflicts"][0]
    assert g["kind"] == "gone" and g["who"] == "Sam" and g["trash"], g
    lg = http("/api/log")[1]["items"]
    assert lg[0]["back"] == g["trash"], "the activity list can offer to bring it back"
    code, x = http("/api/undelete", {"id": g["trash"]}, "Priya")
    assert code == 200 and [r["id"] for r in orders()].index(C) == pos and next(r for r in orders() if r["id"] == C) == whole
    assert http("/api/undelete", {"id": g["trash"]})[0] == 409 and http("/api/undelete", {"id": 99999})[0] == 409 and http("/api/undelete", {"id": "x' OR 1"})[0] == 409

    # 8. nonsense and strangers change nothing
    full = state()
    for bad in ([{"t": "rowsdel", "s": "Summary", "r": "zz"}], [{"t": "cell", "s": "Summary", "a": "A1", "v": "half"}, {"t": "rowsins", "s": "Summary", "r": "zz"}], [{"t": "rset", "tb": "Orders", "id": A, "was": {}}]):
        assert http("/api/ops", {"base": 1, "ops": bad})[0] == 422
    assert http("/api/ops", {"base": 1, "ops": [{"t": "rdel", "tb": "Orders", "id": A}]}, ctype="text/plain")[0] == 415, "another website can't post changes"
    assert http("/api/ops", [1])[0] == 400
    assert state()["state"] == full["state"] and state()["rev"] == full["rev"], "a change that fails halfway is undone completely"

    # 9. copies: look first, put back everything, undo the putting back
    code, kept = http("/api/backups/make", {}, "Sam")
    good = state()
    http("/api/ops", {"base": 1, "batch": "oops", "ops": [{"t": "rdel", "tb": "Orders", "id": r["id"]} for r in orders()[2:]] + [{"t": "rset", "tb": "Orders", "id": A, "ci": QTY, "v": 4321},
         {"t": "radd", "tb": "Orders", "id": "later", "c": [{"v": 1}]}, {"t": "cell", "s": "Summary", "a": "A1", "v": "broken"}]}, "Sam")
    broken = state()
    code, cmp_ = http("/api/backups/compare?id=" + kept["id"])
    o = next(p for p in cmp_["parts"] if p["part"] == "t:Orders")
    assert o["back"] == len(orders(good)) - 2 and o["gone"] == 1 and o["changed"] == 1 and o["now"] == 3, o
    assert next(p for p in cmp_["parts"] if p["part"] == "s:Summary")["cells"] == 1 and state()["rev"] == broken["rev"], "looking changes nothing"
    # someone saves while she is looking: the restore is refused
    http("/api/ops", {"base": 1, "batch": "mid", "ops": [{"t": "cell", "s": "Summary", "a": "Z1", "v": "new"}]}, "Sam")
    assert http("/api/backups/restore", {"id": kept["id"], "parts": "all", "rev": cmp_["rev"]}, "Priya")[0] == 409
    broken = state()
    assert http("/api/backups/restore", {"id": kept["id"], "parts": [], "rev": broken["rev"]}, "Priya")[0] == 409, "nothing chosen, nothing done"
    assert http("/api/backups/restore", {"id": kept["id"], "rev": broken["rev"]}, "Priya")[0] == 409, "everything has to be asked for"
    code, part = http("/api/backups/restore", {"id": kept["id"], "parts": ["t:Orders"], "rev": broken["rev"]}, "Priya")
    assert code == 200 and orders(part) == orders(good) and part["state"]["sheets"]["Summary"]["cells"]["A1"]["v"] == "broken", "only the chosen table goes back"
    code, whole_ = http("/api/backups/restore", {"id": kept["id"], "parts": "all", "rev": part["rev"]}, "Priya")
    assert code == 200 and whole_["state"] == good["state"] and whole_["rev"] > part["rev"]
    items = http("/api/backups")[1]["items"]
    safety = [i for i in items if i["kind"] == "before-restore"]
    assert safety and part["copy"] in [i["id"] for i in safety]
    code, undone = http("/api/backups/restore", {"id": part["copy"], "parts": "all", "rev": whole_["rev"]}, "Sam")
    assert code == 200 and undone["state"] == broken["state"], "the copy made before a restore brings everything back"
    st = state()
    assert st["notice"]["who"] == "Sam" and "put back everything" in http("/api/log")[1]["items"][0]["text"], "everyone is told"
    # someone who was offline during the restore can't overwrite it without seeing it
    old_qty = cell(A, QTY, undone)
    http("/api/backups/restore", {"id": kept["id"], "parts": "all", "rev": st["rev"]}, "Priya")
    code, x = http("/api/ops", {"base": 1, "batch": "stale", "ops": [{"t": "rset", "tb": "Orders", "id": A, "ci": QTY, "v": 1234, "was": {"v": old_qty}}]}, "Sam")
    assert x.get("conflicts"), "a waiting change meets the restored value"

    # 10. bad copies: a clear answer, nothing changed
    full = state()
    day = "state-2026-01-0%d.json"
    (copies / (day % 1)).write_text('{"sheets": {"Summary": {"ce', encoding="utf-8")
    (copies / (day % 2)).write_text("[1, 2]", encoding="utf-8")
    (copies / (day % 3)).write_text(json.dumps(good["state"]), encoding="utf-8")  # the way copies were written before
    for bad in (day % 1, day % 2, day % 9, "../app.db", "..\\..\\server.py", "", None, 7, "state-2026-01-01.json/../../app.db"):
        assert http("/api/backups/restore", {"id": bad, "parts": "all", "rev": full["rev"]})[0] == 409, bad
    assert http("/api/backups/compare?id=..%2Fapp.db")[0] == 409 and state()["state"] == full["state"]
    code, x = http("/api/backups/restore", {"id": day % 3, "parts": "all", "rev": full["rev"]}, "Sam")
    assert code == 200 and x["state"]["tables"] == good["state"]["tables"], "copies made by older versions still work"

    # 11. the disk is full: no safety copy means no restore
    full = state()
    hidden = copies.with_name("backups-away")
    copies.rename(hidden)
    copies.write_text("not a folder")
    try:
        assert http("/api/backups/make", {})[0] == 409
    finally:
        copies.unlink()
        hidden.rename(copies)
    assert state()["state"] == full["state"]

    # 12. who is here, and what they have open
    http("/api/state?s=Orders&r=" + A, who="Sam")
    here = http("/api/state?s=Menu", who="Priya")[1]["here"]
    assert {"id": "csam", "name": "Sam", "s": "Orders", "r": A} in here and any(p["name"] == "Priya" for p in here)

    # 13. a second start on the same folder stops by itself
    p2 = subprocess.run([sys.executable, "-X", "utf8", "server.py", "--no-browser", "--host", "127.0.0.1", "--port", "0"], cwd=str(folder), capture_output=True, text=True, encoding="utf-8", timeout=15)
    assert p2.returncode and "already running" in p2.stderr and S["base"] in p2.stderr.replace("localhost", "127.0.0.1"), p2.stderr

    # 14. the program is killed right after a save: it is there after the restart, and nobody has to start over
    http("/api/ops", {"base": 1, "batch": "last", "ops": [{"t": "cell", "s": "Summary", "a": "Z2", "v": "saved"}]}, "Sam")
    full = state()
    stop(hard=True)
    start()
    now = state()
    assert now["state"] == full["state"] and now["rev"] == full["rev"] and now["epoch"] == full["epoch"]
    assert http("/api/ops", {"base": 1, "batch": "last", "ops": [{"t": "rdel", "tb": "Orders", "id": A}]})[1].get("again"), "batches are remembered over a restart"
    stop()

    # 15. the first change of a day keeps how the day started, not what came after
    today = sorted(copies.glob("state-????-??-??.json"))[-1]
    today.unlink()
    start()
    today.unlink()  # a server that ran through midnight
    before = state()
    http("/api/ops", {"base": 1, "batch": "dawn", "ops": [{"t": "cell", "s": "Summary", "a": "Z3", "v": "today"}]}, "Sam")
    assert json.loads(today.read_text(encoding="utf-8"))["state"] == before["state"]
    stop()

    # 16. a new download whose columns moved: data follows its column names, and a copy is made first
    src, page = (folder / "server.py").read_text(encoding="utf-8"), (folder / "index.html").read_text(encoding="utf-8")
    m = re.search(r'(<script id="ss-data" type="application/json">)(.*?)(</script>)', page, re.S)
    d = json.loads(m.group(2))
    t = next(t for t in d["bp"]["tables"] if t["name"] == "Orders")
    t["columns"] = [t["columns"][STATUS]] + [c for i, c in enumerate(t["columns"]) if i != STATUS] + [{"name": "Extra"}]
    (folder / "index.html").write_text(page[:m.start(2)] + json.dumps(d).replace("<", "\\u003c") + page[m.end(2):], encoding="utf-8")
    (folder / "server.py").write_text(re.sub(r'"built":"[^"]*"', '"built":"2030-01-01T00:00:00Z"', src), encoding="utf-8")
    db = sqlite3.connect(folder / "data" / "app.db")
    old_rows = json.loads(db.execute("SELECT v FROM kv WHERE k='state'").fetchone()[0])["tables"]["Orders"]["rows"]
    db.close()
    start()
    new_rows = orders()
    get = lambda c, i: (c[i] or {}).get("v") if i < len(c) else None
    assert [get(r["c"], 0) for r in new_rows] == [get(r["c"], STATUS) for r in old_rows] and [get(r["c"], 1) for r in new_rows] == [get(r["c"], 0) for r in old_rows]
    assert any("before-update" in n.name for n in copies.iterdir())
    code, x = http("/api/backups/restore", {"id": kept["id"], "parts": "all", "rev": state()["rev"]}, "Sam")
    assert code == 200 and [get(r["c"], 0) for r in orders(x)] == [get(r["c"], STATUS) for r in orders(good)], "an older copy is fitted to the new columns"
    stop()

    # 17. a second place for the copies: filled in the background, an unplugged drive harms nothing, a lost data folder comes back
    usb, note = tmp / "usb", folder / "second-copy.txt"
    note.write_text("# my stick\n\"%s\"\n" % usb, encoding="utf-8")
    start()
    time.sleep(0.6)
    d = http("/api/backups")[1]
    assert d["second"]["ok"] is False and not usb.exists() and str(usb) not in json.dumps(d), "a missing drive is reported, not created, and its path stays on the server"
    assert http("/api/backups/make", {}, "Sam")[0] == 200, "copies still work without it"
    stop()
    usb.mkdir()
    start()
    made = http("/api/backups/make", {}, "Sam")[1]["id"]
    time.sleep(1)
    place = next(usb.iterdir())
    names = lambda f: {n.name for n in f.iterdir() if n.name.startswith("state-") and not n.name.endswith(".part")}
    assert names(place) == names(copies) and made in names(place) and http("/api/backups")[1]["second"]["ok"] is True
    assert (place / made).read_bytes() == (copies / made).read_bytes()
    want = state()["state"]
    stop()
    for _ in range(40):  # the disk broke (Windows lets go of a stopped program's files a moment later)
        shutil.rmtree(folder / "data", ignore_errors=True)
        if not (folder / "data").exists():
            break
        time.sleep(0.25)
    assert not (folder / "data").exists()
    start()
    assert state()["state"] != want
    code, x = http("/api/backups/restore", {"id": made, "parts": "all", "rev": state()["rev"]}, "Sam")
    assert code == 200 and state()["state"] == want, "everything is back from the second place"

    # 18. a macro writes one cell several times, moves cells, and is still refused when it worked on an old value
    row = orders()[0]
    A, was = row["id"], row["c"][STATUS] or {}
    was = {k: was[k] for k in ("v", "f") if k in was}
    steps = [{"t": "rset", "tb": "Orders", "id": A, "ci": STATUS, "v": "Step 1", "was": was}, {"t": "rset", "tb": "Orders", "id": A, "ci": STATUS, "v": "Step 2", "was": {"v": "Step 1"}}]
    code, x = http("/api/ops", {"base": 1, "batch": "mac1", "ops": steps}, "Sam")
    assert code == 200 and not x.get("conflicts") and orders()[0]["c"][STATUS]["v"] == "Step 2", "only the first write of a batch is compared"
    code, x = http("/api/ops", {"base": 1, "batch": "mac2", "ops": steps}, "Priya")
    assert len(x["conflicts"]) == 1 and x["conflicts"][0]["who"] == "Sam" and orders()[0]["c"][STATUS]["v"] == "Step 2", "a macro on old values is a question too"
    code, x = http("/api/ops", {"base": 1, "batch": "mac3", "ops": [{"t": "rowsins", "s": "Summary", "r": 1, "n": 1}, {"t": "cell", "s": "Summary", "a": "Z9", "v": 1, "was": {"v": "another place"}}]}, "Sam")
    assert code == 200 and not x.get("conflicts")

    row = orders()[1]
    seen = [{k: c[k] for k in ("v", "f") if k in c} if c else {} for c in row["c"]]
    http("/api/ops", {"base": 1, "batch": "ed1", "ops": [{"t": "rset", "tb": "Orders", "id": row["id"], "ci": 2, "v": "Phoned back"}]}, "Sam")
    code, x = http("/api/ops", {"base": 1, "batch": "ed2", "ops": [{"t": "rdel", "tb": "Orders", "id": row["id"], "was": seen}, {"t": "radd", "tb": "Archive", "id": "arch1", "c": [{"v": 1}]}]}, "Priya")
    assert x["conflicts"][0]["kind"] == "edited" and x["conflicts"][0]["now"]["v"] == "Phoned back" and x["conflicts"][0]["who"] == "Sam"
    s = state()["state"]["tables"]
    assert any(r["id"] == row["id"] for r in s["Orders"]["rows"]) and not any(r["id"] == "arch1" for r in s["Archive"]["rows"]), "all of the step or none of it"
    seen[2] = {"v": "Phoned back"}
    code, x = http("/api/ops", {"base": 1, "batch": "ed3", "ops": [{"t": "rdel", "tb": "Orders", "id": row["id"], "was": seen}]}, "Priya")
    assert not x.get("conflicts") and not any(r["id"] == row["id"] for r in orders())

    # 19. eight people hammer five cells with values that are often old: every accepted change was made on the one before it
    import random
    ids, taken, guard = [r["id"] for r in orders()[:5]], [], threading.Lock()
    CI = 2
    first = {r["id"]: (r["c"][CI] or {}).get("v") for r in orders()[:5]}

    def hammer(n):
        rnd, seen = random.Random(n), dict(first)
        for k in range(40):
            rid, val = rnd.choice(ids), "p%d-%d" % (n, k)
            code, x = http("/api/ops", {"base": 1, "batch": "h%d-%d" % (n, k), "ops": [{"t": "rset", "tb": "Orders", "id": rid, "ci": CI, "v": val, "was": {"v": seen[rid]}}]}, "P%d" % n)
            assert code == 200, x
            if x.get("conflicts"):
                seen[rid] = x["conflicts"][0]["now"].get("v")
            else:
                with guard:
                    taken.append((x["rev"], rid, seen[rid], val))
                seen[rid] = val

    ts = [threading.Thread(target=hammer, args=(n,)) for n in range(8)]
    [t.start() for t in ts]
    [t.join() for t in ts]
    now = dict(first)
    for rev, rid, old, val in sorted(taken):
        assert old == now[rid], "a change was written over without a question"
        now[rid] = val
    assert now == {r["id"]: r["c"][CI]["v"] for r in orders()[:5]} and len(set(t[0] for t in taken)) == len(taken) > 40, len(taken)
    stop()

    # 20. the owner code: a backup goes back only with it, and neither code can be guessed
    start("--owner", "7305", "--pin", "4821")
    assert http("/api/state")[0] == 401
    req = urllib.request.Request(S["base"] + "/api/login", data=b'{"pin":"4821"}', headers={"Content-Type": "application/json"})
    cookie = urllib.request.urlopen(req).headers["Set-Cookie"].split(";")[0]

    def back(**extra):
        req = urllib.request.Request(S["base"] + "/api/backups/restore", data=json.dumps(dict({"id": made, "parts": "all", "rev": 0}, **extra)).encode(),
                                     headers={"Content-Type": "application/json", "Cookie": cookie})
        try:
            return urllib.request.urlopen(req).status, {}
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())

    assert back()[1]["owner"] is True and back(owner="1111")[1]["owner"] is True
    assert back(owner="7305")[0] in (200, 409), "the right code gets through"
    ts = [threading.Thread(target=back, kwargs={"owner": str(n)}) for n in range(12)]
    [t.start() for t in ts]
    [t.join() for t in ts]
    code, x = back(owner="7305")
    assert code == 403 and "Too many" in x["error"], "guessing is stopped, even with many at once"
    print("SAFETY OK (conflicts, double sends, numbering, 60 saves at once, deleted rows, restore + undo, damaged copies, second server, hard stop, moved columns, second place, macros, %d accepted changes in a row by 8 people)" % len(taken))
finally:
    if S["p"].poll() is None:
        stop()
    shutil.rmtree(tmp, ignore_errors=True)
