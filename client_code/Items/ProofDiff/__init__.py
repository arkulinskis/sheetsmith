from anvil import *

from ._anvil_designer import ProofDiffTemplate


class ProofDiff(ProofDiffTemplate):
    """Studio -> Proof: one formula where our result isn't what Excel stored."""

    def __init__(self, **properties):
        super().__init__(**properties)
        f = self.item.get("f") or ""
        self.formula.text = ("=" + f) if f else ""
        self.formula.visible = bool(f)
