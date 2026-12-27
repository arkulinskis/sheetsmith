from anvil import *

from ._anvil_designer import ProofChangeTemplate


class ProofChange(ProofChangeTemplate):
    """Studio -> Proof: a result that moves with the test values, before and after."""

    def __init__(self, **properties):
        super().__init__(**properties)
        self.name.text = self.item["label"] or self.item["place"]
        self.place.visible = bool(self.item["label"])
