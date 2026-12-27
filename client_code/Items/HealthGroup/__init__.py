from anvil import *

from ._anvil_designer import HealthGroupTemplate
from ... import state


class HealthGroup(HealthGroupTemplate):
    """Workbook health check: one group of findings (broken today, links, stays behind, risks)."""

    def __init__(self, **properties):
        super().__init__(**properties)
        g = self.item
        state.heading(self.title, 3)
        self.title.text = "%s (%d)" % (g["title"], g["n"])
        self.rows.items = g["items"]
        self.more.text = "%s. The details name parts of the workbook, so they were left out of this link." % state.plural(g["n"], "finding") if not g["items"] else "and %d more" % g["more"]
        self.more.visible = bool(g["more"])
