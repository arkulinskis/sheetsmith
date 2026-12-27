from anvil import *

from ._anvil_designer import ReportViewTemplate
from ... import state


class ReportView(ReportViewTemplate):
    """"Will my workbook convert?": the answer, the counts, the folding workbook and what needs a look. Used by the
    studio's Overview (SS.verdictView of the open project) and by shared reports (the copy Reports.py keeps)."""

    def __init__(self, **properties):
        super().__init__(**properties)
        state.heading(self.answer, 2)

    def load(self, d):
        st = d["structure"]
        self.answer.text = d["answer"]
        screens = len([s for s in st["sheets"] if not s["hidden"]])
        self.line.text = "%s fold into an app with %s, holding %s of data." % (
            state.plural(len(st["sheets"]), "sheet"), state.plural(screens, "main screen"), state.plural(d["rows"], "row"))
        self.counts.items = [{"n": "%d of %d" % (c["n"], c["of"]) if c["n"] != c["of"] else str(c["n"]), "label": c["label"], "note": c["note"],
                              "kind": "warn" if c["n"] != c["of"] else ""} for c in d["counts"]]
        self.fold.load(st)
        self._health(d.get("health"))
        self._proof(d.get("proof"))
        self.notes_part.visible = not d.get("health")  # reports shared before the health check existed
        self.notes_panel.items = d["notes"]
        self.no_notes.visible = not d["notes"]

    def _health(self, h):
        self.health_part.visible = bool(h)
        if h:
            self.effort.text = h["effort"]["label"] + "."
            self.effort_why.text = h["effort"]["why"]
            self.groups_panel.items = [g for g in h["groups"] if g["n"]]

    def _proof(self, p):
        """How our results compare with the ones Excel stored in the file."""
        self.proof_part.visible = bool(p and p["total"] and p["none"] < p["total"])
        if self.proof_part.visible:
            n = p["total"]
            self.proof_lead.text = ("All %s give exactly what Excel stored." % state.plural(n, "formula")) if p["same"] == n else "%d of %s give exactly what Excel stored." % (p["same"], state.plural(n, "formula"))
            rest = (["%d the same to 15 digits" % p["digits"]] if p["digits"] else []) + (["%d without a stored result" % p["none"]] if p["none"] else []) + ["%d because: %s" % (c["n"], c["label"]) for c in p["causes"]]
            self.proof_text.text = ("The others: " + ", ".join(rest) + ".") if rest else ""
