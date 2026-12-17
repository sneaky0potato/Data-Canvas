#!/usr/bin/env python3
"""Build a single, self-contained, read-only Data Canvas page.

  # from a board exported with "Export Board File"
  datacanvas build board.json -o page.html          (or: python3 tools/make_standalone.py ...)

  # straight from notes + xmgrace projects (one plot block per graph, two per row)
  datacanvas build --title "My results" --md notes.md a.agr b.agr -o page.html

Mirrors buildStandaloneHtml() / parseAgrFile() in script.js -- keep them in step.
The page needs no server: CSS, uPlot, marked, DOMPurify, script.js and the data are inlined.
"""
import argparse, base64, json, mimetypes, re, sys
from pathlib import Path

from . import APP
# Shown only where JavaScript is off (mail-app and file previews). Mirrored in script.js.
NOSCRIPT = ('<noscript><div style="max-width:640px;margin:32px auto;padding:20px 24px;background:#fff8e1;'
            'border:1px solid #f0c36d;border-radius:8px;font:16px/1.5 system-ui,sans-serif;color:#333">'
            '<b>This board needs JavaScript to show its plots and notes.</b><br>'
            'Your mail app or file preview has it switched off. Download the file and open it in a web '
            'browser (Chrome, Firefox, Safari or Edge).</div></noscript>')
GRACE_COLORS = ['#ffffff', '#000000', '#ff0000', '#00ff00', '#0000ff', '#ffff00', '#bc8f8f', '#dcdcdc',
                '#9400d3', '#00ffff', '#ff00ff', '#ffa500', '#7221bc', '#670748', '#40e0d0', '#008b00']
GRACE_DASH = {1: 'solid', 2: 'dot', 3: 'dash', 4: 'longdash', 5: 'dashdot', 6: 'longdashdot'}
COLORWAY = ['#1f77b4', '#d62728', '#2ca02c', '#9467bd', '#ff7f0e', '#17becf', '#8c564b', '#e377c2']
GREEK = dict(a='α', b='β', g='γ', d='δ', e='ε', h='η', l='λ', m='μ', n='ν', p='π', r='ρ', s='σ', t='τ',
             w='ω', f='φ', c='χ', q='θ', D='Δ', G='Γ', W='Ω', S='Σ', F='Φ')


def grace_to_text(s):
    s = re.sub(r'\\#\{5e\}', '⊥', s or '', flags=re.I)          # Symbol-font 0x5e
    s = re.sub(r'\\c([A-Za-z])\\C', lambda m: 'Å' if m.group(1) == 'E' else m.group(1), s)
    s = re.sub(r'\\x([A-Za-z])', lambda m: GREEK.get(m.group(1), m.group(1)), s)
    s = re.sub(r'\\s(.*?)\\N', r'_\1', s)
    s = re.sub(r'\\S(.*?)\\N', r'^\1', s)
    s = re.sub(r'\\f\{[^}]*\}|\\[fN]', '', s)
    return re.sub(r'\\(.)', r'\1', s).strip()


def grace_legend_pos(gr):
    """Grace legend corner (view or world coords) -> {x, y} fraction of the plot area; mirrors graceLegendPos()."""
    if not gr.get('legend') or not gr.get('legend_on', True):     # legend off in Grace: no position to keep
        return 'tr'
    lx, ly = gr['legend']
    if gr.get('legend_loc') == 'world':
        w = gr['world']
        if not all(k in w for k in ('xmin', 'xmax', 'ymin', 'ymax')) or w['xmax'] <= w['xmin'] or w['ymax'] <= w['ymin']:
            return 'tr'
        fx, fy = (lx - w['xmin']) / (w['xmax'] - w['xmin']), (w['ymax'] - ly) / (w['ymax'] - w['ymin'])
    else:
        vx0, vy0, vx1, vy1 = gr.get('view') or (0.15, 0.15, 1.15, 0.85)
        if not (vx1 > vx0 and vy1 > vy0):
            return 'tr'
        fx, fy = (lx - vx0) / (vx1 - vx0), (vy1 - ly) / (vy1 - vy0)
    c = lambda v: round(max(0.0, min(1.0, v)), 4)
    return dict(x=c(fx), y=c(fy))


def parse_agr(path):
    """-> (datasets {name: {headers, rows}}, plots [plotConfig]) exactly as parseAgrFile() in script.js."""
    base = Path(path).stem
    graphs = {}
    graph = lambda g: graphs.setdefault(g, dict(sets={}, title='', xlabel='', ylabel='', world={}, view=None, legend=None, legend_loc='view', legend_on=True))
    sset = lambda g, s: graph(g)['sets'].setdefault(s, dict(legend='', color=None, dash='solid', width=2, rows=[]))
    cur_g, target, pending = 0, None, None
    for line in Path(path).read_text(errors='ignore').splitlines():
        if (m := re.match(r'^@with g(\d+)', line, re.I)): cur_g = int(m[1]); continue
        if (m := re.match(r'^@target G(\d+)\.S(\d+)', line, re.I)): target = sset(int(m[1]), int(m[2])); continue
        if target is not None:
            if re.match(r'^@type', line, re.I): continue
            if line.strip() == '&': target = None; continue
            v = line.split()
            try:
                target['rows'].append([float(v[0]), float(v[1])])
            except (ValueError, IndexError):
                pass
            continue
        if (m := re.match(r'^@\s+s(\d+)\s+legend\s+"(.*)"', line, re.I)): sset(cur_g, int(m[1]))['legend'] = grace_to_text(m[2]); continue
        if (m := re.match(r'^@\s+s(\d+)\s+line color\s+(\d+)', line, re.I)):
            sset(cur_g, int(m[1]))['color'] = GRACE_COLORS[int(m[2])] if int(m[2]) < len(GRACE_COLORS) else None; continue
        if (m := re.match(r'^@\s+s(\d+)\s+line linestyle\s+(\d+)', line, re.I)): sset(cur_g, int(m[1]))['dash'] = GRACE_DASH.get(int(m[2]), 'solid'); continue
        if (m := re.match(r'^@\s+s(\d+)\s+line linewidth\s+([\d.]+)', line, re.I)): sset(cur_g, int(m[1]))['width'] = max(1.0, float(m[2])); continue
        if (m := re.match(r'^@\s*world\s+([-\d.eE+]+)\s*,\s*([-\d.eE+]+)\s*,\s*([-\d.eE+]+)\s*,\s*([-\d.eE+]+)', line, re.I)):
            graph(cur_g)['world'].update(xmin=float(m[1]), ymin=float(m[2]), xmax=float(m[3]), ymax=float(m[4])); continue
        if (m := re.match(r'^@\s*world\s+(xmin|xmax|ymin|ymax)\s+([-\d.eE+]+)', line, re.I)):
            graph(cur_g)['world'][m[1].lower()] = float(m[2]); continue
        if (m := re.match(r'^@\s*view\s+([-\d.eE+]+)\s*,\s*([-\d.eE+]+)\s*,\s*([-\d.eE+]+)\s*,\s*([-\d.eE+]+)', line, re.I)):
            graph(cur_g)['view'] = [float(m[i]) for i in range(1, 5)]; continue
        if (m := re.match(r'^@\s+legend\s+loctype\s+(\w+)', line, re.I)): graph(cur_g)['legend_loc'] = m[1].lower(); continue
        if (m := re.match(r'^@\s+legend\s+(on|off)\s*$', line, re.I)): graph(cur_g)['legend_on'] = m[1].lower() == 'on'; continue
        if (m := re.match(r'^@\s+legend\s+([-\d.eE+]+)\s*,\s*([-\d.eE+]+)', line, re.I)):
            graph(cur_g)['legend'] = [float(m[1]), float(m[2])]; continue
        if (m := re.match(r'^@\s+title\s+"(.+)"', line, re.I)): graph(cur_g)['title'] = grace_to_text(m[1]); continue
        if (m := re.match(r'^@\s+xaxis\s+label\s+"(.+)"', line, re.I)): graph(cur_g)['xlabel'] = grace_to_text(m[1]); continue
        if (m := re.match(r'^@\s+yaxis\s+label\s+"(.+)"', line, re.I)): graph(cur_g)['ylabel'] = grace_to_text(m[1]); continue
        if re.match(r'^@with string', line, re.I): pending = {'rot': 0}; continue
        if pending and (m := re.match(r'^@\s+string rot\s+(\d+)', line, re.I)): pending['rot'] = int(m[1]); continue
        if pending and (m := re.match(r'^@\s+string def\s+"(.*)"', line, re.I)):
            g, text = graph(cur_g), grace_to_text(m[1])
            if pending['rot'] == 90:
                g['ylabel'] = g['ylabel'] or text
            else:
                g['title'] = g['title'] or text
            pending = None
    datasets, plots = {}, []
    for g, gr in graphs.items():
        traces = []
        for k, (s, st) in enumerate(gr['sets'].items()):
            if not st['rows']:
                continue
            name = f"{base} G{g}.S{s}" + (f" — {st['legend']}" if st['legend'] else '')
            datasets[name] = dict(headers=[gr['xlabel'] or 'x', st['legend'] or f'S{s}'], rows=st['rows'])
            traces.append(dict(filename=name, xColIndex=0, yColIndex=1, plotType='lines', label=st['legend'] or f'S{s}',
                               style=dict(color=st['color'] or COLORWAY[k % len(COLORWAY)], width=min(st['width'], 3), dash=st['dash']),
                               marker=dict(symbol='circle', size=5), showLine=True, showMarker=False))
        w = gr['world']
        rng = lambda a, b: [w[a], w[b]] if a in w and b in w and w[b] > w[a] else None
        if traces:
            plots.append(dict(traces=traces, plotTitle=gr['title'], xAxisTitle=gr['xlabel'], yAxisTitle=gr['ylabel'],
                              settingsVisible=False, showLegend=True, savePngDpi=300,
                              xRange=rng('xmin', 'xmax'), yRange=rng('ymin', 'ymax'), legendPos=grace_legend_pos(gr)))
    if not plots:
        sys.exit(f'no data sets in {path}')
    return datasets, plots


MEDIA_EXT = {'.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
             '.svg': 'image/svg+xml', '.webp': 'image/webp', '.mp4': 'video/mp4', '.webm': 'video/webm'}


def media_entry(path):
    """-> (name, {mime, dataUrl}) for a media block: board['uploadedMedia'][name] = entry and a block
    dict(type='media', media=name, caption='...', blockTitle=..., style=...)."""
    path = Path(path)
    mime = MEDIA_EXT.get(path.suffix.lower()) or mimetypes.guess_type(path.name)[0] or 'application/octet-stream'
    return path.name, dict(mime=mime, dataUrl=f'data:{mime};base64,' + base64.b64encode(path.read_bytes()).decode())


def board_from_sources(title, md_files, agr_files):
    """Text blocks full width on top, then plots two per row."""
    blocks, data, top = [], {}, 20
    for md in md_files:
        text = Path(md).read_text()
        h = max(260, min(1400, 22 * (text.count('\n') + 4)))
        blocks.append(dict(type='text', blockTitle=Path(md).stem, content=text, isEditingMode=False,
                           style=dict(left='20px', top=f'{top}px', width='1330px', height=f'{h}px', zIndex='10')))
        top += h + 30
    col, media = 0, {}
    for agr in agr_files:
        if Path(agr).suffix.lower() in MEDIA_EXT:
            name, media[name] = media_entry(agr)
            blocks.append(dict(type='media', blockTitle=name, media=name, caption='',
                               style=dict(left=f'{20 + col * 680}px', top=f'{top}px', width='650px', height='550px', zIndex='10')))
            col = 1 - col
            if col == 0:
                top += 580
            continue
        ds, plots = parse_agr(agr)
        data.update(ds)
        for p in plots:
            blocks.append(dict(type='plot', blockTitle=p['plotTitle'] or Path(agr).name, plotConfig=p,
                               style=dict(left=f'{20 + col * 680}px', top=f'{top}px', width='650px', height='550px', zIndex='10')))
            col = 1 - col
            if col == 0:
                top += 580
    return dict(boardName=title, uploadedData=data, uploadedMedia=media, blocks=blocks)


def build_html(state):
    index = (APP / 'index.html').read_text()
    asset = lambda p: (APP / p).read_text()
    inline_js = lambda js: re.sub(r'</script', r'<\\/script', js, flags=re.I)
    board_json = json.dumps(state, separators=(',', ':')).replace('<', '\\u003c')
    name = re.sub(r'[<&]', '', state.get('boardName') or 'Data Canvas')
    html = re.sub(r'<title>[^<]*</title>', lambda m: f'<title>{name}</title>', index, count=1, flags=re.I)
    # Baked in, not left to script.js: mail apps and file previews show HTML with JavaScript off,
    # and must get the title and a pointer to a browser rather than an empty editor.
    html = html.replace('<body>', f'<body class="dc-readonly">\n{NOSCRIPT}', 1)
    html = html.replace('<h1>Data Canvas</h1>', f'<h1>{name}</h1>', 1)
    html = re.sub(r'<link rel="stylesheet" href="([^"]+)">', lambda m: f'<style>\n{asset(m[1])}\n</style>', html)
    html = re.sub(r'<script defer src="script\.js"></script>',
                  lambda m: f'<script>window.__DATA_CANVAS_EMBEDDED__ = {board_json};</script>\n'
                            f'<script>\n{inline_js(asset("script.js"))}\n</script>', html)
    html = re.sub(r'<script defer src="([^"]+)"></script>', lambda m: f'<script>\n{inline_js(asset(m[1]))}\n</script>', html)
    return html


def main(argv=None, prog=None):
    ap = argparse.ArgumentParser(prog=prog, description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('inputs', nargs='+', help='one board .json, or .agr / image / video files')
    ap.add_argument('--md', action='append', default=[], help='markdown file for a text block (repeatable, shown first)')
    ap.add_argument('--title', default='Data Canvas', help='page / board title')
    ap.add_argument('-o', '--output', required=True)
    a = ap.parse_args(argv)
    if len(a.inputs) == 1 and a.inputs[0].endswith('.json'):
        state = json.loads(Path(a.inputs[0]).read_text())
        state.setdefault('uploadedData', {})
    else:
        state = board_from_sources(a.title, a.md, a.inputs)
    html = build_html(state)
    Path(a.output).write_text(html)
    print(f'wrote {a.output}: {len(state["blocks"])} blocks, {len(state["uploadedData"])} datasets, {len(html) / 1e6:.2f} MB')


if __name__ == '__main__':
    main()
