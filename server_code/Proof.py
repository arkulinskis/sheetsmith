"""A copy of someone's own workbook with test values in it, for Excel to calculate (Studio -> Proof).

    test_workbook(project_id or None, media or None, inputs) -> {ok, file}

Only three things change in the copy: the chosen input cells get the test values, the stored results next to every
formula are taken out, and the file asks to be calculated when it opens. So every result that comes back in the file was
calculated by the program that opened it, not by us and not left over. Everything else, macros included, stays as it was.
The file goes to nobody but the person who asked, and only for a workbook they may open. Nothing is stored.
"""
import io
import re
import zipfile

import anvil
import anvil.server

from . import common as C
from . import Projects, WorkbookReader as W

MAX_INPUTS = 40
CELL = re.compile(r"<c\b([^>]*?)(?:/>|>(.*?)</c>)", re.S)
ATTR = r'\s%s="[^"]*"'


class CantDo(Exception):
    pass


def _x(s):
    s = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", str(s))
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def _clean(inputs):
    out = []
    for i in inputs if isinstance(inputs, list) else []:
        if not isinstance(i, dict) or not isinstance(i.get("s"), str) or not W.REF_RE.match(str(i.get("a") or "")):
            continue
        v = i.get("v")
        if isinstance(v, bool) or (isinstance(v, (int, float)) and v == v and abs(v) < 1e300) or (isinstance(v, str) and 0 < len(v) <= 2000):
            out.append({"s": i["s"], "a": i["a"].replace("$", "").upper(), "v": v})
    return out[:MAX_INPUTS]


def _with_value(attrs, ref, v):
    """One <c> element holding v, with the cell's style kept."""
    s = re.search(r'\ss="(\d+)"', attrs)
    sa = ' s="%s"' % s.group(1) if s else ""
    if isinstance(v, bool):
        return '<c r="%s"%s t="b"><v>%d</v></c>' % (ref, sa, 1 if v else 0)
    if isinstance(v, (int, float)):
        return '<c r="%s"%s><v>%r</v></c>' % (ref, sa, v)
    return '<c r="%s"%s t="inlineStr"><is><t xml:space="preserve">%s</t></is></c>' % (ref, sa, _x(v))


def patch_sheet(xml, values):
    """The sheet's XML with values {ref: value} set and every formula's stored result taken out."""
    a = xml.find("<sheetData")
    b = xml.find("</sheetData>", a)
    if a < 0 or b < 0:
        if values:
            raise CantDo("The test values couldn't be put into this workbook.")
        return xml
    left = dict(values)

    def cell(m):
        attrs, body = m.group(1), m.group(2) or ""
        ref = re.search(r'\sr="([^"]+)"', attrs)
        ref = ref.group(1) if ref else ""
        has_f = re.search(r"<f\b", body)
        if ref in left:
            if has_f:
                raise CantDo("%s holds a formula, so it can't take a test value." % ref)
            return _with_value(attrs, ref, left.pop(ref))
        if not has_f:
            return m.group(0)
        attrs = re.sub(ATTR % "t", "", attrs)
        return "<c%s>%s</c>" % (attrs, re.sub(r"<v\b[^>]*?(?:/>|>.*?</v>)", "", body, flags=re.S))
    data = CELL.sub(cell, xml[a:b])
    if left:
        raise CantDo("%s is empty in the workbook, so it can't take a test value." % ", ".join(sorted(left)))
    return xml[:a] + data + xml[b:]


def patch_book(xml):
    """workbook.xml that is calculated in full as soon as it is opened."""
    m = re.search(r"<calcPr\b([^>]*?)(/>|>.*?</calcPr>)", xml, re.S)
    if m:
        attrs = re.sub(ATTR % "fullCalcOnLoad", "", m.group(1))
        return xml[:m.start()] + '<calcPr%s fullCalcOnLoad="1"/>' % attrs.rstrip() + xml[m.end():]
    at = re.search(r"<(oleSize|customWorkbookViews|pivotCaches|smartTagPr|smartTagTypes|webPublishing|fileRecoveryPr|webPublishObjects|extLst)\b|</workbook>", xml)
    if not at:
        raise CantDo("This workbook is stored in an unusual way, so a test copy can't be made.")
    return xml[:at.start()] + '<calcPr calcId="191029" fullCalcOnLoad="1"/>' + xml[at.start():]


def make_test(data, inputs):
    pkg = W.Package(data)
    wb_path = next((t for typ, t in pkg.rels("").values() if typ == "officeDocument"), "xl/workbook.xml")
    rels, sheets = pkg.rels(wb_path), {}
    for sh in pkg.xml(wb_path).findall("m:sheets/m:sheet", W.NS):
        typ, path = rels.get(sh.get(W.R_ID), ("", ""))
        if typ == "worksheet":
            sheets[sh.get("name")] = path
    wanted = {}
    for i in inputs:
        if i["s"] not in sheets:
            raise CantDo("There is no sheet called %s in the workbook." % i["s"])
        wanted.setdefault(sheets[i["s"]], {})[i["a"]] = i["v"]
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for info in pkg.z.infolist():
            raw = pkg.read(info.filename)
            if info.filename in sheets.values() or info.filename == wb_path:
                try:
                    text = raw.decode("utf-8-sig")
                except UnicodeDecodeError:
                    raise CantDo("This workbook is stored in an unusual way, so a test copy can't be made.")
                raw = (patch_book(text) if info.filename == wb_path else patch_sheet(text, wanted.get(info.filename, {}))).encode("utf-8")
            z.writestr(info.filename, raw)
    return out.getvalue()


@anvil.server.callable
def test_workbook(project_id=None, media=None, inputs=None):
    """The person's own workbook (a project they may open, or the file they are trying out) with test values in it."""
    if C.rate_limited("proof", 40, 3600):
        return C.fail("That's a lot of test workbooks in one hour. Please try again a bit later.")
    if project_id is not None:
        r, problem = Projects._get(project_id, C.me())
        if problem:
            return C.fail(problem)
        if r["file"] is None:
            return C.fail("The original file isn't stored for this project.")
        name, data = r["file_name"], r["file"].get_bytes()
    else:
        if media is None:
            return C.fail("Choose a workbook first.")
        name, data, problem = Projects._file_of(media)
        if problem:
            return C.fail(problem)
    if len(data) > W.MAX_FILE:
        return C.fail("That file is too big.")
    try:
        made = make_test(data, _clean(inputs))
    except (CantDo, W.WorkbookError) as e:
        return C.fail(str(e))
    base, dot, ext = name.rpartition(".")
    return C.ok(file=anvil.BlobMedia("application/octet-stream", made, name="%s (test).%s" % (base[:120], ext)))
