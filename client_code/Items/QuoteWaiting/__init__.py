from anvil import *

from ._anvil_designer import QuoteWaitingTemplate
from ... import router, state


class QuoteWaiting(QuoteWaitingTemplate):
    """Home: a quote that waits for this person's answer."""

    def __init__(self, **properties):
        super().__init__(**properties)
        q = self.item
        self.text.text = "Your quote for %s is ready: %s." % (q["title"], state.money(q["total"], q["currency"]))
        state.set_attr(self.link, "href", router.href("quote", q["token"]))
