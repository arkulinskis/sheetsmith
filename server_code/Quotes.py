"""Quotes: Sheetsmith's owner (an admin) offers to convert a workbook for somebody, from its health check.

    asked    the project's owner pressed "Ask us to do it" (what they wrote, and the health check's findings)
    draft    an admin is writing the lines; only admins see it
    sent     the client may read and answer it
    accepted / declined   final: nobody can change it any more, an admin can only start a new one

Who may see a quote: admins; the client's account once it is sent; anyone with the link only if the admin switched that
on for this quote. Every callable checks that here, whatever the page shows. An answer counts for exactly the version
that was on the screen: when the quote changed meanwhile, it is refused and the new one is shown.
No money moves here and no email is sent.
"""
import datetime as dt
import secrets

import anvil.server
import anvil.tables as tables
from anvil.tables import app_tables

from . import common as C
from . import Reports

SERVICE = "We convert your workbook"
SERVICE_CENTS = 50000
CURRENCIES = ("USD", "CAD", "EUR")
OPEN = ("asked", "draft", "sent")
GONE = "This quote isn't here any more, or it isn't shared with this account."


def _lines(items):
    """[{text, cents or None}]: what an admin typed, cleaned."""
    out = []
    for x in items if isinstance(items, list) else []:
        if not isinstance(x, dict):
            continue
        text, cents = C.text(x.get("text"), 300), x.get("cents")
        if isinstance(cents, bool) or not isinstance(cents, (int, float)) or cents != cents or not 0 <= cents <= 10 ** 9:
            cents = None
        if text or cents is not None:
            out.append({"text": text, "cents": None if cents is None else int(round(cents))})
    return out[:30]


def _total(lines):
    return sum(x["cents"] or 0 for x in lines)


def _suggest(health):
    """The $500 service first, then what the health check found that needs a person. Those have no price yet: an admin
    decides, or takes the line out."""
    lines: list = [{"text": SERVICE, "cents": SERVICE_CENTS}]
    for g in (health or {}).get("groups") or []:
        if g["id"] in ("broken", "links", "behind"):
            lines += [{"text": C.text(i["lead"] or i["text"], 120) + (" (%s)" % i["where"] if i["where"] else ""), "cents": None} for i in g["items"][:8]]
    return lines[:20]


def _date(v):
    try:
        return dt.date.fromisoformat(str(v)[:10]).isoformat() if v else ""
    except ValueError:
        return ""


def _expired(data):
    return bool(data.get("until")) and C.now().date().isoformat() > data["until"]


def _dict(q, admin):
    d, p = q["data"] or {}, q["project"]
    out = {"token": q["token"], "status": q["status"], "version": int(q["version"] or 0), "title": d.get("title") or "Workbook", "file": d.get("file") or "", "intro": d.get("intro") or "",
           "lines": d.get("lines") or [], "total": _total(d.get("lines") or []), "currency": d.get("currency") or "USD", "until": d.get("until") or "", "expired": _expired(d),
           "health": d.get("health"), "answer": q["answer"], "updated": C.iso(q["updated"]), "created": C.iso(q["created"]), "admin": admin}
    if admin:
        client = q["client"]
        out.update(ask=d.get("ask") or "", anyone=bool(q["anyone"]), project=p.get_id() if p is not None else None,
                   client=(client["display_name"] or "") if client is not None else "", email=client["email"] if client is not None else "")
    return out


def _find(token):
    return app_tables.quotes.get(token=token) if isinstance(token, str) and 20 < len(token) < 60 else None


def _may(token):
    """(quote, admin?) for somebody who may see it, else (None, False)."""
    q, me = _find(token), C.me()
    if q is None:
        return None, False
    if C.is_admin(me):
        return q, True
    if q["status"] in ("sent", "accepted", "declined") and (q["anyone"] or (me is not None and q["client"] == me)):
        return q, False
    return None, False


def _add(project, status, health, ask=""):
    s, now = project["settings"] or {}, C.now()
    return app_tables.quotes.add_row(token=secrets.token_urlsafe(24), project=project, client=project["owner"], status=status, version=0, anyone=False, answer=None, created=now, updated=now,
                                     data={"title": C.text(s.get("title") or project["name"], 80), "file": project["file_name"], "intro": "", "ask": ask, "health": health,
                                           "lines": _suggest(health), "currency": "USD", "until": ""})


def _open_for(project):
    for q in app_tables.quotes.search(tables.order_by("updated", ascending=False), project=project):
        if q["status"] in OPEN:
            return q
    return None


# --------------------------------------------------------------------------------------------- the client
@anvil.server.callable(require_user=True)
def ask_quote(project_id, health, message=""):
    """The project's owner asks for a quote. One open one per project."""
    me, p = C.require_user(), C.row_by_id(app_tables.projects, project_id)
    if p is None or p["is_demo"] or p["owner"] != me:
        return C.fail("Only the owner can ask for a quote for this project.")
    if C.rate_limited("quote", 10, 3600):
        return C.fail("That's a lot of requests in one hour. Please try again later.")
    return _ask(p.get_id(), Reports.clean_health(health, False), C.text(message, 2000, multiline=True))


@tables.in_transaction
def _ask(project_id, health, message):
    p = app_tables.projects.get_by_id(project_id)
    if p is None:
        return C.fail("That project doesn't exist any more.")
    q = _open_for(p)
    if q is None:
        q = _add(p, "asked", health, message)
    elif (q["data"] or {}).get("ask") is None and q["status"] == "draft":  # an admin had started one already
        q["data"] = dict(q["data"], ask=message)
    return C.ok(quote=_mine(q))


@anvil.server.callable(require_user=True)
def cancel_ask(project_id):
    """Take a request back that nobody has answered yet."""
    me, p = C.require_user(), C.row_by_id(app_tables.projects, project_id)
    if p is None or p["owner"] != me:
        return C.fail("Only the owner can do that.")
    return _cancel(p.get_id())


@tables.in_transaction
def _cancel(project_id):
    p = app_tables.projects.get_by_id(project_id)
    q = _open_for(p) if p is not None else None
    if q is not None and q["status"] == "sent":
        return C.fail("Your quote has arrived meanwhile. Open it to accept or decline it.")
    if q is not None and (q["data"] or {}).get("ask") is not None:
        q.delete()
    return C.ok()


def _mine(q):
    """What the project's owner sees about it before opening it: a draft looks like a request that is being worked on."""
    d = q["data"] or {}
    s = "asked" if q["status"] == "draft" else q["status"]
    seen = s != "asked"
    return {"status": s, "token": q["token"] if seen else None, "title": d.get("title") or "Workbook", "total": _total(d.get("lines") or []) if seen else None,
            "currency": d.get("currency") or "USD", "expired": _expired(d), "updated": C.iso(q["updated"])}


@anvil.server.callable(require_user=True)
def project_quote(project_id):
    """The newest quote of my own project, for the studio's Overview."""
    me, p = C.require_user(), C.row_by_id(app_tables.projects, project_id)
    if p is None or (p["owner"] != me and not C.is_admin(me)):
        return C.fail("Only the owner can see this project's quote.")
    rows = list(app_tables.quotes.search(tables.order_by("updated", ascending=False), project=p))
    if C.is_admin(me):
        return C.ok(quote=None, token=rows[0]["token"] if rows and rows[0]["status"] in OPEN else None)
    rows = [q for q in rows if q["status"] != "draft" or (q["data"] or {}).get("ask") is not None]
    return C.ok(quote=_mine(rows[0]) if rows else None)


def waiting_for(user):
    """Quotes this person can answer now (Home shows them)."""
    return [_mine(q) for q in app_tables.quotes.search(client=user, status="sent") if not _expired(q["data"] or {})]


@anvil.server.callable
def get_quote(token):
    q, admin = _may(token)
    if q is None:
        return C.fail(GONE)
    return C.ok(quote=_dict(q, admin))


@anvil.server.callable
def answer_quote(token, version, yes, name, note=""):
    """Accept or decline exactly the version that was on the screen, with a typed name. The server writes the time."""
    if C.rate_limited("answer", 20, 3600):
        return C.fail("That's a lot of tries in one hour. Please wait a little.")
    q, admin = _may(token)
    if q is None:
        return C.fail(GONE)
    if admin and q["client"] != C.me():
        return C.fail("Only the client can answer this quote.")
    name = C.text(name, 80)
    if len(name) < 2:
        return C.fail("Type your name first.")
    return _answer(token, version, bool(yes), name, C.text(note, 1000, multiline=True))


@tables.in_transaction
def _answer(token, version, yes, name, note):
    q = _find(token)
    if q is None:
        return C.fail(GONE)
    d = q["data"] or {}
    if q["status"] != "sent":
        return dict(C.fail("This quote has been answered already." if q["status"] in ("accepted", "declined") else "This quote was taken back to be changed. Please look again later."), reload=True)
    if version != int(q["version"] or 0):
        return dict(C.fail("This quote was changed while you were reading. Please read the new one first."), reload=True)
    if yes and _expired(d):
        return dict(C.fail("This quote was valid until %s. Ask for a new one." % d["until"]), reload=True)
    now = C.now()
    q.update(status="accepted" if yes else "declined", updated=now, answer={"yes": yes, "name": name, "note": note, "at": C.iso(now), "version": version, "total": _total(d.get("lines") or [])})
    return C.ok(quote=_dict(q, C.is_admin(C.me())))


# --------------------------------------------------------------------------------------------- admins
@anvil.server.callable(require_user=True)
def admin_quotes():
    C.require_admin()
    order = {"asked": 0, "draft": 1, "sent": 2, "accepted": 3, "declined": 4}
    rows = [_dict(q, True) for q in app_tables.quotes.search(tables.order_by("updated", ascending=False))]
    for r in rows:
        r.pop("health")
    return {"quotes": sorted(rows, key=lambda r: order.get(r["status"], 9))[:300]}


@anvil.server.callable(require_user=True)
def admin_make_quote(project_id, health):
    """A new draft for any project (or the open one, if there is one)."""
    C.require_admin()
    p = C.row_by_id(app_tables.projects, project_id)
    if p is None or p["is_demo"]:
        return C.fail("Quotes are for real projects, not for examples.")
    return _make(project_id, Reports.clean_health(health, False))


@tables.in_transaction
def _make(project_id, health):
    p = app_tables.projects.get_by_id(project_id)
    if p is None:
        return C.fail("That project doesn't exist any more.")
    q = _open_for(p)
    if q is None:
        q = _add(p, "draft", health, None)
    return C.ok(token=q["token"])


@anvil.server.callable(require_user=True)
def admin_save_quote(token, version, changes, send=False):
    """Write the lines; send=True lets the client see it. A sent quote goes back to draft while it is being changed."""
    C.require_admin()
    return _save(token, version, changes if isinstance(changes, dict) else {}, bool(send))


@tables.in_transaction
def _save(token, version, changes, send):
    q = _find(token)
    if q is None:
        return C.fail("This quote doesn't exist any more.")
    if q["status"] not in OPEN:
        return dict(C.fail("The client has answered, so this quote can't change any more. Make a new one."), reload=True)
    if version != int(q["version"] or 0):
        return dict(C.fail("Another admin changed this quote. Here is the newest version."), reload=True)
    d = dict(q["data"] or {})
    if "lines" in changes:
        d["lines"] = _lines(changes["lines"])
    if "intro" in changes:
        d["intro"] = C.text(changes["intro"], 3000, multiline=True)
    if "until" in changes:
        d["until"] = _date(changes["until"])
    if changes.get("currency") in CURRENCIES:
        d["currency"] = changes["currency"]
    if send:
        if not d.get("lines"):
            return C.fail("A quote needs at least one line.")
        if any(not x["text"] or x["cents"] is None for x in d["lines"]):
            return C.fail("Give every line a text and an amount, or take it out. 0 is fine.")
        if _expired(d):
            return C.fail("The date it is valid until has passed.")
        if q["client"] is None and not (changes.get("anyone") if "anyone" in changes else q["anyone"]):
            return C.fail("This project has no account that could open the quote. Switch on the link for anyone who has it.")
    q.update(data=d, status="sent" if send else "draft", version=int(q["version"] or 0) + 1, anyone=bool(changes["anyone"]) if "anyone" in changes else bool(q["anyone"]), updated=C.now())
    return C.ok(quote=_dict(q, True))


@anvil.server.callable(require_user=True)
def admin_delete_quote(token):
    C.require_admin()
    q = _find(token)
    if q is not None:
        q.delete()
    return C.ok()


def new_count():
    return len(app_tables.quotes.search(status="asked"))


def remove_for(project):
    """The project goes: so do its open quotes. An answered one stays as the record of what was agreed, without the link."""
    for q in app_tables.quotes.search(project=project):
        if q["status"] in ("accepted", "declined"):
            q["project"] = None
        else:
            q.delete()
