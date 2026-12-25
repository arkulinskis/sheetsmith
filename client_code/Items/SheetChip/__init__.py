from anvil import *
import anvil.js

from ._anvil_designer import SheetChipTemplate
from ... import state


class SheetChip(SheetChipTemplate):
    """SheetFold: one sheet to pick. item = {name, on}."""

    def __init__(self, **properties):
        super().__init__(**properties)
        anvil.js.get_dom_node(self.chip).textContent = self.item["name"]
        self.chip.classes["on"] = self.item["on"]
        state.set_attr(self.chip, "aria-pressed", "true" if self.item["on"] else "false")
        state.set_attr(self.chip, "data-key", "sheet-" + self.item["name"])

    def chip_click(self, event):
        self.parent.raise_event("x-pick", name=self.item["name"])
