from anvil import *

from ._anvil_designer import QuoteEditLineTemplate
from ... import state


class QuoteEditLine(QuoteEditLineTemplate):
    """Admin: one line of a quote, written straight into item["line"] ({text, cents})."""

    def __init__(self, **properties):
        super().__init__(**properties)
        x, n = self.item["line"], self.item["n"]
        self.text_box.text = x["text"]
        self.amount_box.text = "" if x["cents"] is None else ("%.2f" % (x["cents"] / 100)).replace(".00", "")
        state.set_control_attr(self.text_box, "aria-label", "Line %d" % n)
        state.set_control_attr(self.text_box, "maxlength", 300)
        state.set_control_attr(self.amount_box, "aria-label", "Amount of line %d" % n)
        state.set_control_attr(self.amount_box, "inputmode", "decimal")
        state.set_control_attr(self.remove_button, "aria-label", "Take line %d out" % n)

    @handle("text_box", "change")
    def text_box_change(self, **event_args):
        self.item["line"]["text"] = self.text_box.text or ""

    @handle("amount_box", "change")
    def amount_box_change(self, **event_args):
        raw = (self.amount_box.text or "").strip().replace(",", "").replace("$", "")
        try:
            cents = int(round(float(raw) * 100)) if raw else None
            good = cents is None or cents >= 0
        except (TypeError, ValueError):
            cents, good = None, False
        self.item["line"]["cents"] = cents if good else None  # no amount: the server doesn't send it
        state.set_control_attr(self.amount_box, "aria-invalid", None if good else "true")
        self.parent.raise_event("x-line")

    @handle("remove_button", "click")
    def remove_button_click(self, **event_args):
        self.parent.raise_event("x-remove", line=self.item["line"])
