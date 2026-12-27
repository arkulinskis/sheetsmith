from anvil import *

from ._anvil_designer import HealthRowTemplate


class HealthRow(HealthRowTemplate):
    """Workbook health check: one finding, where it is, and what to do."""

    def __init__(self, **properties):
        super().__init__(**properties)
        for name in ("lead", "where", "fix"):
            getattr(self, name).visible = bool(self.item[name])
