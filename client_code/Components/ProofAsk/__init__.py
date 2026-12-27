from anvil import *

from ._anvil_designer import ProofAskTemplate
from ... import ss, state


class ProofAsk(ProofAskTemplate):
    """Landing: ask Excel and Sheetsmith the same thing. The example quote workbook with four inputs; Excel's answers
    for every combination were calculated by real Excel beforehand (theme ss-proof-demo.json, made by
    tools/testing/make_proof_demo.py), ours are calculated here in the visitor's browser."""

    def __init__(self, **properties):
        super().__init__(**properties)
        state.live(self.verdict)
        self.demo = None

    @handle("", "show")
    def form_show(self, **event_args):
        if self.demo is not None:
            return
        try:
            self.demo = ss.SS.proofDemo()  # a promise in JS: awaited here, after the page is there
        except Exception as e:  # said on the page; the rest of the landing doesn't depend on it
            self.verdict.text = "The comparison didn't load (%s). Reload the page to try again." % e
            return
        d = ss.py(ss.SS.proofChoices(self.demo))
        for box, name in ((self.w, "widths"), (self.l, "lengths"), (self.f, "floors"), (self.c, "discounts")):
            box.items = [(x["text"], i) for i, x in enumerate(d[name])]
            box.selected_value = d["start"][name]
        self.values = d
        self.when.text = "Excel's answers were calculated by %s on %s and stored. Ours are worked out in your browser as you choose. We don't run Excel for you." % (d["excel"], state.date_words(d["when"]))
        self._draw()

    def _draw(self):
        d = self.values
        pick = [d[n][box.selected_value]["v"] for box, n in ((self.w, "widths"), (self.l, "lengths"), (self.f, "floors"), (self.c, "discounts"))]
        r = ss.py(ss.SS.proofAsk(self.demo, ss.js(pick)))
        self.rows_panel.items = r["rows"]
        same = len([x for x in r["rows"] if x["how"] == "same"])
        near = len([x for x in r["rows"] if x["how"] == "digits"])
        n = len(r["rows"])
        self.verdict.text = "All %d results are the same" % n if same == n else "%d of %d results are the same%s" % (same, n, ", %d differ%s after the 15th digit" % (near, "s" if near == 1 else "") if near else "")

    @handle("w", "change")
    @handle("l", "change")
    @handle("f", "change")
    @handle("c", "change")
    def pick_change(self, **event_args):
        self._draw()
