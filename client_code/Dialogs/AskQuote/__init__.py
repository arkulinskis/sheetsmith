from anvil import *

from ._anvil_designer import AskQuoteTemplate
from ... import state


class AskQuote(AskQuoteTemplate):
    """Ask Sheetsmith to do the conversion. Closes with what the person wrote ("" is fine), or None."""

    def __init__(self, **properties):
        super().__init__(**properties)
        state.set_control_attr(self.text_box, "maxlength", 2000)

    @handle("ask_button", "click")
    def ask_button_click(self, **event_args):
        self.raise_event("x-close-alert", value=(self.text_box.text or "").strip())

    @handle("cancel_button", "click")
    def cancel_button_click(self, **event_args):
        self.raise_event("x-close-alert", value=None)
