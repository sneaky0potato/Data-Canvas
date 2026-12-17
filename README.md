# Data Canvas: Simple Data & Notes Board ✨

A straightforward, browser-based tool for organizing and visualizing data insights. Create interactive plots, write notes, and arrange everything on a flexible canvas, all privately within your browser.

---

## 🚀 Key Features

*   **Flexible Workspace:**
    *   **Movable Blocks:** Drag text and plot blocks anywhere.
    *   **Resizable Text Blocks:** Adjust the size of your notes.
    *   **Snaps & Stacks:** Blocks align to a grid and layer automatically.

*   **Easy Data Import:**
    *   Upload `.dat`, `.csv`, `.tsv`, `.txt` files.
    *   Intelligently parses headers and data, skipping comments.
    *   Upload XMGrace `.agr` projects: every set becomes a dataset and each graph opens as a
        ready-made plot block (legends, colours, line styles, axis labels and the title carried over;
        Grace markup such as `\xw\f{}` or `\cE\C` is shown as ω, Å).

*   **Markdown Notes:**
    *   Add text blocks for notes and observations.
    *   Supports basic Markdown (headings, bold, lists).
    *   Includes a live preview (toggleable) and HTML sanitization for security.

*   **LaTeX math:** in any Markdown, `$...$` is inline math and `$$...$$` (or `\[...\]`) a displayed
    equation; `\$` is a literal dollar. Rendered offline by MathJax (`vendor/tex-svg-full.js`, all TeX
    extensions bundled) into inline SVG, so it also survives standalone and static exports.

*   **Diagrams (shapes + labels):** inside any Markdown (text block or media caption) a fenced
    ` ```diagram ` block draws labelled shapes as SVG, one per line, `"|"` = line break, `#` = comment:
    `size W H`, `box x y w h "label" [fill]`, `circle cx cy r "label" [fill]`,
    `poly x1,y1 x2,y2 ... "label" [fill]`, `arrow x1 y1 x2 y2 ["label"] [color]`, `line ...`,
    `text x y "label" [size] [color]`. Saved as text with the board; works in standalone and static exports.

*   **Interactive Plots (Plotly.js):**
    *   Generate multi-trace plots from your uploaded data.
    *   Customize lines (color, width, style) and markers (symbol, size).
    *   Set plot and axis titles.
    *   Interactive features: drag to zoom (box), double-click to return to the home view
        (the saved axis ranges, else the full data), hover to read off the nearest data point
        (highlighted, with its x and y) and every other curve's value at that x.
    *   Legend position: drag the legend box anywhere on the plot, or pick a corner under
        **Legend position** in the plot settings. It is saved with the board, kept in PNG exports and
        standalone pages, read from a `.agr` file's `@legend` position, and written back on `.agr` export.
    *   Clean aesthetic with a light theme.
    *   Export plots as high-resolution PNGs.
    *   Experimental export to XMGrace `.agr` projects.

*   **2D Plots (heatmaps):** **Add 2D Plot (Heatmap)** draws z(x, y) from an uploaded file,
    either three columns `x y z` on a regular grid (gnuplot `pm3d` style, blank lines allowed) or a
    plain matrix (each row one y line, optional extent `x0,x1,y0,y1`). Colour maps (viridis, magma,
    inferno, RdBu_r, coolwarm, gray, jet), fixed or symmetric colour range, log z, colour bar, hover
    read-out, drag-to-zoom / double-click reset, and a 300 dpi PNG export.

*   **Images and Videos:** **Add Image / Video Block** (or simply upload the file) embeds
    `.png`, `.jpg`, `.svg`, `.webp`, `.gif` (animated) and `.mp4` / `.webm` (looping, muted, with
    controls), with an optional Markdown caption. The file is saved with the board and inlined in board
    files and standalone pages. `datacanvas build` accepts these files too, and
    `media_entry(path)` builds the entry for scripted boards.

*   **Board Management:**
    *   Save and load multiple board layouts, including your data and plot settings, to/from your browser's local storage.
    *   Create new boards or delete old ones.
    *   **Export / Import Board File:** save a board *with its data* as a `.json` file, to move it
        between browsers or machines.
    *   **Export Standalone HTML:** one self-contained, read-only `.html` page (styles, libraries and
        data all inlined) that anyone can open offline. Plots stay interactive. This button needs
        the app served over http (just run `datacanvas`, see below),
        because browsers block reading the app's own files from `file://`.
    *   **Export Static HTML:** a plain `.html` page with every plot baked in as an image, the notes as
        HTML and no JavaScript at all, so it opens anywhere: mail apps, phones, file previews. Blocks
        that sit side by side on the board share a row, which wraps on narrow screens. From a terminal:
        `datacanvas static board.html` (or `.json`) writes `board_static.html`; it needs Chrome or Chromium.

---

## 🚦 Getting Started

### From a terminal (recommended)

```bash
pip install -e ~/path/to/Data-Canvas      # or: pipx install ~/path/to/Data-Canvas
```

This puts a `datacanvas` command on your PATH:

```bash
datacanvas                          # open the app in your browser
datacanvas a.agr b.dat fig.png      # open it with these files already imported (like the Upload box)
datacanvas board.json               # open a board file -- Save (or Ctrl+S) writes your changes back into it
datacanvas page.html                # same for a standalone page made by Data Canvas; it stays a shareable page
datacanvas --view page.html         # open a standalone page read-only
datacanvas build --title "My results" --md notes.md a.agr b.agr fig.gif -o page.html
datacanvas static page.html          # static copy: plots as images, no JavaScript, opens anywhere
datacanvas status                   # is the background server running?
datacanvas stop
```

A board opened this way is linked to its file ("Saving to file: ..." under the board name), so you
never need to re-export it: reopening the file shows your changes. Each save keeps the previous version
in `~/.local/state/datacanvas/backups/` (last 20 per file). Loading or creating another board unlinks it;
boards opened with the Import button cannot be linked, because the browser does not reveal their path.
If the file changed on disk after you opened it (a save from another tab, or a script rebuilt it),
Save asks before overwriting it instead of silently replacing the newer version.

The first call starts a small background server on `http://127.0.0.1:8765` (only this machine can
reach it) and later calls reuse it. The port stays the same on purpose: boards you save live in the
browser's storage, which is tied to the address, so a new port would show an empty board list. Use
`--port` or `DATACANVAS_PORT` to change it. Over ssh, run `datacanvas --no-browser` on the remote
machine, forward the port (`ssh -L 8765:localhost:8765 host`), and open the printed URL locally.

### Without installing

Double-click `index.html` in your web browser. Everything works except **Export Standalone HTML**,
because browsers block a `file://` page from reading its own files. `python3 tools/make_standalone.py`
still works as an alias for `datacanvas build`.

---

## ✍️ How to Use

1.  **Upload Data:** Use "Choose Files" to bring in your `.dat` (or similar) files.
2.  **Add Blocks:** Click "Add Text Block" or "Add Plot Block".
3.  **Arrange:** Drag block headers to move them. Resize text blocks from their corners.
4.  **Text Blocks:** Type Markdown in the top box; see preview below.
5.  **Plot Blocks:**
    *   Use "Toggle Settings" to show controls.
    *   Select a data source, X/Y columns, plot type, and customize style.
    *   Click "Add/Update Trace" to define a series.
    *   Click "Render/Update Plot" to see your graph.
    *   Use the "Export Plot" section to save as PNG or export experimental `.agr`.

---

## 🛠 Technologies

*   HTML, CSS, JavaScript
*   [Plotly.js](https://plotly.com/javascript/) (for charting)
*   [Marked.js](https://marked.js.org/) (for Markdown parsing)
*   [DOMPurify](https://dompurify.domforge.com/) (for Markdown sanitization)
*   [Toastify-JS](https://apvarun.github.io/toastify-js/) (for notifications)

---

## 📄 License

MIT License

---

## 👤 Author
Built with CODEX

