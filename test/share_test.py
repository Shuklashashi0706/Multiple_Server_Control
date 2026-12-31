"""Tests for server/share.py. Linux only: python3 test/share_test.py"""
import base64, hashlib, io, json, os, subprocess, sys, tarfile, tempfile, threading, time, unittest

SHARE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "server", "share.py")
b64 = lambda v: base64.b64encode(json.dumps(v).encode()).decode()


class ShareTest(unittest.TestCase):
    def setUp(self):
        self.t = tempfile.TemporaryDirectory()
        self.a, self.b = self.t.name + "/a", self.t.name + "/b"
        os.makedirs(self.a + "/docs/deep"); os.makedirs(self.a + "/.git"); os.makedirs(self.a + "/node_modules/x"); os.makedirs(self.b)
        self.env = dict(os.environ, SC_SHARE_SPOOL=self.t.name + "/spool")
        for p, s in {"docs/my guide é.md": "hello\n", "docs/deep/run.sh": "#!/bin/sh\n", "docs/.env": "SECRET=1", "docs/id_rsa": "k", ".git/config": "g", "node_modules/x/i.js": "x"}.items():
            with open(self.a + "/" + p, "w") as f: f.write(s)
        os.chmod(self.a + "/docs/deep/run.sh", 0o755)
        os.symlink("/etc/passwd", self.a + "/docs/link"); os.symlink("/etc", self.a + "/out")

    def tearDown(self): self.t.cleanup()

    def read(self, path):
        with open(path) as f: return f.read()

    def w(self, *args, data=b""):
        return subprocess.run([sys.executable, SHARE, "--wrapper", *args], input=data, capture_output=True, env=self.env)

    def send(self, path):
        r = self.w("file-send", self.a, b64({"path": path}))
        self.assertEqual(r.returncode, 0, r.stderr)
        return r.stdout, json.loads(r.stderr.decode().strip().split("\n")[-1][6:])

    def give(self, data, meta, **more):
        return self.w("file-receive", self.b, b64(dict(meta, folder="", **more)), data=data)

    def test_file(self):
        data, meta = self.send("docs/my guide é.md")
        self.assertEqual((data, meta["name"], meta["kind"]), (b"hello\n", "my guide é.md", "file"))
        self.assertEqual(self.give(data, meta).returncode, 0)
        self.assertEqual(self.read(self.b + "/my guide é.md"), "hello\n")
        self.assertEqual(self.give(data, meta).returncode, 17)
        self.assertEqual(json.loads(self.give(data, meta, ifExists="both").stdout)["name"], "my guide é-2.md")
        new = b"changed"
        m2 = dict(meta, bytes=len(new), sha256=hashlib.sha256(new).hexdigest())
        self.assertEqual(self.give(new, m2, ifExists="replace").returncode, 0)
        self.assertEqual(self.read(self.b + "/my guide é.md"), "changed")
        self.assertEqual(sorted(os.listdir(self.b)), ["my guide é-2.md", "my guide é.md"])

    def test_folder(self):
        data, meta = self.send("docs")
        self.assertEqual(sorted(meta["skipped"]), [".env", "id_rsa", "link"])
        self.assertEqual(self.give(data, meta).returncode, 0)
        self.assertEqual(sorted(os.listdir(self.b + "/docs")), ["deep", "my guide é.md"])
        self.assertTrue(os.access(self.b + "/docs/deep/run.sh", os.X_OK))
        self.assertEqual(self.give(data, meta).returncode, 17)
        self.assertNotEqual(self.give(data, meta, ifExists="replace").returncode, 0)

    def test_whole_project_leaves_out_git_and_modules(self):
        _, meta = self.send("")
        self.assertEqual(meta["name"], "a")
        self.assertTrue({".git/", "node_modules/", "out/"} <= set(meta["skipped"]))

    def test_refused_reads(self):
        for p in ["docs/.env", "docs/id_rsa", "docs/link", "out/passwd", "../b", "/etc/passwd", ".git/config", "nope"]:
            r = self.w("file-send", self.a, b64({"path": p}))
            self.assertEqual((r.returncode, r.stdout), (1, b""), p)

    def test_refused_writes_change_nothing(self):
        data, meta = self.send("docs/my guide é.md")
        os.makedirs(self.b + "/.git"); os.symlink("/tmp", self.b + "/esc")
        for m in [dict(folder=".git"), dict(folder="esc"), dict(folder="../a"), dict(name="../x"), dict(name=".git"), dict(name="a/b"), dict(sha256="0" * 64), dict(bytes=99)]:
            r = self.w("file-receive", self.b, b64({**meta, "folder": "", **m}), data=data)
            self.assertEqual(r.returncode, 1, (m, r.stderr))
        self.assertEqual(sorted(os.listdir(self.b)), [".git", "esc"])

    def test_hostile_archives(self):
        def tar(*members):
            o = io.BytesIO()
            with tarfile.open(fileobj=o, mode="w:gz") as t:
                for name, kind in members:
                    m = tarfile.TarInfo(name); m.type = kind; m.linkname = "/etc"; m.size = 1 if kind == tarfile.REGTYPE else 0
                    t.addfile(m, io.BytesIO(b"x"))
            return o.getvalue()
        R, S = tarfile.REGTYPE, tarfile.SYMTYPE
        for bad in [tar(("../x", R)), tar(("/tmp/x", R)), tar(("l", S), ("l/x", R)), tar(("h", tarfile.LNKTYPE)), tar((".git/hooks/post-merge", R)), tar(("p", tarfile.FIFOTYPE))]:
            r = self.give(bad, {"name": "f", "kind": "folder", "bytes": len(bad), "rawBytes": 1, "sha256": hashlib.sha256(bad).hexdigest()})
            self.assertEqual(r.returncode, 1, r.stderr)
        self.assertEqual(os.listdir(self.b), [])

    def test_listing(self):
        r = json.loads(self.w("file-list", self.a, b64({"path": ""})).stdout)
        self.assertEqual([e["name"] for e in r["entries"]], ["docs"])
        self.assertEqual(sorted(e["name"] for e in r["recent"]), ["docs/deep/run.sh", "docs/my guide é.md"])

    def test_command(self):
        out = {}
        def cli(key, *args): out[key] = subprocess.run([sys.executable, SHARE, *args], capture_output=True, env=self.env, text=True, cwd=self.b)
        def wait():
            p = subprocess.Popen([sys.executable, SHARE, "--wrapper", "share-wait"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=self.env)
            o = p.stdout.read(); p.stdin.close(); p.wait(); p.stdout.close()
            return json.loads(o)
        def during(key, args, act):
            t = threading.Thread(target=cli, args=(key, *args)); t.start(); r = wait(); act(r); t.join(10); self.assertFalse(t.is_alive())
        def put(r):
            d = self.w("share-take", r["id"])
            self.assertEqual(d.stdout, b"hello\n"); self.meta = json.loads(d.stderr.decode().strip().split("\n")[-1][6:])
            self.w("share-answer", r["id"], data=json.dumps({"ok": True, "name": "g.md", "bytes": 6}).encode())
            self.assertEqual(self.w("share-take", r["id"]).returncode, 1)   # works once
        during("put", ["put", self.a + "/docs/my guide é.md"], put)
        self.assertIn("Shared as g.md", out["put"].stdout)
        def get(r):
            d = self.w("share-give", r["id"], b64(self.meta), data=b"hello\n")
            self.w("share-answer", r["id"], data=json.dumps(dict(json.loads(d.stdout), ok=True)).encode())
        during("get", ["get", "g.md"], get)
        self.assertEqual(self.read(self.b + "/my guide é.md"), "hello\n")
        during("no", ["delete", "x"], lambda r: self.w("share-answer", r["id"], data=b'{"ok":false,"error":"Nothing called x"}'))
        self.assertEqual((out["no"].returncode, out["no"].stderr), (1, "Nothing called x\n"))
        cli("env", "put", self.a + "/docs/.env"); self.assertEqual(out["env"].returncode, 1)

    def test_wait_ends_when_the_dashboard_hangs_up(self):
        p = subprocess.Popen([sys.executable, SHARE, "--wrapper", "share-wait"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=self.env)
        time.sleep(0.3); p.stdin.close(); self.assertEqual(p.wait(3), 0); p.stdout.close()


if __name__ == "__main__":
    unittest.main()
