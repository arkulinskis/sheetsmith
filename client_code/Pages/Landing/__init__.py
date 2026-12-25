import json

from anvil import *
import anvil.js

from ._anvil_designer import LandingTemplate
from ... import router, ss, state

# The app's video on the Addanapp YouTube channel (APP_MAKER/youtube/manifest.json), shown in the Watch section.
YT_VIDEO = "BNF33R1fzeM"
# The step-by-step how-to video (APP_MAKER/youtube/watch_both.py), the second frame in the Watch section.
YT_HOWTO = "BpSqTmYHbJ0"

# The guest example for the folding workbook: SS.structure() of the Juniper Bakery example (names and counts only).
EXAMPLE = json.loads("""{"title":"Juniper Bakery order book","file":"Juniper Bakery orders.xlsm","color":"#1D7A4F","sheets":[{"name":"Orders","screen":"Orders","more":0,"kind":"table","kindLabel":"List + form","hidden":false,"cols":["Order #","Date","Customer","Phone","Item","Qty","Unit price","Total","Ready by","Status","Notes"],"ncols":11,"rows":13,"formulas":30,"rules":5,"buttons":["New order","Mark baking ready","Archive delivered"]},
{"name":"Menu","screen":"Menu","more":0,"kind":"table","kindLabel":"List + form","hidden":false,"cols":["Item","Category","Price","In stock","Allergens","Sold"],"ncols":6,"rows":10,"formulas":11,"rules":3,"buttons":[]},
{"name":"Summary","screen":"Summary","more":0,"kind":"form","kindLabel":"Results","hidden":false,"cols":["Orders taken today","Due today","Open orders","Late orders","Sales this month","Average order","Archived sales","Best seller","Out of stock"],"ncols":9,"rows":0,"formulas":9,"rules":0,"buttons":[]},
{"name":"Archive","screen":"Archive","more":0,"kind":"table","kindLabel":"List + form","hidden":false,"cols":["Order #","Date","Customer","Item","Qty","Total","Archived on"],"ncols":7,"rows":3,"formulas":0,"rules":0,"buttons":[]}],"links":[{"from":"Menu","to":"Orders","n":15},{"from":"Orders","to":"Menu","n":11},{"from":"Orders","to":"Summary","n":6},{"from":"Menu","to":"Summary","n":2},{"from":"Archive","to":"Summary","n":1}]}""")


class Landing(LandingTemplate):
    """#landing (Persuade): the promise beside a drop zone (visitors try a workbook without an account: inspect_workbook
    reads it without saving and the studio opens on #project/draft), a labelled example workbook folding into its app, the before/after slider, the Watch section, the
    examples, how it works, what converts, the server, questions. Static copy lives in the template."""

    def __init__(self, args=(), **properties):
        super().__init__(**properties)
        me = state.me()
        self.signup_link.visible = not me
        self.projects_link.visible = bool(me)
        if me:
            self.drop.title, self.drop.sub = "Drop a workbook to start", ".xlsx or .xlsm, up to 12 MB."
            state.set_attr(self.band_link, "href", "#home")
            anvil.js.get_dom_node(self.band_link).textContent = "Open your projects"
        n = int(ss.SE.FUNCTIONS.length) // 10 * 10
        self.fn_count.text = "More than %d Excel functions" % n
        self.fold.load(EXAMPLE)
        self.drop.add_event_handler("file_chosen", self._file)
        self.dom_nodes["ba_range"].addEventListener("input", self._slide)
        self.dom_nodes["yt_cover"].addEventListener("click", self._play)
        self.dom_nodes["yt_cover_howto"].addEventListener("click", self._play_howto)
        d = state.call_quiet("get_projects") or {"examples": []}
        self.examples_panel.items = d["examples"]
        self.no_examples.visible = not d["examples"]

    def _slide(self, event):
        self.dom_nodes["ba"].style.setProperty("--x", str(event.target.value) + "%")

    def _play(self, event):
        """Swap the video's cover for YouTube's player (privacy-enhanced); nothing loads from YouTube before this click."""
        self.dom_nodes["yt_frame"].innerHTML = (
            '<iframe src="https://www.youtube-nocookie.com/embed/' + YT_VIDEO + '?autoplay=1&rel=0&playsinline=1" '
            'title="Sheetsmith video" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen '
            'referrerpolicy="strict-origin-when-cross-origin"></iframe>')

    def _play_howto(self, event):
        """Swap the how-to video's cover for YouTube's player (privacy-enhanced); nothing loads from YouTube before this click."""
        self.dom_nodes["yt_frame_howto"].innerHTML = (
            '<iframe src="https://www.youtube-nocookie.com/embed/' + YT_HOWTO + '?autoplay=1&rel=0&playsinline=1" '
            'title="Sheetsmith how-to video" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen '
            'referrerpolicy="strict-origin-when-cross-origin"></iframe>')
    def _file(self, file, **event_args):
        if state.me():
            r = ss.read_workbook(file, keep=True)
            if r:
                router.go("project", r["id"])
            return
        r = ss.read_workbook(file, keep=False)
        if r:
            ss.set_draft({"bp": ss.blueprint(r["blueprint"]), "file": file, "settings": {}})
            router.go("project", "draft")
