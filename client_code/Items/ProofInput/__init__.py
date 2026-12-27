from anvil import *

from ._anvil_designer import ProofInputTemplate
from ... import state


class ProofInput(ProofInputTemplate):
    """Studio -> Proof: a cell to put a test value in. Writes into item["row"] and tells the page (x-changed, x-remove)."""

    def __init__(self, **properties):
        super().__init__(**properties)
        it = self.item
        self.place_drop.items = it["options"]
        self.place_drop.selected_value = it["row"]["place"]
        self.value_box.text = it["row"]["text"]
        self.value_box.placeholder = "now " + it["now"] if it["now"] else "empty now"
        self.remove_button.visible = not it["first"]
        state.set_control_attr(self.place_drop, "aria-label", "Cell")
        state.set_control_attr(self.value_box, "aria-label", "Test value")
        state.set_control_attr(self.remove_button, "aria-label", "Remove this cell")

    @handle("place_drop", "change")
    def place_drop_change(self, **event_args):
        self.item["row"].update(place=self.place_drop.selected_value, text="")
        self.value_box.text = ""
        self.value_box.placeholder = "a new value"
        self.parent.raise_event("x-changed")

    @handle("value_box", "change")
    def value_box_change(self, **event_args):
        self.item["row"]["text"] = self.value_box.text or ""
        self.parent.raise_event("x-changed")

    @handle("remove_button", "click")
    def remove_button_click(self, **event_args):
        self.parent.raise_event("x-remove", row=self.item["row"])
