"""Builds the Juniper Bakery example as an app and runs its real server.py, for the tests."""
import json
import os
import pathlib
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

HERE = pathlib.Path(__file__).resolve().parent
PROJECT = HERE.parents[1]


class Run(object):
    def __init__(self, title="Safety", settings=None, sample="bakery"):
        self.tmp = pathlib.Path(tempfile.mkdtemp(prefix="ss-run-"))
        shutil.copytree(PROJECT / "server_code", self.tmp / "app")
        (self.tmp / "app" / "__init__.py").write_text("")
        os.environ["ANVIL_APP_YAML"] = str(PROJECT / "anvil.yaml")
        sys.path[:0] = [str(HERE / "mock"), str(self.tmp)]
        from app import Blueprint, SampleBooks, WorkbookReader
        fname, data = SampleBooks.build(sample)
        self.bp = Blueprint.analyze(WorkbookReader.read_workbook(data, fname))
        (self.tmp / "bp.json").write_text(json.dumps(self.bp), encoding="utf-8")
        (self.tmp / "settings.json").write_text(json.dumps(dict({"title": title}, **(settings or {}))), encoding="utf-8")
        r = subprocess.run(["node", str(HERE / "build_app.js"), str(self.tmp / "bp.json"), str(self.tmp / "out"), str(self.tmp / "settings.json")], capture_output=True, text=True, encoding="utf-8")
        assert '"ok":true' in r.stdout, r.stdout + r.stderr
        self.folder, self.p, self.jar = self.tmp / "out" / title.lower(), None, {}

    def start(self, *args):
        s = socket.socket()
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
        s.close()
        self.p = subprocess.Popen([sys.executable, "-X", "utf8", "server.py", "--port", str(port), "--no-browser", "--host", "127.0.0.1", *args], cwd=str(self.folder),
                                  stdout=open(self.tmp / "server.log", "a", encoding="utf-8"), stderr=subprocess.STDOUT)
        self.base = "http://127.0.0.1:%d" % port
        for _ in range(100):
            try:
                return urllib.request.urlopen(self.base + "/", timeout=2).read().decode("utf-8")
            except Exception:
                if self.p.poll() is not None:
                    raise SystemExit("server.py stopped: " + (self.tmp / "server.log").read_text(encoding="utf-8")[-2000:])
                time.sleep(0.1)
        raise SystemExit("server.py didn't start")

    def stop(self):
        if self.p and self.p.poll() is None:
            self.p.terminate()
            self.p.wait(timeout=10)

    def close(self):
        self.stop()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def raw(self, path, body=None, who=""):
        """who = the device: each has its own cookies."""
        h = {"Content-Type": "application/json", "X-Who": who, "X-Client": "c" + who.lower(), "Cookie": "; ".join(self.jar.get(who, []))}
        req = urllib.request.Request(self.base + path, data=json.dumps(body).encode() if body is not None else None, headers=h)
        try:
            with urllib.request.urlopen(req, timeout=20) as x:
                if x.headers.get("Set-Cookie"):
                    self.jar[who] = [x.headers["Set-Cookie"].split(";")[0]]
                return x.status, x.read()
        except urllib.error.HTTPError as e:
            return e.code, e.read()

    def http(self, path, body=None, who=""):
        code, data = self.raw(path, body, who)
        return code, json.loads(data or b"{}")

    def ok(self, path, body=None, who=""):
        code, data = self.http(path, body, who)
        assert code == 200, (path, code, data)
        return data

    def state(self, who=""):
        return self.ok("/api/state", who=who)["state"]

    def rows(self, tb, who=""):
        return self.state(who)["tables"][tb]["rows"]

    def cell(self, tb, rid, ci, who=""):
        c = next(x for x in self.rows(tb, who) if x["id"] == rid)["c"]
        return (c[ci] or {}).get("v") if ci < len(c) else None
