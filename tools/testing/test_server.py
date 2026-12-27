"""Server tests against the strict mock of Anvil (tools/testing/mock).

    python tools/testing/test_server.py          -> prints ALL OK, or the first failure

call(name, ...) runs a server function the way the browser does: by name, with require_user enforced,
and the reply must be JSON (a datetime or a row in a reply fails here, like it would break the page).
Add tests for every new server function: the happy path, bad input, and someone who isn't allowed.
"""
import datetime as dt
import importlib
import json
import os
import pathlib
import shutil
import sys
import tempfile

HERE = pathlib.Path(__file__).resolve().parent
PROJECT = HERE.parents[1]
_tmp = pathlib.Path(tempfile.mkdtemp())
shutil.copytree(PROJECT / "server_code", _tmp / "app")
(_tmp / "app" / "__init__.py").write_text("")
os.environ["ANVIL_APP_YAML"] = str(PROJECT / "anvil.yaml")  # the mock's tables follow the app's own schema
sys.path[:0] = [str(HERE / "mock"), str(_tmp)]
import anvil.server  # noqa: E402
import anvil.users  # noqa: E402
import anvil.secrets  # noqa: E402
anvil.secrets.SECRETS["admin_emails"] = "admin@example.com"  # the App Secret, faked
from anvil.tables import app_tables as T  # noqa: E402

M = {p.stem: importlib.import_module("app." + p.stem) for p in sorted((PROJECT / "server_code").glob("*.py"))}
now = dt.datetime.now(dt.timezone.utc)


def call(name, *args):
    r = anvil.server.call(name, *args)
    json.dumps(r)  # strict: must be JSON-able
    return r


def as_user(row):
    anvil.users.CURRENT[0] = row
    anvil.server.session.use(row.get_id() if row is not None else None)


def denied(name, *args):
    try:
        call(name, *args)
    except anvil.server.PermissionDenied:
        return True
    return False


def ok(r, msg=""):
    assert isinstance(r, dict) and r.get("ok"), (msg, r)
    return r


def bad(r, msg=""):
    assert isinstance(r, dict) and r.get("ok") is False and r.get("error"), (msg, r)
    return r


def person(email, name=None, **kw):
    return T.users.add_row(email=email, enabled=True, signed_up=now, display_name=name, **kw)


# ---------------------------------------------------------------------------------- accounts
admin = person("admin@example.com", "The Admin")
ana = person("ana@example.com", "Ana")
bob = person("bob@example.com")

as_user(None)
assert call("get_me") is None
assert denied("update_profile", "X")
as_user(admin)
assert call("get_me")["is_admin"] is True, "ADMIN_EMAILS become admins on first sign-in"
as_user(ana)
me = call("get_me")
assert me["name"] == "Ana" and me["is_admin"] is False
assert ana["last_seen"] is not None
as_user(bob)
assert call("get_me")["name"] == "Bob", "a name comes from the email when none is set"
bad(call("update_profile", " x "))
assert ok(call("update_profile", "  Bob   Stone "))["me"]["name"] == "Bob Stone"

# ---------------------------------------------------------------------------------- feedback
as_user(None)
bad(call("submit_feedback", "bug", "hi"))
ok(call("submit_feedback", "bug", "The button is broken", "guest@example.com", {"page": "#home", "evil": "x" * 9999}))
fb = T.feedback.search()[0]
assert fb["name"] == "Guest" and fb["email"] == "guest@example.com" and "evil" not in fb["context"] and fb["status"] == "new"
for i in range(4):
    ok(call("submit_feedback", "idea", "Idea number %d" % i))
bad(call("submit_feedback", "idea", "One too many this hour"), "rate limit")
as_user(ana)
ok(call("submit_feedback", "nonsense-kind", "Signed-in feedback"))
assert T.feedback.get(message="Signed-in feedback")["kind"] == "other"
assert denied("list_feedback")
as_user(admin)
lst = call("list_feedback")
assert lst["counts"]["new"] == 6 and len(lst["items"]) == 6
fid = lst["items"][0]["id"]
ok(call("set_feedback_status", fid, "done", "Fixed it"))
assert call("list_feedback", "done")["items"][0]["note"] == "Fixed it"
bad(call("set_feedback_status", fid, "weird"))
bad(call("set_feedback_status", "nope", "done"))
ok(call("delete_feedback", fid))
assert len(call("list_feedback")["items"]) == 5

# ---------------------------------------------------------------------------------- admin
as_user(ana)
for fn, args in [("admin_overview", ()), ("list_users", ()), ("set_admin", (bob.get_id(), True)), ("demo_load", ()), ("demo_remove", ())]:
    assert denied(fn, *args), fn
as_user(admin)
ov = call("admin_overview")
assert ov["users"] == 3 and ov["admins"] == 1 and ov["feedback_new"] == 5
assert len(call("list_users")["users"]) == 3 and len(call("list_users", "bob")["users"]) == 1
ok(call("set_admin", bob.get_id(), True))
assert bob["is_admin"] is True
bad(call("set_admin", admin.get_id(), False), "can't remove your own admin")
ok(call("set_enabled", bob.get_id(), False))
assert bob["enabled"] is False
bad(call("set_enabled", admin.get_id(), False))
ok(call("set_enabled", bob.get_id(), True))
ok(call("set_admin", bob.get_id(), False))
assert bob["is_admin"] is False

# ---------------------------------------------------------------------------------- the readers (real files written by SampleBooks)
import anvil  # noqa: E402
SB, WR, VR, BPM = M["SampleBooks"], M["WorkbookReader"], M["VbaReader"], M["Blueprint"]
for key in SB.BOOKS:
    fname, data = SB.build(key)
    bp = BPM.analyze(WR.read_workbook(data, fname))
    json.dumps(bp)
    assert bp["sheets"] and bp["app"]["screens"], key
    assert bp["vba"] and all(m["code"] is not None for m in bp["vba"]), "VBA modules come back out of vbaProject.bin: " + key
bakery = BPM.analyze(WR.read_workbook(SB.build("bakery")[1], "Juniper.xlsm"))
orders = [t for t in bakery["tables"] if t["name"] == "Orders"][0]
assert orders["totals"] and [c["name"] for c in orders["columns"]][:3] == ["Order #", "Date", "Customer"]
assert [c for c in orders["columns"] if c["name"] == "Total"][0]["calc"] == "[@Qty]*[@[Unit price]]", "calculated columns"
scr = {s["id"]: s for s in bakery["app"]["screens"]}
assert scr["tb:Orders"]["statusCol"] == "Status" and scr["fm:Summary"]["kind"] == "form"
types = {c["name"]: c["type"] for c in scr["tb:Orders"]["columns"]}
assert types["Item"] == "choice" and types["Qty"] == "integer" and types["Date"] == "date" and types["Total"] == "formula" and types["Phone"] == "phone", types
assert [a["macro"] for a in bakery["app"]["actions"]] == ["NewOrder", "MarkBakingReady", "ArchiveDelivered"], "buttons with their macros"
assert any(v["type"] == "list" and v["f1"] == "MenuItems" for v in bakery["sheets"][0]["validations"])
assert any(cf["rules"][0]["style"].get("fill") for cf in bakery["sheets"][0]["condFormats"]), "conditional format colours"
assert {m["name"]: m.get("sheet") for m in bakery["vba"]}["Sheet1"] == "Orders", "sheet modules know their sheet"
tools_bp = BPM.analyze(WR.read_workbook(SB.build("tools")[1], "Tools.xlsm"))
assert any(t["pseudo"] and t["sheet"] == "Members" for t in tools_bp["tables"]), "a plain list becomes a table"
quote_bp = BPM.analyze(WR.read_workbook(SB.build("quote")[1], "Quote.xlsm"))
qf = [s for s in quote_bp["app"]["screens"] if s["kind"] == "form"][0]["form"]
assert qf["inputs"] == 6 and qf["outputs"] == 7, "the quote sheet is one form: 6 inputs, 7 results"
assert WR.shift_formula("A1+$B$2+B$3+Sheet1!C4+SUM(D1:D2)", 2, 1) == "B3+$B$2+C$3+Sheet1!D6+SUM(E3:E4)"
assert VR.decompress(VR.compress(b"abcabcabcabc" * 500)) == b"abcabcabcabc" * 500
for junk, msg in [(b"not a zip", "isn't an .xlsx"), (b"", "")]:
    try:
        WR.read_workbook(junk, "x.xlsx")
        assert False, "junk is refused"
    except WR.WorkbookError as e:
        assert msg in str(e)


# ---------------------------------------------------------------------------------- projects
def media(key="bakery", name=None):
    fname, data = SB.build(key)
    return anvil.BlobMedia("application/vnd.ms-excel.sheet.macroEnabled.12", data, name=name or fname)


as_user(None)
home = call("get_projects")
assert M["DemoData"].state() == "loaded" and [e["example"] for e in home["examples"]] == ["bakery", "tools", "quote"], "examples load on first visit"
assert home["mine"] == [] and all(not e["can_edit"] for e in home["examples"])
ex = home["examples"][0]
got = ok(call("get_project", ex["id"]))
assert got["blueprint"]["app"]["screens"] and not got["project"]["can_edit"], "anyone can open an example"
r = ok(call("inspect_workbook", media("tools")))
assert r["blueprint"]["title"] and r["file"]["size"] > 1000 and len(T.projects.search(is_demo=False)) == 0, "trying a file saves nothing"
bad(call("inspect_workbook", anvil.BlobMedia("application/octet-stream", b"old", name="old.xls")))
bad(call("inspect_workbook", anvil.BlobMedia("application/octet-stream", b"not a zip at all", name="fake.xlsx")))
bad(call("inspect_workbook", anvil.BlobMedia("text/csv", b"a,b", name="data.csv")))
assert denied("upload_workbook", media())
assert denied("save_settings", ex["id"], {})
as_user(ana)
up = ok(call("upload_workbook", media("bakery")))
pid = up["id"]
assert up["project"]["mine"] and up["project"]["can_edit"] and up["project"]["summary"]["tables"] == 3
assert call("get_projects")["mine"][0]["id"] == pid
p = ok(call("get_project", pid))
assert p["project"]["file_name"] == "Juniper Bakery orders.xlsm" and p["settings"] == {}
ok(call("save_settings", pid, {"title": "  Juniper  orders ", "pin": "12-34ab", "port": 99, "color": "red", "screens": {"tb:Orders": {"label": "Orders"}}}))
row = T.projects.get_by_id(pid)
assert row["settings"]["pin"] == "1234" and row["settings"]["port"] == 8080 and "color" not in row["settings"] and row["name"] == "Juniper orders", "settings are cleaned"
bad(call("save_settings", pid, {"x": "y" * 400000}), "too big")
bad(call("save_settings", pid, "nope"))
bad(call("rename_project", pid, " "))
assert ok(call("rename_project", pid, "Bakery app"))["project"]["name"] == "Bakery app"
bad(call("save_settings", ex["id"], {"title": "mine now"}), "examples are read-only")
bad(call("delete_project", ex["id"]), "examples can't be deleted")
ok(call("note_download", pid))
assert T.projects.get_by_id(pid)["downloads"] == 1
rr = ok(call("reread_project", pid))
assert rr["blueprint"]["sheets"] and T.projects.get_by_id(pid)["settings"]["title"] == "Bakery app", "re-reading keeps the settings"
d = ok(call("save_draft", media("quote"), {"title": "My quote app", "color": "#225588"}))
assert T.projects.get_by_id(d["id"])["name"] == "My quote app" and T.projects.get_by_id(d["id"])["settings"]["color"] == "#225588"
as_user(bob)
bad(call("get_project", pid), "other people's projects stay private")
bad(call("save_settings", pid, {}))
bad(call("delete_project", pid))
bad(call("reread_project", pid))
cp = ok(call("copy_project", ex["id"]))
assert T.projects.get_by_id(cp["id"])["owner"] == bob and not T.projects.get_by_id(cp["id"])["is_demo"], "copying an example"
bad(call("copy_project", pid), "can't copy someone else's project")
ok(call("delete_project", cp["id"]))
assert T.projects.get_by_id(cp["id"]) is None
as_user(None)
bad(call("get_project", pid), "guests can't open private projects")
bad(call("get_project", "nonsense"))
as_user(admin)
assert ok(call("get_project", pid))["project"]["can_edit"], "admins can open any project"
lst = call("admin_projects")
assert lst["total"] == 5 and any(x["owner_email"] == "ana@example.com" for x in lst["projects"]), lst["total"]
assert call("admin_projects", "quote")["total"] == 2
ov = call("admin_overview")
assert ov["projects"] == 2 and ov["downloads"] == 1, ov
as_user(ana)
assert denied("admin_projects") and denied("admin_delete_project", pid)
as_user(admin)
ok(call("admin_delete_project", d["id"]))
assert T.projects.get_by_id(d["id"]) is None

# ---------------------------------------------------------------------------------- shared reports
as_user(ana)
sheets = [{"name": "Orders", "screen": "Orders", "kind": "table", "kindLabel": "List + form", "cols": ["Customer", "Secret margin"], "ncols": 2, "rows": 13, "formulas": 3,
           "rules": 1, "buttons": ["Fire Bob"], "hidden": False, "more": 0, "values": ["leak"]}, {"name": "Summary", "screen": "Sum", "kind": "odd", "cols": "x", "ncols": -4, "rows": "9"}, "junk"]
rep = {"level": "mostly", "answer": "Yes, with 1 thing to check", "rows": 13, "email": "ana@example.com", "counts": [{"n": 3, "of": 4, "label": "formulas", "note": ""}],
       "notes": [{"lead": "Orders!B2", "text": "uses CUBEVALUE", "kind": "warn"}],
       "structure": {"title": "Juniper", "file": "Juniper.xlsm", "color": "red;}", "sheets": sheets, "links": [{"from": "Orders", "to": "Summary", "n": 2}, {"from": "Orders", "to": "Gone", "n": 1}]}}
assert ok(call("report_state", pid))["report"] is None
tok = ok(call("share_report", pid, rep))["report"]["token"]
as_user(None)
got = ok(call("get_report", tok))["report"]
flat = json.dumps(got)
assert "leak" not in flat and "ana@" not in flat and "red;" not in flat and "junk" not in flat, "only the report's own fields are kept"
assert got["structure"]["sheets"][1]["kind"] == "grid" and got["structure"]["sheets"][1]["ncols"] == 0 and len(got["structure"]["links"]) == 1
as_user(bob)
for fn, args in [("report_state", (pid,)), ("share_report", (pid, rep)), ("stop_report", (pid,))]:
    bad(call(fn, *args), "only the owner shares: " + fn)
bad(call("share_report", ex["id"], rep), "examples aren't shared")
as_user(ana)
again = ok(call("share_report", pid, rep, True))["report"]
assert again["token"] == tok and again["names_hidden"], "the address stays the same"
flat = json.dumps(call("get_report", tok)["report"])
for word in ("Orders", "Secret", "Bob", "Juniper", "CUBEVALUE"):
    assert word not in flat, "names left out: " + word
for junk in (None, {}, {"level": "yes"}, {"level": "yes", "structure": {"sheets": []}}, {"level": ["yes"], "structure": {}}):
    bad(call("share_report", pid, junk))
bad(call("get_report", "nope")), bad(call("get_report", None)), bad(call("get_report", {"a": 1}))
ok(call("stop_report", pid))
bad(call("get_report", tok), "stopped links are dead")

# ---------------------------------------------------------------------------------- a newer version of the workbook
as_user(ana)
bad(call("replace_workbook", pid, media("quote")), "another workbook doesn't slip in")
ok(call("save_settings", pid, {"title": "Bakery app", "pin": "4321"}))
rp = ok(call("replace_workbook", pid, media("bakery", "Juniper v2.xlsm"), "juniper-x1<>"))
assert rp["project"]["file_name"] == "Juniper v2.xlsm" and rp["settings"]["pin"] == "4321" and rp["settings"]["appId"] == "juniper-x1", rp["settings"]
assert ok(call("replace_workbook", pid, media("bakery"), "other"))["settings"]["appId"] == "juniper-x1", "the app's identity never changes"
bad(call("replace_workbook", pid, anvil.BlobMedia("application/octet-stream", b"junk", name="a.xlsx")))
assert call("get_project", pid)["project"]["file_name"] == "Juniper Bakery orders.xlsm", "a bad file changes nothing"
as_user(bob)
bad(call("replace_workbook", pid, media("bakery")))
as_user(None)
assert denied("replace_workbook", pid, media("bakery"))

# ---------------------------------------------------------------------------------- the health check and the proof in a shared report
as_user(ana)
health = {"effort": {"size": "medium", "label": "Some work first", "why": "1 macro."}, "secret": "leak", "groups": [
    {"id": "broken", "title": "Broken today", "n": 1, "more": 0, "items": [{"lead": "1 cell shows #REF!", "text": "Points at nothing.", "where": "Orders!B2", "fix": "Fix it.", "x": "leak"}]},
    {"id": "behind", "title": "Stays", "n": 1, "more": 0, "items": [{"lead": "Macro MailBob", "text": "Outlook.", "where": "Module1, line 3", "fix": ""}]}, {"id": "odd"}, "junk"]}
full = dict(rep, health=health, proof={"total": 47, "same": 45, "digits": 1, "diff": 1, "none": 0, "by": "Microsoft Excel", "causes": [{"label": "uses your own VBA function", "n": 1, "place": "leak"}], "diff_list": ["leak"]})
tok = ok(call("share_report", pid, full))["report"]["token"]
got = ok(call("get_report", tok))["report"]
assert "leak" not in json.dumps(got) and len(got["health"]["groups"]) == 2 and got["proof"]["same"] == 45, got["health"]
ok(call("share_report", pid, full, True))
got = call("get_report", tok)["report"]
assert "Bob" not in json.dumps(got) and "Orders" not in json.dumps(got) and got["health"]["groups"][1]["more"] == 1, "findings name parts of the workbook, so they go too"
ok(call("stop_report", pid))

# ---------------------------------------------------------------------------------- test workbooks for Excel
import io  # noqa: E402
import zipfile  # noqa: E402
qx = [e for e in call("get_projects")["examples"] if e["example"] == "quote"][0]["id"]
made = anvil.server.call("test_workbook", qx, None, [{"s": "Quote", "a": "B4", "v": 7.25}])
sheet = zipfile.ZipFile(io.BytesIO(made["file"].get_bytes())).read("xl/worksheets/sheet1.xml").decode()
assert made["ok"] and '<c r="B4"' in sheet and "<v>7.25</v>" in sheet and "(test)" in made["file"].name
back, _ = M["Projects"].read_file(made["file"].get_bytes(), "x.xlsm")
assert [s for s in back["sheets"] if s["name"] == "Quote"][0]["cells"]["B4"]["v"] == 7.25, "our own reader reads it back"
bad(anvil.server.call("test_workbook", qx, None, [{"s": "Nope", "a": "B4", "v": 1}]))
bad(anvil.server.call("test_workbook", None, None, []))
as_user(bob)
bad(anvil.server.call("test_workbook", pid, None, []), "somebody else's workbook is never handed out")
as_user(None)
bad(anvil.server.call("test_workbook", pid, None, []))
assert anvil.server.call("test_workbook", None, media("quote"), [])["ok"], "a try-out workbook works without an account"

# ---------------------------------------------------------------------------------- quotes
assert denied("ask_quote", pid, health) and denied("admin_quotes") and denied("project_quote", pid)
as_user(bob)
bad(call("ask_quote", pid, health)), bad(call("project_quote", pid)), bad(call("cancel_ask", pid))
for fn, args in [("admin_quotes", ()), ("admin_make_quote", (pid, health)), ("admin_save_quote", ("x", 0, {})), ("admin_delete_quote", ("x",))]:
    assert denied(fn, *args), fn
as_user(ana)
assert ok(call("project_quote", pid))["quote"] is None
bad(call("ask_quote", qx, health), "examples get no quotes")
assert ok(call("ask_quote", pid, health, "Please  keep the colours"))["quote"]["status"] == "asked"
ok(call("ask_quote", pid, health, "again"))
assert len(T.quotes.search()) == 1, "one open quote per project"
qt = T.quotes.search()[0]["token"]
bad(call("get_quote", qt), "a request isn't readable as a quote")
as_user(admin)
assert call("admin_overview")["quotes_new"] == 1
q = ok(call("get_quote", qt))["quote"]
assert q["lines"][0] == {"text": "We convert your workbook", "cents": 50000} and len(q["lines"]) == 3 and q["lines"][1]["cents"] is None and q["email"] == "ana@example.com" and "leak" not in json.dumps(q)
bad(call("admin_save_quote", qt, 0, {}, True), "a line without an amount isn't sent")
bad(call("answer_quote", qt, 0, True, "Admin"), "an admin can't accept for the client")
q = ok(call("admin_save_quote", qt, 0, {"lines": [{"text": "We convert your workbook", "cents": 50000}, {"text": "MailBob becomes a button", "cents": 12050}, {"text": "", "cents": None}, "x"], "until": "2999-01-01"}))["quote"]
assert q["status"] == "draft" and q["version"] == 1 and q["total"] == 62050 and len(q["lines"]) == 2
as_user(ana)
assert call("project_quote", pid)["quote"] == {"status": "asked", "token": None, "title": q["title"], "total": None, "currency": "USD", "expired": False, "updated": call("project_quote", pid)["quote"]["updated"]}, "a draft shows nothing"
bad(call("get_quote", qt)), bad(call("answer_quote", qt, 1, True, "Ana"))
as_user(admin)
bad(call("admin_save_quote", qt, 0, {}, True), "an old copy doesn't overwrite")
ok(call("admin_save_quote", qt, 1, {}, True))
as_user(ana)
assert call("get_projects")["quotes"][0]["total"] == 62050
q = ok(call("get_quote", qt))["quote"]
assert q["version"] == 2 and "email" not in q and "ask" not in q, "no admin fields for the client"
bad(call("cancel_ask", pid), "a quote that has arrived isn't taken back")
for who in (bob, None):
    as_user(who)
    bad(call("get_quote", qt)), bad(call("answer_quote", qt, 2, True, "Bob"))
as_user(admin)
ok(call("admin_save_quote", qt, 2, {"lines": [{"text": "We convert your workbook", "cents": 70000}], "anyone": True}, True))
as_user(ana)
assert bad(call("answer_quote", qt, 2, True, "Ana Lima"))["reload"], "only the version on the screen can be accepted"
bad(call("answer_quote", qt, 3, True, " "))
as_user(None)
assert ok(call("get_quote", qt))["quote"]["total"] == 70000, "the admin switched the link on"
as_user(ana)
q = ok(call("answer_quote", qt, 3, True, "Ana Lima", "Go"))["quote"]
assert q["status"] == "accepted" and q["answer"]["name"] == "Ana Lima" and q["answer"]["total"] == 70000 and q["answer"]["version"] == 3
bad(call("answer_quote", qt, 3, False, "Ana Lima"), "an answer is final")
as_user(admin)
bad(call("admin_save_quote", qt, 3, {"lines": []}), "an accepted quote is locked")
t2 = ok(call("admin_make_quote", pid, health))["token"]
assert t2 != qt and ok(call("admin_make_quote", pid, None))["token"] == t2
ok(call("admin_save_quote", t2, 0, {"lines": [{"text": "More", "cents": 0}], "until": "2999-01-01"}, True))
T.quotes.get(token=t2)["data"] = dict(T.quotes.get(token=t2)["data"], until="2020-01-01")
as_user(ana)
bad(call("answer_quote", t2, 1, True, "Ana"), "too late")
ok(call("answer_quote", t2, 1, False, "Ana"))
assert call("get_projects")["quotes"] == []
as_user(admin)
ok(call("admin_delete_quote", t2))
assert len(T.quotes.search()) == 1
gone = ok(call("copy_project", ex["id"]))["id"]
t3 = ok(call("admin_make_quote", gone, health))["token"]
ok(call("delete_project", gone))
assert T.quotes.get(token=t3) is None, "open quotes go with the project"

# ---------------------------------------------------------------------------------- one free workbook once payments are on
anvil.secrets.SECRETS["stripe_secret_key"] = "sk_test_123"
as_user(bob)
c1 = ok(call("copy_project", ex["id"]))
w1 = ok(call("upload_workbook", media("tools")))
for r in (call("upload_workbook", media("quote")), call("save_draft", media("quote"), {}), call("copy_project", w1["id"])):
    assert r["ok"] is False and r["locked"] is True, "the second own workbook is part of lifetime access"
ok(call("copy_project", ex["id"]))
assert call("replace_workbook", w1["id"], media("quote"))["locked"] is True, "a different workbook isn't a new version"
ok(call("replace_workbook", w1["id"], media("tools")))
ok(call("inspect_workbook", media("quote")))
t2 = ok(call("share_report", w1["id"], rep))["report"]["token"]
ok(call("delete_project", w1["id"]))
bad(call("get_report", t2), "the report goes with the project")
w2 = ok(call("upload_workbook", media("quote")))
ok(call("note_download", w2["id"]))
ok(call("delete_project", w2["id"]))
assert call("upload_workbook", media("quote"))["locked"] is True, "a downloaded app keeps counting"
as_user(admin)
ok(call("admin_lifetime_grant", "bob@example.com", "test"))
as_user(bob)
w3 = ok(call("upload_workbook", media("quote")))
anvil.secrets.SECRETS.pop("stripe_secret_key")
for r in list(T.projects.search(owner=bob)):
    r.delete()
as_user(admin)

# ---------------------------------------------------------------------------------- demo data
ok(call("demo_remove"))
assert M["DemoData"].state() == "removed" and len(T.projects.search()) == 1, "removing demo data keeps real projects"
assert not T.users.search(is_demo=True)
as_user(None)
assert call("get_projects")["examples"] == [] and M["DemoData"].state() == "removed", "removed demo data doesn't come back by itself"
as_user(admin)
ok(call("demo_load"))
ok(call("demo_load"))
assert len(call("get_projects")["examples"]) == 3, "reloading replaces the demo instead of doubling it"

# ---------------------------------------------------------------------------------- Privacy & Terms
if "legal_server" in M:
    as_user(ana)
    st = call("legal_state")
    assert st["signedIn"] and st["accepted_version"] is None
    ok(call("legal_accept", st["version"], "signup"))
    assert ana["legal_source"] == "signup" and call("legal_state")["accepted_version"] == st["version"]

# ---------------------------------------------------------------------------------- every callable is covered by a permission check
# A callable that changes data without require_user / a C.require_* check is a security hole. List the public ones here.
PUBLIC = {"log_client_error", "session_ping", "get_me", "submit_feedback", "get_projects", "inspect_workbook", "get_project", "note_download", "legal_state", "legal_accept", "lifetime_status", "lifetime_confirm", "get_report", "test_workbook", "get_quote", "answer_quote"}
for name, (f, need) in sorted(anvil.server.CALLABLES.items()):
    if name in PUBLIC:
        continue
    assert need, "%s is callable by anyone: add require_user=True (or list it in PUBLIC in test_server.py)" % name

print("ALL OK (%d server functions)" % len(anvil.server.CALLABLES))
