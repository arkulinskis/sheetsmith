from anvil import *

from ._anvil_designer import ProofAskRowTemplate
from ... import state


class ProofAskRow(ProofAskRowTemplate):
    """Landing: one result of the example quote, from Excel and from Sheetsmith."""

    def __init__(self, **properties):
        super().__init__(**properties)
        state.set_attr(self.box, "title", self.item["f"])  # the formula itself, for the curious
        self.box.classes["off"] = self.item["how"] not in ("same", "digits")
