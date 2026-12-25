from anvil import *

from ._anvil_designer import OverviewTemplate
from ... import state, studio


class Overview(OverviewTemplate):
    """Studio -> Overview: will this workbook convert? The answer, the workbook folding into its app, what to check,
    the screens the app will have, and sharing the report as a link."""

    def __init__(self, **properties):
        super().__init__(**properties)
        st = studio.cur()
        self.data = st.view("verdict")
        self.view.load(self.data)
        self.screens_panel.items = st.view("overview")["screens"]
        self.share_button.visible = st.mode in ("own", "draft")
        self.dom_nodes["screens_link"].addEventListener("click", self._screens)

    def _screens(self, event):
        event.preventDefault()
        studio.cur().goto("screens")

    @handle("share_button", "click")
    def share_button_click(self, **event_args):
        st = studio.cur()
        if st.mode == "draft":
            state.toast("Save this project first (the button at the top), then share its report.")
            return
        from ...Dialogs.ShareReport import ShareReport
        alert(ShareReport(st.project["id"], self.data), buttons=[], role="app-dialog", dismissible=True)

    @handle("preview_button", "click")
    def preview_button_click(self, **event_args):
        studio.cur().goto("preview")

    @handle("get_button", "click")
    def get_button_click(self, **event_args):
        studio.cur().goto("get")
