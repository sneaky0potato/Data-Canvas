"""`datacanvas` command: serve the app on localhost and open it in the browser.

  datacanvas                       open the app (starts a background server if none is running)
  datacanvas a.agr b.dat fig.png   open it with these files already imported (like the Upload box)
  datacanvas board.json            open a board file; Save (or Ctrl+S) writes your changes back into it
  datacanvas page.html             same for a standalone page made by Data Canvas (it stays a shareable page);
                                   --view opens it read-only instead
  datacanvas build ... -o x.html   build a standalone page (see `datacanvas build -h`)
  datacanvas static board.html     a static copy (plots as images, no JavaScript) that opens anywhere
  datacanvas status | stop

The port is fixed (default 8765) on purpose: saved boards live in the browser's localStorage, which
is keyed by origin, so a different port each time would show an empty board list.
"""
import argparse, datetime, http.server, json, mimetypes, os, re, secrets, signal, socketserver, subprocess, sys, time
import urllib.error, urllib.parse, urllib.request, webbrowser
from pathlib import Path

from . import APP, __version__

DEFAULT_PORT = int(os.environ.get('DATACANVAS_PORT', 8765))
STATE_DIR = Path(os.environ.get('XDG_STATE_HOME', Path.home() / '.local' / 'state')) / 'datacanvas'
STATE_FILE = STATE_DIR / 'server.json'            # {pid, port, secret}; 0600, the secret gates /__register
LOG_FILE = STATE_DIR / 'server.log'
TOKENS_FILE = STATE_DIR / 'tokens.json'           # load tokens survive a server restart, so a reload still saves
BACKUP_DIR = STATE_DIR / 'backups'                # the previous version of every file a Save overwrites
BACKUPS_KEPT = 20
EMBED_RE = re.compile(r'<script>window\.__DATA_CANVAS_EMBEDDED__ = (\{.*?\});</script>', re.S)


def is_board_file(path):
    """A board .json, or a standalone page made by Data Canvas: both open editable and Save writes them back."""
    p = Path(path)
    if p.suffix.lower() == '.json':
        return True
    if p.suffix.lower() in ('.html', '.htm'):
        with open(p, errors='ignore') as fh:
            return '__DATA_CANVAS_EMBEDDED__' in fh.read(4 << 20)
    return False


def board_state_of(path):
    """-> board state dict from a .json or a standalone .html."""
    text = Path(path).read_text()
    if Path(path).suffix.lower() == '.json':
        return json.loads(text)
    m = EMBED_RE.search(text)
    if not m:
        raise ValueError('no Data Canvas board embedded in ' + Path(path).name)
    return json.loads(m.group(1))


def file_version(path):
    """Changes whenever the file is rewritten (a Save, a rebuild, an edit): guards against stale tabs."""
    st = Path(path).stat()
    return f'{st.st_mtime_ns}-{st.st_size}'


def save_board(path, state):
    """Write state back to path (.json as exported, .html rebuilt as a standalone page); back up the old one."""
    from .standalone import build_html
    path = Path(path)
    if not isinstance(state, dict) or not isinstance(state.get('blocks'), list):
        raise ValueError('not a board state')
    body = build_html(state) if path.suffix.lower() in ('.html', '.htm') else json.dumps(state)
    if path.exists():
        BACKUP_DIR.mkdir(parents=True, exist_ok=True)
        stamp = datetime.datetime.now().strftime('%Y%m%d-%H%M%S')
        (BACKUP_DIR / f'{path.name}.{stamp}').write_bytes(path.read_bytes())
        old = sorted(BACKUP_DIR.glob(path.name + '.*'))
        for f in old[:-BACKUPS_KEPT]:
            f.unlink()
    tmp = path.with_name(f'.{path.name}.datacanvas-tmp')
    tmp.write_text(body)
    os.replace(tmp, path)                          # atomic: a crash never leaves half a board
    return len(body)
SUBCOMMANDS = ('build', 'status', 'stop', 'serve')


# ----------------------------------------------------------------------------- server

class Handler(http.server.SimpleHTTPRequestHandler):
    """The app's static files, plus files handed over by the CLI under /__preload/<token>/<i>."""
    secret = ''
    preloads = {}                                  # token -> [absolute path, ...]

    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(APP), **kw)

    def log_message(self, fmt, *args):             # quiet; errors still go to the log file
        if args and str(args[1])[:1] in '45':
            super().log_message(fmt, *args)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')   # pick up script.js edits on reload
        super().end_headers()

    def _json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = urllib.parse.urlparse(self.path).path
        if path == '/__datacanvas':
            return self._json(200, dict(app='datacanvas', version=__version__, pid=os.getpid()))
        if path.startswith('/__board/'):            # board state of a registered .json / .html
            f = self._registered(path.split('/')[2:])
            if f is None:
                return self._json(404, dict(error='unknown or expired load token'))
            try:
                return self._json(200, dict(name=Path(f).name, path=f, version=file_version(f), state=board_state_of(f)))
            except (OSError, ValueError) as e:
                return self._json(422, dict(error=str(e)))
        if path.startswith('/__preload/'):
            parts = path.split('/')[2:]
            files = self.preloads.get(parts[0]) if parts else None
            if files is None:
                return self._json(404, dict(error='unknown or expired load token'))
            if len(parts) == 1:
                return self._json(200, [dict(name=Path(f).name, url=f'/__preload/{parts[0]}/{i}')
                                        for i, f in enumerate(files)])
            try:
                f = Path(files[int(parts[1])])
                data = f.read_bytes()
            except (ValueError, IndexError, OSError) as e:
                return self._json(404, dict(error=str(e)))
            self.send_response(200)
            self.send_header('Content-Type', mimetypes.guess_type(f.name)[0] or 'application/octet-stream')
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        return super().do_GET()

    def _registered(self, parts):
        """[token, index] -> the registered absolute path, else None."""
        try:
            return self.preloads[parts[0]][int(parts[1])]
        except (KeyError, IndexError, ValueError):
            return None

    def do_POST(self):
        path = urllib.parse.urlparse(self.path).path
        if path.startswith('/__save/'):
            # The token is a secret only the page that opened the file has; on top of that, refuse
            # cross-site requests and anything that is not a board file the CLI registered.
            origin = self.headers.get('Origin')
            if origin and urllib.parse.urlparse(origin).netloc != self.headers.get('Host'):
                return self._json(403, dict(error='cross-origin save refused'))
            f = self._registered(path.split('/')[2:])
            if f is None or not is_board_file(f):
                return self._json(404, dict(error='this board is not linked to a file'))
            # A tab opened before the file was last rewritten (another tab's Save, a rebuild) must not
            # silently overwrite it: it sends the version it loaded, and a mismatch is refused unless forced.
            q = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            base = self.headers.get('X-Datacanvas-Version')
            try:
                if base and q.get('force') != ['1'] and Path(f).exists() and file_version(f) != base:
                    return self._json(409, dict(error='the file changed on disk since this tab opened it', path=f))
                state = json.loads(self.rfile.read(int(self.headers.get('Content-Length', 0))))
                n = save_board(f, state)
            except (OSError, ValueError) as e:
                return self._json(500, dict(error=str(e)))
            return self._json(200, dict(path=f, bytes=n, version=file_version(f)))
        if path != '/__register':
            return self._json(404, dict(error='not found'))
        try:
            req = json.loads(self.rfile.read(int(self.headers.get('Content-Length', 0))))
        except ValueError:
            return self._json(400, dict(error='bad json'))
        # Only the CLI knows the secret (0600 state file), so another web page cannot register files.
        if not secrets.compare_digest(str(req.get('secret', '')), self.secret):
            return self._json(403, dict(error='forbidden'))
        token = secrets.token_urlsafe(12)
        self.preloads[token] = [str(Path(p).resolve()) for p in req.get('files', [])]
        save_tokens(self.preloads)
        return self._json(200, dict(token=token))


class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def save_tokens(preloads):
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    keep = dict(list(preloads.items())[-200:])
    fd = os.open(TOKENS_FILE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, 'w') as fh:
        json.dump(keep, fh)


def serve(port, host='127.0.0.1'):
    Handler.secret = secrets.token_urlsafe(24)
    try:
        Handler.preloads = json.loads(TOKENS_FILE.read_text())
    except (OSError, ValueError):
        Handler.preloads = {}
    httpd = Server((host, port), Handler)
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    fd = os.open(STATE_FILE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, 'w') as fh:
        json.dump(dict(pid=os.getpid(), port=port, host=host, secret=Handler.secret), fh)
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    try:
        httpd.serve_forever()
    finally:
        try:
            if json.loads(STATE_FILE.read_text()).get('pid') == os.getpid():
                STATE_FILE.unlink()
        except (OSError, ValueError):
            pass


# ----------------------------------------------------------------------------- client side

def running_server():
    """-> state dict of a live server started by this user, else None."""
    try:
        st = json.loads(STATE_FILE.read_text())
        with urllib.request.urlopen(f"http://127.0.0.1:{st['port']}/__datacanvas", timeout=1) as r:
            if json.load(r).get('pid') == st['pid']:
                return st
    except (OSError, ValueError, KeyError, urllib.error.URLError):
        pass
    return None


def start_server(port, host):
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    with open(LOG_FILE, 'a') as log:
        subprocess.Popen([sys.executable, '-m', 'datacanvas', 'serve', '--port', str(port), '--host', host],
                         stdout=log, stderr=log, stdin=subprocess.DEVNULL, start_new_session=True)
    for _ in range(50):
        time.sleep(0.1)
        if (st := running_server()):
            return st
    sys.exit(f'datacanvas: server did not start on port {port} -- is the port taken? See {LOG_FILE}')


def register(st, files):
    req = urllib.request.Request(f"http://127.0.0.1:{st['port']}/__register",
                                 data=json.dumps(dict(secret=st['secret'], files=files)).encode(),
                                 headers={'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=5) as r:
        return json.load(r)['token']


def open_url(url, browser):
    print(url)
    if browser:
        webbrowser.open(url)


def cmd_open(a):
    files = [Path(f).expanduser().resolve() for f in a.files]   # the server has its own cwd
    missing = [str(f) for f in files if not f.is_file()]
    if missing:
        sys.exit('datacanvas: no such file: ' + ', '.join(missing))
    # A standalone page made by Data Canvas opens editable (Save rewrites it) unless --view; other HTML as-is.
    html = [f for f in files if f.suffix.lower() in ('.html', '.htm') and (a.view or not is_board_file(f))]
    for f in html:
        open_url(f.as_uri(), not a.no_browser)
    files = [f for f in files if f not in html]
    if html and not files:
        return
    st = running_server() or start_server(a.port, a.host)
    url = f"http://127.0.0.1:{st['port']}/"
    if files:
        url += '?load=' + register(st, [str(f) for f in files])
    open_url(url, not a.no_browser)


def cmd_status(a):
    st = running_server()
    print(f"datacanvas server running: http://127.0.0.1:{st['port']}/ (pid {st['pid']}), serving {APP}"
          if st else 'datacanvas server not running')


def cmd_stop(a):
    st = running_server()
    if not st:
        return print('datacanvas server not running')
    os.kill(st['pid'], signal.SIGTERM)
    print(f"stopped datacanvas server (pid {st['pid']})")


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    if argv[:1] == ['build']:
        from .standalone import main as build
        return build(argv[1:], prog='datacanvas build')
    if argv[:1] == ['static']:
        from .static_export import main as static
        return static(argv[1:])
    ap = argparse.ArgumentParser(prog='datacanvas', description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--version', action='version', version=f'datacanvas {__version__}')
    ap.add_argument('--port', type=int, default=DEFAULT_PORT, help='server port (default %(default)s, env DATACANVAS_PORT)')
    ap.add_argument('--host', default='127.0.0.1', help='bind address (default %(default)s: this machine only)')
    ap.add_argument('--no-browser', action='store_true', help='only print the URL (e.g. over ssh -L)')
    ap.add_argument('--view', action='store_true', help='open a standalone .html read-only instead of editable')
    if argv[:1] and argv[0] in SUBCOMMANDS:
        ap.add_argument('command', choices=SUBCOMMANDS)
        a = ap.parse_args(argv)
        if a.command == 'serve':                   # foreground; what the background launcher runs
            print(f'datacanvas: serving {APP} on http://{a.host}:{a.port}/ (Ctrl-C to stop)', flush=True)
            try:
                serve(a.port, a.host)
            except KeyboardInterrupt:
                pass
            return
        return {'status': cmd_status, 'stop': cmd_stop}[a.command](a)
    ap.add_argument('files', nargs='*', help='.agr/.dat/.csv/.txt data, images/videos, a board .json, or a standalone .html')
    cmd_open(ap.parse_args(argv))


if __name__ == '__main__':
    main()
