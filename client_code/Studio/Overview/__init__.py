from anvil import *
import anvil.server

from ._anvil_designer import OverviewTemplate
from ... import router, state, studio


class Overview(OverviewTemplate):
    """Studio -> Overview: will this workbook convert? The answer, how its results compare with Excel's, the health
    check, the workbook folding into its app, the screens it will have, sharing the report, and asking for a quote."""

    def __init__(self, **properties):
        super().__init__(**properties)
        st = studio.cur()
        self.data = st.view("verdict")
        self.view.load(self.data)
        self.screens_panel.items = st.view("overview")["screens"]
        self.share_button.visible = st.mode in ("own", "draft")
        self.dom_nodes["screens_link"].addEventListener("click", self._screens)
        self.dom_nodes["proof_link"].addEventListener("click", self._proof)
        self.dom_nodes["proof_link"].hidden = not self.data["proof"]["total"]
        if self.data["proof"]["none"] == self.data["proof"]["total"]:
            self.dom_nodes["proof_link"].textContent = "Check the results against your own Excel"
        state.heading(self.ask_head, 2)
        self.quote = None
        self.admin_token = None
        self._ask()

    def _screens(self, event):
        event.preventDefault()
        studio.cur().goto("screens")

    def _proof(self, event):
        event.preventDefault()
        studio.cur().goto("proof")

    @handle("share_button", "click")
    def share_button_click(self, **event_args):
        st = studio.cur()
        if st.mode == "draft":
            state.toast("Save this project first (the button at the top), then share its report.")
            return
        from ...Dialogs.ShareReport import ShareReport
        alert(ShareReport(st.project["id"], self.data), buttons=[], role="app-dialog", dismissible=True)

    # ---- a quote: ask for one (own project), or write one (admins)
    def _ask(self):
        st = studio.cur()
        admin = st.mode in ("own", "view") and state.is_admin()
        self.ask_part.visible = st.mode in ("own", "draft") or admin
        if not self.ask_part.visible:
            return
        if st.mode == "own" or admin:
            r = anvil.server.call_s("project_quote", st.project["id"])
            self.quote, self.admin_token = r.get("quote"), r.get("token")
        self._draw_ask(admin)

    def _draw_ask(self, admin):
        q = self.quote or {}
        s = q.get("status")
        self.cancel_ask_button.visible = s == "asked"
        self.ask_button.visible = s != "asked"
        if admin:
            self.ask_head.text, self.ask_text.text = "Quote for this client", "Starts from the health check above. The client sees it when you send it."
            self.ask_button.text = "Open the quote" if self.admin_token else "Write a quote"
        elif s == "asked":
            self.ask_head.text, self.ask_text.text = "You asked for a quote", "It will show up here and on your projects page when it's ready. We don't send emails about it."
        elif s == "sent":
            self.ask_head.text = "Your quote is ready: %s" % state.money(q["total"], q["currency"])
            self.ask_text.text, self.ask_button.text = "Read it, then accept or decline.", "Open the quote"
        elif s == "accepted":
            self.ask_head.text = "You accepted a quote of %s" % state.money(q["total"], q["currency"])
            self.ask_text.text, self.ask_button.text = "Its page keeps what was agreed.", "Open the quote"
        elif s == "declined":
            self.ask_head.text, self.ask_text.text = "You declined our quote", "Changed your mind, or need something else? Tell us what, and we write a new one."
            self.ask_button.text = "Ask for a new quote"
        else:
            self.ask_head.text, self.ask_text.text = "Rather have it done for you?", "We convert the workbook, sort out what the health check found and hand you the finished app. That starts at $500. Ask, and you get a quote first; asking costs nothing."
            self.ask_button.text = "Ask us to do it"

    @handle("ask_button", "click")
    def ask_button_click(self, **event_args):
        st, q = studio.cur(), self.quote
        if st.mode != "draft" and state.is_admin():
            token = self.admin_token
            if not token:
                r = state.call("admin_make_quote", st.project["id"], self.data["health"])
                token = r["token"] if r else None
            if token:
                router.go("quote", token)
        elif q and q["token"] and q["status"] != "declined":
            router.go("quote", q["token"])
        elif st.mode == "draft":
            state.toast("Save this project first (the button at the top), then ask for a quote.")
        else:
            from ...Dialogs.AskQuote import AskQuote
            text = alert(AskQuote(), buttons=[], role="app-dialog", dismissible=True)
            if text is not None:
                r = state.call("ask_quote", st.project["id"], self.data["health"], text)
                if r:
                    self.quote = r["quote"]
                    self._draw_ask(False)
                    state.toast("Asked. The quote will show up here.", "ok")

    @handle("cancel_ask_button", "click")
    def cancel_ask_button_click(self, **event_args):
        if state.call("cancel_ask", studio.cur().project["id"]) is not None:
            state.toast("Taken back")
        self._ask()

    @handle("preview_button", "click")
    def preview_button_click(self, **event_args):
        studio.cur().goto("preview")

    @handle("get_button", "click")
    def get_button_click(self, **event_args):
        studio.cur().goto("get")
