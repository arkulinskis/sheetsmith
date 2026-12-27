import datetime

import anvil.server
from anvil import *
from anvil.js import window

from ._anvil_designer import QuoteTemplate
from ... import router, state

STATUS = {"asked": "Asked for, not answered yet", "draft": "Draft, only admins see it", "sent": "Waiting for an answer"}


class Quote(QuoteTemplate):
    """#quote/<token>: a quote to convert a workbook. The client reads it, accepts or declines it with a typed name, and
    can print it. Admins write it here: lines, words, date, who may open it. Quotes.py decides who sees what."""

    def __init__(self, args=(), **properties):
        super().__init__(**properties)
        self.token = args[0] if args else ""
        state.heading(self.title, 1)
        state.live(self.saved_line)
        state.set_control_attr(self.link_box, "readonly", "readonly")
        state.set_control_attr(self.link_box, "aria-label", "The quote's address")
        state.set_control_attr(self.name_box, "maxlength", 80)
        state.set_control_attr(self.name_box, "autocomplete", "name")
        self.currency_drop.items = ["USD", "CAD", "EUR"]
        self.edit_panel.add_event_handler("x-line", self._line_changed)
        self.edit_panel.add_event_handler("x-remove", self._line_removed)
        self._load()

    def _load(self):
        r = anvil.server.call("get_quote", self.token)
        ok = bool(r.get("ok"))
        self.gone_part.visible, self.main_part.visible = not ok, ok
        self.signin_link.visible = not ok and not state.me()
        if ok:
            self._draw(r["quote"])
        else:
            self.title.text = "This quote can't be opened"
            self.gone_text.text = r["error"]

    def _draw(self, q):
        self.q = q
        s, admin = q["status"], q["admin"]
        self.title.text = "Quote: %s as an app" % q["title"]
        bits = [q["file"], "written " + state.date_words(q["updated"]) if s == "sent" else ""]
        self.about.text = " · ".join(b for b in bits if b)
        editing = admin and s in STATUS
        self.edit_part.visible, self.paper_part.visible = editing, not editing or s == "sent"
        # ---- the paper
        self.intro.text, self.intro.visible = q["intro"], bool(q["intro"])
        self.lines_panel.items = [{"text": x["text"], "amount": state.money(x["cents"], q["currency"])} for x in q["lines"]]
        self.total.text = state.money(q["total"], q["currency"])
        self.until.text = "This quote ended on %s." % state.date_words(q["until"] + "T12:00:00") if q["expired"] else "Valid until %s." % state.date_words(q["until"] + "T12:00:00") if q["until"] else ""
        self.until.visible = bool(q["until"]) and s == "sent"
        h = q.get("health")
        groups = [g for g in (h or {}).get("groups", []) if g["n"]]
        self.health_part.visible = bool(groups) and not editing
        self.groups_panel.items = groups
        a = q["answer"]
        self.answer_part.visible = s == "sent" and not admin
        self.name_box.text = self.name_box.text or (state.me() or {}).get("name") or ""
        self.accept_button.visible = not q["expired"]
        self.accept_button.text = "Accept for %s" % self.total.text
        self.done_part.visible = bool(a)
        if a:
            self.done_part.classes["no"] = not a["yes"]
            self.done_head.text = "%s by %s" % ("Accepted" if a["yes"] else "Declined", a["name"])
            self.done_line.text = "%s, for %s." % (state.date_words(a["at"]), state.money(a["total"], q["currency"]))
            self.done_note.text, self.done_note.visible = a["note"], bool(a["note"])
        if editing:
            self._draw_edit()

    # ---- the client
    def _answer(self, yes):
        r = anvil.server.call("answer_quote", self.token, self.q["version"], yes, self.name_box.text, self.note_box.text)
        if r.get("ok"):
            self._draw(r["quote"])
            state.toast("Accepted. We'll be in touch." if yes else "Declined. Thank you for telling us.", "ok")
            return
        state.toast(r["error"], "error")
        if r.get("reload"):
            self._load()

    @handle("accept_button", "click")
    def accept_button_click(self, **event_args):
        if len((self.name_box.text or "").strip()) < 2:
            state.toast("Type your name first.", "error")
            self.name_box.focus()
            return
        self._answer(True)

    @handle("decline_button", "click")
    def decline_button_click(self, **event_args):
        if len((self.name_box.text or "").strip()) < 2:
            state.toast("Type your name first.", "error")
            self.name_box.focus()
            return
        if confirm("The quote closes. You can ask for a new one any time.", title="Decline this quote?", buttons=[("Cancel", False), ("Decline", True)], role="app-dialog"):
            self._answer(False)

    @handle("print_button", "click")
    def print_button_click(self, **event_args):
        window.print()

    # ---- the admin
    def _draw_edit(self):
        q = self.q
        self.edit_status.text = STATUS[q["status"]]
        who = " · ".join(b for b in (q["client"], q["email"]) if b)
        self.client_line.text = "For %s" % who if who else "This project has no account"
        self.ask_line.text, self.ask_line.visible = "They wrote: " + q["ask"], bool(q["ask"])
        state.set_attr(self.project_link, "href", router.href("project", q["project"]) if q["project"] else "#admin/quotes")
        self.lines = [dict(x) for x in q["lines"]] or [{"text": "", "cents": None}]
        self._draw_lines()
        self.intro_box.text = q["intro"]
        self.until_pick.date = datetime.date(*[int(n) for n in q["until"].split("-")]) if q["until"] else None
        self.currency_drop.selected_value = q["currency"]
        self.anyone_box.checked = q["anyone"]
        self.link_box.text = str(window.location.origin) + str(window.location.pathname) + router.href("quote", self.token)
        self.link_part.visible = q["status"] == "sent"
        self.send_button.text = "Send the new version" if q["status"] == "sent" else "Send"
        self.save_button.text = "Take back to draft" if q["status"] == "sent" else "Save the draft"
        self.saved_line.text = ""

    def _draw_lines(self):
        self.edit_panel.items = [{"line": x, "n": i + 1} for i, x in enumerate(self.lines)]
        self._sum()

    def _sum(self):
        self.edit_total.text = "Total " + state.money(sum(x["cents"] or 0 for x in self.lines), self.currency_drop.selected_value or self.q["currency"])

    def _line_changed(self, **event_args):
        self._sum()

    def _line_removed(self, line, **event_args):
        self.lines = [x for x in self.lines if x is not line]
        self._draw_lines()

    @handle("currency_drop", "change")
    def currency_drop_change(self, **event_args):
        self._sum()

    @handle("line_button", "click")
    def line_button_click(self, **event_args):
        self.lines.append({"text": "", "cents": None})
        self._draw_lines()

    def _save(self, send):
        until = self.until_pick.date
        r = anvil.server.call("admin_save_quote", self.token, self.q["version"], {
            "lines": self.lines, "intro": self.intro_box.text, "until": until.isoformat() if until else "",
            "currency": self.currency_drop.selected_value, "anyone": self.anyone_box.checked}, send)
        if r.get("ok"):
            self._draw(r["quote"])
            self.saved_line.text = "Sent. The client sees it on their projects page; no email goes out, so send them the link yourself." if send else "Saved as a draft. The client doesn't see it."
            return
        state.toast(r["error"], "error")
        if r.get("reload"):
            self._load()

    @handle("send_button", "click")
    def send_button_click(self, **event_args):
        self._save(True)

    @handle("save_button", "click")
    def save_button_click(self, **event_args):
        self._save(False)

    @handle("copy_button", "click")
    def copy_button_click(self, **event_args):
        try:
            window.navigator.clipboard.writeText(self.link_box.text)
            state.toast("Link copied", "ok")
        except Exception:
            state.control(self.link_box).select()
            state.toast("Your browser didn't allow copying. The link is selected: press Ctrl+C.", "error")

    @handle("delete_button", "click")
    def delete_button_click(self, **event_args):
        if confirm("The quote and its link are gone for the client too.", title="Delete this quote?", buttons=[("Cancel", False), ("Delete", True)], role="app-dialog"):
            if state.call("admin_delete_quote", self.token) is not None:
                router.go("admin", "quotes")
