from anvil import *

from ._anvil_designer import GuardRowTemplate
from ... import state, studio


class GuardRow(GuardRowTemplate):
    """Studio -> Rules -> Input guards: one suggestion, the rows that don't fit it today, and off / warn / refuse."""

    def __init__(self, **properties):
        super().__init__(**properties)
        it = self.item
        self.where.text = "%s, %s" % (it["table"], it["col"])
        self.mode_drop.items = [("Off", "off"), ("Warn", "warn"), ("Refuse", "stop")]
        self.mode_drop.selected_value = it["mode"]
        self.mode_drop.enabled = not studio.cur().read_only
        state.set_control_attr(self.mode_drop, "aria-label", "%s: %s" % (self.where.text, it["text"]))
        self.bad_part.visible = bool(it["nbad"])
        self.bad_head.text = "%s today and stay%s as %s" % (state.plural(it["nbad"], "row doesn't fit", "rows don't fit"), "s" if it["nbad"] == 1 else "", "it is" if it["nbad"] == 1 else "they are")
        self.bad_list.text = "\n".join(it["bad"]) + ("\nand %d more" % (it["nbad"] - len(it["bad"])) if it["nbad"] > len(it["bad"]) else "")

    @handle("mode_drop", "change")
    def mode_drop_change(self, **event_args):
        st, it = studio.cur(), self.item
        it["mode"] = self.mode_drop.selected_value
        guards = [g for g in st.settings.get("guards") or [] if isinstance(g, dict) and g.get("id") != it["g"]["id"]]
        if it["mode"] != "off":
            guards.append(dict(it["g"], mode=it["mode"]))
        st.settings["guards"] = guards
        st.changed()
