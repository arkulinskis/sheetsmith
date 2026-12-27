"""Input guards exist twice: in the app (SE.guardProblem, rt-formula.js) and in its server (guard_problem, rt-server.py.txt), which has
the last word. This runs both on the same guards and values: python -I tools/testing/test_guards.py  -> GUARDS OK"""
import importlib.util
import json
import pathlib
import shutil
import subprocess
import tempfile

ROOT = pathlib.Path(__file__).resolve().parents[2]
tmp = pathlib.Path(tempfile.mkdtemp())
shutil.copy(ROOT / "theme/assets/rt-server.py.txt", tmp / "srv.py")
spec = importlib.util.spec_from_file_location("srv", tmp / "srv.py")
srv = importlib.util.module_from_spec(spec)
spec.loader.exec_module(srv)

GUARDS = [{"kind": "number", "min": 0}, {"kind": "number", "min": 0, "max": 100}, {"kind": "number", "max": -1.5}, {"kind": "whole", "min": 1}, {"kind": "whole"},
          {"kind": "date", "min": 45658, "max": 47118}, {"kind": "date", "min": 45658}, {"kind": "oneof", "list": ["New", "Ready to go", "7", "\u00c9tage"]}, {"kind": "filled"},
          {"kind": "unique"}, {"kind": "length", "max": 5}]
VALUES = [None, "", "  ", 0, 1, -1, 1.5, 100, 100.0000001, 1e15, 45657, 45658.5, 47119, 7, "7", " new ", "READY TO GO", "\u00e9tage", "nope", "abcdef", "abcde", True, False, "x" * 60, "2027-01-01", 0.1 + 0.2, "0.3", 0.3]
OTHERS = ["new", 7, 0.3, "Nope ", True]
cases = [(g, v) for g in GUARDS for v in VALUES]
js = ("const SE=require(%s);const d=JSON.parse(require('fs').readFileSync(0,'utf8'));const o={};d.others.forEach(v=>o[SE.guardKey(v)]=1);"
      "console.log(JSON.stringify(d.cases.map(c=>SE.guardProblem(c[0],c[1]===null?null:{v:c[1]},o)).concat(SE.guardProblem({kind:'number',min:0},{v:-5,f:'A1'},o))))") % json.dumps(str(ROOT / "theme/assets/rt-formula.js"))
r = subprocess.run(["node", "-e", js], input=json.dumps({"cases": cases, "others": OTHERS}), capture_output=True, text=True, encoding="utf-8", check=True)
app = json.loads(r.stdout)
keys = {srv.guard_key(v) for v in OTHERS}
server = [srv.guard_problem(g, None if v is None else {"v": v}, keys) for g, v in cases] + [srv.guard_problem({"kind": "number", "min": 0}, {"v": -5, "f": "A1"}, keys)]
wrong = [(c, a, s) for c, a, s in zip(cases + [("formula", -5)], app, server) if a != s]
verdict = [w for w in wrong if bool(w[1]) != bool(w[2])]
for w in wrong[:12]:
    print("app and server differ:", w)
assert not verdict, "%d values are allowed by one side and refused by the other" % len(verdict)
assert len(wrong) == 0, "%d messages differ" % len(wrong)

# guards and macro notes chosen in the studio arrive in the downloaded app's own server; those left off don't
import sys  # noqa: E402
sys.path.insert(0, str(ROOT / "tools" / "testing"))
from apprun import Run  # noqa: E402
g = {"id": "gOrders-Qty-whole", "tb": "Orders", "col": "Qty", "kind": "whole", "min": 0, "mode": "stop"}
run = Run("Guards", {"guards": [g, dict(g, id="x2", mode="off"), dict(g, id="x3", col="Nope")], "notes": {"neworder": "Our own words"}})
try:
    page = run.start()
    assert "Our own words" in page, "the reworded note is in the app"
    conf = json.loads(run.raw("/api/state")[1])["conf"]["guards"]
    assert [(x["id"], x["mode"], x["min"]) for x in conf] == [("gOrders-Qty-whole", "stop", 0)], conf
finally:
    run.close()
print("GUARDS OK (%d values, the same answer in the app and the server)" % len(app))
