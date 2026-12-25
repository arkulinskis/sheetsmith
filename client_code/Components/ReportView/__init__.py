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
        self.notes_panel.items = d["notes"]
        self.no_notes.visible = not d["notes"]
