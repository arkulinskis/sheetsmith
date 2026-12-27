import anvil.js
import anvil.media
import anvil.server
from anvil import *
from anvil.js import window

from ._anvil_designer import ProofTemplate
from ... import ss, state, studio

FIRST = 25  # differences shown before "Show all"


class Proof(ProofTemplate):
    """Studio -> Proof: every formula's value as Excel stored it in the file, next to ours, with the cause of each
    difference (SS.proof); then the person's own numbers: see what changes here, download a workbook with those numbers
    in it, let Excel calculate it and bring it back to compare. We never run Excel ourselves, and the page says so."""

    def __init__(self, **properties):
        super().__init__(**properties)
        st = studio.cur()
        state.heading(self.answer, 2)
        state.heading(self.back_answer, 3)
        state.live(self.try_line)
        state.live(self.problem, urgent=True)
        self._timer = 0
        self.proof = ss.SS.proof(st.bp)
        self._draw(False)
        self.places = ss.py(ss.SS.proofPlaces(st.bp, st.js_settings()))
        self.by_place = {p["place"]: p for p in self.places}
        first = next((p for p in self.places if p["num"] and not p["label"].endswith("#")), None) or (self.places[0] if self.places else None)  # changing an order's number moves nothing
        self.rows = [{"place": first["place"], "text": ""}] if first else []
        self.try_part.visible = bool(self.places)
        self.no_places.visible = not self.places and bool(self.proof.total)
        self.back_part.visible = False
        self.inputs_panel.add_event_handler("x-changed", self._soon)
        self.inputs_panel.add_event_handler("x-remove", self._remove)
        self.drop.add_event_handler("file_chosen", self._returned)
        self._inputs()

    # ---- what Excel stored
    def _draw(self, show_all):
        v = ss.py(ss.SS.proofView(self.proof, show_all))
        n, same = v["total"], v["same"]
        checked = n - v["none"]
        if not n:
            self.answer.text = "This workbook has no formulas to compare"
        elif not v["has"]:
            self.answer.text = "This file holds no results to compare with"
        elif same == n:
            self.answer.text = "%s exactly what Excel stored" % ("The only formula gives" if n == 1 else "All %d formulas give" % n)
        else:
            self.answer.text = "%d of %d formulas give exactly what Excel stored" % (same, n)
        when = state.date_words(v["saved"]) if v["saved"] else ""
        by = v["by"] or "A program that doesn't give its name"
        self.line.visible = bool(n)
        self.line.text = ("%s saved this file%s and wrote each formula's result next to it. We calculated every formula again and compared. "
                          "We don't run Excel ourselves." % (by, " on " + when if when else "")) if v["has"] else (
            "%s saved it without calculating. Open it in Excel, save it and use it as a newer version, or make a test workbook below." % by)
        if not v["has"] and (studio.cur().project.get("example") or studio.cur().project.get("copy")):
            self.line.text = "We wrote this example ourselves with fresh dates, so Excel hasn't calculated it. The Northgate Floors example holds Excel's results; or let your own Excel calculate this one below."
        elif studio.cur().project.get("example") or studio.cur().project.get("copy"):
            self.line.text = "We made this example and put in the results that real Excel calculated for it. Sheetsmith calculated every formula again and compared. We don't run Excel ourselves."
        more = []
        if v["none"] and v["has"]:
            more.append("%s without a stored result, so there was nothing to compare." % state.plural(v["none"], "formula came", "formulas came"))
        if v["manual"]:
            more.append("This workbook calculates only when somebody presses F9, so stored results can be older than the numbers they use.")
        if ss.SS.hasMacros(studio.cur().bp):
            more.append("Macros aren't part of this comparison. The Macros tab says what each one does.")
        self.more.text, self.more.visible = " ".join(more), bool(more) and bool(n)
        self.diff_part.visible = bool(v["ndiff"])
        self.causes.text = ", ".join("%s (%d)" % (c["label"], c["n"]) for c in v["causes"])
        self.diff_panel.items = v["diff"]
        self.digits_part.visible = bool(v["ndigits"])
        self.digits_head.text = "%s the same in every digit Excel shows, and differ%s after the 15th" % (
            state.plural(v["ndigits"], "result is", "results are"), "s" if v["ndigits"] == 1 else "")
        self.digits_panel.items = v["digits"]
        self.all_button.visible = not show_all and (v["ndiff"] > FIRST or v["ndigits"] > FIRST)
        self.all_button.text = "Show all %d" % (v["ndiff"] + v["ndigits"])
        self.csv_button.visible = bool(v["ndiff"] + v["ndigits"])

    @handle("all_button", "click")
    def all_button_click(self, **event_args):
        self._draw(True)

    @handle("csv_button", "click")
    def csv_button_click(self, **event_args):
        ss.SS.proofCsv(self.proof)

    # ---- your own numbers
    def _inputs(self):
        options = [("%s  (%s)" % (p["label"], p["place"]), p["place"]) for p in self.places]
        self.inputs_panel.items = [{"row": r, "options": options, "now": self.by_place[r["place"]]["now"], "first": i == 0} for i, r in enumerate(self.rows)]
        self.add_button.visible = len(self.rows) < min(12, len(self.places))
        self._try()

    def _values(self):
        """([{s, a, v}], what is wrong)"""
        out, seen = [], set()
        for r in self.rows:
            if not (r["text"] or "").strip() or r["place"] in seen:
                continue
            seen.add(r["place"])
            p = self.by_place[r["place"]]
            got = ss.py(ss.SS.proofInput(r["text"], p["z"], p["num"]))
            if got.get("error"):
                return [], "%s: %s" % (p["label"], got["error"])
            out.append({"s": p["s"], "a": p["a"], "v": got["v"]})
        return out, ""

    def _soon(self, **event_args):
        """People type: work it out when they pause, big workbooks take a moment."""
        window.clearTimeout(self._timer)
        self._timer = window.setTimeout(self._try, 300)

    def _try(self, *_args):
        values, problem = self._values()
        self.problem.text, self.problem.visible = problem, bool(problem)
        self.test_button.enabled = not problem
        self.changes_part.visible = bool(values)
        if not values:
            self.try_line.text = ""
            return
        d = ss.py(ss.SS.proofTry(studio.cur().bp, ss.js(values)))
        self.try_line.text = "No result changes with that." if not d["n"] else "%s with that, worked out here just now:" % state.plural(d["n"], "result changes", "results change")
        self.changes_panel.items = d["changed"][:40]

    @handle("add_button", "click")
    def add_button_click(self, **event_args):
        used = {r["place"] for r in self.rows}
        left = [p["place"] for p in self.places if p["place"] not in used]
        if left:
            self.rows.append({"place": left[0], "text": ""})
            self._inputs()

    def _remove(self, row, **event_args):
        self.rows = [r for r in self.rows if r is not row] or [{"place": self.places[0]["place"], "text": ""}]
        self._inputs()

    # ---- the test workbook, there and back
    @handle("test_button", "click")
    def test_button_click(self, **event_args):
        st = studio.cur()
        values, problem = self._values()
        if problem:
            return
        file = (ss.draft() or {}).get("file") if st.mode == "draft" else None
        r = state.call("test_workbook", None if st.mode == "draft" else st.project["id"], anvil.js.to_media(file) if file else None, values)
        if r:
            anvil.media.download(r["file"])
            state.toast("Downloaded. Open it in Excel, choose Enable Editing if it asks, save it, and bring it back here.", "ok")

    def _returned(self, file, **event_args):
        r = ss.read_workbook(file, keep=False)
        if not r:
            return
        bp2 = ss.blueprint(r["blueprint"])
        got = ss.SS.proofReturned(studio.cur().bp, bp2, ss.js(self._values()[0]))
        self.back_part.visible = True
        if not got.ok:
            self.back_answer.text, self.back_line.text = "Nothing to compare yet", str(got.error)
            self.back_panel.items = []
            return
        v = ss.py(ss.SS.proofView(got.proof, True))
        ok, n = v["same"] + v["ndigits"], v["total"]
        self.back_answer.text = "Excel and Sheetsmith agree on %s" % ("all %s" % state.plural(n, "formula") if ok == n else "%d of %s" % (ok, state.plural(n, "formula")))
        self.back_line.text = " ".join(["Calculated by %s with your numbers." % (v["by"] or "the program that saved it")]
                                       + (["%s the same to 15 digits, not beyond." % state.plural(v["ndigits"], "result is", "results are")] if v["ndigits"] else []) + ss.py(got.notes))
        self.back_panel.items = v["diff"][:200]
