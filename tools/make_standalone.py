#!/usr/bin/env python3
"""Compatibility shim: the builder now lives in datacanvas/standalone.py (`datacanvas build ...`).

Board scripts that do `sys.path.insert(0, '.../Data-Canvas/tools'); from make_standalone import ...`
keep working unchanged.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from datacanvas.standalone import *          # noqa: E402,F401,F403
from datacanvas.standalone import main       # noqa: E402

if __name__ == '__main__':
    main()
