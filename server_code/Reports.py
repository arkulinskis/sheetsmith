"""Shareable "Will my workbook convert?" reports: one private link per project, readable by anyone who has it.

A report holds counts and (if the owner wants) the names of sheets, columns, macros and functions. Never a cell value,
never the file, never who made it. The owner can stop sharing at any time; deleting the project deletes its report.
"""
import secrets

import anvil.server
from anvil.tables import app_tables

from . import common as C

LEVELS = ("yes", "mostly", "partly")
KINDS = ("table", "form", "grid")


def _n(v):
    return max(0, min(10 ** 7, int(v))) if isinstance(v, (int, float)) and not isinstance(v, bool) and v == v and abs(v) < 1e12 else 0


def _list(v, limit):
    return v[:limit] if isinstance(v, list) else []


def clean(d, hide):
    """Only the fields a report has, with their sizes capped. hide: sheets, columns, macros and functions lose their names."""
    if not isinstance(d, dict) or d.get("level") not in LEVELS or not isinstance(d.get("structure"), dict):
        return None
    st, names, sheets = d["structure"], {}, []
    for i, s in enumerate(x for x in _list(st.get("sheets"), 40) if isinstance(x, dict)):
        name = "Sheet %d" % (i + 1) if hide else C.text(s.get("name"), 60)
        names[str(s.get("name"))] = name
        cols = [C.text(c, 60) for c in _list(s.get("cols"), 12)]
        sheets.append({"name": name, "screen": name if hide else C.text(s.get("screen"), 60), "more": _n(s.get("more")), "kind": s.get("kind") if s.get("kind") in KINDS else "grid",
                       "kindLabel": C.text(s.get("kindLabel"), 30), "hidden": bool(s.get("hidden")), "cols": ["Column %d" % (k + 1) for k in range(len(cols))] if hide else cols,
                       "ncols": _n(s.get("ncols")), "rows": _n(s.get("rows")), "formulas": _n(s.get("formulas")), "rules": _n(s.get("rules")),
                       "buttons": ["Macro %d" % (k + 1) for k in range(len(_list(s.get("buttons"), 6)))] if hide else [C.text(b, 60) for b in _list(s.get("buttons"), 6)]})
    if not sheets:
        return None
    links = [{"from": names[str(k.get("from"))], "to": names[str(k.get("to"))], "n": _n(k.get("n"))} for k in _list(st.get("links"), 60)
             if isinstance(k, dict) and str(k.get("from")) in names and str(k.get("to")) in names]
    notes = [{"lead": C.text(n.get("lead"), 80), "text": " " + C.text(n.get("text"), 400), "kind": "warn" if n.get("kind") == "warn" else "info"} for n in _list(d.get("notes"), 20) if isinstance(n, dict)]
    if hide and notes:
        notes = [{"lead": "", "text": "%d thing%s to check. The details name parts of the workbook, so they were left out of this link." % (len(notes), "" if len(notes) == 1 else "s"), "kind": "warn"}]
    color = str(st.get("color") or "")
    return {"level": d["level"], "answer": C.text(d.get("answer"), 80), "rows": _n(d.get("rows")), "notes": notes, "names_hidden": bool(hide), "health": clean_health(d.get("health"), hide), "proof": _proof(d.get("proof")),
            "counts": [{"n": _n(c.get("n")), "of": _n(c.get("of")), "label": C.text(c.get("label"), 30), "note": C.text(c.get("note"), 60)} for c in _list(d.get("counts"), 6) if isinstance(c, dict)],
            "structure": {"title": "A workbook" if hide else C.text(st.get("title"), 80), "file": "" if hide else C.text(st.get("file"), 160),
                          "color": color if len(color) == 7 and color[0] == "#" and all(c in "0123456789abcdefABCDEF" for c in color[1:]) else "#1D7A4F", "sheets": sheets, "links": links}}


def clean_health(h, hide):
    """The health check: groups of findings and how much work it is. hide: only how many there are."""
    if not isinstance(h, dict):
        return None
    e = h.get("effort") if isinstance(h.get("effort"), dict) else {}
    groups = []
    for g in _list(h.get("groups"), 6):
        if not isinstance(g, dict) or g.get("id") not in ("broken", "links", "behind", "risks"):
            continue
        items = [{"lead": C.text(i.get("lead"), 160), "text": C.text(i.get("text"), 500), "where": C.text(i.get("where"), 300), "fix": C.text(i.get("fix"), 300)}
                 for i in _list(g.get("items"), 25) if isinstance(i, dict)]
        groups.append({"id": g["id"], "title": C.text(g.get("title"), 60), "n": _n(g.get("n")), "more": _n(g.get("n")) if hide else _n(g.get("more")), "items": [] if hide else items})
    return {"effort": {"size": e.get("size") if e.get("size") in ("small", "medium", "large") else "medium", "label": C.text(e.get("label"), 40), "why": C.text(e.get("why"), 400)}, "groups": groups}


def _proof(p):
    if not isinstance(p, dict):
        return None
    return dict({k: _n(p.get(k)) for k in ("total", "same", "digits", "diff", "none")}, by=C.text(p.get("by"), 60),
                causes=[{"label": C.text(c.get("label"), 80), "n": _n(c.get("n"))} for c in _list(p.get("causes"), 16) if isinstance(c, dict)])


def _mine(project_id):
    me, r = C.require_user(), C.row_by_id(app_tables.projects, project_id)
    if r is None or r["is_demo"] or r["owner"] != me:
        return None
    return r


def _state(row):
    return {"token": row["token"], "views": row["views"] or 0, "updated": C.iso(row["updated"]), "names_hidden": bool((row["data"] or {}).get("names_hidden"))} if row is not None else None


@anvil.server.callable(require_user=True)
def report_state(project_id):
    p = _mine(project_id)
    if p is None:
        return C.fail("Only the owner can share this project's report.")
    return C.ok(report=_state(app_tables.reports.get(project=p)))


@anvil.server.callable(require_user=True)
def share_report(project_id, data, hide_names=False):
    """Make the link, or refresh what it shows (the address stays the same)."""
    p = _mine(project_id)
    if p is None:
        return C.fail("Only the owner can share this project's report.")
    if C.rate_limited("report", 40, 3600):
        return C.fail("That's a lot of reports in one hour. Please try again later.")
    d = clean(data, bool(hide_names))
    if d is None:
        return C.fail("That report couldn't be read. Reload the page and try again.")
    row, now = app_tables.reports.get(project=p), C.now()
    if row is None:
        row = app_tables.reports.add_row(token=secrets.token_urlsafe(18), project=p, data=d, created=now, updated=now, views=0)
    else:
        row.update(data=d, updated=now)
    return C.ok(report=_state(row))


@anvil.server.callable(require_user=True)
def stop_report(project_id):
    p = _mine(project_id)
    if p is None:
        return C.fail("Only the owner can do that.")
    remove_for(p)
    return C.ok()


def remove_for(project):
    for r in app_tables.reports.search(project=project):
        r.delete()


@anvil.server.callable
def get_report(token):
    row = app_tables.reports.get(token=token) if isinstance(token, str) and 10 < len(token) < 60 else None
    if row is None:
        return C.fail("This report isn't shared any more. Ask the person who sent it for a new link.")
    if row["project"] is None or row["project"]["owner"] != C.me():
        if not C.rate_limited("view_" + token[:8], 1, 3600):
            row["views"] = (row["views"] or 0) + 1
    return C.ok(report=row["data"], updated=C.iso(row["updated"]))
