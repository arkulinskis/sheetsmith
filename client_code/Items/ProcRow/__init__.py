from anvil import *

from ._anvil_designer import ProcRowTemplate
from ... import state, studio


class ProcRow(ProcRowTemplate):
    """Studio -> Macros: one procedure: runs / partly / won't run, what it is (button, event, function), what it does in
    plain words (read from its code by rules, or the owner's own words: settings["notes"]), the problems, and for buttons the label and whether the app shows it (studio.cur().act_set)."""

    def __init__(self, **properties):
        super().__init__(**properties)
        it = self.item
        s = it["status"]
        self.chip.text = {"ok": "Runs", "partial": "Partly"}.get(s, "Won't run")
        self.chip.role = ["badge", {"ok": "badge-good", "partial": "badge-warn"}.get(s, "badge-bad")] + (["ic-check"] if s == "ok" else [])
        self.issues.text = "\n".join(it["issues"])
        self.issues.visible = bool(it["issues"])
        self._editing = False
        state.set_control_attr(self.note_box, "aria-label", "What %s does" % it["name"])
        state.set_control_attr(self.note_box, "maxlength", 1200)
        state.set_control_attr(self.edit_button, "aria-label", "Reword the note of %s" % it["name"])
        self._note()
        a = it.get("action")
        self.act_part.visible = bool(a)
        if a:
            self.label_box.text = a["label"]
            self.act_box.checked = not a.get("hidden")
            state.set_control_attr(self.label_box, "aria-label", "Button label for %s" % it["name"])
            state.set_control_attr(self.label_box, "maxlength", 40)
            if studio.cur().read_only:
                self.label_box.enabled = self.act_box.enabled = False

    def _note(self):
        it, e = self.item, self._editing
        self.note_part.visible = bool(it["note"])
        self.note.text = it["note"]
        self.note.visible, self.note_box.visible = not e, e
        self.edit_button.text = "Done" if e else "Reword"
        self.edit_button.visible = not studio.cur().read_only
        self.auto_button.visible = bool(it["own"]) and not studio.cur().read_only

    def _set_note(self, text):
        it, notes = self.item, studio.cur().settings.setdefault("notes", {})
        text = "" if text == it["auto"] else text[:1200]
        if text:
            notes[it["key"]] = text
        else:
            notes.pop(it["key"], None)
        it["own"], it["note"] = text, text or it["auto"]
        studio.cur().changed()

    @handle("edit_button", "click")
    def edit_button_click(self, **event_args):
        if self._editing:
            self._set_note((self.note_box.text or "").strip())
        else:
            self.note_box.text = self.item["note"]
        self._editing = not self._editing
        self._note()
        if self._editing:
            self.note_box.focus()

    @handle("auto_button", "click")
    def auto_button_click(self, **event_args):
        self._set_note("")
        self._editing = False
        self._note()

    @handle("label_box", "change")
    def label_box_change(self, **event_args):
        studio.cur().act_set(self.item["action"]["macro"], "label", (self.label_box.text or "").strip())

    @handle("act_box", "change")
    def act_box_change(self, **event_args):
        studio.cur().act_set(self.item["action"]["macro"], "hidden", not self.act_box.checked)
