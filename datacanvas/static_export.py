"""`datacanvas static`: turn a board (.json or standalone .html) into a static, non-interactive .html page.

Plots become PNG images and notes plain HTML, with no JavaScript, so the page opens anywhere: mail apps,
phones, file previews. The board is rendered by the app itself in headless Chrome/Chromium (the same
code as the "Export Static HTML" button), driven over the DevTools protocol with the standard library only.

  datacanvas static board.html                  -> board_static.html next to it
  datacanvas static board.json -o page.html
"""
import argparse, base64, json, os, shutil, socket, struct, subprocess, sys, tempfile, time, urllib.request
from pathlib import Path

from . import __version__

BROWSERS = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'chrome',
            '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
            '/Applications/Chromium.app/Contents/MacOS/Chromium']


def find_browser():
    for b in [os.environ.get('DATACANVAS_CHROME')] + BROWSERS:
        if b and (shutil.which(b) or Path(b).is_file()):
            return shutil.which(b) or b
    sys.exit('datacanvas static: needs Chrome or Chromium (set DATACANVAS_CHROME to its path); '
             'or use the "Export Static HTML" button in the app.')


class DevTools:
    """Just enough of a WebSocket client (RFC 6455) to send DevTools commands and read the replies."""

    def __init__(self, ws_url):
        host_port, path = ws_url[len('ws://'):].split('/', 1)
        host, port = host_port.split(':')
        self.sock = socket.create_connection((host, int(port)), timeout=300)
        key = base64.b64encode(os.urandom(16)).decode()
        self.sock.sendall((f'GET /{path} HTTP/1.1\r\nHost: {host_port}\r\nUpgrade: websocket\r\n'
                           f'Connection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n').encode())
        resp = b''
        while b'\r\n\r\n' not in resp:
            resp += self.sock.recv(4096)
        if b' 101 ' not in resp.split(b'\r\n', 1)[0]:
            raise RuntimeError('DevTools handshake failed: ' + resp.split(b'\r\n', 1)[0].decode())
        self.buf = resp.split(b'\r\n\r\n', 1)[1]
        self.next_id = 0

    def _read(self, n):
        while len(self.buf) < n:
            chunk = self.sock.recv(1 << 20)
            if not chunk:
                raise RuntimeError('DevTools connection closed')
            self.buf += chunk
        out, self.buf = self.buf[:n], self.buf[n:]
        return out

    def _send(self, text):
        data = text.encode()
        head = bytes([0x81])
        n = len(data)
        head += bytes([0x80 | n]) if n < 126 else (bytes([0x80 | 126]) + struct.pack('>H', n) if n < 65536
                                                  else bytes([0x80 | 127]) + struct.pack('>Q', n))
        mask = os.urandom(4)
        self.sock.sendall(head + mask + bytes(b ^ mask[i % 4] for i, b in enumerate(data)))

    def _recv(self):
        parts = []
        while True:
            b0, b1 = self._read(2)
            n = b1 & 0x7f
            if n == 126:
                n = struct.unpack('>H', self._read(2))[0]
            elif n == 127:
                n = struct.unpack('>Q', self._read(8))[0]
            payload = self._read(n)
            if b0 & 0x0f in (0x1, 0x0):
                parts.append(payload)
                if b0 & 0x80:
                    return json.loads(b''.join(parts))

    def call(self, method, **params):
        self.next_id += 1
        self._send(json.dumps({'id': self.next_id, 'method': method, 'params': params}))
        while True:
            msg = self._recv()
            if msg.get('id') == self.next_id:
                if 'error' in msg:
                    raise RuntimeError(f"{method}: {msg['error']}")
                return msg['result']

    def evaluate(self, expr, timeout=300):
        r = self.call('Runtime.evaluate', expression=expr, awaitPromise=True, returnByValue=True, timeout=timeout * 1000)
        if 'exceptionDetails' in r:
            raise RuntimeError(r['exceptionDetails'].get('exception', {}).get('description') or str(r['exceptionDetails']))
        return r['result'].get('value')


READY_JS = """(() => {
  if (!window.__dataCanvasBuildStaticHtml) return -1;
  if (window.MathJax && !MathJax.tex2svg) return 0;   // wait for the math renderer
  const blocks = document.querySelectorAll('#bulletinBoard > [data-type]');
  const plots = document.querySelectorAll('#bulletinBoard > [data-type="plot"]');
  const drawn = document.querySelectorAll('#bulletinBoard > [data-type="plot"] .plot-container canvas');
  return blocks.length && drawn.length >= plots.length ? blocks.length : 0;
})()"""


def render_static(board, out, width=1600, timeout=180):
    from .cli import board_state_of
    from .standalone import build_html
    browser = find_browser()
    with tempfile.TemporaryDirectory(prefix='datacanvas-static-') as tmp:
        page = Path(tmp) / 'board.html'
        page.write_text(build_html(board_state_of(board)), encoding='utf-8')   # .json or .html -> standalone page
        profile = Path(tmp) / 'profile'
        proc = subprocess.Popen([browser, '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
                                 '--remote-debugging-port=0', f'--user-data-dir={profile}', f'--window-size={width},1200',
                                 page.as_uri()], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            port_file = profile / 'DevToolsActivePort'
            t0 = time.time()
            while not port_file.is_file() or len(port_file.read_text().split()) < 2:
                if time.time() - t0 > 30 or proc.poll() is not None:
                    sys.exit('datacanvas static: the browser did not start')
                time.sleep(0.1)
            port = port_file.read_text().split()[0]
            targets = json.load(urllib.request.urlopen(f'http://127.0.0.1:{port}/json/list'))
            dt = DevTools(next(t for t in targets if t['type'] == 'page')['webSocketDebuggerUrl'])
            last, stable = None, 0
            t0 = time.time()
            while stable < 3:               # the block count must hold for ~1.5 s with every plot drawn
                n = dt.evaluate(READY_JS)
                stable = stable + 1 if n and n > 0 and n == last else 0
                last = n
                if time.time() - t0 > timeout:
                    sys.exit('datacanvas static: the board did not finish rendering')
                time.sleep(0.5)
            html = dt.evaluate('window.__dataCanvasBuildStaticHtml()', timeout=timeout)
        finally:
            proc.terminate()
            try:
                proc.wait(10)
            except subprocess.TimeoutExpired:
                proc.kill()
    Path(out).write_text(html, encoding='utf-8')
    return last, len(html)


def main(argv=None, prog='datacanvas static'):
    ap = argparse.ArgumentParser(prog=prog, description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('board', help='board .json, or a standalone .html made by Data Canvas')
    ap.add_argument('-o', '--output', help='output .html (default: <board>_static.html next to the input)')
    ap.add_argument('--width', type=int, default=1600, help='browser width in px used to lay out the plots (default %(default)s)')
    a = ap.parse_args(argv)
    board = Path(a.board).expanduser().resolve()
    if not board.is_file():
        sys.exit(f'datacanvas static: no such file: {board}')
    out = Path(a.output).expanduser() if a.output else board.with_name(board.stem + '_static.html')
    n, size = render_static(board, out, a.width)
    print(f'wrote {out}: {n} blocks, {size / 1e6:.1f} MB (static, no JavaScript)')
