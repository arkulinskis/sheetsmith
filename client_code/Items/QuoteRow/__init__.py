from anvil import *

from ._anvil_designer import QuoteRowTemplate
from ... import router, state

WORDS = {"asked": ("Asked", "badge-warn"), "draft": ("Draft", ""), "sent": ("Sent", ""), "accepted": ("Accepted", "badge-good"), "declined": ("Declined", "badge-bad")}


class QuoteRow(QuoteRowTemplate):
    """Admin -> Quotes: one quote; its name opens it."""

    def __init__(self, **properties):
        super().__init__(**properties)
        q = self.item
        state.set_attr(self.link, "href", router.href("quote", q["token"]))
        word, colour = WORDS[q["status"]]
        self.status.text, self.status.role = word, ["badge"] + ([colour] if colour else [])
        self.amount.text = state.money(q["total"], q["currency"])
        self.changed.text = state.ago(q["updated"])
