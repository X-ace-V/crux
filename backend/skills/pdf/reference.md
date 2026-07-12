# PDF Skill — Full Reference

Detailed reference for the PDF creation skill. The common path lives in `SKILL.md`; this file
holds every block option, the Python API, CLI overrides, and complete worked examples. Read it
when the minimal blocks in `SKILL.md` don't cover the request.

---

## CLI usage & overrides

```bash
python3 {{SKILL_DIR}}/scripts/pdf_builder.py spec.json output.pdf

# Verification
python3 {{SKILL_DIR}}/scripts/pdf_builder.py spec.json output.pdf --verify            # structural
python3 {{SKILL_DIR}}/scripts/pdf_builder.py spec.json output.pdf --verify --visual   # + render pages
python3 {{SKILL_DIR}}/scripts/pdf_builder.py spec.json output.pdf --verify --visual --output-dir ./shots

# Overrides (take precedence over the spec's style block)
python3 {{SKILL_DIR}}/scripts/pdf_builder.py spec.json out.pdf --font="Times-Roman" --page-size=a4 \
    --orientation=landscape --watermark="DRAFT" --margins=1.0
```

## Top-level spec keys

| Key | Type | Description |
|-----|------|-------------|
| `style` | object | Document-wide font, color, margin, spacing (see below) |
| `cover` | object | Cover page: `title`, `subtitle`, `author`, `date`, `logo`, `logo_width`, `title_color` |
| `toc` | bool/string | Table of contents; `true` or a custom title string |
| `watermark` | string | Diagonal watermark on every page (e.g. `"CONFIDENTIAL"`) |
| `header` | string | Running header text (suppressed on cover) |
| `footer` | string | `"page_x_of_y"`, `"page_number"`, or literal text (suppressed on cover) |
| `title` / `author` / `subject` | string | PDF metadata |
| `content` | array | Ordered content blocks |

### `style` block

```json
{
    "font": "Helvetica",
    "heading_font": "Helvetica",
    "font_size": 11,
    "font_color": "333333",
    "heading_color": "1F3864",
    "page_size": "letter",
    "orientation": "portrait",
    "margins": 0.75,
    "line_spacing": 14
}
```

`page_size`: `letter`, `a4`, `a3`, `a5`, `legal`. `margins`: inches (number) or
`{"top":..,"bottom":..,"left":..,"right":..}`.

## Automatic polish (handled for you)

- Running header/footer are suppressed on the cover page; front matter stays clean.
- Every level-1 heading gets a thin accent underline; heading levels are visually distinct
  (Title 26pt, H1 19pt, H2 14pt, H3 12pt muted).
- Headings are kept on the same page as the text that follows them (no orphans).
- `footer: "page_x_of_y"` computes the real total → "Page 3 of 12".
- Justified text falls back to clean left alignment when hyphenation isn't available, avoiding
  loose "rivers" of whitespace. Prefer omitting `align` on body copy.

---

## Content block reference

### Text

```json
{"type": "heading", "level": 1, "text": "Section Title", "align": "center", "bookmark": "sec1"}
{"type": "paragraph", "text": "Body.", "align": "justify", "indent": 0.5, "space_before": 8, "space_after": 4}
{"type": "paragraph", "text": "Custom.", "bold": true, "italic": true, "color": "C00000", "font_size": 13}
{"type": "code", "text": "def hello():\n    print('hi')", "font_size": 9, "bg_color": "F5F5F5"}
```

Inline tags: `<b>`, `<i>`, `<u>`, `<br/>`, `<a href="url">`, `<font color="red" size="14">`,
`<super>`, `<sub>`. Never use Unicode super/subscript glyphs — they render as black boxes.

### Lists

```json
{"type": "list", "style": "bullet", "items": ["Item 1", "Item 2"]}
{"type": "list", "style": "number", "items": ["Step 1", "Step 2"], "font_size": 9}
```

Nested (Python API only, via dicts with `children`) — see the Python section.

### Tables

```json
{
    "type": "table",
    "headers": ["Metric", "Q1", "Q2"],
    "rows": [["Revenue", "$2.1M", "$2.4M"], ["Profit", "$0.3M", "$0.5M"]],
    "header_bg": "2B579A", "header_fg": "FFFFFF", "stripe_bg": "F2F2F2",
    "col_widths": [1.5, 1.2, 1.2], "align": "center", "font_size": 9, "border_color": "CCCCCC"
}
```

`col_widths` are in inches. Header row repeats across page breaks automatically.

### Key-value tables

```json
{
    "type": "key_value",
    "data": [["Invoice #", "INV-2026-001"], ["Date", "July 24, 2026"], ["Client", "Acme"]],
    "key_width": 1.5, "value_width": 3.5, "key_bold": true, "border": false
}
```

### Images

```json
{"type": "image", "path": "chart.png", "width": 4, "caption": "Figure 1: Sales"}
{"type": "image", "path": "logo.png", "width": 2, "align": "center"}
```

`width`/`height` in inches, both optional. Images auto-scale to fit the page (aspect preserved) —
they never overflow. Just give `path`. PNG, JPEG, GIF.

### Charts

```json
{"type": "bar_chart", "categories": ["Q1","Q2","Q3","Q4"], "datasets": [[100,150,130,200],[80,120,110,170]],
 "title": "Revenue vs Expenses", "colors": ["4472C4","ED7D31"], "width": 5, "height": 3, "horizontal": false}

{"type": "line_chart", "x_data": [1,2,3,4,5], "y_datasets": [[10,25,30,45,60]],
 "title": "Growth", "colors": ["4472C4"], "width": 5, "height": 3}

{"type": "pie_chart", "labels": ["Eng","Sales","Ops"], "data": [40,35,25],
 "title": "Budget", "colors": ["4472C4","ED7D31","A5A5A5"], "width": 4, "height": 3}
```

`line_chart` x_data may be numbers or strings (strings become labeled ticks). Keep chart `width`
under 6 (letter) / 5.5 (A4).

### Callouts

```json
{"type": "callout", "text": "Proceed with caution.", "style": "warning", "title": "Heads up"}
```

`style`: `info` (blue), `warning` (yellow), `success` (green), `error` (red), `note` (gray).

### Structure, shapes, styles

```json
{"type": "page_break"}
{"type": "spacer", "height": 0.5}
{"type": "horizontal_rule", "color": "999999", "thickness": 1}

{"type": "drawing", "width": 5, "height": 2, "shapes": [
    {"type": "rect", "x": 10, "y": 10, "width": 100, "height": 60, "fill": "4472C4"},
    {"type": "circle", "cx": 200, "cy": 40, "r": 30, "fill": "ED7D31"},
    {"type": "line", "x1": 10, "y1": 80, "x2": 350, "y2": 80, "stroke": "333333", "stroke_width": 2},
    {"type": "text", "x": 50, "y": 40, "text": "Box", "font_size": 12, "color": "FFFFFF"}
]}

{"type": "custom_style", "name": "Highlight", "font": "Helvetica", "font_size": 12,
 "italic": true, "color": "2B579A", "bg_color": "F0F0F0", "border_padding": 8}
{"type": "paragraph", "text": "Styled text.", "style": "Highlight"}

{"type": "bookmark", "name": "appendix_a", "text": "Appendix A"}
```

### Fonts

| Font | Variants |
|------|----------|
| `Helvetica` | Regular, Bold, Oblique, BoldOblique |
| `Times-Roman` | Roman, Bold, Italic, BoldItalic |
| `Courier` | Regular, Bold, Oblique, BoldOblique |

For custom TTF, use the Python API + `pdfmetrics.registerFont()`.

---

## Python API (`PDFDocument`)

Use for programmatic logic (loops, conditionals, computed data).

```python
import sys
sys.path.insert(0, '{{SKILL_DIR}}/scripts')
from pdf_helpers import PDFDocument

doc = PDFDocument('output.pdf', page_size='letter', orientation='portrait',
                  margins=0.75, title='Report', author='Team')
doc.set_style(font='Helvetica', font_size=11, font_color='333333',
              heading_font='Helvetica', heading_color='1F3864', line_spacing=14)

doc.set_header('Company Name')
doc.set_footer(footer_type='page_x_of_y')          # or 'page_number' / 'text' with text=
doc.set_watermark('DRAFT', color='C0C0C0', font_size=72)

doc.add_cover_page(title='Annual Report 2025', subtitle='Growth', author='Finance',
                   date='July 2026', logo_path='logo.png', logo_width=2.0, title_color='1F3864')
doc.add_table_of_contents(title='Contents', max_level=3)

doc.add_heading('Main Section', level=1, align='left', bookmark='sec1')
doc.add_paragraph('Text with <b>bold</b>.', align='justify', indent=0.5)
doc.add_preformatted('SELECT * FROM users;', font_size=8, bg_color='F0F0F0')

doc.add_list(['One', 'Two'], style='bullet')
doc.add_list([{'text': 'Category A', 'children': ['Sub 1', 'Sub 2']}], style='bullet')  # nested

doc.add_table(headers=['Name', 'Dept'], rows=[['Alice', 'Eng']],
              header_bg='2B579A', stripe_bg='F2F2F2', col_widths=[2, 2], align='left')
doc.add_key_value_table([('Invoice #', 'INV-001'), ('Total', '$5,000')], key_bold=True, border=False)

doc.add_bar_chart(['Q1','Q2'], [[100,150]], title='Revenue', chart_colors=['4472C4'], width=5, height=3)
doc.add_line_chart([1,2,3], [[10,25,30]], title='Trend', line_colors=['4472C4'])
doc.add_pie_chart(['Eng','Sales'], [45,55], title='Budget')

doc.add_image('photo.jpg', width=4, align='center', caption='Figure 1')
doc.add_callout('Important.', style='info', title='Note')
doc.add_drawing(shapes=[{'type':'rect','x':10,'y':10,'width':100,'height':60,'fill':'4472C4'}], width=5, height=2)

doc.add_page_break()
doc.add_spacer(height=0.5)
doc.add_horizontal_rule(color='999999')

doc.add_custom_style('Highlight', font='Helvetica', font_size=12, bold=True,
                     color='C00000', bg_color='FFF3CD', border_padding=8, alignment='center')
doc.add_paragraph('Highlighted', style='Highlight')

doc.build()   # REQUIRED — always last
```

---

## Complete examples

### Professional report

```json
{
    "style": {"font": "Helvetica", "font_size": 11, "heading_color": "1F3864", "margins": 0.75},
    "cover": {"title": "Q4 2025 Annual Review", "subtitle": "Performance & Growth", "author": "Ops Team", "date": "July 2026"},
    "toc": true, "watermark": "CONFIDENTIAL", "header": "Acme Corporation", "footer": "page_x_of_y",
    "title": "Q4 Annual Review", "author": "Ops Team",
    "content": [
        {"type": "heading", "level": 1, "text": "Executive Summary"},
        {"type": "paragraph", "text": "Overview of Q4 performance and recommendations."},
        {"type": "callout", "text": "Figures are preliminary.", "style": "warning", "title": "Disclaimer"},
        {"type": "heading", "level": 1, "text": "Key Performance Indicators"},
        {"type": "table", "headers": ["Metric", "Target", "Actual", "Status"], "rows": [
            ["Revenue", "$10M", "$11.2M", "Exceeded"],
            ["Retention", "85%", "91%", "Exceeded"]
        ]},
        {"type": "heading", "level": 1, "text": "Revenue Trend"},
        {"type": "bar_chart", "categories": ["Q1","Q2","Q3","Q4"], "datasets": [[8500,9200,10100,11200]],
         "title": "Quarterly Revenue ($K)", "colors": ["1F3864"], "width": 5.5, "height": 3},
        {"type": "heading", "level": 1, "text": "Recommendations"},
        {"type": "list", "style": "number", "items": [
            "Increase enterprise headcount by 20%",
            "Launch SMB self-service portal by Q2 2026"
        ]}
    ]
}
```

### Invoice

```json
{
    "style": {"font": "Helvetica", "font_size": 10, "margins": 0.75},
    "footer": "page_number",
    "content": [
        {"type": "heading", "level": 0, "text": "INVOICE", "align": "right", "color": "1F3864"},
        {"type": "spacer", "height": 0.3},
        {"type": "key_value", "data": [["Invoice #", "INV-2026-0042"], ["Date", "July 24, 2026"],
            ["Due Date", "Aug 24, 2026"], ["Terms", "Net 30"]], "key_width": 1.5, "value_width": 2.5, "border": false},
        {"type": "spacer", "height": 0.3}, {"type": "horizontal_rule"}, {"type": "spacer", "height": 0.2},
        {"type": "paragraph", "text": "<b>Bill To:</b>"},
        {"type": "paragraph", "text": "Acme Corporation<br/>123 Business Ave<br/>San Francisco, CA 94105"},
        {"type": "spacer", "height": 0.3},
        {"type": "table", "headers": ["Description", "Qty", "Rate", "Amount"], "rows": [
            ["Web Development", "40 hrs", "$150/hr", "$6,000.00"],
            ["UI/UX Design", "20 hrs", "$125/hr", "$2,500.00"]
        ], "col_widths": [3.0, 0.8, 1.0, 1.2], "header_bg": "1F3864"},
        {"type": "spacer", "height": 0.2},
        {"type": "key_value", "data": [["Subtotal", "$8,500.00"], ["Tax (8.5%)", "$722.50"],
            ["Total Due", "$9,222.50"]], "key_width": 4.5, "value_width": 1.5, "key_bold": true},
        {"type": "spacer", "height": 0.5},
        {"type": "paragraph", "text": "Thank you for your business!", "align": "center", "italic": true, "color": "666666"}
    ]
}
```

### Certificate (landscape)

```json
{
    "style": {"font": "Times-Roman", "font_size": 12, "orientation": "landscape", "margins": 1.5},
    "content": [
        {"type": "spacer", "height": 0.5},
        {"type": "heading", "level": 0, "text": "Certificate of Achievement", "align": "center", "color": "8B6914"},
        {"type": "horizontal_rule", "color": "8B6914", "thickness": 2},
        {"type": "spacer", "height": 0.4},
        {"type": "paragraph", "text": "This is to certify that", "align": "center", "font_size": 14, "color": "555555"},
        {"type": "paragraph", "text": "<b>Jane Marie Anderson</b>", "align": "center", "font_size": 28, "color": "1F3864"},
        {"type": "paragraph", "text": "has completed the <b>Advanced Data Science Program</b>", "align": "center", "font_size": 16, "color": "555555"},
        {"type": "spacer", "height": 0.6}, {"type": "horizontal_rule", "color": "8B6914", "thickness": 2},
        {"type": "paragraph", "text": "Awarded July 24, 2026", "align": "center", "font_size": 11, "color": "888888"}
    ]
}
```

### Resume, data sheet, meeting minutes

The same blocks compose these. Patterns:
- **Resume:** centered name (level 0 paragraph, large), contact line, `horizontal_rule`, then
  level-2 headings (EXPERIENCE, SKILLS) with `key_value` for skills and bullet `list`s for roles.
- **Technical data sheet:** `a4` page, tight margins, spec `table` with `col_widths`, a `line_chart`
  for the performance curve, bullet `list` for certifications.
- **Meeting minutes:** header/footer, an attendees `table`, level-2/3 headings per agenda item,
  `callout` (`success`) for resolutions, an action-items `table`.

---

## Professional standards

- **Page:** US Letter for US, A4 international. Margins 0.75in standard, 0.5in data-heavy, 1.0in formal.
- **Type:** Helvetica 10–11pt (clean) or Times-Roman (formal). Line spacing 1.3–1.5×.
- **Hierarchy:** use heading levels; don't skip them. Callouts for notes/warnings.
- **Color:** 2–3 max. `#1F3864` navy is a safe professional accent. Body `#333333`, not pure black.

## Common pitfalls

| Mistake | Fix |
|---------|-----|
| Raw canvas / hard-coded coordinates | Always use the JSON builder or `PDFDocument` |
| Forgetting `doc.build()` (Python) | Always call it last |
| Unicode super/subscripts | Use `<super>` / `<sub>` tags |
| Unsupported fonts | Stick to Helvetica, Times-Roman, Courier |
| Charts too wide | Keep width < 6in (letter) / 5.5in (A4) |
| Table overflow | Set `col_widths` (inches) that sum to < usable width |

## Verification

```bash
python3 {{SKILL_DIR}}/scripts/verify.py output.pdf              # structural
python3 {{SKILL_DIR}}/scripts/verify.py output.pdf --visual     # + blank-page detection
```

Structural: valid PDF, page count, metadata, size. Visual (needs `poppler` + `pdf2image`):
renders each page at 150 DPI, flags blank/empty pages. Exit 0 = pass, 1 = fail.
