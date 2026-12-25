from anvil import *
import anvil.js

from ._anvil_designer import SheetFoldTemplate
from ... import ss, state


def _list(names):
    """Orders, Menu and Archive"""
    return names[0] if len(names) == 1 else ", ".join(names[:-1]) + " and " + names[-1]


class SheetFold(SheetFoldTemplate):
    """The workbook as sheets of paper that fold up into its app (3D: SSFold in theme/assets/ss-nd.js), with the same
    actions as buttons and what each sheet becomes in words. load(structure) may be called before or after it is shown;
    structure = SS.structure(blueprint, settings) or a shared report's copy of it: names and counts, never values."""

    def __init__(self, **properties):
        self._data: dict = {"sheets": [], "links": []}
        self._api, self._sel, self._folded, self._shown = None, "", False, False
        super().__init__(**properties)
        self.chips.add_event_handler("x-pick", self._chip)
        state.live(self.says)
        state.heading(self.name_line, 3)

    def load(self, structure):
        self._data = structure
        sheets = structure["sheets"]
        self._sel = sheets[0]["name"] if sheets else ""
        self.more.text = "The picture shows the first 8 of %d sheets. All of them come across." % len(sheets) if len(sheets) > 8 else ""
        self.more.visible = bool(self.more.text)
        self._words()
        if self._api:
            self._api.set(ss.js(structure))
        elif self._shown:
            self._mount()

    # ---- drawing
    @handle("", "show")
    def form_show(self, **event_args):
        self._shown = True
        if self._data["sheets"] and not self._api:
            self._mount()

    @handle("", "hide")
    def form_hide(self, **event_args):
        self._shown = False
        if self._api:
            self._api.dispose()
            self._api = None

    def _mount(self):
        if not self._data["sheets"]:
            return
        self._api = ss.window.SSFold.mount(self.dom_nodes["stage"], ss.js(self._data), {
            "onPick": anvil.js.report_exceptions(self._picked), "onFold": anvil.js.report_exceptions(self._fold_state), "folded": self._folded})

    # ---- the buttons and the words
    def _words(self):
        d = self._data
        self.chips.items = [{"name": s["name"], "on": s["name"] == self._sel} for s in d["sheets"]]
        hit = [s for s in d["sheets"] if s["name"] == self._sel]
        self.fold_button.visible = bool(hit)
        if not hit:
            self.name_line.text = self.says.text = ""
            return
        s = hit[0]
        if s["hidden"]:
            self.name_line.text = "%s stays behind the scenes" % s["name"]
        elif s["screen"] == s["name"]:
            self.name_line.text = "%s becomes a screen" % s["name"]
        else:
            self.name_line.text = "%s becomes the %s screen" % (s["name"], s["screen"])
        size = state.plural(s["ncols"], "column" if s["kind"] == "table" else "field")
        if s["kind"] == "table":
            size += " and " + state.plural(s["rows"], "row")
        parts = [("Kept for the formulas that use it" if s["hidden"] else s["kindLabel"]) + ", " + size + "."]
        if s["more"]:
            parts.append("It has %s more in the app." % state.plural(s["more"], "screen"))
        live = [state.plural(s["formulas"], "formula")] if s["formulas"] else []
        live += [state.plural(s["rules"], "input rule")] if s["rules"] else []
        if live:
            parts.append(" and ".join(live)[:1].upper() + " and ".join(live)[1:] + (" keeps" if len(live) == 1 and live[0].startswith("1 ") else " keep") + " working.")
        if s["buttons"]:
            parts.append("Its macros become buttons: %s." % ", ".join(s["buttons"]))
        reads = [k["from"] for k in d["links"] if k["to"] == s["name"]]
        feeds = [k["to"] for k in d["links"] if k["from"] == s["name"]]
        if reads:
            parts.append("It reads from %s." % _list(reads))
        if feeds:
            parts.append("%s from it." % (_list(feeds) + (" reads" if len(feeds) == 1 else " read")))
        self.says.text = " ".join(parts)

    def _picked(self, name):
        self._sel = str(name)
        self._words()

    def _chip(self, name, **event_args):
        key = state.focus_key()
        self._picked(name)
        state.refocus(self.chips, key)
        if self._api:
            self._api.pick(name)

    def _fold_state(self, on):
        self._folded = bool(on)
        self.fold_button.text = "Unfold the workbook" if self._folded else "Fold it into the app"

    @handle("fold_button", "click")
    def fold_button_click(self, **event_args):
        self._fold_state(not self._folded)
        if self._api:
            self._api.fold(self._folded)
