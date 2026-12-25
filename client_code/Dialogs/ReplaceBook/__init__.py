from anvil import *

from ._anvil_designer import ReplaceBookTemplate


class ReplaceBook(ReplaceBookTemplate):
    """Choose a newer version of a project's workbook. Closes with the browser File, or None; Pages/Project sends it."""

    def __init__(self, **properties):
        super().__init__(**properties)
        self.drop.add_event_handler("file_chosen", self._file)

    def _file(self, file, **event_args):
        self.raise_event("x-close-alert", value=file)

    @handle("cancel_button", "click")
    def cancel_button_click(self, **event_args):
        self.raise_event("x-close-alert", value=None)
