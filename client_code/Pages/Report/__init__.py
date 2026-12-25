from anvil import *
import anvil.server

from ._anvil_designer import ReportTemplate
from ... import router, ss, state


class Report(ReportTemplate):
    """#report/<token>: a shared "Will my workbook convert?" report, open to anyone with the link, and a place to try
    their own workbook."""

    def __init__(self, args=(), **properties):
        super().__init__(**properties)
        state.heading(self.title, 1)
        r = anvil.server.call("get_report", args[0] if args else "")
        ok = bool(r.get("ok"))
        self.view.visible = self.own_part.visible = ok
        self.gone_part.visible = not ok
        if not ok:
            self.title.text = "This report can't be opened"
            self.gone_text.text = r.get("error") or "The link may be incomplete."
            return
        d = r["report"]
        self.title.text = "Will %s convert?" % (d["structure"]["title"] if not d["names_hidden"] else "this workbook")
        self.about.text = "%sChecked %s by Sheetsmith, which turns Excel workbooks into web apps. This page holds counts%s, no cell values." % (
            d["structure"]["file"] + ". " if d["structure"]["file"] else "", state.ago(r["updated"]), "" if d["names_hidden"] else " and names")
        self.view.load(d)
        self.drop.add_event_handler("file_chosen", self._file)

    def _file(self, file, **event_args):
        r = ss.read_workbook(file, keep=False)
        if r:
            ss.set_draft({"bp": ss.blueprint(r["blueprint"]), "file": file, "settings": {}})
            router.go("project", "draft")
