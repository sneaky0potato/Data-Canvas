"""Data Canvas: a local board of interactive plots, notes, images and 2D maps.

The web app (index.html, script.js, styles.css, vendor/) lives at the repository root so it still
opens straight from a checkout or GitHub Pages; a built wheel carries a copy under datacanvas/web/.
"""
from pathlib import Path

__version__ = '0.2.0'

_here = Path(__file__).resolve().parent
APP = _here / 'web' if (_here / 'web' / 'index.html').is_file() else _here.parent
