#!/usr/bin/env python3
"""Share files between servers through the dashboard.

    share put <file or folder> [--once]     put a copy in the shared files (--once: gone after one pickup)
    share list                              what is there
    share get <name> [folder] [--both|--replace]
    share delete <name>                     only what this server shared itself

Servers cannot reach each other (see tailscale-acl.hujson), and this does not change that. The command
leaves a request in SPOOL; the dashboard, which already holds an SSH connection here, picks it up and
carries the bytes. The deploy wrapper calls the same file with --wrapper for the dashboard's side.
"""
import base64, gzip, hashlib, json, os, re, secrets, select, shutil, stat, sys, tarfile, tempfile, time

LIMIT = 5 * 1024 ** 3          # one item, unpacked
MAX_FILES = 50_000
FREE_RESERVE = 1024 ** 3       # never fill a disk to the last byte
CHUNK = 1024 * 1024
SPOOL = os.environ.get("SC_SHARE_SPOOL") or "/var/lib/server-control-share"
# Rebuilt or huge, and never what someone means by "send this folder".
SKIP_DIRS = {".git", "node_modules", ".venv", "venv", "__pycache__", ".next"}
RID = re.compile(r"[0-9a-f]{16}\Z")
EXISTS = 17                    # exit code: the name is taken, ask what to do


class Refused(Exception):
    pass


def is_secret(name):
    n = name.lower()
    if n == ".env" or n.startswith(".env."):
        return n not in (".env.example", ".env.sample", ".env.template")
    return n.endswith((".pem", ".key", ".p12", ".pfx")) or n in (".credentials.json", ".netrc", ".git-credentials", ".npmrc", ".pgpass") \
        or (n.startswith(("id_rsa", "id_ed25519", "id_ecdsa")) and not n.endswith(".pub"))


def good_name(name):
    return isinstance(name, str) and name not in ("", ".", "..") and "/" not in name and name.isprintable() \
        and len(name.encode("utf-8", "surrogatepass")) <= 200


def inside(base, rel):
    """The real path of rel under base. Links that lead out of base, and git's own files, are refused."""
    if not isinstance(rel, str) or "\0" in rel or rel.startswith("/"):
        raise Refused("that path is not allowed")
    root = os.path.realpath(base)
    p = os.path.realpath(os.path.join(root, rel))
    if p != root and not p.startswith(root.rstrip("/") + "/"):
        raise Refused("that path leads outside the project")
    if ".git" in os.path.relpath(p, root).split("/"):
        raise Refused("git's own files cannot be shared or changed")
    if not os.path.lexists(p):
        raise Refused("that file or folder no longer exists")
    return p


class Hashed:
    """Counts and hashes everything written through it."""
    def __init__(self, out):
        self.out, self.sha, self.bytes = out, hashlib.sha256(), 0

    def write(self, b):
        self.out.write(b)
        self.sha.update(b)
        self.bytes += len(b)
        return len(b)

    def flush(self):
        self.out.flush()


# --- sending ----------------------------------------------------------------
def scan(top):
    """(relative path, is_dir) for everything worth sending, plus the names left out."""
    items, skipped, total = [], [], 0
    for root, dirs, files in os.walk(top):
        rel = os.path.relpath(root, top)
        rel = "" if rel == "." else rel + "/"
        for d in sorted(dirs):
            if d in SKIP_DIRS or os.path.islink(os.path.join(root, d)):
                skipped.append(rel + d + "/")
        dirs[:] = sorted(d for d in dirs if d not in SKIP_DIRS and not os.path.islink(os.path.join(root, d)))
        items += [(rel + d, True) for d in dirs]
        for f in sorted(files):
            st = os.lstat(os.path.join(root, f))
            if not stat.S_ISREG(st.st_mode) or is_secret(f):
                skipped.append(rel + f)
                continue
            total += st.st_size
            items.append((rel + f, False))
        if total > LIMIT:
            raise Refused("that folder is larger than 5 GB")
        if len(items) > MAX_FILES:
            raise Refused("that folder has more than %d files" % MAX_FILES)
    return items, skipped, total


def send(path, out):
    """Write a file as it is, or a folder as tar.gz. The report goes to stderr, after the last byte."""
    st = os.stat(path)
    if is_secret(os.path.basename(path)):
        raise Refused("that looks like a password or key file, so it is not shared")
    h = Hashed(out)
    if stat.S_ISREG(st.st_mode):
        if st.st_size > LIMIT:
            raise Refused("that file is larger than 5 GB")
        with open(path, "rb") as f:
            while True:
                b = f.read(CHUNK)
                if not b:
                    break
                if h.bytes + len(b) > LIMIT:
                    raise Refused("that file grew past 5 GB while it was being read")
                h.write(b)
        info = {"kind": "file", "rawBytes": h.bytes, "files": 1, "skipped": [], "exec": bool(st.st_mode & 0o100)}
    elif stat.S_ISDIR(st.st_mode):
        items, skipped, total = scan(path)
        with gzip.GzipFile(fileobj=h, mode="wb", compresslevel=1, mtime=0) as gz, \
                tarfile.open(fileobj=gz, mode="w|", format=tarfile.PAX_FORMAT) as tar:
            for rel, _ in items:
                tar.add(os.path.join(path, rel), arcname=rel, recursive=False)
        info = {"kind": "folder", "rawBytes": total, "files": sum(not d for _, d in items), "skipped": skipped[:20], "skippedCount": len(skipped),
                "entries": [r + "/" if d else r for r, d in items[:500]]}
    else:
        raise Refused("only files and folders can be shared")
    out.flush()
    info.update(name=os.path.basename(path), bytes=h.bytes, sha256=h.sha.hexdigest())
    sys.stderr.write("\nSHARE " + json.dumps(info) + "\n")


# --- receiving --------------------------------------------------------------
def unpack(archive, into):
    total = count = 0
    with tarfile.open(archive, "r:gz") as tar:
        for m in tar:
            parts = m.name.rstrip("/").split("/")
            if m.name.startswith("/") or any(p in ("", ".", "..", ".git") for p in parts) or not (m.isreg() or m.isdir()):
                raise Refused("the shared folder contains something unexpected; nothing was copied")
            total += m.size
            count += 1
            if total > LIMIT or count > MAX_FILES:
                raise Refused("the shared folder is too large; nothing was copied")
            # Only plain files and folders are ever created here, so no link can lead out of `into`.
            target = os.path.join(into, *parts)
            if m.isdir():
                os.makedirs(target, exist_ok=True)
                continue
            os.makedirs(os.path.dirname(target), exist_ok=True)
            with tar.extractfile(m) as src, open(target, "xb") as dst:
                shutil.copyfileobj(src, dst, CHUNK)
            os.chmod(target, 0o755 if m.mode & 0o100 else 0o644)
            os.utime(target, (m.mtime, m.mtime))


def free_name(folder, name, is_file):
    stem, ext = os.path.splitext(name) if is_file else (name, "")
    for i in range(2, 1000):
        n = "%s-%d%s" % (stem, i, ext)
        if not os.path.lexists(os.path.join(folder, n)):
            return n
    raise Refused("too many copies of that name already")


def receive(folder, meta, src):
    """Copy one item into folder. It appears there complete and checked, or not at all."""
    name, kind, size = meta.get("name"), meta.get("kind"), meta.get("bytes")
    mode = meta.get("ifExists", "ask")
    if not good_name(name) or name == ".git" or kind not in ("file", "folder") or not isinstance(size, int) or not 0 <= size <= LIMIT * 2:
        raise Refused("that item cannot be copied here")
    if not os.path.isdir(folder):
        raise Refused("that folder no longer exists")
    target = os.path.join(folder, name)
    if os.path.lexists(target):
        if mode == "both":
            name = free_name(folder, name, kind == "file")
            target = os.path.join(folder, name)
        elif mode == "replace" and kind == "file" and os.path.isfile(target) and not os.path.islink(target):
            pass
        elif mode == "replace":
            raise Refused("only a file can be replaced by a file; keep both instead")
        else:
            sys.stderr.write("there is already something called %s here\n" % name)
            sys.exit(EXISTS)
    if shutil.disk_usage(folder).free < size + int(meta.get("rawBytes") or 0) + FREE_RESERVE:
        raise Refused("there is not enough free space on this server")
    owner = os.stat(folder)
    tmp = tempfile.mkdtemp(prefix=".share-", dir=folder)
    try:
        data = os.path.join(tmp, "data")
        with open(data, "wb") as f:
            h, left = Hashed(f), size
            while left:
                b = src.read(min(CHUNK, left))
                if not b:
                    raise Refused("the copy stopped before it was complete; nothing was changed")
                h.write(b)
                left -= len(b)
            f.flush()
            os.fsync(f.fileno())
        if h.sha.hexdigest() != meta.get("sha256"):
            raise Refused("the copy did not match the original; nothing was changed")
        if kind == "folder":
            made = os.path.join(tmp, "out")
            os.mkdir(made)
            unpack(data, made)
            os.chmod(made, 0o755)
        else:
            made = data
            os.chmod(made, 0o755 if meta.get("exec") else 0o644)
        if os.geteuid() == 0:   # belong to whoever owns the folder, not to root
            os.chown(made, owner.st_uid, owner.st_gid)
            for root, dirs, files in os.walk(made):
                for n in dirs + files:
                    os.chown(os.path.join(root, n), owner.st_uid, owner.st_gid)
        if kind == "file" and mode != "replace":
            os.link(made, target)   # unlike rename, fails if the name was taken meanwhile
        elif kind == "folder" and os.path.lexists(target):
            raise Refused("that name was just taken; try again")
        else:
            os.rename(made, target)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    print(json.dumps({"name": name, "path": target}))


# --- looking around ---------------------------------------------------------
def listing(base, rel):
    top, root = inside(base, rel), os.path.realpath(base)
    if not os.path.isdir(top):
        raise Refused("that is not a folder")
    def row(e, name):
        st = e.stat(follow_symlinks=False)
        d = stat.S_ISDIR(st.st_mode)
        return {"name": name, "dir": d, "bytes": None if d else st.st_size, "at": int(st.st_mtime)}
    def usable(e):
        return e.name.isprintable() and not e.is_symlink() and (e.is_dir(follow_symlinks=False) or e.is_file(follow_symlinks=False))
    rows = [row(e, e.name) for e in os.scandir(top) if usable(e) and e.name not in SKIP_DIRS and not is_secret(e.name)]
    rows.sort(key=lambda r: (not r["dir"], r["name"].lower()))
    recent = []
    if top == root:   # what was just written is usually what someone came for
        stack, seen, stop = [(top, "")], 0, time.time() + 4
        while stack and seen < 30_000 and time.time() < stop:
            d, pre = stack.pop()
            try: entries = list(os.scandir(d))
            except OSError: continue
            for e in entries:
                seen += 1
                if not usable(e) or e.name in SKIP_DIRS: continue
                if e.is_dir(follow_symlinks=False): stack.append((e.path, pre + e.name + "/"))
                elif not is_secret(e.name): recent.append(row(e, pre + e.name))
        recent.sort(key=lambda r: -r["at"])
    print(json.dumps({"entries": rows[:500], "more": max(0, len(rows) - 500), "recent": recent[:8]}))


# --- the request box --------------------------------------------------------
def box(*parts):
    return os.path.join(SPOOL, *parts)


def make_box():
    for d in ("new", "taken", "done"):
        os.makedirs(box(d), mode=0o700, exist_ok=True)
    os.chmod(SPOOL, 0o700)


def put_json(path, value):
    tmp = path + ".tmp"
    with open(tmp, "w") as f:
        json.dump(value, f)
    os.rename(tmp, path)


def wait_for_requests(seconds):
    """Print the waiting requests, one JSON per line, as soon as there are any. Ends when the dashboard hangs up."""
    make_box()
    for d in ("taken", "done"):
        for n in os.listdir(box(d)):
            try:
                if time.time() - os.stat(box(d, n)).st_mtime > 86400: os.unlink(box(d, n))
            except OSError: pass
    end = time.time() + seconds
    while True:
        with open(box("alive"), "w"): pass
        found = []
        for n in sorted(os.listdir(box("new"))):
            if n.endswith(".json") and RID.match(n[:-5]):
                try:
                    os.rename(box("new", n), box("taken", n))
                    with open(box("taken", n)) as f: found.append(json.load(f))
                except (OSError, ValueError): pass
        for r in found: print(json.dumps(r))
        if found or time.time() > end: return
        ready, _, _ = select.select([sys.stdin], [], [], 0.4)
        if ready and not os.read(0, 4096): return


def request(rid):
    if not RID.match(rid): raise Refused("bad request")
    try:
        with open(box("taken", rid + ".json")) as f: return json.load(f)
    except OSError: raise Refused("that request is no longer waiting")


def ask(req):
    """Leave a request, wait for the dashboard's answer."""
    try: make_box()
    except PermissionError: sys.exit("share needs to run as root on this server")
    rid = secrets.token_hex(8)
    put_json(box("new", rid + ".json"), dict(req, id=rid))
    start, done = time.time(), box("done", rid + ".json")
    try:
        while not os.path.exists(done):
            time.sleep(0.15)
            if time.time() - start > 25 and os.path.exists(box("new", rid + ".json")):
                sys.exit("The dashboard did not answer. It may be restarting or unable to reach this server; try again in a minute.")
            if time.time() - start > 3600: sys.exit("This took longer than an hour, so it was given up.")
    finally:
        try: os.unlink(box("new", rid + ".json"))
        except OSError: pass
    with open(done) as f: answer = json.load(f)
    os.unlink(done)
    if not answer.get("ok"): sys.exit(answer.get("error") or "That did not work.")
    return answer


def human(n):
    for u in ("B", "KB", "MB"):
        if n < 1024: return "%d %s" % (n, u)
        n /= 1024
    return "%.1f GB" % n


def cli(argv):
    flags = {a for a in argv if a.startswith("--")}
    args = [a for a in argv if not a.startswith("--")]
    op, rest = (args[0], args[1:]) if args else ("help", [])
    allowed = {"put": {"--once"}, "get": {"--both", "--replace"}}.get(op, set())
    if op == "list" and not rest and not flags:
        items = ask({"op": "list"})["items"]
        if not items: print("Nothing is shared at the moment.")
        for i in items:
            print("%-40s %9s  from %-16s %s" % (i["name"] + ("/" if i["kind"] == "folder" else ""), human(i["bytes"]), i["from"], i["left"]))
    elif op == "put" and len(rest) == 1 and flags <= allowed:
        p = os.path.realpath(rest[0])
        if not os.path.exists(p): sys.exit("There is no file or folder called %s" % rest[0])
        if is_secret(os.path.basename(p)): sys.exit("That looks like a password or key file, so it is not shared.")
        a = ask({"op": "put", "path": p, "once": "--once" in flags})
        print("Shared as %s (%s), kept for 7 days." % (a["name"], human(a["bytes"])))
        if a.get("skipped"): print("Left out: " + ", ".join(a["skipped"]))
    elif op == "get" and len(rest) in (1, 2) and flags <= allowed and len(flags) < 2:
        folder = os.path.realpath(rest[1] if len(rest) == 2 else ".")
        if not os.path.isdir(folder): sys.exit("There is no folder called %s" % rest[1])
        a = ask({"op": "get", "name": rest[0].rstrip("/"), "folder": folder, "ifExists": "both" if "--both" in flags else "replace" if "--replace" in flags else "ask"})
        print("Copied to %s" % a["path"])
    elif op == "delete" and len(rest) == 1 and not flags:
        ask({"op": "delete", "name": rest[0].rstrip("/")})
        print("Deleted the shared copy of %s. The original was not touched." % rest[0])
    else:
        print(__doc__.split("\n\n")[1])
        sys.exit(0 if op in ("help",) else 2)


def wrapper(verb, args):
    def decoded(s): return json.loads(base64.b64decode(s, validate=True).decode("utf-8"))
    if verb == "file-list": listing(args[0], decoded(args[1])["path"])
    elif verb == "file-send": send(inside(args[0], decoded(args[1])["path"]), sys.stdout.buffer)
    elif verb == "file-receive":
        m = decoded(args[1])
        receive(inside(args[0], m.get("folder", "")), m, sys.stdin.buffer)
    elif verb == "share-wait": wait_for_requests(50)
    elif verb == "share-take":
        r = request(args[0])
        if r.get("op") != "put": raise Refused("bad request")
        send(r["path"], sys.stdout.buffer)
    elif verb == "share-give":
        r = request(args[0])
        if r.get("op") != "get": raise Refused("bad request")
        receive(r["folder"], dict(decoded(args[1]), ifExists=r.get("ifExists", "ask")), sys.stdin.buffer)
    elif verb == "share-answer":
        request(args[0])
        put_json(box("done", args[0] + ".json"), json.loads(sys.stdin.buffer.read(4 * 1024 * 1024)))
        os.unlink(box("taken", args[0] + ".json"))
    else: raise Refused("denied")


if __name__ == "__main__":
    try:
        if len(sys.argv) > 2 and sys.argv[1] == "--wrapper": wrapper(sys.argv[2], sys.argv[3:])
        else: cli(sys.argv[1:])
    except Refused as e:
        sys.stderr.write(str(e) + "\n")
        sys.exit(1)
    except KeyboardInterrupt:
        sys.exit(130)
    except OSError as e:
        sys.stderr.write("%s\n" % (e.strerror or e))
        sys.exit(1)
