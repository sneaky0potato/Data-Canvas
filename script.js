// ```diagram fenced blocks in any Markdown (text blocks, captions, static export) render as inline SVG.
// One shape per line; "label" in quotes, "|" inside a label = new line; lines starting with # are comments.
//   size W H                              canvas in diagram units (default 800 400)
//   box x y w h "label" [fill]            circle cx cy r "label" [fill]
//   poly x1,y1 x2,y2 x3,y3 ... "label" [fill]
//   arrow x1 y1 x2 y2 ["label"] [color]   line x1 y1 x2 y2 ["label"] [color]
//   text x y "label" [size] [color]
function diagramSvg(src) {
    const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const label = (x, y, s, size = 13, color = '#222') => {
        if (!s) return '';
        const ls = s.split('|');
        return `<text x="${x}" y="${y - (ls.length - 1) * size * 0.6}" font-size="${size}" fill="${esc(color)}" text-anchor="middle" dominant-baseline="middle">`
            + ls.map((l, i) => `<tspan x="${x}" dy="${i ? size * 1.2 : 0}">${esc(l)}</tspan>`).join('') + '</text>';
    };
    let W = 800, H = 400; const out = [];
    for (const raw of String(src).split('\n')) {
        const line = raw.trim();
        if (!line || line.startsWith('#')) continue;
        const tok = line.match(/"[^"]*"|\S+/g);
        const q = tok.slice(1).find(t => t.startsWith('"')), lab = q ? q.slice(1, -1) : '';
        const a = tok.slice(1).filter(t => !t.startsWith('"')), n = a.map(Number);
        const ok = k => n.slice(0, k).every(Number.isFinite);
        const cmd = tok[0];
        if (cmd === 'size' && ok(2)) { [W, H] = n; }
        else if (cmd === 'box' && ok(4)) {
            const [x, y, w, h] = n;
            out.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4" fill="${esc(a[4] || '#e8eef7')}" stroke="#345" stroke-width="1.2"/>`, label(x + w / 2, y + h / 2, lab));
        } else if (cmd === 'circle' && ok(3)) {
            const [x, y, r] = n;
            out.push(`<circle cx="${x}" cy="${y}" r="${r}" fill="${esc(a[3] || '#e8eef7')}" stroke="#345" stroke-width="1.2"/>`, label(x, y, lab));
        } else if (cmd === 'poly') {
            const pts = a.filter(t => t.includes(',')).map(t => t.split(',').map(Number)).filter(p => p.every(Number.isFinite));
            if (pts.length < 3) continue;
            const fill = a.find(t => !t.includes(',')) || '#e8eef7';
            const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length, cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
            out.push(`<polygon points="${pts.map(p => p.join(',')).join(' ')}" fill="${esc(fill)}" stroke="#345" stroke-width="1.2"/>`, label(cx, cy, lab));
        } else if ((cmd === 'arrow' || cmd === 'line') && ok(4)) {
            const [x1, y1, x2, y2] = n, col = a[4] || '#345';
            out.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${esc(col)}" stroke-width="1.8"/>`);
            if (cmd === 'arrow') {
                const L = Math.hypot(x2 - x1, y2 - y1) || 1, ux = (x2 - x1) / L, uy = (y2 - y1) / L, s = 9;
                out.push(`<polygon points="${x2},${y2} ${x2 - s * ux - s * 0.5 * uy},${y2 - s * uy + s * 0.5 * ux} ${x2 - s * ux + s * 0.5 * uy},${y2 - s * uy - s * 0.5 * ux}" fill="${esc(col)}"/>`);
            }
            out.push(label((x1 + x2) / 2, (y1 + y2) / 2 - 11, lab, 12, col));
        } else if (cmd === 'text' && ok(2)) {
            out.push(label(n[0], n[1], lab, Number.isFinite(n[2]) ? n[2] : 13, a[3] || '#222'));
        } else {
            out.push(`<!-- diagram: skipped "${esc(line)}" -->`);
        }
    }
    return `<svg class="dc-diagram" width="100%" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" font-family="sans-serif">${out.join('')}</svg>`;
}
// LaTeX math in any Markdown: $...$ inline, $$...$$ (or \[...\]) display; \$ is a literal dollar.
// Math is cut out before marked (so _ and \ survive), the rest is sanitized, then MathJax
// (vendor/tex-svg-full.js, offline, no fonts) turns each piece into a self-contained inline SVG.
function mathToHtml(tex, display) {
    const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    if (window.MathJax && MathJax.tex2svg) {
        try {
            const node = MathJax.tex2svg(tex, { display });
            const svg = node.querySelector('svg');
            if (svg) {
                svg.setAttribute('role', 'img');
                svg.setAttribute('aria-label', tex);
                return display ? `<div class="dc-math dc-math-display">${svg.outerHTML}</div>`
                               : `<span class="dc-math">${svg.outerHTML}</span>`;
            }
        } catch (e) { console.error('MathJax failed on', tex, e); }
    }
    // MathJax not ready (or failed): keep the TeX, upgraded later by upgradeMath().
    const tag = display ? 'div' : 'span';
    return `<${tag} class="dc-math dc-math-pending${display ? ' dc-math-display' : ''}" data-tex="${esc(tex)}">${esc(display ? '$$' + tex + '$$' : '$' + tex + '$')}</${tag}>`;
}
function mdToHtml(md) {
    if (typeof marked === 'undefined' || typeof DOMPurify === 'undefined') throw new Error('marked/DOMPurify not loaded');
    const maths = [];
    const stash = (tex, display) => `DCMATH${maths.push([tex, display]) - 1}X`;
    // leave fenced and inline code alone
    const parts = String(md || '').split(/(```[\s\S]*?```|`[^`\n]*`)/);
    const src = parts.map((p, i) => i % 2 ? p : p
        .replace(/\$\$([\s\S]+?)\$\$/g, (_, t) => '\n\n' + stash(t.trim(), true) + '\n\n')
        .replace(/\\\[([\s\S]+?)\\\]/g, (_, t) => '\n\n' + stash(t.trim(), true) + '\n\n')
        .replace(/(^|[^\\])\$([^$\n]+?)\$/g, (_, pre, t) => pre + stash(t, false))
        .replace(/\\\$/g, '$')).join('');
    const html = DOMPurify.sanitize(marked.parse(src));
    return html.replace(/(<p>)?DCMATH(\d+)X(<\/p>)?/g, (m, p0, i, p1) => {
        const [tex, display] = maths[+i];
        const out = mathToHtml(tex, display);
        return display ? out : (p0 || '') + out + (p1 || '');
    });
}
// Re-typeset placeholders written before MathJax finished loading.
function upgradeMath(root) {
    const run = () => (root || document).querySelectorAll('.dc-math-pending').forEach(el => {
        const d = el.classList.contains('dc-math-display');
        const t = document.createElement('template');
        t.innerHTML = mathToHtml(el.dataset.tex, d);
        if (!t.content.firstChild.classList.contains('dc-math-pending')) el.replaceWith(t.content.firstChild);
    });
    if (window.MathJax && MathJax.startup && MathJax.startup.promise) MathJax.startup.promise.then(run);
}
if (typeof marked !== 'undefined') {
    marked.use({ renderer: { code(code, lang) { return lang === 'diagram' ? diagramSvg(code) : false; } } });
}

document.addEventListener('DOMContentLoaded', () => {
    const fileInput = document.getElementById('fileInput');
    const addTextBlockBtn = document.getElementById('addTextBlockBtn');
    const addPlotBlockBtn = document.getElementById('addPlotBlockBtn');
    const bulletinBoard = document.getElementById('bulletinBoard');
    const uploadedFilesListUl = document.querySelector('#uploadedFilesList ul');

    const boardNameInput = document.getElementById('boardNameInput');
    const saveBoardBtn = document.getElementById('saveBoardBtn');
    const createNewBoardBtn = document.getElementById('createNewBoardBtn');
    const loadBoardSelect = document.getElementById('loadBoardSelect');
    const loadBoardBtn = document.getElementById('loadBoardBtn');
    const deleteBoardBtn = document.getElementById('deleteBoardBtn');
    const currentBoardNameDisplay = document.getElementById('currentBoardNameDisplay');
    const exportBoardFileBtn = document.getElementById('exportBoardFileBtn');
    const importBoardFileBtn = document.getElementById('importBoardFileBtn');
    const importBoardFileInput = document.getElementById('importBoardFileInput');
    const exportStandaloneBtn = document.getElementById('exportStandaloneBtn');
    const exportStaticBtn = document.getElementById('exportStaticBtn');

    // Set by an exported standalone page: a board baked into the HTML, shown read-only.
    const EMBEDDED_BOARD = window.__DATA_CANVAS_EMBEDDED__ || null;

    let blockIdCounter = 0;
    let uploadedData = {};
    let uploadedMedia = {};          // media-block files: name -> { mime, dataUrl }

    let currentBoardName = "New Board";
    const LS_SAVED_BOARDS_LIST_KEY = 'bulletinBoard_savedBoardsList';
    const LS_BOARD_DATA_PREFIX = 'bulletinBoard_data_';

    let activeDrag = null;
    let highestZIndex = 10;
    const SNAP_TO_GRID_SIZE = 10;
    const BOARD_RIGHT_BUFFER = 20;
    const BOARD_BOTTOM_BUFFER = 100;
    const BASE_BOARD_MIN_HEIGHT = 800;
    const AXIS_COLOR = '#111';
    const GRID_COLOR = '#d9d9d9';
    const SCIENTIFIC_FONT_FAMILY = '"Times New Roman", Times, serif';
    const SCIENTIFIC_COLORWAY = [
        '#1f77b4', '#d62728', '#2ca02c', '#9467bd', '#ff7f0e',
        '#17becf', '#8c564b', '#e377c2', '#bcbd22', '#7f7f7f'
    ];

    // Canvas dash patterns (in CSS px) keyed by the same names the trace UI uses.
    const DASH_PATTERNS = {
        solid: [],
        dash: [8, 6],
        dot: [2, 4],
        dashdot: [8, 4, 2, 4],
        longdash: [16, 6],
        longdashdot: [16, 4, 2, 4]
    };

    function getScientificTraceColor(index = 0) {
        return SCIENTIFIC_COLORWAY[Math.max(0, index) % SCIENTIFIC_COLORWAY.length];
    }

    function normalizeBlockTitle(rawTitle, fallbackTitle) {
        const value = String(rawTitle || '').replace(/\s+/g, ' ').trim();
        return value || fallbackTitle;
    }

    function debounce(fn, wait = 120) {
        let timer = null;
        return (...args) => {
            clearTimeout(timer);
            timer = setTimeout(() => fn(...args), wait);
        };
    }

    // Resize the uPlot instance living inside a plot block to fill its container.
    function resizeBlockPlot(blockDiv) {
        const u = blockDiv && blockDiv._uplot;
        if (!u) return;
        const container = blockDiv.querySelector('.plot-container');
        if (!container) return;
        const width = Math.max(320, Math.floor(container.clientWidth));
        const height = Math.max(220, Math.floor(container.clientHeight));
        if (!width || !height) return;
        if (u.width !== width || u.height !== height) {
            u.setSize({ width, height });
        }
    }

    function escapeGraceText(value) {
        return String(value || '')
            .replace(/\\/g, '\\\\')
            .replace(/"/g, '\\"')
            .replace(/\r?\n/g, ' ');
    }

    function formatGraceNumber(value) {
        const numericValue = Number(value);
        if (!Number.isFinite(numericValue)) return null;
        if (Object.is(numericValue, -0)) return '0';
        return numericValue.toString();
    }

    function mapPlotlyDashToGraceLineStyle(dash = 'solid') {
        const mapping = {
            solid: 1,
            dash: 2,
            dot: 3,
            dashdot: 4,
            longdash: 5,
            longdashdot: 6
        };
        return mapping[dash] || 1;
    }

    function mapPlotlySymbolToGraceSymbol(symbol = 'circle') {
        const mapping = {
            circle: 1,
            square: 2,
            diamond: 3,
            'triangle-up': 4,
            'triangle-left': 5,
            'triangle-right': 7,
            cross: 8,
            x: 9,
            'cross-thin': 8,
            'diamond-open': 3,
            star: 10,
            'star-square': 10,
            hexagram: 10,
            pentagon: 10
        };
        return mapping[symbol] || 1;
    }

    function mapPlotlyMarkerSizeToGrace(markerSize = 5) {
        const sizeValue = Number(markerSize);
        if (!Number.isFinite(sizeValue)) return 0.75;
        return Math.max(0.2, Math.min(4, sizeValue / 6));
    }

    function downloadBlob(filename, blob) {
        const blobUrl = URL.createObjectURL(blob);
        const tempLink = document.createElement('a');
        tempLink.href = blobUrl;
        tempLink.download = filename;
        document.body.appendChild(tempLink);
        tempLink.click();
        document.body.removeChild(tempLink);
        setTimeout(() => URL.revokeObjectURL(blobUrl), 0);
    }

    function downloadTextFile(filename, content, mimeType = 'text/plain;charset=utf-8') {
        downloadBlob(filename, new Blob([content], { type: mimeType }));
    }

    function buildExperimentalAgrContent(plotConfiguration, dataByFilename, fallbackTitle = 'Plot') {
        const traceDefinitions = Array.isArray(plotConfiguration?.traces) ? plotConfiguration.traces : [];
        if (traceDefinitions.length === 0) {
            return {
                content: null,
                exportedTraceCount: 0,
                skippedTraceCount: 0,
                reason: 'No traces defined for this plot.'
            };
        }

        const exportTraces = [];
        let autoXTitle = '';
        let autoYTitle = '';
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        let skippedTraceCount = 0;

        traceDefinitions.forEach((traceDef, sourceTraceIndex) => {
            const data = dataByFilename[traceDef.filename];
            if (!data || !Array.isArray(data.rows) || !Array.isArray(data.headers)) {
                skippedTraceCount++;
                return;
            }
            if (
                traceDef.xColIndex < 0 ||
                traceDef.yColIndex < 0 ||
                traceDef.xColIndex >= data.headers.length ||
                traceDef.yColIndex >= data.headers.length
            ) {
                skippedTraceCount++;
                return;
            }

            if (!autoXTitle) autoXTitle = data.headers[traceDef.xColIndex] || '';
            if (!autoYTitle) autoYTitle = data.headers[traceDef.yColIndex] || '';

            const numericPairs = [];
            data.rows.forEach((row) => {
                const xNumber = Number(row[traceDef.xColIndex]);
                const yNumber = Number(row[traceDef.yColIndex]);
                if (!Number.isFinite(xNumber) || !Number.isFinite(yNumber)) return;
                numericPairs.push([xNumber, yNumber]);
                if (xNumber < minX) minX = xNumber;
                if (xNumber > maxX) maxX = xNumber;
                if (yNumber < minY) minY = yNumber;
                if (yNumber > maxY) maxY = yNumber;
            });

            if (numericPairs.length === 0) {
                skippedTraceCount++;
                return;
            }

            const plotType = traceDef.plotType || 'lines';
            const showLine = plotType === 'bar' ? true : traceDef.showLine !== false;
            const showMarker = (plotType === 'scatter' || plotType === 'lines+markers')
                ? traceDef.showMarker !== false
                : false;

            const lineWidthValue = Number(traceDef.style?.width);
            const markerSizeValue = Number(traceDef.marker?.size);

            exportTraces.push({
                sourceTraceIndex,
                label: normalizeBlockTitle(traceDef.label, `Trace ${sourceTraceIndex + 1}`),
                pairs: numericPairs,
                showLine,
                showMarker,
                lineWidth: Number.isFinite(lineWidthValue) ? Math.max(0.2, lineWidthValue) : 1.5,
                lineStyle: mapPlotlyDashToGraceLineStyle(traceDef.style?.dash || 'solid'),
                symbol: mapPlotlySymbolToGraceSymbol(traceDef.marker?.symbol || 'circle'),
                symbolSize: mapPlotlyMarkerSizeToGrace(Number.isFinite(markerSizeValue) ? markerSizeValue : 5)
            });
        });

        if (exportTraces.length === 0 || !Number.isFinite(minX) || !Number.isFinite(maxX) || !Number.isFinite(minY) || !Number.isFinite(maxY)) {
            return {
                content: null,
                exportedTraceCount: 0,
                skippedTraceCount,
                reason: 'No numeric XY data available to export to AGR.'
            };
        }

        if (minX === maxX) {
            minX -= 1;
            maxX += 1;
        }
        if (minY === maxY) {
            minY -= 1;
            maxY += 1;
        }

        const titleText = plotConfiguration.plotTitle || fallbackTitle || 'Plot';
        const xAxisLabelText = plotConfiguration.xAxisTitle || autoXTitle || 'X';
        const yAxisLabelText = plotConfiguration.yAxisTitle || autoYTitle || 'Y';
        const legendState = plotConfiguration.showLegend === false ? 'off' : 'on';

        const lines = [];
        lines.push('# Grace project file');
        lines.push('@version 50123');
        lines.push('@page size 792, 612');
        lines.push('@with g0');
        lines.push(`@    world ${formatGraceNumber(minX)}, ${formatGraceNumber(minY)}, ${formatGraceNumber(maxX)}, ${formatGraceNumber(maxY)}`);
        lines.push(`@    title "${escapeGraceText(titleText)}"`);
        lines.push(`@    xaxis  label "${escapeGraceText(xAxisLabelText)}"`);
        lines.push(`@    yaxis  label "${escapeGraceText(yAxisLabelText)}"`);
        lines.push('@    view 0.150000, 0.150000, 1.150000, 0.850000');
        lines.push(`@    legend ${legendState}`);
        lines.push('@    legend loctype view');
        const lp = plotConfiguration.legendPos;
        const lf = lp && typeof lp === 'object' ? lp : { tl: { x: 0.02, y: 0.03 }, bl: { x: 0.02, y: 0.7 }, br: { x: 0.65, y: 0.7 } }[lp] || { x: 0.65, y: 0.03 };
        lines.push(`@    legend ${(0.15 + lf.x * 1.0).toFixed(4)}, ${(0.85 - lf.y * 0.7).toFixed(4)}`);
        lines.push('');

        exportTraces.forEach((trace, index) => {
            lines.push(`@    s${index} on`);
            lines.push(`@    s${index} legend "${escapeGraceText(trace.label)}"`);
            lines.push(`@    s${index} line type ${trace.showLine ? 1 : 0}`);
            lines.push(`@    s${index} line linewidth ${formatGraceNumber(trace.lineWidth)}`);
            lines.push(`@    s${index} line linestyle ${trace.lineStyle}`);
            lines.push(`@    s${index} symbol ${trace.showMarker ? trace.symbol : 0}`);
            lines.push(`@    s${index} symbol size ${formatGraceNumber(trace.symbolSize)}`);
            lines.push('');
        });

        exportTraces.forEach((trace, index) => {
            lines.push(`@target G0.S${index}`);
            lines.push('@type xy');
            trace.pairs.forEach(([xValue, yValue]) => {
                const xFormatted = formatGraceNumber(xValue);
                const yFormatted = formatGraceNumber(yValue);
                if (xFormatted === null || yFormatted === null) return;
                lines.push(`${xFormatted} ${yFormatted}`);
            });
            lines.push('&');
            lines.push('');
        });

        return {
            content: lines.join('\n'),
            exportedTraceCount: exportTraces.length,
            skippedTraceCount,
            reason: null
        };
    }

    const resizeObservedBlock = debounce((block) => {
        resizeBlockPlot(block);
        updateBulletinBoardHeight();
    }, 60);

    const blockResizeObserver = typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver((entries) => {
            for (const entry of entries) {
                const block = entry.target;
                if (block._heatmapRedraw) {
                    block._heatmapResize = block._heatmapResize || debounce(block._heatmapRedraw, 60);
                    block._heatmapResize();
                    continue;
                }
                if (!block.classList.contains('plot-block')) continue;
                resizeObservedBlock(block);
            }
            updateBulletinBoardHeight();
        })
        : null;

    // ============================================================
    // uPlot rendering engine (replaces Plotly)
    // ============================================================

    // Draw a single marker symbol at a device-pixel coordinate.
    function drawMarkerSymbol(ctx, cx, cy, symbol, sizePx, color) {
        const r = sizePx / 2;
        ctx.fillStyle = color;
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(1, sizePx / 5);
        ctx.beginPath();
        switch (symbol) {
            case 'square':
                ctx.rect(cx - r, cy - r, sizePx, sizePx);
                ctx.fill();
                break;
            case 'diamond':
            case 'diamond-open':
                ctx.moveTo(cx, cy - r); ctx.lineTo(cx + r, cy);
                ctx.lineTo(cx, cy + r); ctx.lineTo(cx - r, cy);
                ctx.closePath(); ctx.fill();
                break;
            case 'triangle-up':
                ctx.moveTo(cx, cy - r); ctx.lineTo(cx + r, cy + r);
                ctx.lineTo(cx - r, cy + r); ctx.closePath(); ctx.fill();
                break;
            case 'triangle-left':
                ctx.moveTo(cx - r, cy); ctx.lineTo(cx + r, cy - r);
                ctx.lineTo(cx + r, cy + r); ctx.closePath(); ctx.fill();
                break;
            case 'triangle-right':
                ctx.moveTo(cx + r, cy); ctx.lineTo(cx - r, cy - r);
                ctx.lineTo(cx - r, cy + r); ctx.closePath(); ctx.fill();
                break;
            case 'cross':
                ctx.moveTo(cx - r, cy); ctx.lineTo(cx + r, cy);
                ctx.moveTo(cx, cy - r); ctx.lineTo(cx, cy + r);
                ctx.stroke();
                break;
            case 'x':
            case 'cross-thin':
                ctx.moveTo(cx - r, cy - r); ctx.lineTo(cx + r, cy + r);
                ctx.moveTo(cx - r, cy + r); ctx.lineTo(cx + r, cy - r);
                ctx.stroke();
                break;
            case 'circle':
            default:
                ctx.arc(cx, cy, r, 0, Math.PI * 2);
                ctx.fill();
                break;
        }
    }

    // Build the { data, series, xLabel, yLabel } model or an error reason.
    // uPlot needs a single shared x-axis, so we merge every trace's x values
    // into one sorted union and align each series to it (gaps become null).
    function buildPlotModel(plotConfiguration, dataByFilename) {
        const traceDefs = Array.isArray(plotConfiguration.traces) ? plotConfiguration.traces : [];
        if (traceDefs.length === 0) {
            return { error: 'No traces defined. Add at least one trace to render the plot.' };
        }

        const series = [];
        const xUnion = new Set();
        let xLabel = '';
        let yLabel = '';
        let skipped = 0;

        for (const traceDef of traceDefs) {
            const data = dataByFilename[traceDef.filename];
            if (!data || !Array.isArray(data.rows) || !Array.isArray(data.headers)) {
                skipped++; continue;
            }
            if (
                traceDef.xColIndex < 0 || traceDef.yColIndex < 0 ||
                traceDef.xColIndex >= data.headers.length || traceDef.yColIndex >= data.headers.length
            ) {
                skipped++; continue;
            }

            const pairs = [];
            for (const row of data.rows) {
                const xv = Number(row[traceDef.xColIndex]);
                const yv = Number(row[traceDef.yColIndex]);
                if (!Number.isFinite(xv) || !Number.isFinite(yv)) continue;
                pairs.push([xv, yv]);
                xUnion.add(xv);
            }
            if (pairs.length === 0) { skipped++; continue; }

            if (!xLabel) xLabel = data.headers[traceDef.xColIndex] || '';
            if (!yLabel) yLabel = data.headers[traceDef.yColIndex] || '';

            const plotType = traceDef.plotType || 'lines';
            const style = traceDef.style || {};
            const marker = traceDef.marker || {};
            const showLine = plotType === 'bar' ? false
                : (plotType === 'lines' ? traceDef.showLine !== false
                    : traceDef.showLine !== false);
            const showMarker = (plotType === 'scatter' || plotType === 'lines+markers')
                ? traceDef.showMarker !== false : false;

            series.push({
                pairs,
                label: normalizeBlockTitle(traceDef.label, `Trace ${series.length + 1}`),
                color: style.color || getScientificTraceColor(series.length),
                width: Number.isFinite(Number(style.width)) ? Math.max(0, Number(style.width)) : 2.2,
                dash: DASH_PATTERNS[style.dash] || [],
                symbol: marker.symbol || 'circle',
                markerSize: Number.isFinite(Number(marker.size)) ? Math.max(0, Number(marker.size)) : 5,
                // optional: minimum on-screen gap (px) between drawn markers, so dense lines+markers stay readable
                markerSpacing: Number.isFinite(Number(marker.spacing)) ? Math.max(0, Number(marker.spacing)) : 0,
                plotType,
                showLine: showLine && (Number(style.width) !== 0),
                showMarker
            });
        }

        if (series.length === 0) {
            return { error: 'No numeric XY data available to plot.', skipped };
        }

        // A series may repeat an x (scatter points with equal x, vertical line segments). uPlot allows a
        // non-decreasing x array, so each x gets as many slots as the series that repeats it most, and the
        // k-th occurrence of x in a series fills the k-th slot. (One slot per x silently dropped points.)
        const mult = new Map();
        for (const s of series) {
            const cnt = new Map();
            for (const [x] of s.pairs) cnt.set(x, (cnt.get(x) || 0) + 1);
            for (const [x, c] of cnt) if (c > (mult.get(x) || 0)) mult.set(x, c);
        }
        const xSorted = [];
        const xStart = new Map();
        for (const x of Array.from(xUnion).sort((a, b) => a - b)) {
            xStart.set(x, xSorted.length);
            for (let k = 0; k < mult.get(x); k++) xSorted.push(x);
        }

        const uData = [xSorted];
        for (const s of series) {
            const col = new Array(xSorted.length).fill(null);
            const used = new Map();
            for (const [x, y] of s.pairs) {
                const k = used.get(x) || 0;
                col[xStart.get(x) + k] = y;
                used.set(x, k + 1);
            }
            uData.push(col);
        }

        return { data: uData, series, xLabel, yLabel, skipped };
    }

    // On-canvas plugin: draws markers, title and legend so they survive PNG export.
    function annotationsPlugin(model, plotConfiguration) {
        function draw(u) {
            const ctx = u.ctx;
            const dpr = u.pxRatio || window.devicePixelRatio || 1;
            const { left, top, width, height } = u.bbox;

            // Markers (clipped to the plot area).
            ctx.save();
            ctx.beginPath();
            ctx.rect(left, top, width, height);
            ctx.clip();
            model.series.forEach((s, si) => {
                if (!s.showMarker) return;
                const yData = u.data[si + 1];
                const sizePx = s.markerSize * dpr;
                const gapPx = (s.markerSpacing || 0) * dpr;
                let lastCx = -Infinity;
                for (let i = 0; i < yData.length; i++) {
                    if (yData[i] == null) continue;
                    const cx = u.valToPos(u.data[0][i], 'x', true);
                    const cy = u.valToPos(yData[i], 'y', true);
                    if (cx < left || cx > left + width || cy < top || cy > top + height) continue;
                    if (cx - lastCx < gapPx) continue;
                    lastCx = cx;
                    drawMarkerSymbol(ctx, cx, cy, s.symbol, sizePx, s.color);
                }
            });
            ctx.restore();

            // Title, centred above the plot.
            const title = plotConfiguration.plotTitle;
            if (title) {
                ctx.save();
                ctx.fillStyle = AXIS_COLOR;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'top';
                ctx.font = `600 ${18 * dpr}px ${SCIENTIFIC_FONT_FAMILY}`;
                ctx.fillText(title, left + width / 2, 6 * dpr);
                ctx.restore();
            }

            // Legend box, top-right inside the plot area.
            if (plotConfiguration.showLegend !== false && model.series.length) {
                ctx.save();
                ctx.font = `${13 * dpr}px ${SCIENTIFIC_FONT_FAMILY}`;
                ctx.textBaseline = 'middle';
                let maxText = 0;
                for (const s of model.series) maxText = Math.max(maxText, ctx.measureText(s.label).width);
                const pad = 6 * dpr, sampleW = 22 * dpr, gap = 6 * dpr, rowH = 18 * dpr;
                const boxW = pad * 2 + sampleW + gap + maxText;
                const boxH = pad * 2 + rowH * model.series.length;
                const { x0, y0 } = legendOrigin(plotConfiguration.legendPos, left, top, width, height, boxW, boxH, 8 * dpr);
                u._legendRect = { x0, y0, boxW, boxH };      // canvas px, for legendDragPlugin

                ctx.fillStyle = 'rgba(255,255,255,0.92)';
                ctx.strokeStyle = '#333';
                ctx.lineWidth = dpr;
                ctx.beginPath();
                ctx.rect(x0, y0, boxW, boxH);
                ctx.fill();
                ctx.stroke();

                model.series.forEach((s, i) => {
                    const rowY = y0 + pad + rowH * i + rowH / 2;
                    const sx = x0 + pad;
                    if (s.showLine) {
                        ctx.strokeStyle = s.color;
                        ctx.lineWidth = Math.max(1, s.width * dpr);
                        ctx.setLineDash(s.dash.map(d => d * dpr));
                        ctx.beginPath();
                        ctx.moveTo(sx, rowY);
                        ctx.lineTo(sx + sampleW, rowY);
                        ctx.stroke();
                        ctx.setLineDash([]);
                    }
                    if (s.showMarker) {
                        drawMarkerSymbol(ctx, sx + sampleW / 2, rowY, s.symbol, s.markerSize * dpr, s.color);
                    }
                    ctx.fillStyle = AXIS_COLOR;
                    ctx.textAlign = 'left';
                    ctx.fillText(s.label, sx + sampleW + gap, rowY);
                });
                ctx.restore();
            }
        }
        return { hooks: { draw } };
    }

    // Legend placement. legendPos is a corner ('tr' default, 'tl', 'br', 'bl') or {x, y}: the box's top-left
    // corner as a fraction of the plot area (0,0 = top-left), so it lands in the same place at any size or dpi.
    const LEGEND_CORNERS = { tr: 'Top right', tl: 'Top left', br: 'Bottom right', bl: 'Bottom left' };
    function legendOrigin(pos, left, top, width, height, boxW, boxH, margin) {
        let x0, y0;
        if (pos && typeof pos === 'object' && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
            x0 = left + pos.x * width; y0 = top + pos.y * height;
        } else {
            const c = LEGEND_CORNERS[pos] ? pos : 'tr';
            x0 = c[1] === 'l' ? left + margin : left + width - boxW - margin;
            y0 = c[0] === 't' ? top + margin : top + height - boxH - margin;
        }
        // keep the whole box inside the plot area
        return { x0: Math.max(left, Math.min(x0, left + width - boxW)), y0: Math.max(top, Math.min(y0, top + height - boxH)) };
    }

    // Drag the legend box with the mouse. Capture-phase on u.root so uPlot's drag-zoom and the block drag
    // never see a press that lands on the legend. Writes plotConfiguration.legendPos (saved with the board).
    function legendDragPlugin(plotConfiguration, onMoved) {
        return {
            hooks: {
                init: [u => {
                    const toCanvas = e => {
                        const r = u.ctx.canvas.getBoundingClientRect(), dpr = u.ctx.canvas.width / r.width;
                        return { x: (e.clientX - r.left) * dpr, y: (e.clientY - r.top) * dpr, dpr };
                    };
                    const hit = e => {
                        const L = u._legendRect, p = toCanvas(e);
                        return plotConfiguration.showLegend !== false && L && p.x >= L.x0 && p.x <= L.x0 + L.boxW && p.y >= L.y0 && p.y <= L.y0 + L.boxH ? p : null;
                    };
                    u.over.addEventListener('mousemove', e => { u.over.style.cursor = hit(e) ? 'move' : ''; });
                    u.root.addEventListener('mousedown', e => {
                        const p0 = hit(e);
                        if (!p0 || e.button !== 0) return;
                        e.stopPropagation(); e.preventDefault();
                        const L0 = { ...u._legendRect };
                        u.root.classList.add('dc-legend-dragging');
                        const move = ev => {
                            const p = toCanvas(ev), { left, top, width, height } = u.bbox;
                            const x0 = Math.max(left, Math.min(L0.x0 + p.x - p0.x, left + width - L0.boxW));
                            const y0 = Math.max(top, Math.min(L0.y0 + p.y - p0.y, top + height - L0.boxH));
                            plotConfiguration.legendPos = { x: +((x0 - left) / width).toFixed(4), y: +((y0 - top) / height).toFixed(4) };
                            u.redraw(false, false);
                        };
                        const up = () => {
                            document.removeEventListener('mousemove', move);
                            document.removeEventListener('mouseup', up);
                            u.root.classList.remove('dc-legend-dragging');
                            if (onMoved) onMoved();
                        };
                        document.addEventListener('mousemove', move);
                        document.addEventListener('mouseup', up);
                    }, true);
                }]
            }
        };
    }

    // Assemble uPlot options from the model. `pxRatio` overrides device ratio for hi-res PNG export.
    function validRange(r) {
        return Array.isArray(r) && r.length === 2 && Number.isFinite(r[0]) && Number.isFinite(r[1]) && r[1] > r[0];
    }

    function buildUplotOptions(model, plotConfiguration, width, height, pxRatio) {
        const hasTitle = Boolean(plotConfiguration.plotTitle);
        // uPlot scales axis fonts by pxRatio internally, so pass plain CSS px.
        const axisFont = `13px ${SCIENTIFIC_FONT_FAMILY}`;
        const labelFont = `15px ${SCIENTIFIC_FONT_FAMILY}`;

        const uSeries = [{}];
        for (const s of model.series) {
            const cfg = {
                label: s.label,
                scale: 'y',
                spanGaps: true,
                stroke: s.showLine ? s.color : 'rgba(0,0,0,0)',
                width: s.showLine ? s.width : 0,
                dash: s.dash,
                points: { show: false }
            };
            if (s.plotType === 'bar') {
                cfg.paths = uPlot.paths.bars({ size: [0.6, Infinity] });
                cfg.fill = s.color;
                cfg.stroke = s.color;
                cfg.width = 1;
            } else if (!s.showLine) {
                cfg.paths = () => null;
            }
            uSeries.push(cfg);
        }

        const axisBase = {
            stroke: AXIS_COLOR,
            font: axisFont,
            labelFont,
            ticks: { stroke: AXIS_COLOR, width: 1, size: 6 },
            grid: { stroke: GRID_COLOR, width: 1 },
            border: { stroke: AXIS_COLOR, width: 1.4 }
        };

        return {
            width,
            height,
            pxRatio: pxRatio || undefined,
            padding: [hasTitle ? 34 : 12, 14, 8, 10],
            cursor: {
                drag: { x: true, y: true, uni: 10 },
                points: { show: false },
                // double-click: back to the "home" view (fixed .agr world ranges, else the data extent)
                bind: { dblclick: (u) => () => { resetPlotView(u, model, plotConfiguration); return null; } }
            },
            legend: { show: false },
            // Optional fixed axis ranges ([min, max]), e.g. carried over from an .agr "world", are applied
            // with setScale once the plot is ready (see homeViewPlugin), not as static scale ranges: a static
            // range cannot be zoomed back out of.
            scales: { x: { time: false }, y: {} },
            axes: [
                Object.assign({}, axisBase, {
                    label: plotConfiguration.xAxisTitle || model.xLabel || 'X'
                }),
                Object.assign({}, axisBase, {
                    scale: 'y',
                    label: plotConfiguration.yAxisTitle || model.yLabel || 'Y'
                })
            ],
            series: uSeries,
            plugins: [annotationsPlugin(model, plotConfiguration), homeViewPlugin(model, plotConfiguration), hoverPlugin(model),
                legendDragPlugin(plotConfiguration, plotConfiguration._onLegendMoved)]
        };
    }

    // Home view of a line plot: the fixed ranges if any, else the data extent (y auto-ranges to what is visible).
    function resetPlotView(u, model, plotConfiguration) {
        const xs = u.data[0];
        if (!xs || !xs.length) return;
        const xr = validRange(plotConfiguration.xRange) ? plotConfiguration.xRange : [xs[0], xs[xs.length - 1]];
        u.batch(() => {
            u.setScale('x', { min: xr[0], max: xr[1] });
            if (validRange(plotConfiguration.yRange)) u.setScale('y', { min: plotConfiguration.yRange[0], max: plotConfiguration.yRange[1] });
        });
    }

    function homeViewPlugin(model, plotConfiguration) {
        return { hooks: { ready: [u => resetPlotView(u, model, plotConfiguration)] } };
    }

    // Hover read-out: highlights the data point nearest the cursor (in screen space, over all series) and
    // lists every series' value at that x. DOM overlay only, so it never ends up in an exported PNG.
    function hoverPlugin(model) {
        let tip, ring;
        const fmt = v => (v == null || !Number.isFinite(v) ? '–' : (Math.abs(v) !== 0 && (Math.abs(v) >= 1e5 || Math.abs(v) < 1e-3) ? v.toExponential(3) : String(Number(v.toPrecision(5)))));
        const esc = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
        // value of series si nearest to index i (series on other x grids have nulls in between)
        const nearIdx = (col, i) => {
            for (let d = 0; d < col.length; d++) {
                if (i - d >= 0 && col[i - d] != null) return i - d;
                if (i + d < col.length && col[i + d] != null) return i + d;
            }
            return -1;
        };
        function update(u) {
            const { left, top } = u.cursor;
            if (left == null || left < 0 || top == null || top < 0) { tip.style.display = ring.style.display = 'none'; return; }
            const xs = u.data[0];
            let best = null;
            const xmin = u.scales.x.min, xmax = u.scales.x.max;
            for (let si = 1; si < u.data.length; si++) {
                const col = u.data[si];
                for (let i = 0; i < xs.length; i++) {
                    const y = col[i];
                    if (y == null || xs[i] < xmin || xs[i] > xmax) continue;
                    const dx = u.valToPos(xs[i], 'x') - left, dy = u.valToPos(y, 'y') - top;
                    const d2 = dx * dx + dy * dy;
                    if (!best || d2 < best.d2) best = { d2, si, i };
                }
            }
            if (!best || best.d2 > 60 * 60) { tip.style.display = ring.style.display = 'none'; return; }
            const s = model.series[best.si - 1], x = xs[best.i], y = u.data[best.si][best.i];
            const px = u.valToPos(x, 'x'), py = u.valToPos(y, 'y');
            Object.assign(ring.style, { display: 'block', left: `${px}px`, top: `${py}px`, borderColor: s.color });
            let html = `<div class="dc-tip-main"><span class="dc-tip-sw" style="background:${s.color}"></span><b>${esc(s.label)}</b><br>x = ${fmt(x)}, y = ${fmt(y)}</div>`;
            const others = model.series.map((o, k) => [o, k + 1]).filter(([o, si]) => si !== best.si && o.showLine && o.pairs.length > 2);   // skip 2-point marker lines
            if (others.length && others.length <= 12) {
                html += '<div class="dc-tip-rest">';
                for (const [o, si] of others) {
                    const j = nearIdx(u.data[si], best.i);
                    html += `<div><span class="dc-tip-sw" style="background:${o.color}"></span>${esc(o.label)}: ${j < 0 ? '–' : fmt(u.data[si][j])}</div>`;
                }
                html += '</div>';
            }
            tip.innerHTML = html;
            tip.style.display = 'block';
            const ow = u.over.clientWidth, tw = tip.offsetWidth, th = tip.offsetHeight;
            tip.style.left = `${px + 14 + tw > ow ? Math.max(0, px - 14 - tw) : px + 14}px`;
            tip.style.top = `${Math.max(0, Math.min(py - th / 2, u.over.clientHeight - th))}px`;
        }
        return {
            hooks: {
                init: [u => {
                    tip = document.createElement('div'); tip.className = 'dc-tip';
                    ring = document.createElement('div'); ring.className = 'dc-hover-ring';
                    u.over.append(tip, ring);
                    u.over.addEventListener('mouseleave', () => { tip.style.display = ring.style.display = 'none'; });
                }],
                setCursor: [update]
            }
        };
    }

    // ============================================================
    // Toast notifications (self-contained; replaces Toastify)
    // ============================================================
    let toastLayer = null;
    function showToast(message, type = 'info') {
        if (EMBEDDED_BOARD && type !== 'error') return;   // a read-only page stays quiet
        if (!toastLayer) {
            toastLayer = document.createElement('div');
            toastLayer.className = 'toast-layer';
            document.body.appendChild(toastLayer);
        }
        const toast = document.createElement('div');
        toast.className = `toast toast-${type}`;
        toast.textContent = message;
        toast.addEventListener('click', () => toast.remove());
        toastLayer.appendChild(toast);
        requestAnimationFrame(() => toast.classList.add('toast-show'));
        setTimeout(() => {
            toast.classList.remove('toast-show');
            setTimeout(() => toast.remove(), 300);
        }, 3000);
    }

    // ============================================================
    // Dataset storage: IndexedDB when available (large quota, async),
    // falling back to localStorage so it still works on file:// origins
    // where some browsers disable IndexedDB. Datasets are keyed by filename
    // and stored separately from board layouts so identical files shared
    // across boards are only stored once.
    // ============================================================
    const DATASET_DB_NAME = 'DataCanvas';
    const DATASET_STORE_NAME = 'datasets';
    const DATASET_LS_PREFIX = 'dataCanvas_dataset_';

    const datasetStore = (() => {
        let dbPromise = null;
        let useIdb = typeof indexedDB !== 'undefined';

        function open() {
            if (dbPromise) return dbPromise;
            dbPromise = new Promise((resolve, reject) => {
                let req;
                try { req = indexedDB.open(DATASET_DB_NAME, 1); }
                catch (e) { reject(e); return; }
                req.onupgradeneeded = () => req.result.createObjectStore(DATASET_STORE_NAME);
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error);
            });
            return dbPromise;
        }

        function idbOp(mode, run) {
            return open().then(db => new Promise((resolve, reject) => {
                const tx = db.transaction(DATASET_STORE_NAME, mode);
                const request = run(tx.objectStore(DATASET_STORE_NAME));
                tx.oncomplete = () => resolve(request ? request.result : undefined);
                tx.onerror = () => reject(tx.error);
                tx.onabort = () => reject(tx.error);
            }));
        }

        function lsKeys() {
            const names = [];
            for (let i = 0; i < localStorage.length; i++) {
                const key = localStorage.key(i);
                if (key && key.startsWith(DATASET_LS_PREFIX)) names.push(key.slice(DATASET_LS_PREFIX.length));
            }
            return names;
        }

        return {
            async put(name, data) {
                if (useIdb) {
                    try { await idbOp('readwrite', s => s.put(data, name)); return; }
                    catch (e) { console.warn('IndexedDB put failed, using localStorage:', e); useIdb = false; }
                }
                localStorage.setItem(DATASET_LS_PREFIX + name, JSON.stringify(data));
            },
            async get(name) {
                if (useIdb) {
                    try {
                        const value = await idbOp('readonly', s => s.get(name));
                        if (value !== undefined) return value;
                    } catch (e) { console.warn('IndexedDB get failed, using localStorage:', e); useIdb = false; }
                }
                const raw = localStorage.getItem(DATASET_LS_PREFIX + name);
                return raw ? JSON.parse(raw) : null;
            },
            async delete(name) {
                if (useIdb) {
                    try { await idbOp('readwrite', s => s.delete(name)); }
                    catch (e) { useIdb = false; }
                }
                localStorage.removeItem(DATASET_LS_PREFIX + name);
            },
            async keys() {
                let names = [];
                if (useIdb) {
                    try { names = (await idbOp('readonly', s => s.getAllKeys())) || []; }
                    catch (e) { useIdb = false; }
                }
                return Array.from(new Set(names.concat(lsKeys())));
            }
        };
    })();

    // Remove stored datasets no longer referenced by any saved board or the
    // in-memory board, so IndexedDB does not grow without bound.
    async function garbageCollectDatasets() {
        try {
            const referenced = new Set(Object.keys(uploadedData));
            Object.keys(uploadedMedia).forEach(n => referenced.add(MEDIA_KEY_PREFIX + n));
            const boards = JSON.parse(localStorage.getItem(LS_SAVED_BOARDS_LIST_KEY)) || [];
            for (const boardName of boards) {
                const raw = localStorage.getItem(LS_BOARD_DATA_PREFIX + boardName);
                if (!raw) continue;
                try {
                    const state = JSON.parse(raw);
                    const names = state.datasetNames || Object.keys(state.uploadedData || {});
                    names.forEach(n => referenced.add(n));
                    (state.mediaNames || Object.keys(state.uploadedMedia || {})).forEach(n => referenced.add(MEDIA_KEY_PREFIX + n));
                } catch (e) { /* ignore malformed board */ }
            }
            const stored = await datasetStore.keys();
            for (const key of stored) {
                if (!referenced.has(key)) await datasetStore.delete(key);
            }
        } catch (e) {
            console.warn('Dataset garbage collection failed:', e);
        }
    }


    // --- File Handling ---
    fileInput.addEventListener('change', handleFileUpload);

    async function handleFileUpload(event) {
        try {
            await importFiles(event.target.files);
        } finally {
            fileInput.value = '';
        }
    }

    // Shared by the Upload box and the `datacanvas file...` launcher (see loadPreloadedFiles).
    async function importFiles(files) {
        if (!files || !files.length) {
            return;
        }

        try {
            for (const file of Array.from(files)) {
                if (/\.(png|jpe?g|gif|svg|webp|mp4|webm)$/i.test(file.name)) {
                    createMediaBlock({ media: await addMedia(file), blockTitle: file.name });
                    continue;
                }
                const reader = new FileReader();
                try {
                    const content = await new Promise((resolve, reject) => {
                        reader.onload = (e) => {
                            resolve(e.target.result);
                        };
                        reader.onerror = (err) => {
                            console.error(`FileReader onerror for ${file.name}:`, err);
                            reject(new Error(`Error reading file ${file.name}: ${reader.error}`));
                        };
                        reader.readAsText(file);
                    });

                    if (/\.agr$/i.test(file.name)) {
                        // xmgrace project: one dataset per set, plus a plot block per graph.
                        const agr = parseAgrFile(content, file.name);
                        for (const [name, data] of Object.entries(agr.datasets)) {
                            await addDataset(name, data);
                        }
                        agr.plots.forEach((plotConfig, i) => revisedCreatePlotBlock({
                            plotConfig,
                            blockTitle: plotConfig.plotTitle || (agr.plots.length > 1 ? `${file.name} (graph ${i})` : file.name),
                            style: { width: '650px', height: '550px' }
                        }));
                        showToast(`${file.name}: ${Object.keys(agr.datasets).length} set(s) imported.`, 'success');
                        continue;
                    }

                    const parsed = parseDatFile(content, file.name);
                    await addDataset(file.name, parsed);
                    showToast(`${file.name} uploaded and parsed successfully!`, 'success');

                } catch (error) {
                    console.error(`Error during processing of individual file ${file.name}:`, error);
                    showToast(`Error processing ${file.name}: ${error.message}.`, 'error');
                }
            }

        } catch (globalError) {
            console.error("A global error occurred during file processing:", globalError);
            showToast(`A critical error occurred during file processing: ${globalError.message}.`, 'error');
        }
    }

    // --- Boards linked to a file on disk (opened with `datacanvas board.json` / `datacanvas page.html`) ---
    // The local server knows the file as <token>/<index>; Save (and Ctrl+S) writes the board back into it,
    // so reopening the file shows the changes. The link lives in the URL (?file=...) so a reload keeps it.
    let boundFile = null;               // { token, index, name, path, version }
    let boundFileDisplay = null;

    function showBoundFile() {
        if (!boundFileDisplay) {
            boundFileDisplay = document.createElement('p');
            boundFileDisplay.id = 'boundFileDisplay';
            boundFileDisplay.className = 'bound-file';
            currentBoardNameDisplay.insertAdjacentElement('afterend', boundFileDisplay);
        }
        boundFileDisplay.textContent = boundFile ? `Saving to file: ${boundFile.path}` : '';
        boundFileDisplay.title = boundFile ? 'Save Current Board (or Ctrl+S) writes your changes into this file' : '';
        boundFileDisplay.style.display = boundFile ? '' : 'none';
        const url = boundFile ? `${location.pathname}?file=${encodeURIComponent(boundFile.token)}.${boundFile.index}` : location.pathname;
        history.replaceState(null, '', url);
    }

    function unbindFile() {
        if (!boundFile) return;
        boundFile = null;
        showBoundFile();
    }

    // -> true if the entry was a board file (restored and linked), false if it is not a board.
    async function openBoardFile(token, index) {
        const r = await fetch(`__board/${encodeURIComponent(token)}/${index}`);
        const j = await r.json().catch(() => ({}));
        if (r.status === 422) return false;                     // e.g. an HTML page that is not a Data Canvas board
        if (!r.ok) throw new Error(j.error || r.status);
        await restoreBoardFromState(j.state);
        boundFile = { token, index, name: j.name, path: j.path, version: j.version };
        showBoundFile();
        return true;
    }

    // -> the server reply, or null if the user chose not to overwrite a file that changed on disk.
    async function saveBoundFile(boardName) {
        const state = getPortableBoardState();
        state.boardName = boardName;
        const body = JSON.stringify(state);
        const post = force => fetch(`__save/${encodeURIComponent(boundFile.token)}/${boundFile.index}${force ? '?force=1' : ''}`, {
            method: 'POST', body,
            headers: { 'Content-Type': 'application/json', ...(boundFile.version ? { 'X-Datacanvas-Version': boundFile.version } : {}) }
        });
        let r = await post(false);
        if (r.status === 409) {
            const ok = confirm(`${boundFile.name} has changed on disk since this tab opened it `
                + '(saved from another tab, or rebuilt by a script).\n\n'
                + 'OK: overwrite it with this tab\'s board (the current file is kept as a backup).\n'
                + 'Cancel: leave the file alone. Reload the page to see what is in it now.');
            if (!ok) return null;
            r = await post(true);
        }
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || `server said ${r.status}`);
        boundFile.version = j.version;
        return j;
    }

    // `datacanvas a.agr b.dat board.json` opens /?load=<token>; the local server lists the files at
    // /__preload/<token>.  A board file (.json, or a Data Canvas .html) replaces the board and is linked for
    // saving; everything else goes through importFiles.
    async function loadPreloadedFiles(token) {
        try {
            const list = await (await fetch(`__preload/${encodeURIComponent(token)}`)).json();
            if (!Array.isArray(list)) throw new Error(list.error || 'bad file list');
            const files = [];
            for (const [i, { name, url }] of list.entries()) {
                if (/\.(json|html?)$/i.test(name) && await openBoardFile(token, i)) continue;
                const r = await fetch(url);
                if (!r.ok) throw new Error(`${name}: ${(await r.json().catch(() => ({}))).error || r.status}`);
                const blob = await r.blob();
                files.push(new File([blob], name, { type: blob.type }));
            }
            await importFiles(files);
        } catch (e) {
            console.error('Preload failed:', e);
            showToast(`Could not load the files from the command line: ${e.message}`, 'error');
        } finally {
            if (!boundFile) history.replaceState(null, '', location.pathname);   // a reload must not import them twice
        }
    }

    function detectDelimiter(line) {
        if (line.includes('\t')) return '\t';
        if (line.includes(',')) return ',';
        return ' ';
    }

    function parseDelimitedLine(line, delimiter) {
        if (delimiter === ' ') {
            return line.trim().split(/\s+/).filter(Boolean);
        }

        if (delimiter === '\t') {
            return line.split('\t').map(value => value.trim());
        }

        const values = [];
        let current = '';
        let inQuotes = false;

        for (let i = 0; i < line.length; i++) {
            const char = line[i];

            if (char === '"') {
                if (inQuotes && line[i + 1] === '"') {
                    current += '"';
                    i++;
                } else {
                    inQuotes = !inQuotes;
                }
                continue;
            }

            if (char === delimiter && !inQuotes) {
                values.push(current.trim());
                current = '';
                continue;
            }

            current += char;
        }

        values.push(current.trim());
        return values;
    }

    function parseCellValue(value) {
        const numericValue = Number(value);
        return Number.isFinite(numericValue) ? numericValue : value;
    }

    function hasLikelyHeader(values) {
        return values.some(value => !Number.isFinite(Number(value)));
    }

    function parseDatFile(content, filename = "unknown file") {
        const lines = content.split(/\r?\n/);
        const rows = [];
        let headers = [];
        let delimiter = ' ';
        let hasData = false;

        for (const line of lines) {
            const trimmedLine = line.trim();
            if (trimmedLine === '' || trimmedLine.startsWith('#')) {
                continue;
            }

            if (!hasData) {
                delimiter = detectDelimiter(trimmedLine);
                const firstRow = parseDelimitedLine(trimmedLine, delimiter);
                if (firstRow.length === 0) continue;

                if (hasLikelyHeader(firstRow)) {
                    headers = firstRow;
                } else {
                    headers = firstRow.map((_, i) => `Column ${i + 1}`);
                    rows.push(firstRow.map(parseCellValue));
                }
                hasData = true;
                continue;
            }

            const values = parseDelimitedLine(trimmedLine, delimiter);
            if (values.length === 0) continue;

            if (values.length !== headers.length) {
                console.warn(`Skipping data line in ${filename} due to column count mismatch. Expected ${headers.length}, got ${values.length}. Line: "${trimmedLine}"`);
                continue;
            }

            rows.push(values.map(parseCellValue));
        }

        if (!hasData || headers.length === 0) {
            throw new Error(`No parseable header or data found in ${filename}. File might be empty or only comments.`);
        }

        return { headers, rows };
    }

    async function addDataset(name, data) {
        uploadedData[name] = data;
        if (!EMBEDDED_BOARD) await datasetStore.put(name, data);
        updateUploadedFilesList();
        document.querySelectorAll('.plot-block-datasource-select').forEach(select => {
            if (!Array.from(select.options).some(opt => opt.value === name)) {
                const option = document.createElement('option');
                option.value = name;
                option.textContent = name;
                select.appendChild(option);
            }
        });
    }

    // xmgrace default colour map (index -> colour) and line styles.
    const GRACE_COLORS = ['#ffffff', '#000000', '#ff0000', '#00ff00', '#0000ff', '#ffff00', '#bc8f8f',
        '#dcdcdc', '#9400d3', '#00ffff', '#ff00ff', '#ffa500', '#7221bc', '#670748', '#40e0d0', '#008b00'];
    const GRACE_DASH = { 1: 'solid', 2: 'dot', 3: 'dash', 4: 'longdash', 5: 'dashdot', 6: 'longdashdot' };

    // Grace text markup -> plain text: \xw -> ω, \cE\C -> Å, \sx\N -> _x, \Sx\N -> ^x, \f{} dropped.
    function graceToText(s) {
        const GREEK = { a: 'α', b: 'β', g: 'γ', d: 'δ', e: 'ε', h: 'η', l: 'λ', m: 'μ', n: 'ν', p: 'π',
            r: 'ρ', s: 'σ', t: 'τ', w: 'ω', f: 'φ', c: 'χ', q: 'θ', D: 'Δ', G: 'Γ', W: 'Ω', S: 'Σ', F: 'Φ' };
        return String(s || '')
            .replace(/\\#\{5e\}/gi, '⊥')                 // Symbol-font 0x5e, as in "E \f{Symbol}\#{5e}\f{} axis"
            .replace(/\\c([A-Za-z])\\C/g, (m, c) => (c === 'E' ? 'Å' : c))
            .replace(/\\x([A-Za-z])/g, (m, c) => GREEK[c] || c)
            .replace(/\\s(.*?)\\N/g, '_$1')
            .replace(/\\S(.*?)\\N/g, '^$1')
            .replace(/\\f\{[^}]*\}|\\[fN]/g, '')
            .replace(/\\(.)/g, '$1')
            .trim();
    }

    // Grace places the legend's top-left corner in view (page) or world coordinates; -> fraction of the plot area.
    // Mirrored in datacanvas/standalone.py (grace_legend_pos).
    function graceLegendPos(gr) {
        if (!gr.legend || gr.legendOn === false) return 'tr';     // legend off in Grace: no position to keep
        const [lx, ly] = gr.legend;
        let fx, fy;
        if (gr.legendLoc === 'world') {
            const w = gr.world;
            if (!validRange([w.xmin, w.xmax]) || !validRange([w.ymin, w.ymax])) return 'tr';
            fx = (lx - w.xmin) / (w.xmax - w.xmin); fy = (w.ymax - ly) / (w.ymax - w.ymin);
        } else {
            const [vx0, vy0, vx1, vy1] = gr.view || [0.15, 0.15, 1.15, 0.85];   // Grace's default view
            if (!(vx1 > vx0 && vy1 > vy0)) return 'tr';
            fx = (lx - vx0) / (vx1 - vx0); fy = (vy1 - ly) / (vy1 - vy0);
        }
        if (!Number.isFinite(fx) || !Number.isFinite(fy)) return 'tr';
        const c = v => +Math.max(0, Math.min(1, v)).toFixed(4);
        return { x: c(fx), y: c(fy) };
    }

    function parseAgrFile(content, filename) {
        const base = filename.replace(/\.agr$/i, '');
        const graphs = {};                // g -> { sets: {s: {legend,color,dash,width,rows}}, title, xlabel, ylabel }
        const graph = g => (graphs[g] = graphs[g] || { sets: {}, title: '', xlabel: '', ylabel: '', world: {}, view: null, legend: null, legendLoc: 'view', legendOn: true });
        const set = (g, s) => (graph(g).sets[s] = graph(g).sets[s] || { legend: '', color: null, dash: 'solid', width: 2, rows: [] });

        let curG = 0, target = null, pendingString = null;
        const lines = content.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            let m;
            if ((m = line.match(/^@with g(\d+)/i))) { curG = +m[1]; continue; }
            if ((m = line.match(/^@target G(\d+)\.S(\d+)/i))) { target = set(+m[1], +m[2]); continue; }
            if (target) {
                if (/^@type/i.test(line)) continue;
                if (line.trim() === '&') { target = null; continue; }
                const v = line.trim().split(/\s+/).map(Number);
                if (v.length >= 2 && Number.isFinite(v[0]) && Number.isFinite(v[1])) target.rows.push([v[0], v[1]]);
                continue;
            }
            if ((m = line.match(/^@\s+s(\d+)\s+legend\s+"(.*)"/i))) { set(curG, +m[1]).legend = graceToText(m[2]); continue; }
            if ((m = line.match(/^@\s+s(\d+)\s+line color\s+(\d+)/i))) { set(curG, +m[1]).color = GRACE_COLORS[+m[2]] || null; continue; }
            if ((m = line.match(/^@\s+s(\d+)\s+line linestyle\s+(\d+)/i))) { set(curG, +m[1]).dash = GRACE_DASH[+m[2]] || 'solid'; continue; }
            if ((m = line.match(/^@\s+s(\d+)\s+line linewidth\s+([\d.]+)/i))) { set(curG, +m[1]).width = Math.max(1, +m[2]); continue; }
            if ((m = line.match(/^@\s*world\s+([-\d.eE+]+)\s*,\s*([-\d.eE+]+)\s*,\s*([-\d.eE+]+)\s*,\s*([-\d.eE+]+)/i))) {
                Object.assign(graph(curG).world, { xmin: +m[1], ymin: +m[2], xmax: +m[3], ymax: +m[4] }); continue;
            }
            if ((m = line.match(/^@\s*world\s+(xmin|xmax|ymin|ymax)\s+([-\d.eE+]+)/i))) { graph(curG).world[m[1].toLowerCase()] = +m[2]; continue; }
            if ((m = line.match(/^@\s*view\s+([-\d.eE+]+)\s*,\s*([-\d.eE+]+)\s*,\s*([-\d.eE+]+)\s*,\s*([-\d.eE+]+)/i))) { graph(curG).view = [+m[1], +m[2], +m[3], +m[4]]; continue; }
            if ((m = line.match(/^@\s+legend\s+loctype\s+(\w+)/i))) { graph(curG).legendLoc = m[1].toLowerCase(); continue; }
            if ((m = line.match(/^@\s+legend\s+(on|off)\s*$/i))) { graph(curG).legendOn = m[1].toLowerCase() === 'on'; continue; }
            if ((m = line.match(/^@\s+legend\s+([-\d.eE+]+)\s*,\s*([-\d.eE+]+)/i))) { graph(curG).legend = [+m[1], +m[2]]; continue; }
            if ((m = line.match(/^@\s+title\s+"(.+)"/i))) { graph(curG).title = graceToText(m[1]); continue; }
            if ((m = line.match(/^@\s+xaxis\s+label\s+"(.+)"/i))) { graph(curG).xlabel = graceToText(m[1]); continue; }
            if ((m = line.match(/^@\s+yaxis\s+label\s+"(.+)"/i))) { graph(curG).ylabel = graceToText(m[1]); continue; }
            // "@with string" blocks: rotated 90 -> y label, otherwise a title (the convention in our plots)
            if (/^@with string/i.test(line)) { pendingString = { rot: 0 }; continue; }
            if (pendingString && (m = line.match(/^@\s+string rot\s+(\d+)/i))) { pendingString.rot = +m[1]; continue; }
            if (pendingString && (m = line.match(/^@\s+string def\s+"(.*)"/i))) {
                const g = graph(curG), text = graceToText(m[1]);
                if (pendingString.rot === 90) { if (!g.ylabel) g.ylabel = text; }
                else if (!g.title) g.title = text;
                pendingString = null;
            }
        }

        const datasets = {}, plots = [];
        for (const [g, gr] of Object.entries(graphs)) {
            const traces = [];
            Object.entries(gr.sets).forEach(([s, st], k) => {
                if (!st.rows.length) return;
                const name = `${base} G${g}.S${s}${st.legend ? ' — ' + st.legend : ''}`;
                datasets[name] = { headers: [gr.xlabel || 'x', st.legend || `S${s}`], rows: st.rows };
                traces.push({
                    filename: name, xColIndex: 0, yColIndex: 1, plotType: 'lines',
                    label: st.legend || `S${s}`,
                    style: { color: st.color || getScientificTraceColor(k), width: Math.min(st.width, 3), dash: st.dash },
                    marker: { symbol: 'circle', size: 5 }, showLine: true, showMarker: false
                });
            });
            const w = gr.world;
            if (traces.length) plots.push({ traces, plotTitle: gr.title, xAxisTitle: gr.xlabel, yAxisTitle: gr.ylabel,
                settingsVisible: false, showLegend: true, savePngDpi: 300,
                xRange: validRange([w.xmin, w.xmax]) ? [w.xmin, w.xmax] : null,
                yRange: validRange([w.ymin, w.ymax]) ? [w.ymin, w.ymax] : null,
                legendPos: graceLegendPos(gr) });
        }
        if (!plots.length) throw new Error(`No data sets found in ${filename}.`);
        return { datasets, plots };
    }

    function updateUploadedFilesList() {
        uploadedFilesListUl.innerHTML = '';
        Object.keys(uploadedData).forEach(filename => {
            const li = document.createElement('li');
            const dataInfo = uploadedData[filename] || { rows: [], headers: [] };
            li.textContent = `${filename} (${dataInfo.rows.length} rows, ${dataInfo.headers.length} cols)`;
            uploadedFilesListUl.appendChild(li);
        });
    }

    // --- Block Creation ---
    addTextBlockBtn.addEventListener('click', () => createTextBlock());
    addPlotBlockBtn.addEventListener('click', () => revisedCreatePlotBlock());
    document.getElementById('addMediaBlockBtn').addEventListener('click', async () => {
        const file = await pickMediaFile();
        if (!file) return;
        try { createMediaBlock({ media: await addMedia(file), blockTitle: file.name }); }
        catch (e) { showToast(`Could not load ${file.name}: ${e.message}`, 'error'); }
    });
    document.getElementById('addHeatmapBlockBtn').addEventListener('click', () => createHeatmapBlock());

    // Text block with separate markdown editor and preview modes.
    function createTextBlock(initialConfig = {}) {
        const blockDiv = createBlockContainer('Text Block', 'text', initialConfig);

        let textBlockContent = initialConfig.content || '';
        let isEditingMode = initialConfig.isEditingMode !== undefined ? initialConfig.isEditingMode : true;

        const textArea = document.createElement('textarea');
        textArea.placeholder = 'Write your Markdown here... (e.g., # Heading, *italic*, [link](url), `code`)';
        textArea.value = textBlockContent;
        const markdownPreview = document.createElement('div');
        markdownPreview.className = 'markdown-preview';

        const compileBtn = document.createElement('button');
        compileBtn.textContent = 'Render';
        compileBtn.className = 'compile-markdown-btn';
        const editBtn = document.createElement('button');
        editBtn.textContent = 'Edit';
        editBtn.className = 'edit-markdown-btn';
        
        const headerControlsDiv = blockDiv.querySelector('.header-controls');
        const removeBtn = headerControlsDiv.querySelector('.remove-btn');
        headerControlsDiv.insertBefore(compileBtn, removeBtn);
        headerControlsDiv.insertBefore(editBtn, removeBtn);


        const renderMarkdown = () => {
            if (typeof marked === 'undefined' || typeof DOMPurify === 'undefined') {
                markdownPreview.textContent = "Error: Markdown parser or sanitizer not loaded.";
                return;
            }
            try {
                markdownPreview.innerHTML = mdToHtml(textBlockContent);
                upgradeMath(markdownPreview);
            } catch (e) {
                markdownPreview.textContent = "Error rendering Markdown. Check console for details.";
                console.error("Markdown parsing error:", e);
                showToast("Markdown rendering error. Check console.", 'error');
            }
        };

        const setMode = (editing) => {
            isEditingMode = editing;
            if (isEditingMode) {
                textArea.readOnly = false;
                textArea.value = textBlockContent;
                textArea.style.display = 'block';
                markdownPreview.style.display = 'none';
                compileBtn.style.display = 'inline-block';
                editBtn.style.display = 'none';
                textArea.focus();
            } else {
                textArea.readOnly = true;
                textBlockContent = textArea.value;
                compileBtn.style.display = 'none';
                editBtn.style.display = 'inline-block';
                renderMarkdown();
                textArea.style.display = 'none';
                markdownPreview.style.display = 'block';
            }
            blockDiv.currentTextBlockConfig.content = textBlockContent;
            blockDiv.currentTextBlockConfig.isEditingMode = isEditingMode;
        };

        compileBtn.onclick = () => setMode(false);
        editBtn.onclick = () => setMode(true);

        blockDiv.appendChild(textArea);
        blockDiv.appendChild(markdownPreview);

        blockDiv.currentTextBlockConfig = {
            content: textBlockContent,
            isEditingMode: isEditingMode
        };

        textArea.addEventListener('input', () => {
            if (isEditingMode) {
                textBlockContent = textArea.value;
                blockDiv.currentTextBlockConfig.content = textBlockContent;
            }
        });

        setMode(isEditingMode);
        return blockDiv;
    }

    // --- createBlockContainer (MODIFIED for initial position, plot title editing, resizing, and drag issues) ---
    function createBlockContainer(title, type = 'text', initialConfig = {}) {
        const styleConfig = initialConfig.style || initialConfig;
        const blockDiv = document.createElement('div');
        blockDiv.className = `block ${type}-block`;
        blockDiv.id = `block-${blockIdCounter++}`;
        blockDiv.dataset.type = type;

        let initialLeft = styleConfig.left || `${(blockIdCounter % 5) * 50 + 20}px`;
        let initialTop = styleConfig.top || `${Math.floor(blockIdCounter / 5) * 50 + 20}px`;
        let initialZIndex = styleConfig.zIndex || highestZIndex++;

        blockDiv.style.left = initialLeft;
        blockDiv.style.top = initialTop;
        blockDiv.style.zIndex = initialZIndex;

        if (styleConfig.width) {
            blockDiv.style.width = styleConfig.width;
        }
        if (styleConfig.height) {
            blockDiv.style.height = styleConfig.height;
        }


        const headerDiv = document.createElement('div');
        headerDiv.className = 'block-header';
        const titleEl = document.createElement('h4');
        const defaultBlockTitle = title;
        const initialBlockTitle = normalizeBlockTitle(initialConfig.blockTitle, defaultBlockTitle);
        titleEl.textContent = initialBlockTitle;
        titleEl.className = 'block-title';
        titleEl.title = 'Double-click to rename';
        blockDiv.dataset.blockTitle = initialBlockTitle;
        headerDiv.appendChild(titleEl);

        const headerControlsDiv = document.createElement('div');
        headerControlsDiv.className = 'header-controls';

        function commitBlockTitle() {
            const nextTitle = normalizeBlockTitle(titleEl.textContent, defaultBlockTitle);
            titleEl.textContent = nextTitle;
            titleEl.contentEditable = 'false';
            titleEl.classList.remove('editing');
            blockDiv.dataset.blockTitle = nextTitle;
        }

        function beginBlockTitleEdit() {
            titleEl.contentEditable = 'true';
            titleEl.classList.add('editing');
            titleEl.focus();
            const selection = window.getSelection();
            if (!selection) return;
            const range = document.createRange();
            range.selectNodeContents(titleEl);
            selection.removeAllRanges();
            selection.addRange(range);
        }

        const renameBtn = document.createElement('button');
        renameBtn.className = 'rename-block-btn';
        renameBtn.textContent = 'Rename';
        renameBtn.title = 'Rename this block';
        renameBtn.onclick = (e) => {
            e.stopPropagation();
            beginBlockTitleEdit();
        };
        headerControlsDiv.appendChild(renameBtn);

        if (type === 'plot') {
            const toggleSettingsBtn = document.createElement('button');
            toggleSettingsBtn.className = 'toggle-settings-btn';
            toggleSettingsBtn.textContent = 'Hide Settings';
            toggleSettingsBtn.title = 'Show/Hide plot configuration controls';
            toggleSettingsBtn.onclick = () => {
                const controls = blockDiv.querySelector('.plot-controls');
                const config = blockDiv.currentPlotConfiguration;
                if (controls) {
                    const isHidden = controls.classList.toggle('hidden');
                    toggleSettingsBtn.textContent = isHidden ? 'Show Settings' : 'Hide Settings';
                    requestAnimationFrame(() => resizeBlockPlot(blockDiv));
                    if (config) {
                        config.settingsVisible = !isHidden;
                        blockDiv.currentPlotConfiguration = config;
                    }
                }
            };
            headerControlsDiv.appendChild(toggleSettingsBtn);
        }

        const removeBtn = document.createElement('button');
        removeBtn.className = 'remove-btn';
        removeBtn.textContent = 'Remove';
        removeBtn.onclick = () => {
            if (blockResizeObserver) {
                blockResizeObserver.unobserve(blockDiv);
            }
            if (blockDiv.dataset.type === 'plot' && blockDiv._uplot) {
                try { blockDiv._uplot.destroy(); } catch (e) { console.warn("Error destroying plot instance:", e); }
                blockDiv._uplot = null;
            }
            blockDiv.remove();
            showToast('Block removed.', 'info');
            updateBulletinBoardHeight(); // Update height after removing a block
        };
        headerControlsDiv.appendChild(removeBtn);
        headerDiv.appendChild(headerControlsDiv);
        blockDiv.appendChild(headerDiv);

        titleEl.addEventListener('dblclick', (e) => {
            e.stopPropagation();
            beginBlockTitleEdit();
        });
        titleEl.addEventListener('keydown', (e) => {
            if (titleEl.contentEditable !== 'true') return;
            if (e.key === 'Enter') {
                e.preventDefault();
                commitBlockTitle();
            } else if (e.key === 'Escape') {
                e.preventDefault();
                titleEl.textContent = blockDiv.dataset.blockTitle || defaultBlockTitle;
                commitBlockTitle();
            }
        });
        titleEl.addEventListener('blur', () => {
            if (titleEl.contentEditable === 'true') {
                commitBlockTitle();
            }
        });

        function isWithinResizeHandle(event, element, handleSize = 18) {
            const rect = element.getBoundingClientRect();
            const offsetFromRight = rect.right - event.clientX;
            const offsetFromBottom = rect.bottom - event.clientY;
            return (
                offsetFromRight >= 0 &&
                offsetFromBottom >= 0 &&
                offsetFromRight <= handleSize &&
                offsetFromBottom <= handleSize
            );
        }

        function canStartBlockDrag(event) {
            if (event.button !== 0) return false;
            if (titleEl.contentEditable === 'true') return false;
            if (isWithinResizeHandle(event, blockDiv)) return false;
            if (!(event.target instanceof Element)) return false;

            const target = event.target;
            if (target.closest('button, input, select, textarea, option, label, a')) return false;
            if (target.closest('.plot-controls, .plot-container, .markdown-preview, .heatmap-container, .media-container video, .media-caption')) return false;
            if (target.closest('[contenteditable="true"]')) return false;

            // Allow dragging from the full header and from empty block surface (white border/padding).
            return target === blockDiv || Boolean(target.closest('.block-header'));
        }

        blockDiv.onmousedown = (e) => {
            if (!canStartBlockDrag(e)) return;

            activeDrag = {
                element: blockDiv,
                offsetX: e.clientX - blockDiv.getBoundingClientRect().left,
                offsetY: e.clientY - blockDiv.getBoundingClientRect().top
            };
            blockDiv.style.zIndex = highestZIndex++;
            document.addEventListener('mousemove', onMouseMove);
            document.addEventListener('mouseup', onMouseUp);
            e.preventDefault();
        };

        bulletinBoard.appendChild(blockDiv);
        if (blockResizeObserver) {
            blockResizeObserver.observe(blockDiv);
        }

        updateBulletinBoardHeight();

        return blockDiv;
    }

    // --- Dragging Event Handlers ---
    function onMouseMove(e) {
        if (!activeDrag) return;
        e.preventDefault();

        const boardRect = bulletinBoard.getBoundingClientRect();
        const element = activeDrag.element;
        const currentOffsetX = activeDrag.offsetX;
        const currentOffsetY = activeDrag.offsetY;

        let newX = e.clientX - boardRect.left - currentOffsetX;
        let newY = e.clientY - boardRect.top - currentOffsetY;

        newX = Math.round(newX / SNAP_TO_GRID_SIZE) * SNAP_TO_GRID_SIZE;
        newY = Math.round(newY / SNAP_TO_GRID_SIZE) * SNAP_TO_GRID_SIZE;

        newX = Math.max(0, newX);
        newY = Math.max(0, newY);

        const maxX = Math.max(0, boardRect.width - element.offsetWidth - BOARD_RIGHT_BUFFER);
        newX = Math.min(newX, maxX);

        element.style.left = `${newX}px`;
        element.style.top = `${newY}px`;

        updateBulletinBoardHeight();
    }

    function onMouseUp(e) {
        if (!activeDrag) return;
        document.removeEventListener('mousemove', onMouseMove);
        document.removeEventListener('mouseup', onMouseUp);
        
        const block = activeDrag.element;
        block.dataset.finalLeft = block.style.left;
        block.dataset.finalTop = block.style.top;
        if (block.classList.contains('text-block')) {
            block.dataset.finalWidth = block.style.width || getComputedStyle(block).width;
            block.dataset.finalHeight = block.style.height || getComputedStyle(block).height;
        } else {
             block.dataset.finalWidth = block.style.width || getComputedStyle(block).width;
             block.dataset.finalHeight = block.style.height || getComputedStyle(block).height;
        }

        activeDrag = null;
        updateBulletinBoardHeight();
    }

    function updateBulletinBoardHeight() {
        let maxBottom = 0;
        Array.from(bulletinBoard.children).forEach(block => {
            if (block.classList.contains('block')) {
                const blockBottomRelativeToBoard = block.offsetTop + block.offsetHeight;
                if (blockBottomRelativeToBoard > maxBottom) {
                    maxBottom = blockBottomRelativeToBoard;
                }
            }
        });
        bulletinBoard.style.minHeight = `${Math.max(BASE_BOARD_MIN_HEIGHT, maxBottom + BOARD_BOTTOM_BUFFER)}px`;
    }


    // --- revisedCreatePlotBlock (MODIFIED: Legend default, style, plot properties) ---
    function revisedCreatePlotBlock(initialConfigWrapper = null) {
        const plotConfig = initialConfigWrapper ? initialConfigWrapper.plotConfig : null;
        const initialStyle = initialConfigWrapper ? initialConfigWrapper.style : {};
        const initialBlockTitle = initialConfigWrapper ? initialConfigWrapper.blockTitle : null;

        const blockDiv = createBlockContainer('Plot Block', 'plot', { style: initialStyle, plotConfig: plotConfig, blockTitle: initialBlockTitle });
        const plotSpecificIdPrefix = blockDiv.id;
        
        let plotConfiguration = {
            traces: [],
            plotTitle: "",
            xAxisTitle: "",
            yAxisTitle: "",
            settingsVisible: true, // Default to true (expanded)
            showLegend: true, // Default legend to ON
            savePngDpi: 300,
            xRange: null,     // optional fixed [min, max]; null = autoscale
            yRange: null,
            legendPos: 'tr'   // corner or {x, y} fraction of the plot area (drag the legend to set)
        };

        if (plotConfig) {
            plotConfiguration.traces = plotConfig.traces ? JSON.parse(JSON.stringify(plotConfig.traces)) : [];
            plotConfiguration.plotTitle = plotConfig.plotTitle || "";
            plotConfiguration.xAxisTitle = plotConfig.xAxisTitle || "";
            plotConfiguration.yAxisTitle = plotConfig.yAxisTitle || "";
            plotConfiguration.settingsVisible = plotConfig.settingsVisible !== undefined ? plotConfig.settingsVisible : true;
            plotConfiguration.showLegend = plotConfig.showLegend !== undefined ? plotConfig.showLegend : true;
            plotConfiguration.savePngDpi = plotConfig.savePngDpi || 300;
            plotConfiguration.xRange = plotConfig.xRange || null;
            plotConfiguration.yRange = plotConfig.yRange || null;
            plotConfiguration.legendPos = plotConfig.legendPos || 'tr';
        }
        blockDiv.currentPlotConfiguration = plotConfiguration;

        const plotControlsDiv = document.createElement('div');
        plotControlsDiv.className = 'plot-controls';
        if (!plotConfiguration.settingsVisible) {
            plotControlsDiv.classList.add('hidden');
        }
        const toggleSettingsBtn = blockDiv.querySelector('.toggle-settings-btn');
        if (toggleSettingsBtn) {
            toggleSettingsBtn.textContent = plotConfiguration.settingsVisible ? 'Hide Settings' : 'Show Settings';
        }

        function _createTraceDefinitionUI(plotControlsContainer) {
            const section = document.createElement('section');
            section.innerHTML = '<h4>Define/Edit Trace:</h4>';
            
            const dataSourceSelect = document.createElement('select'); 
            dataSourceSelect.className = 'plot-block-datasource-select';
            dataSourceSelect.innerHTML = `<option value="">-- Data Source --</option>`;
            Object.keys(uploadedData).forEach(filename => {
                const option = document.createElement('option'); option.value = filename; option.textContent = filename; dataSourceSelect.appendChild(option);
            });
            section.appendChild(dataSourceSelect);

            const xColumnSelect = document.createElement('select'); xColumnSelect.innerHTML = `<option value="">-- X Axis --</option>`; section.appendChild(xColumnSelect);
            const yColumnSelect = document.createElement('select'); yColumnSelect.innerHTML = `<option value="">-- Y Axis --</option>`; section.appendChild(yColumnSelect);
            
            dataSourceSelect.addEventListener('change', () => { 
                const selectedFile = dataSourceSelect.value;
                xColumnSelect.innerHTML = `<option value="">-- X Axis --</option>`;
                yColumnSelect.innerHTML = `<option value="">-- Y Axis --</option>`;
                if (selectedFile && uploadedData[selectedFile]) {
                    uploadedData[selectedFile].headers.forEach((header, index) => {
                        const displayText = `Col ${index + 1}: ${header}`;
                        const optionX = document.createElement('option'); optionX.value = index; optionX.textContent = displayText; xColumnSelect.appendChild(optionX);
                        const optionY = document.createElement('option'); optionY.value = index; optionY.textContent = displayText; yColumnSelect.appendChild(optionY);
                    });
                }
            });

            const plotTypeSelect = document.createElement('select'); 
            ['lines', 'lines+markers', 'scatter', 'bar'].forEach(type => {
                const option = document.createElement('option'); option.value = type; option.textContent = type.charAt(0).toUpperCase() + type.slice(1); plotTypeSelect.appendChild(option);
            });
            plotTypeSelect.value = 'lines';
            section.appendChild(document.createTextNode(' Type: ')); section.appendChild(plotTypeSelect);
            section.appendChild(document.createElement('br')); 
            const traceLabelInput = document.createElement('input'); traceLabelInput.type = 'text'; traceLabelInput.placeholder = 'Trace Name (Legend)'; section.appendChild(traceLabelInput);
            
            const traceCustomizationGroup = document.createElement('div');
            traceCustomizationGroup.className = 'customization-group';
            traceCustomizationGroup.innerHTML = '<h5>Line Style:</h5>'; 
            traceCustomizationGroup.appendChild(document.createTextNode('Color: '));
            const lineColorInput = document.createElement('input'); lineColorInput.type = 'color'; lineColorInput.value = getScientificTraceColor(plotConfiguration.traces.length); traceCustomizationGroup.appendChild(lineColorInput);
            traceCustomizationGroup.appendChild(document.createTextNode(' Width: '));
            const lineWidthInput = document.createElement('input'); lineWidthInput.type = 'number'; lineWidthInput.min = '0'; lineWidthInput.step = '0.1'; lineWidthInput.value = '2.2'; lineWidthInput.title = "Line Width (0 for no line)"; traceCustomizationGroup.appendChild(lineWidthInput);
            traceCustomizationGroup.appendChild(document.createTextNode(' Style: '));
            const lineStyleSelect = document.createElement('select'); 
                const lineStyles = { Solid: 'solid', Dash: 'dash', Dot: 'dot', DashDot: 'dashdot', LongDash: 'longdash', LongDashDot: 'longdashdot' };
                for (const [name, value] of Object.entries(lineStyles)) {
                    const option = document.createElement('option'); option.value = value; option.textContent = name; lineStyleSelect.appendChild(option);
                }
            traceCustomizationGroup.appendChild(lineStyleSelect);
            
            const showLineCheckbox = document.createElement('input'); showLineCheckbox.type = 'checkbox'; showLineCheckbox.id = `showLine-${blockDiv.id}`; showLineCheckbox.checked = true;
            const showLineLabel = document.createElement('label'); showLineLabel.htmlFor = showLineCheckbox.id; showLineLabel.textContent = 'Show Line';
            const showLineControls = document.createElement('span');
            showLineControls.appendChild(showLineLabel);
            showLineControls.appendChild(showLineCheckbox);
            traceCustomizationGroup.appendChild(showLineControls);

            traceCustomizationGroup.appendChild(document.createElement('br'));

            const markerStyleDiv = document.createElement('div');
            markerStyleDiv.className = 'marker-style-inputs';
            markerStyleDiv.innerHTML = '<h6>Marker Style:</h6>';
            markerStyleDiv.appendChild(document.createTextNode('Symbol: '));
            const markerSymbolSelect = document.createElement('select');
            const markerSymbols = ['circle', 'square', 'diamond', 'cross', 'x', 'triangle-up', 'star-square', 'hexagram', 'pentagon', 'cross-thin', 'diamond-open', 'triangle-left', 'triangle-right']; 
            markerSymbols.forEach(sym => { const opt = document.createElement('option'); opt.value = sym; opt.textContent = sym.charAt(0).toUpperCase() + sym.slice(1).replace('-', ' '); markerSymbolSelect.appendChild(opt); });
            markerStyleDiv.appendChild(markerSymbolSelect);
            markerStyleDiv.appendChild(document.createTextNode(' Size: '));
            const markerSizeInput = document.createElement('input'); markerSizeInput.type = 'number'; markerSizeInput.min = '0'; markerSizeInput.step = '0.5'; markerSizeInput.value = '5'; markerSizeInput.title = "Marker Size (0 for no marker)";
            markerStyleDiv.appendChild(markerSizeInput);

            const showMarkerCheckbox = document.createElement('input'); showMarkerCheckbox.type = 'checkbox'; showMarkerCheckbox.id = `showMarker-${blockDiv.id}`; showMarkerCheckbox.checked = false;
            const showMarkerLabel = document.createElement('label'); showMarkerLabel.htmlFor = showMarkerCheckbox.id; showMarkerLabel.textContent = 'Show Markers';
            const showMarkerControls = document.createElement('span');
            showMarkerControls.appendChild(showMarkerLabel);
            showMarkerControls.appendChild(showMarkerCheckbox);
            markerStyleDiv.appendChild(showMarkerControls);

            traceCustomizationGroup.appendChild(markerStyleDiv);
            section.appendChild(traceCustomizationGroup); 

            const addTraceBtn = document.createElement('button'); addTraceBtn.textContent = 'Add/Update Trace'; section.appendChild(addTraceBtn);
            const newTraceBtn = document.createElement('button'); newTraceBtn.textContent = "Clear Form for New Trace"; newTraceBtn.onclick = clearTraceDefinitionForm; section.appendChild(newTraceBtn);

            plotControlsContainer.appendChild(section);

            return {
                dataSourceSelect,
                xColumnSelect,
                yColumnSelect,
                plotTypeSelect,
                traceLabelInput,
                lineColorInput,
                lineWidthInput,
                lineStyleSelect,
                markerSymbolSelect,
                markerSizeInput,
                addTraceBtn,
                markerStyleDiv,
                showLineCheckbox,
                showMarkerCheckbox,
                showLineControls,
                showMarkerControls
            };
        }

        // --- Helper for creating current traces list UI (MODIFIED for reordering) ---
        function _createCurrentTracesListUI(plotControlsContainer) {
            const section = document.createElement('section');
            section.innerHTML = '<h4>Current Traces on Plot:</h4>';
            const currentTracesListUI = document.createElement('ul');
            section.appendChild(currentTracesListUI);
            const clearTracesBtn = document.createElement('button');
            clearTracesBtn.textContent = 'Clear All Traces';
            section.appendChild(clearTracesBtn);

            const showLegendCheckbox = document.createElement('input');
            showLegendCheckbox.type = 'checkbox';
            showLegendCheckbox.id = `showLegend-${blockDiv.id}`;
            showLegendCheckbox.checked = plotConfiguration.showLegend;
            const showLegendLabel = document.createElement('label');
            showLegendLabel.htmlFor = showLegendCheckbox.id;
            showLegendLabel.textContent = 'Show Legend';
            showLegendLabel.style.marginLeft = '10px';
            section.appendChild(showLegendLabel);
            section.appendChild(showLegendCheckbox);

            const legendPosLabel = document.createElement('label');
            legendPosLabel.textContent = 'Legend position';
            legendPosLabel.style.marginLeft = '10px';
            legendPosLabel.title = 'Or drag the legend box on the plot';
            const legendPosSelect = document.createElement('select');
            legendPosSelect.className = 'legend-pos-select';
            for (const [v, t] of Object.entries(LEGEND_CORNERS)) legendPosSelect.add(new Option(t, v));
            legendPosSelect.add(new Option('Custom (dragged)', 'custom'));
            legendPosLabel.appendChild(legendPosSelect);
            section.appendChild(legendPosLabel);

            plotControlsContainer.appendChild(section);
            return { currentTracesListUI, clearTracesBtn, showLegendCheckbox, legendPosSelect };
        }

        // --- Helper for creating titles UI ---
        function _createTitlesUI(plotControlsContainer) {
            const section = document.createElement('section');
            section.className = 'axis-titles-group';
            section.innerHTML = '<h4>Plot & Axis Titles:</h4>';
            
            const plotTitleInput = document.createElement('input'); plotTitleInput.type = 'text'; plotTitleInput.placeholder = 'Figure Title (optional)'; plotTitleInput.value = plotConfiguration.plotTitle;
            section.appendChild(document.createTextNode('Plot: ')); section.appendChild(plotTitleInput);
            section.appendChild(document.createElement('br'));

            const xAxisTitleInput = document.createElement('input'); xAxisTitleInput.type = 'text'; xAxisTitleInput.placeholder = 'X-Axis Title'; xAxisTitleInput.value = plotConfiguration.xAxisTitle;
            section.appendChild(document.createTextNode('X-Axis: ')); section.appendChild(xAxisTitleInput);
            
            const yAxisTitleInput = document.createElement('input'); yAxisTitleInput.type = 'text'; yAxisTitleInput.placeholder = 'Y-Axis Title'; yAxisTitleInput.value = plotConfiguration.yAxisTitle;
            section.appendChild(document.createTextNode(' Y-Axis: ')); section.appendChild(yAxisTitleInput);
            plotControlsContainer.appendChild(section);
            return { plotTitleInput, xAxisTitleInput, yAxisTitleInput };
        }

        // --- Helper for creating export UI (MODIFIED for "Fit Axes" button) ---
        function _createExportUI(plotControlsContainer) {
            const section = document.createElement('section');
            section.className = 'save-plot-group';
            section.innerHTML = '<h4>Export Plot:</h4>';
            const dpiInput = document.createElement('input'); dpiInput.type = 'number'; dpiInput.min = '72'; dpiInput.value = plotConfiguration.savePngDpi; dpiInput.id = `dpiInput-${plotSpecificIdPrefix}`;
            const savePngBtn = document.createElement('button'); savePngBtn.textContent = 'Save as PNG';
            const saveAgrBtn = document.createElement('button');
            saveAgrBtn.textContent = 'Export AGR (Experimental)';
            saveAgrBtn.title = 'Experimental: export this plot as an XMGrace .agr project';
            section.appendChild(document.createTextNode('DPI: ')); section.appendChild(dpiInput);
            section.appendChild(savePngBtn);
            section.appendChild(saveAgrBtn);

            const fitAxesBtn = document.createElement('button');
            fitAxesBtn.textContent = 'Fit Axes';
            fitAxesBtn.title = 'Adjust axes to fit all data';
            fitAxesBtn.style.marginLeft = '10px';
            section.appendChild(fitAxesBtn); 

            plotControlsContainer.appendChild(section);
            return { dpiInput, savePngBtn, saveAgrBtn, fitAxesBtn };
        }

        // --- Instantiate UI elements and their references ---
        const {
            dataSourceSelect,
            xColumnSelect,
            yColumnSelect,
            plotTypeSelect,
            traceLabelInput,
            lineColorInput,
            lineWidthInput,
            lineStyleSelect,
            markerSymbolSelect,
            markerSizeInput,
            addTraceBtn,
            markerStyleDiv,
            showLineCheckbox,
            showMarkerCheckbox,
            showLineControls,
            showMarkerControls
        } = _createTraceDefinitionUI(plotControlsDiv);
        const { currentTracesListUI, clearTracesBtn, showLegendCheckbox, legendPosSelect } = _createCurrentTracesListUI(plotControlsDiv);
        const syncLegendPosSelect = () => {
            const pos = plotConfiguration.legendPos;
            legendPosSelect.value = typeof pos === 'string' && LEGEND_CORNERS[pos] ? pos : (pos && typeof pos === 'object' ? 'custom' : 'tr');
        };
        syncLegendPosSelect();
        legendPosSelect.addEventListener('change', () => {
            if (legendPosSelect.value === 'custom') { showToast('Drag the legend box on the plot to place it.', 'info'); return; }
            plotConfiguration.legendPos = legendPosSelect.value;
            blockDiv.currentPlotConfiguration = plotConfiguration;
            renderPlot();
        });
        // set by legendDragPlugin after a drag (non-enumerable: never saved with the board)
        Object.defineProperty(plotConfiguration, '_onLegendMoved', { value: syncLegendPosSelect, configurable: true, writable: true });
        const { plotTitleInput, xAxisTitleInput, yAxisTitleInput } = _createTitlesUI(plotControlsDiv);
        const { dpiInput, savePngBtn, saveAgrBtn, fitAxesBtn } = _createExportUI(plotControlsDiv);

        // Main Render Plot Button
        const actionButtonsDiv = document.createElement('div'); actionButtonsDiv.className = 'action-buttons';
        const renderPlotBtn = document.createElement('button'); renderPlotBtn.textContent = 'Render/Update Plot'; actionButtonsDiv.appendChild(renderPlotBtn);
        plotControlsDiv.appendChild(actionButtonsDiv);

        blockDiv.appendChild(plotControlsDiv);

        // uPlot renders into this container
        const plotContainer = document.createElement('div');
        plotContainer.id = `plot-container-${plotSpecificIdPrefix}`;
        plotContainer.className = 'plot-container';
        blockDiv.appendChild(plotContainer);

        let editingTraceIndex = -1;

        // --- Functions to manage trace definition form ---
        function populateTraceDefinitionForm(traceData) {
            dataSourceSelect.value = traceData.filename || "";
            dataSourceSelect.dispatchEvent(new Event('change'));
            xColumnSelect.value = traceData.xColIndex !== undefined ? traceData.xColIndex.toString() : "";
            yColumnSelect.value = traceData.yColIndex !== undefined ? traceData.yColIndex.toString() : "";

            plotTypeSelect.value = traceData.plotType || 'scatter';
            traceLabelInput.value = traceData.label || '';
            lineColorInput.value = traceData.style?.color || getScientificTraceColor(editingTraceIndex > -1 ? editingTraceIndex : 0);
            lineWidthInput.value = traceData.style?.width !== undefined ? traceData.style.width : '2.2';
            lineStyleSelect.value = traceData.style?.dash || 'solid';
            markerSymbolSelect.value = traceData.marker?.symbol || 'circle';
            markerSizeInput.value = traceData.marker?.size !== undefined ? traceData.marker.size : '5';
            
            showLineCheckbox.checked = traceData.showLine !== undefined ? traceData.showLine : true;
            showMarkerCheckbox.checked = traceData.showMarker !== undefined ? traceData.showMarker : false;

            addTraceBtn.textContent = 'Update Selected Trace';
            updateMarkerInputVisibility(); 
        }
        
        function clearTraceDefinitionForm() {
            dataSourceSelect.value = "";
            xColumnSelect.innerHTML = `<option value="">-- X Axis --</option>`;
            yColumnSelect.innerHTML = `<option value="">-- Y Axis --</option>`;
            plotTypeSelect.value = 'lines';
            traceLabelInput.value = '';
            lineColorInput.value = getScientificTraceColor(plotConfiguration.traces.length);
            lineWidthInput.value = '2.2';
            lineStyleSelect.value = 'solid';
            markerSymbolSelect.value = 'circle';
            markerSizeInput.value = '5';
            showLineCheckbox.checked = true;
            showMarkerCheckbox.checked = false;

            editingTraceIndex = -1;
            addTraceBtn.textContent = 'Add New Trace';
            updateMarkerInputVisibility();
            if (dataSourceSelect.options.length > 0) dataSourceSelect.focus();
            currentTracesListUI.querySelectorAll('.editing-trace').forEach(el => el.classList.remove('editing-trace'));
        }

        function updateMarkerInputVisibility() {
            const currentPlotType = plotTypeSelect.value;
            markerStyleDiv.style.display = (currentPlotType === 'lines' || currentPlotType === 'bar') ? 'none' : 'block';

            if (currentPlotType === 'lines') {
                showMarkerControls.style.display = 'none';
                showLineControls.style.display = 'inline-block';
            } else if (currentPlotType === 'scatter') {
                showLineControls.style.display = 'inline-block';
                showMarkerControls.style.display = 'inline-block';
            } else if (currentPlotType === 'lines+markers') {
                showLineControls.style.display = 'inline-block';
                showMarkerControls.style.display = 'inline-block';
            } else if (currentPlotType === 'bar') {
                showLineControls.style.display = 'none';
                showMarkerControls.style.display = 'none';
            }
        }
        plotTypeSelect.addEventListener('change', updateMarkerInputVisibility);

        function updateCurrentTracesListDisplay() {
            currentTracesListUI.innerHTML = '';
            if (plotConfiguration.traces.length === 0) {
                const li = document.createElement('li');
                li.textContent = "No traces added yet.";
                currentTracesListUI.appendChild(li);
            } else {
                plotConfiguration.traces.forEach((trace, index) => {
                    const li = document.createElement('li');
                    const traceDesc = document.createElement('span');
                    traceDesc.textContent = `${index + 1}: ${trace.label || 'Unnamed Trace'}`;
                    traceDesc.style.cursor = 'pointer';
                    traceDesc.title = 'Click to edit this trace';
                    traceDesc.onclick = () => {
                        editingTraceIndex = index;
                        populateTraceDefinitionForm(plotConfiguration.traces[index]);
                        currentTracesListUI.querySelectorAll('.editing-trace').forEach(el => el.classList.remove('editing-trace'));
                        li.classList.add('editing-trace');
                    };
                    li.appendChild(traceDesc);

                    const orderButtonsDiv = document.createElement('div');
                    const moveUpBtn = document.createElement('button');
                    moveUpBtn.textContent = '▲';
                    moveUpBtn.className = 'trace-order-btn';
                    moveUpBtn.title = 'Move up';
                    moveUpBtn.onclick = (e) => {
                        e.stopPropagation();
                        if (index > 0) {
                            [plotConfiguration.traces[index], plotConfiguration.traces[index - 1]] = [plotConfiguration.traces[index - 1], plotConfiguration.traces[index]];
                            blockDiv.currentPlotConfiguration = plotConfiguration;
                            updateCurrentTracesListDisplay();
                            if (editingTraceIndex === index) editingTraceIndex = index - 1;
                            else if (editingTraceIndex === index - 1) editingTraceIndex = index;
                            renderPlot();
                        }
                    };
                    const moveDownBtn = document.createElement('button');
                    moveDownBtn.textContent = '▼';
                    moveDownBtn.className = 'trace-order-btn';
                    moveDownBtn.title = 'Move down';
                    moveDownBtn.onclick = (e) => {
                        e.stopPropagation();
                        if (index < plotConfiguration.traces.length - 1) {
                            [plotConfiguration.traces[index], plotConfiguration.traces[index + 1]] = [plotConfiguration.traces[index + 1], plotConfiguration.traces[index]];
                            blockDiv.currentPlotConfiguration = plotConfiguration;
                            updateCurrentTracesListDisplay();
                            if (editingTraceIndex === index) editingTraceIndex = index + 1;
                            else if (editingTraceIndex === index + 1) editingTraceIndex = index;
                            renderPlot();
                        }
                    };
                    orderButtonsDiv.appendChild(moveUpBtn);
                    orderButtonsDiv.appendChild(moveDownBtn);
                    li.appendChild(orderButtonsDiv);

                    const removeTraceBtn = document.createElement('button');
                    removeTraceBtn.textContent = 'X';
                    removeTraceBtn.className = 'trace-remove-btn';
                    removeTraceBtn.title = 'Remove this trace';
                    removeTraceBtn.onclick = (e) => {
                        e.stopPropagation(); 
                        plotConfiguration.traces.splice(index, 1);
                        blockDiv.currentPlotConfiguration = plotConfiguration;
                        updateCurrentTracesListDisplay();
                        if (editingTraceIndex === index) clearTraceDefinitionForm();
                        else if (editingTraceIndex > index) editingTraceIndex--; 
                        showToast(`Trace ${index+1} removed.`, 'info');
                        renderPlot();
                    };
                    li.appendChild(removeTraceBtn);
                    currentTracesListUI.appendChild(li);
                });
            }
            blockDiv.currentPlotConfiguration = plotConfiguration; 
        }
            
        addTraceBtn.addEventListener('click', () => {
            const filename = dataSourceSelect.value;
            const xColIndexStr = xColumnSelect.value;
            const yColIndexStr = yColumnSelect.value;
            const plotType = plotTypeSelect.value;
            let label = traceLabelInput.value.trim();

            if (!filename || xColIndexStr === "" || yColIndexStr === "") { showToast('Data source and X/Y columns are required for a trace.', 'warning'); return; }
            const fileData = uploadedData[filename];
            if (!fileData || !fileData.headers) { showToast('Data for selected file not found or has no headers.', 'error'); return; }
            const xColIndex = Number.parseInt(xColIndexStr, 10);
            const yColIndex = Number.parseInt(yColIndexStr, 10);
            const lineWidthValue = Number.parseFloat(lineWidthInput.value);
            const markerSizeValue = Number.parseFloat(markerSizeInput.value);

            if (label === "") {
                const xHeader = fileData.headers[xColIndex] !== undefined ? fileData.headers[xColIndex] : `Col ${xColIndex + 1}`;
                const yHeader = fileData.headers[yColIndex] !== undefined ? fileData.headers[yColIndex] : `Col ${yColIndex + 1}`;
                label = `${filename.split('.')[0]}: ${yHeader} vs ${xHeader}`;
            }

            const newTraceData = {
                filename, xColIndex, yColIndex, plotType, label,
                style: {
                    color: lineColorInput.value,
                    width: Number.isFinite(lineWidthValue) ? lineWidthValue : 2.2,
                    dash: lineStyleSelect.value
                },
                marker: { 
                    symbol: markerSymbolSelect.value,
                    size: Number.isFinite(markerSizeValue) ? markerSizeValue : 5,
                },
                showLine: showLineCheckbox.checked,
                showMarker: showMarkerCheckbox.checked
            };

            if(editingTraceIndex > -1) { 
                plotConfiguration.traces[editingTraceIndex] = newTraceData; 
                showToast(`Trace updated successfully!`, 'success');
            } else { 
                plotConfiguration.traces.push(newTraceData); 
                showToast(`Trace added successfully!`, 'success');
            }
            
            blockDiv.currentPlotConfiguration = plotConfiguration;
            updateCurrentTracesListDisplay();
            clearTraceDefinitionForm();
            renderPlot();
        });

        clearTracesBtn.addEventListener('click', () => {
            if (plotConfiguration.traces.length > 0 && confirm("Are you sure you want to clear all traces from this plot?")) {
                plotConfiguration.traces = [];
                blockDiv.currentPlotConfiguration = plotConfiguration;
                updateCurrentTracesListDisplay();
                clearTraceDefinitionForm();
                destroyPlot();
                showToast('All traces cleared.', 'info');
            }
        });

        showLegendCheckbox.addEventListener('change', () => {
            plotConfiguration.showLegend = showLegendCheckbox.checked;
            blockDiv.currentPlotConfiguration = plotConfiguration;
            renderPlot();
        });


        savePngBtn.addEventListener('click', () => {
            const targetDpi = Number.parseInt(dpiInput.value, 10) || 300;
            plotConfiguration.savePngDpi = targetDpi;
            blockDiv.currentPlotConfiguration = plotConfiguration;
            syncTitlesFromInputs();

            const model = buildPlotModel(plotConfiguration, uploadedData);
            if (model.error) {
                showToast(`Cannot export: ${model.error}`, 'warning');
                return;
            }

            const exportBaseName = plotConfiguration.plotTitle || blockDiv.dataset.blockTitle || `plot-${plotSpecificIdPrefix}`;
            const filename = exportBaseName.replace(/[^a-z0-9_]+/gi, '_').toLowerCase();

            // Render an off-screen uPlot at higher pixel density for a crisp PNG.
            const baseWidth = Math.max(320, Math.floor(plotContainer.clientWidth) || 650);
            const baseHeight = Math.max(220, Math.floor(plotContainer.clientHeight) || 400);
            const pxRatio = Math.max(1, (targetDpi / 96) * (window.devicePixelRatio || 1));

            const holder = document.createElement('div');
            holder.style.cssText = 'position:fixed;left:-99999px;top:0;pointer-events:none;';
            document.body.appendChild(holder);

            let tempPlot = null;
            const cleanup = () => {
                if (tempPlot) { try { tempPlot.destroy(); } catch (e) {} }
                holder.remove();
            };
            try {
                const opts = buildUplotOptions(model, plotConfiguration, baseWidth, baseHeight, pxRatio);
                tempPlot = new uPlot(opts, model.data, holder);
                requestAnimationFrame(() => {
                    const canvas = holder.querySelector('canvas');
                    if (!canvas) { cleanup(); showToast('Could not render image for export.', 'error'); return; }
                    canvas.toBlob((blob) => {
                        if (blob) {
                            downloadBlob(`${filename}.png`, blob);
                            showToast(`Plot saved as ${filename}.png (${targetDpi} DPI)!`, 'success');
                        } else {
                            showToast('PNG export failed.', 'error');
                        }
                        cleanup();
                    }, 'image/png');
                });
            } catch (err) {
                console.error('Error exporting PNG:', err);
                showToast(`Error exporting PNG: ${err.message}.`, 'error');
                cleanup();
            }
        });

        saveAgrBtn.addEventListener('click', () => {
            plotConfiguration.plotTitle = plotTitleInput.value.trim();
            plotConfiguration.xAxisTitle = xAxisTitleInput.value.trim();
            plotConfiguration.yAxisTitle = yAxisTitleInput.value.trim();
            blockDiv.currentPlotConfiguration = plotConfiguration;

            const exportBaseName = plotConfiguration.plotTitle || blockDiv.dataset.blockTitle || `plot-${plotSpecificIdPrefix}`;
            const filename = exportBaseName.replace(/[^a-z0-9_]+/gi, '_').toLowerCase();
            const exportResult = buildExperimentalAgrContent(plotConfiguration, uploadedData, exportBaseName);

            if (!exportResult.content) {
                showToast(`AGR export skipped: ${exportResult.reason}`, 'warning');
                return;
            }

            downloadTextFile(`${filename}.agr`, exportResult.content, 'application/x-grace');
            const skippedText = exportResult.skippedTraceCount > 0
                ? ` (${exportResult.skippedTraceCount} trace${exportResult.skippedTraceCount === 1 ? '' : 's'} skipped)`
                : '';
            showToast(`Experimental AGR exported: ${filename}.agr${skippedText}`, 'success');
        });

        fitAxesBtn.addEventListener('click', () => {
            if (!blockDiv._uplot) {
                showToast("No plot data to fit axes.", 'warning');
                return;
            }
            // Re-setting the data with resetScales=true re-autoranges both axes to the full data extent.
            blockDiv._uplot.setData(blockDiv._uplot.data, true);
            showToast("Axes fitted to data.", 'info');
        });

        function syncTitlesFromInputs() {
            plotConfiguration.plotTitle = plotTitleInput.value.trim();
            plotConfiguration.xAxisTitle = xAxisTitleInput.value.trim();
            plotConfiguration.yAxisTitle = yAxisTitleInput.value.trim();
            blockDiv.currentPlotConfiguration = plotConfiguration;
        }

        function destroyPlot() {
            if (blockDiv._uplot) {
                try { blockDiv._uplot.destroy(); } catch (e) {}
                blockDiv._uplot = null;
            }
            plotContainer.innerHTML = '';
        }

        function renderPlot() {
            syncTitlesFromInputs();
            const model = buildPlotModel(plotConfiguration, uploadedData);
            if (model.error) {
                destroyPlot();
                showToast(model.error, 'warning');
                return;
            }

            const width = Math.max(320, Math.floor(plotContainer.clientWidth) || 650);
            const height = Math.max(220, Math.floor(plotContainer.clientHeight) || 400);

            try {
                destroyPlot();
                const opts = buildUplotOptions(model, plotConfiguration, width, height);
                blockDiv._uplot = new uPlot(opts, model.data, plotContainer);
                showToast('Plot rendered successfully!', 'success');
                if (model.skipped > 0) {
                    showToast(`${model.skipped} trace(s) skipped (missing data or invalid columns).`, 'info');
                }
            } catch (err) {
                console.error("uPlot rendering error:", err);
                showToast(`Plot rendering failed: ${err.message}. Check console.`, 'error');
            }
        }

        renderPlotBtn.addEventListener('click', renderPlot);

        updateCurrentTracesListDisplay(); 
        clearTraceDefinitionForm(); 
        updateMarkerInputVisibility(); 

        if (plotConfig && plotConfiguration.traces.length > 0) {
            // Defer until the block has been laid out so the container has a size.
            requestAnimationFrame(() => {
                if (blockDiv.isConnected) renderPlot();
            });
        }
        return blockDiv;
    }


    // ============================================================
    // Media blocks: images (png, jpg, svg, webp, gif) and videos (mp4, webm).
    // The file is kept as a data URL in `uploadedMedia` (keyed by file name), stored in the
    // dataset store under MEDIA_KEY_PREFIX, and inlined in board files and standalone pages.
    // ============================================================
    const MEDIA_KEY_PREFIX = 'media::';
    const MEDIA_ACCEPT = 'image/png,image/jpeg,image/gif,image/svg+xml,image/webp,video/mp4,video/webm,.png,.jpg,.jpeg,.gif,.svg,.webp,.mp4,.webm';

    function mediaKind(mime, name = '') {
        if (/^video\//.test(mime) || /\.(mp4|webm|m4v|mov)$/i.test(name)) return 'video';
        return 'image';
    }

    function readFileAsDataUrl(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = e => resolve(e.target.result);
            reader.onerror = () => reject(reader.error || new Error(`Could not read ${file.name}`));
            reader.readAsDataURL(file);
        });
    }

    async function addMedia(file) {
        const dataUrl = await readFileAsDataUrl(file);
        const mime = file.type || (dataUrl.match(/^data:([^;,]+)/) || [])[1] || '';
        const entry = { mime, dataUrl };
        uploadedMedia[file.name] = entry;
        if (!EMBEDDED_BOARD) {
            try { await datasetStore.put(MEDIA_KEY_PREFIX + file.name, entry); }
            catch (e) { console.warn('Could not store media:', e); showToast(`${file.name} is shown but could not be stored (storage full?).`, 'warning'); }
        }
        return file.name;
    }

    function pickMediaFile() {
        return new Promise(resolve => {
            const input = document.createElement('input');
            input.type = 'file';
            input.accept = MEDIA_ACCEPT;
            input.onchange = () => resolve(input.files && input.files[0] ? input.files[0] : null);
            input.click();
        });
    }

    function createMediaBlock(initialConfig = {}) {
        const blockDiv = createBlockContainer(initialConfig.blockTitle || 'Media Block', 'media', initialConfig);
        blockDiv.currentMediaConfig = { media: initialConfig.media || '', caption: initialConfig.caption || '' };

        const container = document.createElement('div');
        container.className = 'media-container';
        const captionDiv = document.createElement('div');
        captionDiv.className = 'media-caption';

        const render = () => {
            container.innerHTML = '';
            const name = blockDiv.currentMediaConfig.media;
            const entry = name && uploadedMedia[name];
            if (!entry) {
                container.textContent = name ? `Media "${name}" not found.` : 'No media yet: click "Choose File".';
                container.classList.add('media-empty');
            } else {
                container.classList.remove('media-empty');
                let el;
                if (mediaKind(entry.mime, name) === 'video') {
                    el = document.createElement('video');
                    Object.assign(el, { src: entry.dataUrl, controls: true, loop: true, muted: true, autoplay: true, playsInline: true });
                } else {
                    el = document.createElement('img');
                    el.src = entry.dataUrl;
                    el.alt = name;
                    el.draggable = false;
                }
                container.appendChild(el);
            }
            const caption = blockDiv.currentMediaConfig.caption;
            captionDiv.style.display = caption ? 'block' : 'none';
            if (caption && typeof marked !== 'undefined' && typeof DOMPurify !== 'undefined') {
                captionDiv.innerHTML = mdToHtml(caption);
                upgradeMath(captionDiv);
            } else {
                captionDiv.textContent = caption;
            }
        };

        const headerControlsDiv = blockDiv.querySelector('.header-controls');
        const removeBtn = headerControlsDiv.querySelector('.remove-btn');
        const chooseBtn = document.createElement('button');
        chooseBtn.textContent = 'Choose File';
        chooseBtn.title = 'Image (png, jpg, svg, webp, gif) or video (mp4, webm)';
        chooseBtn.onclick = async () => {
            const file = await pickMediaFile();
            if (!file) return;
            try {
                blockDiv.currentMediaConfig.media = await addMedia(file);
                render();
            } catch (e) {
                showToast(`Could not load ${file.name}: ${e.message}`, 'error');
            }
        };
        const captionBtn = document.createElement('button');
        captionBtn.textContent = 'Caption';
        captionBtn.title = 'Edit the caption (Markdown)';
        captionBtn.onclick = () => {
            const next = prompt('Caption (Markdown, empty = none):', blockDiv.currentMediaConfig.caption || '');
            if (next === null) return;
            blockDiv.currentMediaConfig.caption = next;
            render();
        };
        headerControlsDiv.insertBefore(chooseBtn, removeBtn);
        headerControlsDiv.insertBefore(captionBtn, removeBtn);

        blockDiv.appendChild(container);
        blockDiv.appendChild(captionDiv);
        render();
        return blockDiv;
    }

    // ============================================================
    // Heatmap (2D) blocks: z(x, y) from an uploaded dataset, either
    //   'xyz'    -- three columns x y z on a regular grid (gnuplot pm3d style), or
    //   'matrix' -- each row of the file is one y row of z values (optional extent).
    // Drawn on a canvas: colour map, colour bar, hover read-out, drag-to-zoom, double-click reset.
    // ============================================================
    const COLORMAPS = {
        viridis: ['#440154', '#482878', '#3e4989', '#31688e', '#26828e', '#1f9e89', '#35b779', '#6ece58', '#b5de2b', '#fde725'],
        magma: ['#000004', '#180f3d', '#440f76', '#721f81', '#9e2f7f', '#cd4071', '#f1605d', '#fd9668', '#feca8d', '#fcfdbf'],
        inferno: ['#000004', '#1b0c41', '#4a0c6b', '#781c6d', '#a52c60', '#cf4446', '#ed6925', '#fb9b06', '#f7d13d', '#fcffa4'],
        RdBu_r: ['#053061', '#2166ac', '#4393c3', '#92c5de', '#d1e5f0', '#f7f7f7', '#fddbc7', '#f4a582', '#d6604d', '#b2182b', '#67001f'],
        coolwarm: ['#3b4cc0', '#6788ee', '#9abbff', '#c9d7f0', '#edd1c2', '#f7a889', '#e26952', '#b40426'],
        gray: ['#000000', '#ffffff'],
        jet: ['#00007f', '#0000ff', '#007fff', '#00ffff', '#7fff7f', '#ffff00', '#ff7f00', '#ff0000', '#7f0000']
    };
    const DIVERGING = new Set(['RdBu_r', 'coolwarm']);

    function hexToRgb(h) {
        const v = parseInt(h.slice(1), 16);
        return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
    }

    function colormapLut(name, n = 256) {
        const stops = (COLORMAPS[name] || COLORMAPS.viridis).map(hexToRgb);
        const lut = new Uint8ClampedArray(n * 3);
        for (let i = 0; i < n; i++) {
            const t = i / (n - 1) * (stops.length - 1);
            const k = Math.min(stops.length - 2, Math.floor(t)), f = t - k;
            for (let c = 0; c < 3; c++) lut[i * 3 + c] = stops[k][c] + f * (stops[k + 1][c] - stops[k][c]);
        }
        return lut;
    }

    function niceTicks(lo, hi, target = 6) {
        if (!(hi > lo)) return [lo];
        const raw = (hi - lo) / target, mag = Math.pow(10, Math.floor(Math.log10(raw)));
        const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => raw <= s) || 10 * mag;
        const ticks = [];
        for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-9; v += step) ticks.push(Math.abs(v) < step * 1e-9 ? 0 : v);
        return ticks;
    }

    function formatTick(v) {
        const a = Math.abs(v);
        if (a !== 0 && (a >= 1e4 || a < 1e-3)) return v.toExponential(1);
        return String(Number(v.toPrecision(6)));
    }

    // -> { xs, ys, z (Float64Array ny*nx, row = y), nx, ny } or { error }
    function buildHeatmapGrid(data, cfg) {
        if (!data || !data.rows || !data.rows.length) return { error: 'No data.' };
        const num = v => (typeof v === 'number' ? v : Number(v));
        if (cfg.mode === 'matrix') {
            const rows = data.rows.map(r => r.map(num));
            const ny = rows.length, nx = Math.max(...rows.map(r => r.length));
            const z = new Float64Array(nx * ny).fill(NaN);
            rows.forEach((r, j) => r.forEach((v, i) => { if (Number.isFinite(v)) z[j * nx + i] = v; }));
            const ext = Array.isArray(cfg.extent) && cfg.extent.length === 4 && cfg.extent.every(Number.isFinite) ? cfg.extent : [0, nx - 1, 0, ny - 1];
            const lin = (a, b, n) => Array.from({ length: n }, (_, i) => (n > 1 ? a + (b - a) * i / (n - 1) : a));
            return { xs: lin(ext[0], ext[1], nx), ys: lin(ext[2], ext[3], ny), z, nx, ny };
        }
        const xi = cfg.xCol ?? 0, yi = cfg.yCol ?? 1, zi = cfg.zCol ?? 2;
        const pts = [];
        for (const r of data.rows) {
            const x = num(r[xi]), y = num(r[yi]), zv = num(r[zi]);
            if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(zv)) pts.push([x, y, zv]);
        }
        if (!pts.length) return { error: 'No numeric x y z rows in the chosen columns.' };
        const key = v => Number(v.toPrecision(10));
        const xs = [...new Set(pts.map(p => key(p[0])))].sort((a, b) => a - b);
        const ys = [...new Set(pts.map(p => key(p[1])))].sort((a, b) => a - b);
        const xIdx = new Map(xs.map((v, i) => [v, i])), yIdx = new Map(ys.map((v, i) => [v, i]));
        const nx = xs.length, ny = ys.length;
        if (nx * ny > 16e6) return { error: `Grid too large (${nx} x ${ny}).` };
        const z = new Float64Array(nx * ny).fill(NaN);
        for (const [x, y, zv] of pts) z[yIdx.get(key(y)) * nx + xIdx.get(key(x))] = zv;
        return { xs, ys, z, nx, ny };
    }

    function drawHeatmap(canvas, grid, cfg, view, cssW, cssH, dpr) {
        canvas.width = Math.round(cssW * dpr);
        canvas.height = Math.round(cssH * dpr);
        canvas.style.width = `${cssW}px`;
        canvas.style.height = `${cssH}px`;
        const ctx = canvas.getContext('2d');
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, cssW, cssH);

        const { xs, ys, z, nx, ny } = grid;
        const dx = nx > 1 ? (xs[nx - 1] - xs[0]) / (nx - 1) : 1, dy = ny > 1 ? (ys[ny - 1] - ys[0]) / (ny - 1) : 1;
        const full = [xs[0] - dx / 2, xs[nx - 1] + dx / 2, ys[0] - dy / 2, ys[ny - 1] + dy / 2];
        const [vx0, vx1, vy0, vy1] = view || full;

        // colour scale
        let zmin = Number.isFinite(cfg.zMin) ? cfg.zMin : Infinity, zmax = Number.isFinite(cfg.zMax) ? cfg.zMax : -Infinity;
        if (!Number.isFinite(cfg.zMin) || !Number.isFinite(cfg.zMax)) {
            let lo = Infinity, hi = -Infinity;
            for (const v of z) if (Number.isFinite(v) && (!cfg.logZ || v > 0)) { if (v < lo) lo = v; if (v > hi) hi = v; }
            if (!Number.isFinite(cfg.zMin)) zmin = lo;
            if (!Number.isFinite(cfg.zMax)) zmax = hi;
            if (cfg.symmetric && !Number.isFinite(cfg.zMin) && !Number.isFinite(cfg.zMax)) { const m = Math.max(Math.abs(lo), Math.abs(hi)); zmin = -m; zmax = m; }
        }
        if (!(zmax > zmin)) zmax = zmin + 1;
        const tf = v => (cfg.logZ ? Math.log10(v) : v);
        const t0 = tf(zmin), t1 = tf(zmax);
        const lut = colormapLut(cfg.colormap);

        // layout
        const title = cfg.title || '';
        const m = { l: 72, r: 92, t: title ? 38 : 14, b: 54 };
        const pw = Math.max(40, cssW - m.l - m.r), ph = Math.max(40, cssH - m.t - m.b);
        const X = v => m.l + (v - vx0) / (vx1 - vx0) * pw;
        const Y = v => m.t + ph - (v - vy0) / (vy1 - vy0) * ph;

        // the image: one pixel per cell, scaled up without smoothing
        const off = document.createElement('canvas');
        off.width = nx; off.height = ny;
        const octx = off.getContext('2d');
        const img = octx.createImageData(nx, ny);
        for (let j = 0; j < ny; j++) {
            for (let i = 0; i < nx; i++) {
                const v = z[j * nx + i], p = ((ny - 1 - j) * nx + i) * 4;
                if (!Number.isFinite(v) || (cfg.logZ && v <= 0)) { img.data[p + 3] = 0; continue; }
                const k = Math.max(0, Math.min(255, Math.round((tf(v) - t0) / (t1 - t0) * 255)));
                img.data[p] = lut[k * 3]; img.data[p + 1] = lut[k * 3 + 1]; img.data[p + 2] = lut[k * 3 + 2]; img.data[p + 3] = 255;
            }
        }
        octx.putImageData(img, 0, 0);
        ctx.save();
        ctx.beginPath(); ctx.rect(m.l, m.t, pw, ph); ctx.clip();
        ctx.imageSmoothingEnabled = !!cfg.smooth;
        ctx.drawImage(off, X(full[0]), Y(full[3]), X(full[1]) - X(full[0]), Y(full[2]) - Y(full[3]));
        ctx.restore();

        // frame, ticks, labels
        ctx.strokeStyle = AXIS_COLOR; ctx.fillStyle = AXIS_COLOR; ctx.lineWidth = 1.2;
        ctx.strokeRect(m.l, m.t, pw, ph);
        ctx.font = `13px ${SCIENTIFIC_FONT_FAMILY}`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'top';
        for (const v of niceTicks(vx0, vx1)) { const x = X(v); ctx.beginPath(); ctx.moveTo(x, m.t + ph); ctx.lineTo(x, m.t + ph + 5); ctx.stroke(); ctx.fillText(formatTick(v), x, m.t + ph + 7); }
        ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
        for (const v of niceTicks(vy0, vy1)) { const y = Y(v); ctx.beginPath(); ctx.moveTo(m.l - 5, y); ctx.lineTo(m.l, y); ctx.stroke(); ctx.fillText(formatTick(v), m.l - 7, y); }
        ctx.font = `15px ${SCIENTIFIC_FONT_FAMILY}`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
        if (cfg.xLabel) ctx.fillText(cfg.xLabel, m.l + pw / 2, cssH - 6);
        if (cfg.yLabel) { ctx.save(); ctx.translate(16, m.t + ph / 2); ctx.rotate(-Math.PI / 2); ctx.textBaseline = 'middle'; ctx.fillText(cfg.yLabel, 0, 0); ctx.restore(); }
        if (title) { ctx.font = `600 18px ${SCIENTIFIC_FONT_FAMILY}`; ctx.textBaseline = 'top'; ctx.fillText(title, m.l + pw / 2, 8); }

        // colour bar
        const cbx = m.l + pw + 16, cbw = 16;
        for (let k = 0; k < ph; k++) {
            const li = Math.round((1 - k / Math.max(1, ph - 1)) * 255);
            ctx.fillStyle = `rgb(${lut[li * 3]},${lut[li * 3 + 1]},${lut[li * 3 + 2]})`;
            ctx.fillRect(cbx, m.t + k, cbw, 1.5);
        }
        ctx.strokeStyle = AXIS_COLOR; ctx.strokeRect(cbx, m.t, cbw, ph);
        ctx.fillStyle = AXIS_COLOR; ctx.font = `12px ${SCIENTIFIC_FONT_FAMILY}`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        for (const tv of niceTicks(t0, t1, 5)) {
            const y = m.t + ph - (tv - t0) / (t1 - t0) * ph;
            ctx.beginPath(); ctx.moveTo(cbx + cbw, y); ctx.lineTo(cbx + cbw + 4, y); ctx.stroke();
            ctx.fillText(cfg.logZ ? `1e${formatTick(tv)}` : formatTick(tv), cbx + cbw + 6, y);
        }
        if (cfg.zLabel) { ctx.save(); ctx.translate(cssW - 10, m.t + ph / 2); ctx.rotate(-Math.PI / 2); ctx.textAlign = 'center'; ctx.font = `14px ${SCIENTIFIC_FONT_FAMILY}`; ctx.fillText(cfg.zLabel, 0, 0); ctx.restore(); }

        return { m, pw, ph, view: [vx0, vx1, vy0, vy1], full, dx, dy };
    }

    function createHeatmapBlock(initialConfig = {}) {
        const blockDiv = createBlockContainer(initialConfig.blockTitle || '2D Plot', 'heatmap', initialConfig);
        const cfg = Object.assign({
            filename: '', mode: 'xyz', xCol: 0, yCol: 1, zCol: 2, extent: null, colormap: 'viridis',
            zMin: null, zMax: null, logZ: false, symmetric: false, smooth: false,
            title: '', xLabel: '', yLabel: '', zLabel: '', view: null, settingsVisible: true
        }, JSON.parse(JSON.stringify(initialConfig.heatmapConfig || {})));
        blockDiv.currentHeatmapConfig = cfg;

        // --- settings
        const controls = document.createElement('div');
        controls.className = 'plot-controls heatmap-controls';
        if (!cfg.settingsVisible) controls.classList.add('hidden');
        const field = (label, el) => { const l = document.createElement('label'); l.textContent = `${label} `; l.appendChild(el); controls.appendChild(l); controls.appendChild(document.createTextNode(' ')); return el; };
        const select = (opts, value) => { const s = document.createElement('select'); opts.forEach(([v, t]) => { const o = document.createElement('option'); o.value = v; o.textContent = t; s.appendChild(o); }); s.value = value; return s; };
        const input = (type, value, ph = '') => { const i = document.createElement('input'); i.type = type; if (type === 'checkbox') i.checked = !!value; else i.value = value ?? ''; i.placeholder = ph; return i; };

        const srcSel = field('Data', select([['', '-- Data Source --'], ...Object.keys(uploadedData).map(n => [n, n])], cfg.filename));
        srcSel.classList.add('plot-block-datasource-select');
        const modeSel = field('Layout', select([['xyz', 'x y z columns'], ['matrix', 'matrix (rows = y)']], cfg.mode));
        const xSel = field('x', select([], '')), ySel = field('y', select([], '')), zSel = field('z', select([], ''));
        const extIn = field('extent x0,x1,y0,y1', input('text', cfg.extent ? cfg.extent.join(',') : '', 'matrix only'));
        controls.appendChild(document.createElement('br'));
        const cmSel = field('Colours', select(Object.keys(COLORMAPS).map(k => [k, k]), cfg.colormap));
        const zMinIn = field('z min', input('number', cfg.zMin, 'auto')), zMaxIn = field('z max', input('number', cfg.zMax, 'auto'));
        const logIn = field('log z', input('checkbox', cfg.logZ)), symIn = field('symmetric', input('checkbox', cfg.symmetric));
        const smoothIn = field('smooth', input('checkbox', cfg.smooth));
        controls.appendChild(document.createElement('br'));
        const titleIn = field('Title', input('text', cfg.title)), xlIn = field('x label', input('text', cfg.xLabel));
        const ylIn = field('y label', input('text', cfg.yLabel)), zlIn = field('z label', input('text', cfg.zLabel));
        const renderBtn = document.createElement('button');
        renderBtn.textContent = 'Render/Update 2D Plot';
        controls.appendChild(renderBtn);

        const fillColumns = () => {
            const d = uploadedData[srcSel.value];
            [xSel, ySel, zSel].forEach((s, k) => {
                s.innerHTML = '';
                (d ? d.headers : []).forEach((h, i) => { const o = document.createElement('option'); o.value = i; o.textContent = `Col ${i + 1}: ${h}`; s.appendChild(o); });
                s.value = String([cfg.xCol, cfg.yCol, cfg.zCol][k]);
                if (s.selectedIndex < 0 && s.options.length) s.selectedIndex = Math.min(k, s.options.length - 1);
            });
            const xyz = modeSel.value === 'xyz';
            [xSel, ySel, zSel].forEach(s => { s.parentElement.style.display = xyz ? '' : 'none'; });
            extIn.parentElement.style.display = xyz ? 'none' : '';
        };
        srcSel.addEventListener('change', fillColumns);
        modeSel.addEventListener('change', fillColumns);
        fillColumns();

        const numOrNull = s => (s.trim() === '' || !Number.isFinite(Number(s)) ? null : Number(s));
        const readControls = () => {
            const ext = extIn.value.split(',').map(Number);
            Object.assign(cfg, {
                filename: srcSel.value, mode: modeSel.value, xCol: +xSel.value || 0, yCol: +ySel.value || 0, zCol: +zSel.value || 0,
                extent: ext.length === 4 && ext.every(Number.isFinite) ? ext : null, colormap: cmSel.value,
                zMin: numOrNull(zMinIn.value), zMax: numOrNull(zMaxIn.value), logZ: logIn.checked, symmetric: symIn.checked,
                smooth: smoothIn.checked, title: titleIn.value, xLabel: xlIn.value, yLabel: ylIn.value, zLabel: zlIn.value
            });
        };

        // --- canvas
        const container = document.createElement('div');
        container.className = 'heatmap-container';
        const canvas = document.createElement('canvas');
        const zoomBox = document.createElement('div');
        zoomBox.className = 'heatmap-zoombox';
        const tip = document.createElement('div');
        tip.className = 'heatmap-tip';
        container.append(canvas, zoomBox, tip);

        let grid = null, layout = null, gridKey = '';
        const redraw = () => {
            const d = uploadedData[cfg.filename];
            const key = `${cfg.filename}|${cfg.mode}|${cfg.xCol}|${cfg.yCol}|${cfg.zCol}|${cfg.extent}`;
            if (!grid || key !== gridKey) { grid = d ? buildHeatmapGrid(d, cfg) : { error: 'Choose a data source in the settings.' }; gridKey = key; }
            const w = Math.max(200, Math.floor(container.clientWidth)), h = Math.max(160, Math.floor(container.clientHeight));
            if (grid.error) {
                layout = null;
                canvas.width = w; canvas.height = h; canvas.style.width = `${w}px`; canvas.style.height = `${h}px`;
                const ctx = canvas.getContext('2d'); ctx.clearRect(0, 0, w, h); ctx.fillStyle = '#666'; ctx.font = '14px sans-serif';
                ctx.fillText(grid.error, 12, 24);
                return;
            }
            layout = drawHeatmap(canvas, grid, cfg, cfg.view, w, h, window.devicePixelRatio || 1);
        };
        blockDiv._heatmapRedraw = redraw;
        blockDiv._heatmapCanvas = canvas;

        renderBtn.onclick = () => { readControls(); grid = null; cfg.view = null; redraw(); };

        const toData = (ev) => {
            if (!layout) return null;
            const r = canvas.getBoundingClientRect();
            const px = ev.clientX - r.left, py = ev.clientY - r.top;
            const { m, pw, ph, view } = layout;
            if (px < m.l || px > m.l + pw || py < m.t || py > m.t + ph) return { px, py, inside: false };
            return { px, py, inside: true, x: view[0] + (px - m.l) / pw * (view[1] - view[0]), y: view[3] - (py - m.t) / ph * (view[3] - view[2]) };
        };
        let drag = null;
        canvas.addEventListener('mousedown', ev => { const p = toData(ev); if (p && p.inside) { drag = p; ev.preventDefault(); ev.stopPropagation(); } });
        canvas.addEventListener('mousemove', ev => {
            const p = toData(ev);
            if (drag && p) {
                Object.assign(zoomBox.style, { display: 'block', left: `${Math.min(drag.px, p.px)}px`, top: `${Math.min(drag.py, p.py)}px`,
                    width: `${Math.abs(p.px - drag.px)}px`, height: `${Math.abs(p.py - drag.py)}px` });
            }
            if (p && p.inside && grid && !grid.error) {
                const i = Math.round((p.x - grid.xs[0]) / layout.dx), j = Math.round((p.y - grid.ys[0]) / layout.dy);
                const v = i >= 0 && i < grid.nx && j >= 0 && j < grid.ny ? grid.z[j * grid.nx + i] : NaN;
                tip.textContent = `x ${formatTick(p.x)}, y ${formatTick(p.y)}, z ${Number.isFinite(v) ? formatTick(v) : '–'}`;
                tip.style.display = 'block';
            } else tip.style.display = 'none';
        });
        canvas.addEventListener('mouseleave', () => { tip.style.display = 'none'; });
        document.addEventListener('mouseup', ev => {
            if (!drag) return;
            const p = toData(ev), start = drag;
            drag = null; zoomBox.style.display = 'none';
            if (!p || Math.abs(p.px - start.px) < 6 || Math.abs(p.py - start.py) < 6 || !layout) return;
            const { m, pw, ph, view } = layout;
            const xAt = px => view[0] + (Math.min(Math.max(px, m.l), m.l + pw) - m.l) / pw * (view[1] - view[0]);
            const yAt = py => view[3] - (Math.min(Math.max(py, m.t), m.t + ph) - m.t) / ph * (view[3] - view[2]);
            cfg.view = [xAt(Math.min(start.px, p.px)), xAt(Math.max(start.px, p.px)), yAt(Math.max(start.py, p.py)), yAt(Math.min(start.py, p.py))];
            redraw();
        });
        canvas.addEventListener('dblclick', () => { cfg.view = null; redraw(); });

        // --- header buttons
        const headerControlsDiv = blockDiv.querySelector('.header-controls');
        const removeBtn = headerControlsDiv.querySelector('.remove-btn');
        const toggleBtn = document.createElement('button');
        toggleBtn.textContent = cfg.settingsVisible ? 'Hide Settings' : 'Show Settings';
        toggleBtn.onclick = () => {
            const hidden = controls.classList.toggle('hidden');
            cfg.settingsVisible = !hidden;
            toggleBtn.textContent = hidden ? 'Show Settings' : 'Hide Settings';
            requestAnimationFrame(redraw);
        };
        const pngBtn = document.createElement('button');
        pngBtn.textContent = 'Save PNG';
        pngBtn.onclick = () => {
            if (!layout) return;
            const big = document.createElement('canvas');
            drawHeatmap(big, grid, cfg, cfg.view, container.clientWidth, container.clientHeight, 300 / 96);
            const a = document.createElement('a');
            a.href = big.toDataURL('image/png');
            a.download = `${safeFileName(blockDiv.dataset.blockTitle || 'heatmap')}.png`;
            a.click();
        };
        headerControlsDiv.insertBefore(toggleBtn, removeBtn);
        headerControlsDiv.insertBefore(pngBtn, removeBtn);
        // Static HTML export: the current view as a PNG data URL.
        blockDiv._renderStaticImage = (dpr) => {
            if (!layout) return null;
            const c = document.createElement('canvas');
            drawHeatmap(c, grid, cfg, cfg.view, container.clientWidth, container.clientHeight, dpr);
            return c.toDataURL('image/png');
        };

        blockDiv.appendChild(controls);
        blockDiv.appendChild(container);
        requestAnimationFrame(() => { if (blockDiv.isConnected) redraw(); });
        return blockDiv;
    }


    // --- Board Save/Load Functionality ---
    function getCurrentBoardState() {
        const blocksState = Array.from(bulletinBoard.children).map(blockDiv => {
            const type = blockDiv.dataset.type;
            const persistedBlockTitle = normalizeBlockTitle(
                blockDiv.dataset.blockTitle || blockDiv.querySelector('.block-header h4')?.textContent,
                { plot: 'Plot Block', media: 'Media Block', heatmap: '2D Plot' }[type] || 'Text Block'
            );
            const style = { 
                left: blockDiv.style.left || blockDiv.dataset.finalLeft || '20px',
                top: blockDiv.style.top || blockDiv.dataset.finalTop || '20px',
                zIndex: blockDiv.style.zIndex || '10'
            };
            if (type === 'text') {
                style.width = blockDiv.style.width || blockDiv.dataset.finalWidth || '380px';
                style.height = blockDiv.style.height || blockDiv.dataset.finalHeight || '250px';
                const textConfig = blockDiv.currentTextBlockConfig || {};
                return { 
                    type: 'text', 
                    blockTitle: persistedBlockTitle,
                    content: textConfig.content || '',
                    isEditingMode: textConfig.isEditingMode !== undefined ? textConfig.isEditingMode : true,
                    style: style 
                };
            } else if (type === 'plot') {
                const plotConfig = blockDiv.currentPlotConfiguration || {};
                style.width = blockDiv.style.width || blockDiv.dataset.finalWidth || '650px'; 
                style.height = blockDiv.style.height || blockDiv.dataset.finalHeight || '550px';
                return { 
                    type: 'plot', 
                    blockTitle: persistedBlockTitle,
                    plotConfig: {
                        traces: plotConfig.traces || [],
                        plotTitle: plotConfig.plotTitle || '',
                        xAxisTitle: plotConfig.xAxisTitle || '',
                        yAxisTitle: plotConfig.yAxisTitle || '',
                        settingsVisible: plotConfig.settingsVisible !== undefined ? plotConfig.settingsVisible : true,
                        showLegend: plotConfig.showLegend !== undefined ? plotConfig.showLegend : true,
                        savePngDpi: plotConfig.savePngDpi || 300,
                        xRange: plotConfig.xRange || null,
                        yRange: plotConfig.yRange || null,
                        legendPos: plotConfig.legendPos || 'tr'
                    },
                    style: style
                };
            } else if (type === 'media') {
                style.width = blockDiv.style.width || blockDiv.dataset.finalWidth || '500px';
                style.height = blockDiv.style.height || blockDiv.dataset.finalHeight || '400px';
                const mc = blockDiv.currentMediaConfig || {};
                return { type: 'media', blockTitle: persistedBlockTitle, media: mc.media || '', caption: mc.caption || '', style };
            } else if (type === 'heatmap') {
                style.width = blockDiv.style.width || blockDiv.dataset.finalWidth || '650px';
                style.height = blockDiv.style.height || blockDiv.dataset.finalHeight || '550px';
                return { type: 'heatmap', blockTitle: persistedBlockTitle,
                    heatmapConfig: JSON.parse(JSON.stringify(blockDiv.currentHeatmapConfig || {})), style };
            }
            return null;
        }).filter(b => b !== null);

        return {
            boardName: currentBoardName === "New Board" ? (boardNameInput.value.trim() || "Untitled Board") : currentBoardName,
            // Datasets live in the dataset store (IndexedDB/localStorage), not
            // inline, so the board layout stays small. We only record which
            // datasets this board references.
            datasetNames: Object.keys(uploadedData),
            mediaNames: [...new Set(blocksState.filter(b => b.type === 'media' && b.media).map(b => b.media))],
            blocks: blocksState
        };
    }

    async function restoreBoardFromState(stateData) {
        if (!stateData) {
            showToast("No state data to restore.", 'error');
            return;
        }
        createNewBoard(false, false);

        currentBoardName = stateData.boardName || "Untitled (Loaded)";
        boardNameInput.value = currentBoardName;
        currentBoardNameDisplay.textContent = `Current Board: ${currentBoardName}`;

        // Load referenced datasets. Older boards stored data inline under
        // `uploadedData`; migrate those into the dataset store on load.
        uploadedData = {};
        if (stateData.uploadedData && typeof stateData.uploadedData === 'object') {
            uploadedData = stateData.uploadedData;
            if (!EMBEDDED_BOARD) {          // a standalone page must not write into the viewer's storage
                for (const [name, data] of Object.entries(uploadedData)) {
                    await datasetStore.put(name, data);
                }
            }
        } else {
            const names = stateData.datasetNames || [];
            for (const name of names) {
                const data = await datasetStore.get(name);
                if (data) uploadedData[name] = data;
                else showToast(`Dataset "${name}" was not found in storage.`, 'warning');
            }
        }
        // Media for media blocks: inline (board files, standalone pages) or from the store.
        uploadedMedia = {};
        if (stateData.uploadedMedia && typeof stateData.uploadedMedia === 'object') {
            uploadedMedia = stateData.uploadedMedia;
            if (!EMBEDDED_BOARD) {
                for (const [name, entry] of Object.entries(uploadedMedia)) {
                    try { await datasetStore.put(MEDIA_KEY_PREFIX + name, entry); } catch (e) { console.warn('media store failed', e); }
                }
            }
        } else {
            for (const name of stateData.mediaNames || []) {
                const entry = await datasetStore.get(MEDIA_KEY_PREFIX + name);
                if (entry) uploadedMedia[name] = entry;
                else showToast(`Media "${name}" was not found in storage.`, 'warning');
            }
        }
        updateUploadedFilesList();
        highestZIndex = 10;
        
        document.querySelectorAll('.plot-block-datasource-select').forEach(select => {
            select.innerHTML = `<option value="">-- Data Source --</option>`;
            Object.keys(uploadedData).forEach(filename => {
                const option = document.createElement('option');
                option.value = filename; option.textContent = filename;
                select.appendChild(option);
            });
        });

        blockIdCounter = 0; 
        (stateData.blocks || []).forEach(blockState => {
            if (blockState.style && blockState.style.zIndex) {
                const z = Number.parseInt(blockState.style.zIndex, 10);
                if (!isNaN(z) && z >= highestZIndex) {
                    highestZIndex = z + 1;
                }
            }

            if (EMBEDDED_BOARD) {           // read-only page: rendered text, settings folded away
                if (blockState.type === 'text') blockState = { ...blockState, isEditingMode: false };
                if (blockState.type === 'plot') blockState = { ...blockState, plotConfig: { ...blockState.plotConfig, settingsVisible: false } };
                if (blockState.type === 'heatmap') blockState = { ...blockState, heatmapConfig: { ...blockState.heatmapConfig, settingsVisible: false } };
            }
            if (blockState.type === 'text') {
                createTextBlock(blockState);
            } else if (blockState.type === 'plot') {
                revisedCreatePlotBlock(blockState);
            } else if (blockState.type === 'media') {
                createMediaBlock(blockState);
            } else if (blockState.type === 'heatmap') {
                createHeatmapBlock(blockState);
            }
        });
        if (!EMBEDDED_BOARD) showToast(`Board "${currentBoardName}" loaded successfully!`, 'success');
        updateBulletinBoardHeight(); // Final update after loading all blocks
    }

    async function saveCurrentBoard() {
        let boardNameToSave = boardNameInput.value.trim();
        if (!boardNameToSave) {
            if (currentBoardName !== "New Board") {
                boardNameToSave = currentBoardName;
            } else {
                boardNameToSave = prompt("Please enter a name for this board:", "My Analysis Board");
                if (!boardNameToSave) {
                    showToast("Save cancelled. Board name is required.", 'warning');
                    return;
                }
            }
        }

        const stateToSave = getCurrentBoardState();
        stateToSave.boardName = boardNameToSave;

        if (boundFile) {
            try {
                if (await saveBoundFile(boardNameToSave)) showToast(`Saved to ${boundFile.name}`, 'success');
                else showToast(`Not saved to ${boundFile.name} (it changed on disk). Reload to see it.`, 'warning');
            } catch (e) {
                console.error('Saving to file failed:', e);
                showToast(`Could not save to ${boundFile.name}: ${e.message}. Use "Export Board File" to keep your changes.`, 'error');
            }
        }

        try {
            // Persist datasets to the dataset store, then the (small) layout.
            for (const [name, data] of Object.entries(uploadedData)) {
                await datasetStore.put(name, data);
            }
            for (const name of stateToSave.mediaNames) {
                if (uploadedMedia[name]) await datasetStore.put(MEDIA_KEY_PREFIX + name, uploadedMedia[name]);
            }
            localStorage.setItem(LS_BOARD_DATA_PREFIX + boardNameToSave, JSON.stringify(stateToSave));
            let savedBoards = JSON.parse(localStorage.getItem(LS_SAVED_BOARDS_LIST_KEY)) || [];
            if (!savedBoards.includes(boardNameToSave)) {
                savedBoards.push(boardNameToSave);
                localStorage.setItem(LS_SAVED_BOARDS_LIST_KEY, JSON.stringify(savedBoards));
            }
            populateLoadBoardSelector();
            currentBoardName = boardNameToSave;
            currentBoardNameDisplay.textContent = `Current Board: ${currentBoardName}`;
            boardNameInput.value = currentBoardName;
            if (!boundFile) showToast(`Board "${boardNameToSave}" saved successfully!`, 'success');
            garbageCollectDatasets();
        } catch (e) {
            console.error("Error saving board:", e);
            let message = `Error saving board: ${e.message}.`;
            if (e.name === 'QuotaExceededError') {
                message += ' Storage might be full. Try deleting old boards.';
            }
            showToast(message, 'error');
        }
    }

    async function loadBoard() {
        const boardNameToLoad = loadBoardSelect.value;
        if (!boardNameToLoad) {
            showToast("Please select a board to load.", 'warning');
            return;
        }
        try {
            const stateString = localStorage.getItem(LS_BOARD_DATA_PREFIX + boardNameToLoad);
            if (stateString) {
                const stateData = JSON.parse(stateString);
                await restoreBoardFromState(stateData);
            } else {
                showToast(`Could not find saved data for board "${boardNameToLoad}".`, 'error');
            }
        } catch (e) {
            console.error("Error loading board:", e);
            showToast(`Error loading board: ${e.message}.`, 'error');
        }
    }

    function deleteBoard() {
        const boardNameToDelete = loadBoardSelect.value;
        if (!boardNameToDelete) {
            showToast("Please select a board to delete.", 'warning');
            return;
        }
        if (confirm(`Are you sure you want to delete the board "${boardNameToDelete}"? This cannot be undone.`)) {
            localStorage.removeItem(LS_BOARD_DATA_PREFIX + boardNameToDelete);
            let savedBoards = JSON.parse(localStorage.getItem(LS_SAVED_BOARDS_LIST_KEY)) || [];
            savedBoards = savedBoards.filter(name => name !== boardNameToDelete);
            localStorage.setItem(LS_SAVED_BOARDS_LIST_KEY, JSON.stringify(savedBoards));
            populateLoadBoardSelector();
            if (currentBoardName === boardNameToDelete) {
                createNewBoard(false, false);
            }
            showToast(`Board "${boardNameToDelete}" deleted.`, 'success');
            garbageCollectDatasets();
        }
    }

    function createNewBoard(confirmUser = true, showMessage = true) {
        if (confirmUser && bulletinBoard.children.length > 0 && !confirm("Are you sure you want to create a new board? Unsaved changes will be lost.")) {
            return;
        }
        Array.from(bulletinBoard.children).forEach(block => {
            if (blockResizeObserver) blockResizeObserver.unobserve(block);
            if (block._uplot) { try { block._uplot.destroy(); } catch (e) {} block._uplot = null; }
        });
        bulletinBoard.innerHTML = '';
        uploadedFilesListUl.innerHTML = ''; 
        uploadedData = {}; 
        uploadedMedia = {};
        blockIdCounter = 0; 
        highestZIndex = 10; 
        
        currentBoardName = "New Board";
        currentBoardNameDisplay.textContent = `Current Board: ${currentBoardName}`;
        boardNameInput.value = ""; 
        loadBoardSelect.value = ""; 
        document.querySelectorAll('.plot-block-datasource-select').forEach(select => {
            select.innerHTML = `<option value="">-- Data Source --</option>`;
        });
        if (showMessage) {
            showToast("New board created!", 'info');
        }
        updateBulletinBoardHeight();
    }

    function populateLoadBoardSelector() {
        const savedBoards = JSON.parse(localStorage.getItem(LS_SAVED_BOARDS_LIST_KEY)) || [];
        loadBoardSelect.innerHTML = '<option value="">-- Load a Saved Board --</option>'; 
        savedBoards.forEach(name => {
            const option = document.createElement('option');
            option.value = name;
            option.textContent = name;
            loadBoardSelect.appendChild(option);
        });
    }

    // --- Board files and standalone pages ---
    // A board file is the saved layout with its datasets inlined (restoreBoardFromState
    // already accepts inline `uploadedData`), so it moves between browsers and machines.
    function getPortableBoardState() {
        const state = getCurrentBoardState();
        state.uploadedData = uploadedData;
        state.uploadedMedia = Object.fromEntries(state.mediaNames.filter(n => uploadedMedia[n]).map(n => [n, uploadedMedia[n]]));
        delete state.datasetNames;
        delete state.mediaNames;
        return state;
    }

    function safeFileName(name) {
        return String(name || 'board').replace(/[^a-z0-9_-]+/gi, '_').replace(/^_+|_+$/g, '') || 'board';
    }

    function exportBoardFile() {
        const state = getPortableBoardState();
        downloadTextFile(`${safeFileName(state.boardName)}.json`, JSON.stringify(state), 'application/json');
        showToast(`Board exported with ${Object.keys(state.uploadedData).length} dataset(s).`, 'success');
    }

    async function importBoardFile(event) {
        const file = event.target.files[0];
        if (!file) return;
        try {
            unbindFile();
            await restoreBoardFromState(JSON.parse(await file.text()));
        } catch (e) {
            console.error('Error importing board file:', e);
            showToast(`Could not import ${file.name}: ${e.message}`, 'error');
        } finally {
            importBoardFileInput.value = '';
        }
    }

    // Inline every <link rel=stylesheet> and <script src> of index.html and embed the board.
    // Mirrored by tools/make_standalone.py -- keep the two in step.
    // Shown only where JavaScript is off (mail-app and file previews). Mirrored in tools/make_standalone.py.
    const STANDALONE_NOSCRIPT = '<noscript><div style="max-width:640px;margin:32px auto;padding:20px 24px;background:#fff8e1;'
        + 'border:1px solid #f0c36d;border-radius:8px;font:16px/1.5 system-ui,sans-serif;color:#333">'
        + '<b>This board needs JavaScript to show its plots and notes.</b><br>'
        + 'Your mail app or file preview has it switched off. Download the file and open it in a web '
        + 'browser (Chrome, Firefox, Safari or Edge).</div></noscript>';

    function buildStandaloneHtml(indexHtml, assets, state) {
        const inlineJs = js => js.replace(/<\/script/gi, '<\\/script');
        const boardJson = JSON.stringify(state).replace(/</g, '\\u003c');
        const name = String(state.boardName || 'Data Canvas').replace(/[<&]/g, '');
        return indexHtml
            .replace(/<title>[^<]*<\/title>/i, () => `<title>${name}</title>`)
            // Baked in, not left to the script: mail apps and file previews show HTML with JavaScript
            // off, and must get the title and a pointer to a browser rather than an empty editor.
            .replace('<body>', () => `<body class="dc-readonly">\n${STANDALONE_NOSCRIPT}`)
            .replace('<h1>Data Canvas</h1>', () => `<h1>${name}</h1>`)
            .replace(/<link rel="stylesheet" href="([^"]+)">/g, (m, href) => `<style>\n${assets[href]}\n</style>`)
            .replace(/<script defer src="script\.js"><\/script>/,
                () => `<script>window.__DATA_CANVAS_EMBEDDED__ = ${boardJson};</script>\n<script>\n${inlineJs(assets['script.js'])}\n</script>`)
            .replace(/<script defer src="([^"]+)"><\/script>/g, (m, src) => `<script>\n${inlineJs(assets[src])}\n</script>`);
    }

    async function exportStandaloneHtml() {
        const state = getPortableBoardState();
        if (!state.blocks.length) { showToast('The board is empty -- nothing to export.', 'warning'); return; }
        try {
            const indexHtml = await (await fetch('index.html')).text();
            const paths = [...indexHtml.matchAll(/(?:href|src)="([^"]+\.(?:css|js))"/g)].map(m => m[1]);
            const assets = {};
            for (const p of paths) {
                const r = await fetch(p);
                if (!r.ok) throw new Error(`${p}: HTTP ${r.status}`);
                assets[p] = await r.text();
            }
            const html = buildStandaloneHtml(indexHtml, assets, state);
            downloadTextFile(`${safeFileName(state.boardName)}.html`, html, 'text/html;charset=utf-8');
            showToast(`Standalone page exported (${(html.length / 1e6).toFixed(1)} MB).`, 'success');
        } catch (e) {
            console.error('Standalone export failed:', e);
            // Browsers refuse fetch() on file:// pages -- the assets cannot be read back.
            showToast('Standalone export needs the app served over http (run `datacanvas` in a terminal), '
                + 'or use "Export Board File" + tools/make_standalone.py.', 'error');
        }
    }

    // ---- Static (non-interactive) HTML: plots baked in as PNG images, notes as plain HTML, no JavaScript,
    // so it opens anywhere (mail apps, phones, file previews). Blocks are laid out in reading order;
    // blocks that sit side by side on the board share a row, which wraps on narrow screens.
    const STATIC_PX_RATIO = 2;

    function renderPlotImage(blockDiv) {
        return new Promise(resolve => {
            const cfg = blockDiv.currentPlotConfiguration;
            const model = cfg && buildPlotModel(cfg, uploadedData);
            if (!model || model.error) { resolve(null); return; }
            const box = blockDiv.querySelector('.plot-container');
            const w = Math.max(320, Math.floor(box?.clientWidth) || 650);
            const h = Math.max(220, Math.floor(box?.clientHeight) || 400);
            const holder = document.createElement('div');
            holder.style.cssText = 'position:fixed;left:-99999px;top:0;pointer-events:none;';
            document.body.appendChild(holder);
            let plot = null;
            const done = url => { if (plot) { try { plot.destroy(); } catch (e) {} } holder.remove(); resolve(url); };
            try {
                plot = new uPlot(buildUplotOptions(model, cfg, w, h, STATIC_PX_RATIO), model.data, holder);
                requestAnimationFrame(() => {
                    const c = holder.querySelector('canvas');
                    done(c ? { src: c.toDataURL('image/png'), width: w } : null);
                });
            } catch (e) { console.error('Static export: plot render failed', e); done(null); }
        });
    }

    function staticMarkdown(md) {
        return mdToHtml(md);
    }

    async function staticBlockHtml(blockDiv) {
        const type = blockDiv.dataset.type;
        const esc = s => String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
        const title = esc(blockDiv.dataset.blockTitle || blockDiv.querySelector('.block-header h4')?.textContent);
        const img = (src, w, alt) => `<img src="${src}" alt="${alt}" style="display:block;width:100%;max-width:${w}px;height:auto">`;
        if (type === 'text') {
            return `<div class="dcs-text">${staticMarkdown(blockDiv.currentTextBlockConfig?.content)}</div>`;
        }
        if (type === 'plot') {
            const r = await renderPlotImage(blockDiv);
            return `<figure><figcaption>${title}</figcaption>${r ? img(r.src, r.width, title) : '<p><i>(plot could not be rendered)</i></p>'}</figure>`;
        }
        if (type === 'heatmap') {
            const src = blockDiv._renderStaticImage?.(STATIC_PX_RATIO);
            const w = blockDiv.querySelector('.heatmap-container')?.clientWidth || 600;
            return `<figure><figcaption>${title}</figcaption>${src ? img(src, w, title) : '<p><i>(2D plot could not be rendered)</i></p>'}</figure>`;
        }
        if (type === 'media') {
            const m = blockDiv.currentMediaConfig || {};
            const entry = m.media && uploadedMedia[m.media];
            let body = '<p><i>(missing media)</i></p>';
            if (entry && mediaKind(entry.mime, m.media) === 'video') {
                body = `<video src="${entry.dataUrl}" controls loop muted playsinline style="display:block;width:100%;max-width:900px">`
                    + `Video: ${esc(m.media)} (not supported by this viewer; open the page in a web browser).</video>`;
            } else if (entry) body = img(entry.dataUrl, 900, title);
            const cap = m.caption ? `<div class="dcs-caption">${staticMarkdown(m.caption)}</div>` : '';
            return `<figure><figcaption>${title}</figcaption>${body}${cap}</figure>`;
        }
        return '';
    }

    async function buildStaticHtml() {
        const px = v => parseFloat(v) || 0;
        const blocks = Array.from(bulletinBoard.children).filter(b => b.dataset.type)
            .map(b => ({ b, top: px(b.style.top || b.dataset.finalTop), left: px(b.style.left || b.dataset.finalLeft) }))
            .sort((a, c) => a.top - c.top || a.left - c.left);
        // Group blocks whose tops are within 40 px into one row, left to right.
        const rows = [];
        for (const it of blocks) {
            const row = rows[rows.length - 1];
            if (row && Math.abs(it.top - row[0].top) < 40) row.push(it); else rows.push([it]);
        }
        let body = '';
        for (const row of rows) {
            row.sort((a, c) => a.left - c.left);
            const cells = [];
            for (const it of row) cells.push(`<div class="dcs-cell">${await staticBlockHtml(it.b)}</div>`);
            body += `<div class="dcs-row">${cells.join('')}</div>\n`;
        }
        const name = String(boardNameInput?.value || document.querySelector('header h1')?.textContent || 'Data Canvas').replace(/[<&]/g, '');
        return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${name}</title>
<style>
body{margin:0;padding:16px;background:#fff;color:#222;font:16px/1.55 -apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
main{max-width:1500px;margin:0 auto}
h1.dcs-title{font-size:1.6em;margin:0 0 16px}
.dcs-row{display:flex;flex-wrap:wrap;gap:20px;align-items:flex-start;margin:0 0 28px}
.dcs-cell{flex:1 1 420px;min-width:0}
figure{margin:0}
figcaption{font-weight:600;margin:0 0 6px}
img,video{border:1px solid #ddd;border-radius:4px}
table{border-collapse:collapse;margin:8px 0}
th,td{border:1px solid #ccc;padding:4px 8px;text-align:left}
code{background:#f3f3f3;padding:1px 4px;border-radius:3px}
pre{background:#f6f6f6;padding:10px;overflow-x:auto}
.dcs-caption{font-size:.95em;color:#444;margin-top:6px}
</style></head>
<body><main>
<h1 class="dcs-title">${name}</h1>
${body}<p style="color:#888;font-size:.85em">Static export from Data Canvas: plots are images. Open the interactive version in a web browser to zoom or read off values.</p>
</main></body></html>`;
    }

    async function exportStaticHtml() {
        if (!bulletinBoard.children.length) { showToast('The board is empty -- nothing to export.', 'warning'); return; }
        try {
            const html = await buildStaticHtml();
            const name = boardNameInput?.value || document.querySelector('header h1')?.textContent;
            downloadTextFile(`${safeFileName(name)}_static.html`, html, 'text/html;charset=utf-8');
            showToast(`Static page exported (${(html.length / 1e6).toFixed(1)} MB).`, 'success');
        } catch (e) {
            console.error('Static export failed:', e);
            showToast(`Static export failed: ${e.message}`, 'error');
        }
    }
    window.__dataCanvasBuildStaticHtml = buildStaticHtml;   // used by `datacanvas static`

    // Event Listeners for Board Management
    exportStaticBtn.addEventListener('click', exportStaticHtml);
    exportBoardFileBtn.addEventListener('click', exportBoardFile);
    importBoardFileBtn.addEventListener('click', () => importBoardFileInput.click());
    importBoardFileInput.addEventListener('change', importBoardFile);
    exportStandaloneBtn.addEventListener('click', exportStandaloneHtml);
    saveBoardBtn.addEventListener('click', saveCurrentBoard);
    loadBoardBtn.addEventListener('click', () => { unbindFile(); loadBoard(); });
    deleteBoardBtn.addEventListener('click', deleteBoard);
    createNewBoardBtn.addEventListener('click', () => { unbindFile(); createNewBoard(true, true); });
    // Ctrl+S / Cmd+S = Save Current Board (into the linked file, if any)
    document.addEventListener('keydown', e => {
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's' && !EMBEDDED_BOARD) {
            e.preventDefault();
            saveCurrentBoard();
        }
    });
    window.addEventListener('resize', debounce(() => {
        document.querySelectorAll('.plot-block').forEach(resizeBlockPlot);
    }, 120));

    // Initial Setup
    if (EMBEDDED_BOARD) {
        document.body.classList.add('dc-readonly');
        const heading = document.querySelector('header h1');
        if (heading && EMBEDDED_BOARD.boardName) heading.textContent = EMBEDDED_BOARD.boardName;
        restoreBoardFromState(EMBEDDED_BOARD);
    } else {
        populateLoadBoardSelector();
        createNewBoard(false, false);
        const params = new URLSearchParams(location.search);
        const loadToken = params.get('load'), fileRef = params.get('file');
        if (loadToken && location.protocol.startsWith('http')) loadPreloadedFiles(loadToken);
        else if (fileRef && location.protocol.startsWith('http')) {
            const k = fileRef.lastIndexOf('.');
            openBoardFile(fileRef.slice(0, k), Number(fileRef.slice(k + 1))).catch(e => {
                history.replaceState(null, '', location.pathname);
                showToast(`Could not reopen the linked file: ${e.message}. Open it again with datacanvas.`, 'error');
            });
        }
    }

}); // End of DOMContentLoaded
