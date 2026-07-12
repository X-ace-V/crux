---
name: pdf
description: "Create professional PDF documents natively — reports, invoices, certificates, proposals, data sheets, letters, resumes, contracts, and any document with charts, tables, cover pages, or structured layouts. Use whenever the user asks to produce a .pdf. Do NOT use for converting existing HTML to PDF."
tags:
  - pdf
  - document
  - report
  - invoice
  - certificate
---

# Native PDF Document Creation

Build professional PDFs from a JSON spec. `reportlab` is pre-installed — do not install it.

**Two ways to build. Prefer the JSON spec.**

```bash
python3 {{SKILL_DIR}}/scripts/pdf_builder.py spec.json output.pdf --verify
```

For dynamic/programmatic documents (loops, computed data), import `PDFDocument` from
`{{SKILL_DIR}}/scripts/pdf_helpers.py` instead — see `reference.md`.

**Never** hand-write raw reportlab canvas code (`canvas.drawString`, hard-coded y-coordinates,
manual page numbers). It overflows, overlaps, and won't paginate. Always go through the builder.

---

## Minimal spec

```json
{
    "style": {"font": "Helvetica", "font_size": 11, "heading_color": "1F3864", "margins": 0.75},
    "content": [
        {"type": "heading", "level": 1, "text": "Section Title"},
        {"type": "paragraph", "text": "Body text with <b>bold</b> and <i>italic</i>."}
    ]
}
```

## Full-featured spec

```json
{
    "style": {"font": "Helvetica", "font_size": 11, "heading_color": "1F3864", "margins": 0.75},
    "cover": {"title": "Q4 Review", "subtitle": "Growth Analysis", "author": "Ops Team", "date": "July 2026"},
    "toc": true,
    "header": "Acme Corporation",
    "footer": "page_x_of_y",
    "watermark": "CONFIDENTIAL",
    "title": "Q4 Review",
    "author": "Ops Team",
    "content": [ ... ]
}
```

`cover`, `toc`, `header`, `footer`, `watermark` are all optional. `footer` accepts
`"page_x_of_y"`, `"page_number"`, or any literal string. The cover page and TOC automatically
render without the running header/footer.

## Content blocks

Each item in `content` is `{"type": ..., ...}`:

```json
{"type": "heading", "level": 1, "text": "Section", "align": "left"}
{"type": "paragraph", "text": "Text with <b>bold</b>, <i>italic</i>, <a href=\"url\">links</a>."}
{"type": "list", "style": "bullet", "items": ["One", "Two", "Three"]}
{"type": "list", "style": "number", "items": ["First", "Second"]}
{"type": "table", "headers": ["Name", "Role"], "rows": [["Alice", "Eng"], ["Bob", "Design"]]}
{"type": "key_value", "data": [["Invoice #", "INV-001"], ["Date", "July 2026"]]}
{"type": "callout", "text": "Important note.", "style": "warning", "title": "Note"}
{"type": "image", "path": "chart.png", "width": 4, "caption": "Figure 1"}
{"type": "bar_chart", "categories": ["Q1", "Q2"], "datasets": [[100, 150]], "title": "Revenue"}
{"type": "pie_chart", "labels": ["A", "B"], "data": [60, 40], "title": "Split"}
{"type": "line_chart", "x_data": ["Jan", "Feb"], "y_datasets": [[10, 25]], "title": "Trend"}
{"type": "page_break"}
{"type": "spacer", "height": 0.5}
{"type": "horizontal_rule"}
```

- **Headings:** `level` 0 = title, 1 = section (gets an accent rule), 2, 3 = subsections. Don't skip levels.
- **Inline HTML** in paragraphs/headings: `<b>`, `<i>`, `<u>`, `<br/>`, `<a href>`, `<font color size>`, `<super>`, `<sub>`. Never use Unicode super/subscript characters — use the tags.
- **Callout `style`:** `info`, `warning`, `success`, `error`, `note`.
- **Alignment** defaults to left (clean, even spacing). Omit `align` for body text.
- **Images** auto-fit the page; just give `path` (optionally `width` in inches). PNG/JPEG/GIF.

Fonts (built-in, no install): `Helvetica`, `Times-Roman` (formal/academic), `Courier` (mono).
Colors are hex without `#` (e.g. `"1F3864"`). Use 2–3 colors max; `#333333` for body, not pure black.

## Verify before delivering

```bash
python3 {{SKILL_DIR}}/scripts/pdf_builder.py spec.json output.pdf --verify --visual
```

`--verify` checks structure; `--visual` renders pages and flags blank ones (needs poppler + pdf2image).

---

## Advanced features → read `reference.md`

Load `{{SKILL_DIR}}/reference.md` **only when you need** any of these:

- Every option for tables (`col_widths`, `header_bg`, striping), charts (colors, sizing, horizontal), key-value tables, lists (nested)
- `code` blocks, `drawing`/custom shapes, `custom_style`, `bookmark`, per-paragraph styling (`indent`, `space_before`, custom `color`/`font_size`)
- CLI overrides (`--page-size`, `--orientation=landscape`, `--watermark`, `--margins`)
- The Python `PDFDocument` API (for programmatic generation)
- Complete worked examples: invoice, certificate, resume, technical data sheet, meeting minutes, annual report

Reach for it when the minimal blocks above don't cover the request. For everyday reports and
documents, the blocks on this page are enough.
