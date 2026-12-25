from anvil import *
import anvil.server
from anvil.js import window

from ._anvil_designer import ShareReportTemplate
from ... import state


class ShareReport(ShareReportTemplate):
    """Share "Will my workbook convert?" as a link anyone can open. Says exactly what the link shows; can be stopped."""

    def __init__(self, project_id, data, **properties):
        super().__init__(**properties)
        self.pid, self.data = project_id, data
        self.url = ""
        state.live(self.status)
        state.set_control_attr(self.link_box, "readonly", "readonly")
        state.set_control_attr(self.link_box, "aria-label", "The report's link")
        r = anvil.server.call("report_state", project_id)
        self._draw(r.get("report"))
        if not r.get("ok"):
            self.status.text = r.get("error") or ""
            self.make_button.enabled = False

    def _draw(self, rep):
        self.link_part.visible = self.stop_button.visible = bool(rep)
        self.make_button.text = "Update the report" if rep else "Make a link"
        if rep:
            self.url = str(window.location.origin) + str(window.location.pathname) + "#report/" + rep["token"]
            self.link_box.text = self.url
            self.hide_box.checked = rep["names_hidden"]
            self.status.text = "Shared as it was %s. Opened %s by others." % (state.ago(rep["updated"]), state.plural(rep["views"], "time"))
        else:
            self.status.text = "Not shared yet."

    @handle("make_button", "click")
    def make_button_click(self, **event_args):
        r = state.call("share_report", self.pid, self.data, self.hide_box.checked)
        if r:
            self._draw(r["report"])
            state.toast("The link is ready", "ok")

    @handle("copy_button", "click")
    def copy_button_click(self, **event_args):
        try:
            window.navigator.clipboard.writeText(self.url)
            state.toast("Link copied", "ok")
        except Exception:
            state.control(self.link_box).select()
            state.toast("Your browser didn't allow copying. The link is selected: press Ctrl+C.", "error")

    @handle("stop_button", "click")
    def stop_button_click(self, **event_args):
        if state.call("stop_report", self.pid) is not None:
            self._draw(None)
            state.toast("The link doesn't work any more")

    @handle("close_button", "click")
    def close_button_click(self, **event_args):
        self.raise_event("x-close-alert", value=None)
