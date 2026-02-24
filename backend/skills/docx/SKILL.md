---
name: docx
description: "Create and edit Word documents (.docx). Use when user asks for reports, memos, letters, resumes, proposals, contracts, templates, or any professional document as a Word file. Also use for reading, extracting, or modifying existing .docx files."
tags:
  - word
  - document
  - docx
  - report
  - office
---

# Word Document Creation

Create professional Word documents (.docx) using the helper libraries in this skill.

**Pre-installed packages** (do NOT install these):
- `python-docx` — for creating and editing Word documents

**Note:** Only `.docx` format is supported. Old `.doc` files are not supported.

---

## CRITICAL: How to Build Documents

**You MUST use the helper libraries provided in this skill.** There are two approaches, in order of preference:

### Approach 1: JSON Spec Builder (RECOMMENDED)

Write a JSON spec file and run `docx_builder.py`. This is the safest and most reliable method — it handles all styling, formatting, and advanced features automatically with zero python-docx errors.

**IMPORTANT:** Always use the `--verify` flag to validate the output document after building.

```bash
python3 {{SKILL_DIR}}/scripts/docx_builder.py spec.json output.docx --verify
```

### Approach 2: Python with docx_helpers

Import and use the helper functions from `docx_helpers.py`. This gives you programmatic control while still avoiding python-docx pitfalls.

```python
import sys
sys.path.insert(0, '{{SKILL_DIR}}/scripts')
from docx_helpers import (
    set_document_style, create_cover_page, add_table_of_contents,
    add_page_number_footer, add_page_x_of_y_footer, add_text_watermark,
    add_styled_table, add_horizontal_rule, add_hyperlink,
    add_bookmark, add_cross_reference, add_field_code, add_caption,
    add_footnote, add_content_control, add_text_box, add_shape,
    add_math_equation, add_drop_cap, add_section_break, add_custom_style,
    add_tab_stops, edit_document
)
from docx import Document

doc = Document()
set_document_style(doc, font_name='Calibri', font_size=11)
# ... use helper functions for all content ...
doc.save('output.docx')
```

### NEVER Do This

Do NOT write standalone Python scripts using raw python-docx without importing `docx_helpers`. The following patterns cause errors and produce inferior documents:

| Forbidden Pattern | What Happens | Use Instead |
|---|---|---|
| `style.font.name = ...` on built-in styles | LSP errors, `BaseStyle` has no `.font` in type stubs | `set_document_style(doc, font_name=...)` |
| Manually building watermark XML or using header text as watermark | Broken/invisible watermarks | `add_text_watermark(doc, text='DRAFT')` |
| Writing `[ ]` or `[x]` as text for checkboxes | Not real checkboxes in Word | `add_content_control(doc, 'checkbox', ...)` |
| Superscript numbers as footnote references | Not real footnotes | `add_footnote(doc, paragraph, text)` |
| Literal "Page X of Y" text | Static, doesn't update | `add_page_x_of_y_footer(doc)` |
| Raw XML for page numbers, TOC, fields | Error-prone, namespace issues | `add_field_code()`, `add_table_of_contents()` |
| Manual table cell shading via XML | Namespace errors | `add_styled_table()` or `set_cell_shading()` |
| Building VML/DrawingML shapes from scratch | Complex, easy to break | `add_shape()`, `add_text_box()` |

---

## Method 1: JSON Spec Builder — Full Reference

The JSON spec builder (`docx_builder.py`) converts a JSON specification into a complete Word document. This is the recommended approach for all document types.

### Usage

```bash
# Create new document (always use --verify)
python3 docx_builder.py spec.json output.docx --verify

# With overrides
python3 docx_builder.py spec.json output.docx --verify --font="Arial" --page-size=a4 --watermark="DRAFT" --margins=1.25

# Edit existing document
python3 docx_builder.py edits.json modified.docx --edit original.docx
```

### JSON Spec Structure

```json
{
    "style": {
        "font": "Calibri",
        "heading_font": "Calibri",
        "font_size": 11,
        "font_color": "333333",
        "heading_color": "1F3864",
        "page_size": "letter",
        "margins": 1.0,
        "line_spacing": 1.15
    },
    "cover": {
        "title": "Document Title",
        "subtitle": "Subtitle",
        "author": "Author Name",
        "date": "February 2026",
        "logo": "path/to/logo.png",
        "title_color": "1F3864"
    },
    "toc": true,
    "watermark": "DRAFT",
    "header": "Company Name",
    "footer": "page_x_of_y",
    "content": [ ... ]
}
```

**Top-level keys:**

| Key | Type | Description |
|-----|------|-------------|
| `style` | object | Document-wide font, color, margin, spacing settings |
| `cover` | object | Cover page with title, subtitle, author, date, logo |
| `toc` | boolean | Auto-generates Table of Contents |
| `watermark` | string | Diagonal watermark text (e.g., "DRAFT", "CONFIDENTIAL") |
| `header` | string | Header text on every page |
| `footer` | string | `"page_number"` or `"page_x_of_y"` |
| `content` | array | Ordered list of content blocks |

### Content Block Types

Every item in the `content` array is an object with a `"type"` key. Here are all supported types:

#### Text Content

```json
{"type": "heading", "level": 1, "text": "Section Title", "align": "center"}
{"type": "paragraph", "text": "Body text with **bold** and *italic* support."}
{"type": "paragraph", "text": "Indented paragraph.", "indent": 0.5}
{"type": "list", "style": "bullet", "items": ["Item 1", "Item 2", "Item 3"]}
{"type": "list", "style": "number", "items": ["Step 1", "Step 2", "Step 3"]}
```

#### Structure

```json
{"type": "page_break"}
{"type": "horizontal_rule"}
{"type": "section_break", "break": "continuous", "cols": 2}
{"type": "section_break", "break": "new_page", "orientation": "landscape"}
```

Break types: `new_page`, `continuous`, `even_page`, `odd_page`.

#### Tables

```json
{"type": "table", "headers": ["Name", "Role", "Salary"], "rows": [["Alice", "Engineer", "$95k"], ["Bob", "Designer", "$85k"]]}
```

#### Images

```json
{"type": "image", "path": "chart.png", "width": 4}
```

#### Bookmarks & Cross-References

```json
{"type": "bookmark", "name": "intro", "text": "Introduction"}
{"type": "cross_reference", "bookmark": "intro", "display": "Introduction"}
```

#### Field Codes

```json
{"type": "field", "instruction": " DATE \\@ \"yyyy-MM-dd\" "}
{"type": "field", "instruction": " PAGE "}
```

#### Captions

```json
{"type": "caption", "label": "Figure", "text": "Architecture diagram"}
{"type": "caption", "label": "Table", "text": "Revenue summary", "format": "Roman"}
```

#### Footnotes

```json
{"type": "footnote", "text": "See appendix A for details.", "attach_to_previous": true}
```

When `attach_to_previous` is true, the footnote reference is added to the last paragraph.

#### Content Controls (Forms)

```json
{"type": "checkbox", "label": "I agree to the terms", "checked": false, "tag": "agree"}
{"type": "dropdown", "label": "Department:", "options": ["Engineering", "Sales", "HR"], "tag": "dept"}
{"type": "text_input", "label": "Full name:", "placeholder": "Enter name...", "tag": "name"}
{"type": "date_picker", "label": "Start date:", "format": "M/d/yyyy", "tag": "start"}
```

#### Text Boxes

```json
{"type": "text_box", "text": "Sidebar content", "width": 3, "height": 2, "fill": "E8F0FE"}
```

#### Math Equations

```json
{"type": "math", "equation": "fraction", "numerator": "a+b", "denominator": "c"}
{"type": "math", "equation": "superscript", "base": "x", "superscript": "2"}
{"type": "math", "equation": "subscript", "base": "a", "subscript": "n"}
{"type": "math", "equation": "radical", "radicand": "x+1"}
{"type": "math", "equation": "radical", "radicand": "x", "degree": "3"}
{"type": "math", "equation": "matrix", "rows": [["a","b"],["c","d"]]}
```

#### Shapes

```json
{"type": "shape", "preset": "rect", "width": 2, "height": 1.5, "fill": "4472C4", "text": "Step 1"}
```

Presets: `rect`, `round_rect`, `ellipse`, `triangle`, `diamond`, `pentagon`, `hexagon`, `arrow_right`, `arrow_left`, `arrow_up`, `arrow_down`, `star5`, `star4`, `heart`, `lightning`, `callout_rect`, `callout_round`, `line`, `bracket_pair`, `brace_pair`, `cloud`, `plus`, `minus`.

#### Drop Caps

```json
{"type": "drop_cap", "letter": "O", "text": "nce upon a time...", "lines": 3}
```

#### Custom Styles

```json
{"type": "custom_style", "name": "Callout", "font": "Georgia", "size": 12, "italic": true, "color": "2B579A"}
```

#### Tab Lines

```json
{"type": "tab_line", "items": ["Coffee", "$4.50"], "tabs": [{"position": 5, "alignment": "right", "leader": "dot"}]}
```

### Complete Example: Professional Report

```json
{
    "style": {"font": "Calibri", "heading_font": "Calibri", "font_size": 11, "heading_color": "1F3864", "margins": 1.0},
    "cover": {"title": "Q4 2025 Annual Review", "subtitle": "Performance & Growth Analysis", "author": "Operations Team", "date": "February 2026"},
    "toc": true,
    "watermark": "CONFIDENTIAL",
    "header": "Acme Corporation",
    "footer": "page_x_of_y",
    "content": [
        {"type": "heading", "level": 1, "text": "Executive Summary"},
        {"type": "paragraph", "text": "This report provides a comprehensive overview of Q4 performance metrics, key achievements, and strategic recommendations for the coming fiscal year."},

        {"type": "heading", "level": 1, "text": "Key Performance Indicators"},
        {"type": "table", "headers": ["Metric", "Target", "Actual", "Status"], "rows": [
            ["Revenue", "$10M", "$11.2M", "Exceeded"],
            ["Customer Retention", "85%", "91%", "Exceeded"],
            ["NPS Score", "45", "52", "Exceeded"]
        ]},
        {"type": "caption", "label": "Table", "text": "Q4 KPI Summary"},
        {"type": "footnote", "text": "All figures are preliminary and subject to audit.", "attach_to_previous": true},

        {"type": "heading", "level": 1, "text": "Financial Overview"},
        {"type": "heading", "level": 2, "text": "Revenue Breakdown"},
        {"type": "paragraph", "text": "Revenue exceeded targets by **12%**, driven primarily by enterprise segment growth."},
        {"type": "list", "style": "bullet", "items": [
            "Enterprise: $6.8M (+18% YoY)",
            "SMB: $3.1M (+5% YoY)",
            "Consumer: $1.3M (-2% YoY)"
        ]},

        {"type": "heading", "level": 1, "text": "Recommendations"},
        {"type": "list", "style": "number", "items": [
            "Increase enterprise sales team headcount by 20%",
            "Launch SMB self-service portal by Q2",
            "Restructure consumer pricing tiers"
        ]},

        {"type": "section_break", "break": "new_page"},
        {"type": "heading", "level": 1, "text": "Appendix"},
        {"type": "bookmark", "name": "appendix_a", "text": "Appendix A: Detailed Financial Tables"},
        {"type": "paragraph", "text": "Detailed breakdowns available upon request."}
    ]
}
```

### Complete Example: Contract

```json
{
    "style": {"font": "Times New Roman", "font_size": 11, "line_spacing": 1.15, "margins": 1.25},
    "header": "CONFIDENTIAL",
    "footer": "page_x_of_y",
    "content": [
        {"type": "heading", "level": 1, "text": "SERVICE AGREEMENT", "align": "center"},
        {"type": "paragraph", "text": "This Agreement is entered into as of:"},
        {"type": "date_picker", "label": "Effective Date:", "format": "MMMM d, yyyy", "tag": "effective_date"},
        {"type": "paragraph", "text": "by and between:"},
        {"type": "text_input", "label": "Party A (Provider):", "placeholder": "Enter company name...", "tag": "party_a"},
        {"type": "text_input", "label": "Party B (Client):", "placeholder": "Enter company name...", "tag": "party_b"},
        {"type": "horizontal_rule"},
        {"type": "heading", "level": 2, "text": "1. Scope of Services"},
        {"type": "paragraph", "text": "The Provider agrees to deliver the following services..."},
        {"type": "heading", "level": 2, "text": "2. Compensation"},
        {"type": "tab_line", "items": ["Base Fee", "$50,000.00"], "tabs": [{"position": 5, "alignment": "right", "leader": "dot"}]},
        {"type": "tab_line", "items": ["Monthly Retainer", "$5,000.00"], "tabs": [{"position": 5, "alignment": "right", "leader": "dot"}]},
        {"type": "heading", "level": 2, "text": "3. Acceptance"},
        {"type": "checkbox", "label": "I have read and agree to the terms above", "checked": false, "tag": "accept_terms"},
        {"type": "checkbox", "label": "I authorize electronic signature", "checked": false, "tag": "accept_esign"},
        {"type": "section_break", "break": "new_page"},
        {"type": "heading", "level": 2, "text": "Signatures"},
        {"type": "paragraph", "text": "Provider: ________________________________  Date: ______________"},
        {"type": "paragraph", "text": "Client:   ________________________________  Date: ______________"}
    ]
}
```

### Complete Example: Form

```json
{
    "style": {"font": "Calibri", "font_size": 11, "margins": 1.0},
    "content": [
        {"type": "heading", "level": 1, "text": "Employee Onboarding Form"},
        {"type": "heading", "level": 2, "text": "Personal Information"},
        {"type": "text_input", "label": "Full Name:", "placeholder": "First and last name", "tag": "full_name"},
        {"type": "text_input", "label": "Email:", "placeholder": "name@company.com", "tag": "email"},
        {"type": "date_picker", "label": "Date of Birth:", "format": "M/d/yyyy", "tag": "dob"},
        {"type": "dropdown", "label": "Department:", "options": ["Engineering", "Marketing", "Sales", "HR", "Finance"], "tag": "department"},
        {"type": "heading", "level": 2, "text": "Acknowledgements"},
        {"type": "checkbox", "label": "I have received the employee handbook", "tag": "handbook"},
        {"type": "checkbox", "label": "I have completed safety training", "tag": "safety"},
        {"type": "checkbox", "label": "I agree to the code of conduct", "tag": "conduct"},
        {"type": "heading", "level": 2, "text": "Signature"},
        {"type": "text_input", "label": "Employee Signature:", "placeholder": "Type full name as signature", "tag": "signature"},
        {"type": "date_picker", "label": "Date Signed:", "format": "MMMM d, yyyy", "tag": "sign_date"}
    ]
}
```

### Complete Example: Academic Paper

```json
{
    "style": {"font": "Times New Roman", "font_size": 12, "line_spacing": 2.0, "margins": 1.0},
    "toc": true,
    "footer": "page_x_of_y",
    "content": [
        {"type": "heading", "level": 1, "text": "Introduction"},
        {"type": "paragraph", "text": "This paper examines the effects of..."},
        {"type": "footnote", "text": "Smith et al., 2024, Journal of Examples.", "attach_to_previous": true},
        {"type": "heading", "level": 1, "text": "Methodology"},
        {"type": "paragraph", "text": "The following equation models the relationship:"},
        {"type": "math", "equation": "fraction", "numerator": "sum(x_i)", "denominator": "n"},
        {"type": "caption", "label": "Equation", "text": "Sample mean formula"},
        {"type": "heading", "level": 1, "text": "Results"},
        {"type": "table", "headers": ["Variable", "Mean", "SD", "p-value"], "rows": [["Age", "34.2", "5.1", "0.003"], ["Score", "78.5", "12.3", "0.041"]]},
        {"type": "caption", "label": "Table", "text": "Descriptive statistics"},
        {"type": "heading", "level": 1, "text": "Conclusion"},
        {"type": "paragraph", "text": "Our findings suggest..."},
        {"type": "bookmark", "name": "references", "text": "References"},
        {"type": "paragraph", "text": "1. Smith, J. (2024). Example Study. Journal of Examples, 1(1), 1-10."}
    ]
}
```

### Edit Mode

Edit existing .docx files:

```bash
python3 docx_builder.py edits.json modified.docx --edit original.docx
```

**Edit spec format:**
```json
{
    "edits": [
        {"type": "replace_text", "old_text": "2025", "new_text": "2026"},
        {"type": "add_paragraph", "after": "Summary", "text": "Additional findings."},
        {"type": "delete_paragraph", "search_text": "PLACEHOLDER"},
        {"type": "update_styles", "changes": {"Normal": {"font": "Arial", "size": 12}}}
    ]
}
```

| Operation | Description | Keys |
|-----------|-------------|------|
| `replace_text` | Find and replace text | `old_text`, `new_text` |
| `add_paragraph` | Insert paragraph after search text | `after`, `text`, `style` |
| `delete_paragraph` | Remove paragraphs containing text | `search_text` |
| `update_styles` | Modify document styles | `changes` (dict of style name → properties) |

---

## Method 2: Python Helper Functions — Full Reference

When you need programmatic logic (loops, conditionals, dynamic data), use `docx_helpers.py` functions. Always import from the skill's scripts directory.

### Setup

```python
import sys
sys.path.insert(0, '{{SKILL_DIR}}/scripts')
from docx import Document
from docx.shared import Pt, Inches, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
```

### Document Setup & Styling

```python
from docx_helpers import set_document_style, create_cover_page, add_table_of_contents

doc = Document()

# Apply consistent styling to entire document (fonts, margins, page size)
set_document_style(doc,
    font_name='Calibri',       # Body font
    font_size=11,              # Body size in pt
    font_color='333333',       # Body color (hex)
    heading_font='Calibri',    # Heading font (defaults to body font)
    heading_color='1F3864',    # Heading color (hex)
    margins=1.0,               # Margins in inches (or dict: {top, bottom, left, right})
    page_size='letter',        # 'letter' or 'a4'
    line_spacing=1.15          # Line spacing multiplier
)

# Cover page
create_cover_page(doc,
    title='Document Title',
    subtitle='Subtitle',
    author='Author Name',
    date='February 2026',
    logo_path='logo.png',      # Optional
    title_color='1F3864'
)

# Table of contents
add_table_of_contents(doc, title='Table of Contents', max_level=3)
```

### Headers, Footers, Watermarks

```python
from docx_helpers import add_page_number_footer, add_page_x_of_y_footer, add_text_watermark

# Simple page numbers
add_page_number_footer(doc, align='center', font_size=9)

# "Page X of Y" footer
add_page_x_of_y_footer(doc, align='center', font_size=9)

# Watermark
add_text_watermark(doc, text='DRAFT', color='C0C0C0', font_size=72)
```

For custom header text, use basic python-docx:
```python
section = doc.sections[0]
header = section.header
header.paragraphs[0].text = 'Company Name'
header.paragraphs[0].alignment = WD_ALIGN_PARAGRAPH.CENTER
```

### Content (Basic python-docx)

For headings, paragraphs, and lists, use basic python-docx directly:

```python
# Headings
doc.add_heading('Title', level=0)       # Title style
doc.add_heading('Section', level=1)     # Heading 1
doc.add_heading('Subsection', level=2)  # Heading 2

# Paragraphs
doc.add_paragraph('Plain text.')
doc.add_paragraph('Bullet item', style='List Bullet')
doc.add_paragraph('Numbered item', style='List Number')
doc.add_paragraph('Sub-bullet', style='List Bullet 2')

# Formatted text (use runs)
para = doc.add_paragraph()
run = para.add_run('Bold text ')
run.bold = True
run2 = para.add_run('colored text')
run2.font.color.rgb = RGBColor(0, 0, 255)
run2.font.size = Pt(14)

# Page break
doc.add_page_break()
```

### Tables

```python
from docx_helpers import add_styled_table, set_cell_shading

# Professional styled table (recommended)
add_styled_table(doc,
    headers=['Name', 'Department', 'Salary'],
    rows=[['Alice', 'Engineering', '$85k'], ['Bob', 'Marketing', '$72k']],
    header_bg='2B579A',    # Header background color
    header_fg='FFFFFF',    # Header text color
    stripe_bg='F2F2F2',   # Alternating row background
    col_widths=[2, 2.5, 1.5],  # Column widths in inches
    alignment='left'
)

# Or basic python-docx table
table = doc.add_table(rows=3, cols=3)
table.style = 'Table Grid'
table.cell(0, 0).text = 'Header 1'
```

### Horizontal Rules

```python
from docx_helpers import add_horizontal_rule

add_horizontal_rule(doc, color='999999', width=0.5)
```

### Hyperlinks

```python
from docx_helpers import add_hyperlink

para = doc.add_paragraph('Visit our website: ')
add_hyperlink(para, 'Click here', 'https://example.com', color='0563C1')
```

### Bookmarks & Cross-References

```python
from docx_helpers import add_bookmark, add_cross_reference

# Create bookmark
para = doc.add_paragraph('Important section: ')
add_bookmark(para, 'intro_section', 'Introduction')

# Reference it elsewhere
ref_para = doc.add_paragraph('See ')
add_cross_reference(ref_para, 'intro_section', 'Introduction')
```

### Field Codes

```python
from docx_helpers import add_field_code, add_seq_field, add_date_field

# Page number field
para = doc.add_paragraph('Page: ')
add_field_code(para, ' PAGE ')

# Auto-numbering sequence
seq_para = doc.add_paragraph('Figure ')
add_seq_field(seq_para, 'Figure')

# Date field
date_para = doc.add_paragraph('Date: ')
add_date_field(date_para, 'us_long')  # "February 23, 2026"
```

Available date formats: `us_short`, `us_long`, `eu_short`, `eu_long`, `iso`, `month_year`, `day_month`, `time_12h`, `time_24h`, `datetime_us`, `datetime_iso`.

### Captions

```python
from docx_helpers import add_caption

doc.add_picture('diagram.png', width=Inches(4))
add_caption(doc, 'Figure', 'System architecture overview')
# Produces: "Figure 1: System architecture overview"
```

### Footnotes

```python
from docx_helpers import add_footnote

para = doc.add_paragraph('Einstein proposed the theory of relativity')
add_footnote(doc, para, 'Albert Einstein, "On the Electrodynamics of Moving Bodies", 1905.')
```

### Content Controls (Forms)

```python
from docx_helpers import add_content_control

# Checkbox
add_content_control(doc, 'checkbox', tag='agree', checked=False)

# Dropdown
add_content_control(doc, 'dropdown', tag='color', options=['Red', 'Green', 'Blue'])

# Text input
add_content_control(doc, 'text_input', tag='name', placeholder='Enter your name...')

# Date picker
add_content_control(doc, 'date_picker', tag='start_date', fmt='yyyy-MM-dd')
```

### Text Boxes

```python
from docx_helpers import add_text_box

para = doc.add_paragraph()
add_text_box(para, text='Important notice!', width=4, height=1.5,
             fill='FFF3CD', border_color='856404')
```

### Math Equations

```python
from docx_helpers import add_math_equation

# Fraction
para = doc.add_paragraph()
add_math_equation(para, 'fraction', numerator='x + 1', denominator='2')

# Superscript
para2 = doc.add_paragraph()
add_math_equation(para2, 'superscript', base='e', superscript='i*pi')

# Subscript, radical, matrix
add_math_equation(para3, 'subscript', base='a', subscript='n')
add_math_equation(para4, 'radical', radicand='x^2 + y^2')
add_math_equation(para5, 'radical', radicand='x', degree='3')
add_math_equation(para6, 'matrix', rows=[['1', '0'], ['0', '1']])
```

### Shapes

```python
from docx_helpers import add_shape

para = doc.add_paragraph()
add_shape(para, preset='ellipse', width=2, height=2, fill='4472C4', text='Step 1')
```

Presets: `rect`, `round_rect`, `ellipse`, `triangle`, `diamond`, `pentagon`, `hexagon`, `arrow_right`, `arrow_left`, `arrow_up`, `arrow_down`, `star5`, `star4`, `heart`, `lightning`, `callout_rect`, `callout_round`, `line`, `bracket_pair`, `brace_pair`, `cloud`, `plus`, `minus`.

### Drop Caps

```python
from docx_helpers import add_drop_cap

add_drop_cap(doc, 'O', 'nce upon a time, in a land far away...', lines=3)
```

### Section Breaks & Multi-Column

```python
from docx_helpers import add_section_break

# Continuous break with 2 columns
add_section_break(doc, break_type='continuous', cols=2)

# New page with landscape orientation
add_section_break(doc, break_type='new_page', orientation='landscape')
```

Break types: `new_page`, `continuous`, `even_page`, `odd_page`.

### Custom Styles

```python
from docx_helpers import add_custom_style

add_custom_style(doc, 'Highlight', font='Arial', size=14,
                 bold=True, color='C00000', alignment='center')
doc.add_paragraph('Highlighted text', style='Highlight')
```

### Tab Stops

```python
from docx_helpers import add_tab_stops

para = doc.add_paragraph()
add_tab_stops(para, [
    {'position': 1.0, 'alignment': 'LEFT'},
    {'position': 4.0, 'alignment': 'CENTER'},
    {'position': 6.5, 'alignment': 'RIGHT', 'leader': 'DOTS'},
])
para.add_run('Name\tTitle\t$100.00')
```

### Editing Existing Documents

```python
from docx_helpers import edit_document

result = edit_document(
    input_path='original.docx',
    output_path='modified.docx',
    edits=[
        {'type': 'replace_text', 'old_text': 'DRAFT', 'new_text': 'FINAL'},
        {'type': 'add_paragraph', 'after': 'Introduction', 'text': 'New content.'},
        {'type': 'delete_paragraph', 'search_text': 'Remove this'},
        {'type': 'update_styles', 'changes': {
            'Normal': {'font': 'Arial', 'size': 12},
            'Heading 1': {'color': '1F3864', 'bold': True},
        }},
    ],
)
print(f'Applied {result["edits_applied"]} edits')
```

### Reading Existing Documents

```python
doc = Document('existing.docx')
for para in doc.paragraphs:
    print(f'{para.style.name}: {para.text}')
for table in doc.tables:
    for row in table.rows:
        for cell in row.cells:
            print(cell.text)
```

---

## Professional Standards

### Page Setup
- **Page size:** US Letter (8.5 x 11 in) for US, A4 for international
- **Margins:** 1 inch all sides (standard), 0.75 inch for more content

### Typography
- **Body font:** Arial, Calibri, or Times New Roman at 11-12pt
- **Heading sizes:** Title 24-28pt, H1 16-18pt, H2 14pt, H3 12pt bold
- **Line spacing:** 1.15 or 1.5 for readability

### Structure
- Use heading styles (Heading 1, 2, 3) for proper hierarchy
- Don't skip heading levels (H1 -> H3 without H2)
- Consistent spacing: 12pt before headings, 6pt after

---

## Common Pitfalls

| Mistake | Solution |
|---------|----------|
| Forgetting units | Always use `Pt()`, `Inches()`, or `Cm()` for measurements |
| Formatting paragraph instead of run | Apply bold, italic, font to runs, not paragraphs |
| Using `.doc` format | Only `.docx` is supported |
| Setting landscape without swapping dimensions | Use `add_section_break(orientation='landscape')` which handles this |
| Trying to style built-in styles with `.font` | Use `set_document_style()` which handles style access correctly |
| Writing literal "Page X of Y" text | Use `add_page_x_of_y_footer()` for real dynamic page numbers |
| Using `[ ]` text as checkboxes | Use `add_content_control(doc, 'checkbox')` for real Word checkboxes |
| Using superscript numbers as footnotes | Use `add_footnote()` for real Word footnotes |
| Building raw XML for watermarks | Use `add_text_watermark()` which handles VML correctly |

---

## Document Verification & Post-Processing

After building a document, you can validate its structure and optionally update fields / export PDF using the `--verify` and `--pdf` flags.

### Usage

```bash
# Validate structural integrity (always works, no external dependencies)
python3 {{SKILL_DIR}}/scripts/docx_builder.py spec.json output.docx --verify

# Validate + update TOC/SEQ/PAGE fields + export PDF (requires LibreOffice)
python3 {{SKILL_DIR}}/scripts/docx_builder.py spec.json output.docx --verify --pdf

# Standalone verification (without building)
python3 {{SKILL_DIR}}/scripts/verify.py output.docx
python3 {{SKILL_DIR}}/scripts/verify.py output.docx --update-fields
python3 {{SKILL_DIR}}/scripts/verify.py output.docx --pdf
```

### What Verification Checks

| Check | Details |
|-------|---------|
| Valid ZIP archive | Ensures the file is a proper .docx (OOXML) package |
| Required parts | `[Content_Types].xml`, `word/document.xml`, `word/styles.xml`, `_rels/.rels` |
| Well-formed XML | Every `.xml` and `.rels` file parses without errors |
| Relationship targets | All internal relationship targets resolve to existing parts |
| Document stats | Reports paragraph count, table count, section count |

### LibreOffice Integration (Optional)

When LibreOffice is installed, additional capabilities are available:

- **Field update**: Opens the docx in LibreOffice headless, resolves all fields (TOC, SEQ, PAGE), and re-saves. This populates the Table of Contents, updates caption numbering, and fills in page numbers.
- **PDF export**: Converts the docx to PDF for preview.

Without LibreOffice, these steps are skipped gracefully — validation still runs.

### Example Output

```
Created: output.docx
  NOTE: LibreOffice not found — field update skipped
Verified: Valid | 42 paragraphs | 3 tables | 2 sections
```

With LibreOffice:
```
Created: output.docx
Verified: Valid | 42 paragraphs | 3 tables | 2 sections | Fields updated | PDF exported: output.pdf
```

---

## Quality Checklist

Before delivering the document:

- [ ] Used `set_document_style()` or JSON `style` block for consistent formatting
- [ ] Consistent fonts and sizes throughout
- [ ] Proper heading hierarchy (don't skip levels)
- [ ] Tables use `add_styled_table()` or JSON table blocks
- [ ] Dynamic page numbers via helper (not literal text)
- [ ] Real checkboxes via content controls (not `[ ]` text)
- [ ] Real footnotes via `add_footnote()` (not superscript text)
- [ ] Watermark via `add_text_watermark()` (not header text)
- [ ] Headers/footers present if required
- [ ] Run with `--verify` to confirm structural validity
