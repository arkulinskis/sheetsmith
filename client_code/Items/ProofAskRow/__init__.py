from anvil import *

from ._anvil_designer import ProofAskRowTemplate


class ProofAskRow(ProofAskRowTemplate):
    """Landing: one result of the example quote, from Excel and from Sheetsmith."""

    def __init__(self, **properties):
        super().__init__(**properties)
        self.box.classes["off"] = self.item["how"] != "same"
