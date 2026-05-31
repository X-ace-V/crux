---
name: pdf
description: "Create professional PDF documents natively. Use when user asks for reports, invoices, certificates, proposals, data sheets, letters, resumes, contracts, dashboards, or any document as a PDF file. Also use for creating PDFs with charts, tables, cover pages, or structured layouts. Do NOT use for converting HTML to PDF (use html-to-pdf skill instead)."
tags:
  - pdf
  - document
  - report
  - invoice
  - certificate
---

# Native PDF Document Creation

Create professional PDF documents using the helper libraries in this skill.

**Pre-installed packages** (do NOT install these):
- `reportlab` — for creating PDF documents natively

---

## CRITICAL: How to Build Documents

**You MUST use the helper libraries provided in this skill.** There are two approaches, in order of preference:

### Approach 1: JSON Spec Builder (RECOMMENDED)

Write a JSON spec file and run `pdf_builder.py`. This is the safest and most reliable method — it handles all styling, layout, charts, and formatting automatically.

```bash
python3 {{SKILL_DIR}}/scripts/pdf_builder.py spec.json output.pdf
```

### Approach 2: Python with PDFDocument class

Import and use the `PDFDocument` class from `pdf_helpers.py`. This gives you programmatic control while still avoiding raw reportlab pitfalls.

```python
import sys
sys.path.insert(0, '{{SKILL_DIR}}/scripts')
from pdf_helpers import PDFDocument

doc = PDFDocument('output.pdf', page_size='letter')
doc.set_style(font='Helvetica', font_size=11)
doc.add_heading('My Report', level=1)
doc.add_paragraph('Hello, world!')
doc.build()
```

### NEVER Do This

Do NOT write standalone Python scripts using raw reportlab without importing `pdf_helpers`. The following patterns cause errors and produce inferior documents:

| Forbidden Pattern | What Happens | Use Instead |
|---|---|---|
| Manual canvas.drawString() for body text | No automatic pagination, text overflows | `doc.add_paragraph()` |
| Building tables with canvas line-by-line | Misaligned cells, no page breaks | `doc.add_table()` |
| Manual page number tracking | Off-by-one errors, fragile | `doc.set_footer('page_x_of_y')` |
| Raw canvas for watermarks | Doesn't repeat on every page | `doc.set_watermark('DRAFT')` |
| Hard-coded y-coordinates for layout | Content overlap, no flow | Use PDFDocument flowable API |
| Manual TOC with page numbers | Static, breaks when content changes | `doc.add_table_of_contents()` |
| SimpleDocTemplate without headers/footers | Missing professional elements | Use PDFDocument which wraps BaseDocTemplate |

---

## Method 1: JSON Spec Builder — Full Reference

The JSON spec builder (`pdf_builder.py`) converts a JSON specification into a complete PDF document. This is the recommended approach for all document types.

### Usage

```bash
# Create new document
python3 {{SKILL_DIR}}/scripts/pdf_builder.py spec.json output.pdf

# With verification (structural checks)
python3 {{SKILL_DIR}}/scripts/pdf_builder.py spec.json output.pdf --verify

# With visual verification (renders pages and checks for content)
python3 {{SKILL_DIR}}/scripts/pdf_builder.py spec.json output.pdf --verify --visual

# Save page screenshots for inspection
python3 {{SKILL_DIR}}/scripts/pdf_builder.py spec.json output.pdf --verify --visual --output-dir ./screenshots

# With overrides
python3 {{SKILL_DIR}}/scripts/pdf_builder.py spec.json output.pdf --font="Helvetica" --page-size=a4 --watermark="DRAFT" --margins=1.0

# Landscape orientation
python3 {{SKILL_DIR}}/scripts/pdf_builder.py spec.json output.pdf --orientation=landscape
```

### JSON Spec Structure

```json
{
    "style": {
        "font": "Helvetica",
        "heading_font": "Helvetica",
        "font_size": 11,
        "font_color": "333333",
        "heading_color": "1F3864",
        "page_size": "letter",
        "orientation": "portrait",
        "margins": 0.75,
        "line_spacing": 14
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
    "title": "PDF Title Metadata",
    "author": "Author Metadata",
    "content": [ ... ]
}
```

**Top-level keys:**

| Key | Type | Description |
|-----|------|-------------|
| `style` | object | Document-wide font, color, margin, spacing settings |
| `cover` | object | Cover page with title, subtitle, author, date, logo |
| `toc` | boolean/string | Auto-generates Table of Contents (true or custom title string) |
| `watermark` | string | Diagonal watermark text (e.g., "DRAFT", "CONFIDENTIAL") |
| `header` | string | Header text on every page |
| `footer` | string | `"page_number"`, `"page_x_of_y"`, or custom text |
| `title` | string | PDF metadata title |
| `author` | string | PDF metadata author |
| `content` | array | Ordered list of content blocks |

### Content Block Types

Every item in the `content` array is an object with a `"type"` key:

#### Text Content

```json
{"type": "heading", "level": 1, "text": "Section Title", "align": "center"}
{"type": "heading", "level": 2, "text": "Subsection", "bookmark": "sec2"}
{"type": "paragraph", "text": "Body text with <b>bold</b> and <i>italic</i> support."}
{"type": "paragraph", "text": "Indented paragraph.", "indent": 0.5}
{"type": "paragraph", "text": "Custom styled.", "bold": true, "color": "C00000"}
{"type": "code", "text": "def hello():\n    print('Hello')", "font_size": 9}
{"type": "list", "style": "bullet", "items": ["Item 1", "Item 2", "Item 3"]}
{"type": "list", "style": "number", "items": ["Step 1", "Step 2", "Step 3"]}
```

**Text formatting:** Paragraphs and headings support inline HTML tags:
- `<b>bold</b>`, `<i>italic</i>`, `<u>underline</u>`
- `<br/>` for line breaks
- `<a href="https://example.com">link text</a>` for hyperlinks
- `<font color="red" size="14">colored text</font>`
- `<super>superscript</super>`, `<sub>subscript</sub>`

#### Structure

```json
{"type": "page_break"}
{"type": "spacer", "height": 0.5}
{"type": "horizontal_rule", "color": "999999", "thickness": 1}
```

#### Tables

```json
{"type": "table", "headers": ["Name", "Role", "Salary"], "rows": [["Alice", "Engineer", "$95k"], ["Bob", "Designer", "$85k"]]}
```

Full table options:
```json
{
    "type": "table",
    "headers": ["Metric", "Q1", "Q2", "Q3", "Q4"],
    "rows": [
        ["Revenue", "$2.1M", "$2.4M", "$2.8M", "$3.2M"],
        ["Expenses", "$1.8M", "$1.9M", "$2.0M", "$2.1M"],
        ["Profit", "$0.3M", "$0.5M", "$0.8M", "$1.1M"]
    ],
    "header_bg": "2B579A",
    "header_fg": "FFFFFF",
    "stripe_bg": "F2F2F2",
    "col_widths": [1.5, 1.2, 1.2, 1.2, 1.2],
    "align": "center",
    "font_size": 9,
    "border_color": "CCCCCC"
}
```

#### Key-Value Tables

```json
{
    "type": "key_value",
    "data": [
        ["Invoice #", "INV-2026-001"],
        ["Date", "February 24, 2026"],
        ["Due Date", "March 24, 2026"],
        ["Client", "Acme Corporation"]
    ],
    "key_width": 1.5,
    "value_width": 3.5,
    "key_bold": true,
    "border": false
}
```

#### Images

```json
{"type": "image", "path": "chart.png", "width": 4, "caption": "Figure 1: Sales trend"}
{"type": "image", "path": "logo.png", "width": 2, "align": "center"}
```

**Sizing:** `width`/`height` are in inches and both are optional. Images are automatically scaled to fit the usable page area with aspect ratio preserved, so a large photo will **never** overflow or fail to embed — just give the `path`. For predictable layout, set a `width` (≈4–6 for a full-width figure, 1.5–2.5 for a logo); the height follows from the aspect ratio. Supported formats: PNG, JPEG, GIF. Do not retry or fall back to describing the image — embedding works for any image size.

#### Charts

Bar chart:
```json
{
    "type": "bar_chart",
    "categories": ["Q1", "Q2", "Q3", "Q4"],
    "datasets": [[100, 150, 130, 200], [80, 120, 110, 170]],
    "title": "Quarterly Revenue",
    "colors": ["4472C4", "ED7D31"],
    "width": 5,
    "height": 3,
    "horizontal": false
}
```

Line chart:
```json
{
    "type": "line_chart",
    "x_data": [1, 2, 3, 4, 5, 6],
    "y_datasets": [[10, 25, 30, 45, 60, 80], [5, 15, 25, 35, 50, 65]],
    "title": "Growth Trend",
    "colors": ["4472C4", "ED7D31"],
    "width": 5,
    "height": 3
}
```

Pie chart:
```json
{
    "type": "pie_chart",
    "labels": ["Engineering", "Marketing", "Sales", "Operations"],
    "data": [40, 25, 20, 15],
    "title": "Department Budget Allocation",
    "colors": ["4472C4", "ED7D31", "A5A5A5", "FFC000"],
    "width": 4,
    "height": 3
}
```

#### Custom Shapes / Drawings

```json
{
    "type": "drawing",
    "width": 5,
    "height": 2,
    "shapes": [
        {"type": "rect", "x": 10, "y": 10, "width": 100, "height": 60, "fill": "4472C4"},
        {"type": "circle", "cx": 200, "cy": 40, "r": 30, "fill": "ED7D31"},
        {"type": "line", "x1": 10, "y1": 80, "x2": 350, "y2": 80, "stroke": "333333", "stroke_width": 2},
        {"type": "text", "x": 50, "y": 40, "text": "Box", "font_size": 12, "color": "FFFFFF"}
    ]
}
```

#### Callout / Alert Boxes

```json
{"type": "callout", "text": "This is important information.", "style": "info", "title": "Note"}
{"type": "callout", "text": "Proceed with caution.", "style": "warning"}
{"type": "callout", "text": "Operation completed successfully.", "style": "success"}
{"type": "callout", "text": "Critical error encountered.", "style": "error"}
```

Styles: `info` (blue), `warning` (yellow), `success` (green), `error` (red), `note` (gray).

#### Bookmarks

```json
{"type": "bookmark", "name": "appendix_a", "text": "Appendix A"}
```

#### Custom Styles

```json
{"type": "custom_style", "name": "Callout", "font": "Helvetica", "font_size": 12, "italic": true, "color": "2B579A", "bg_color": "F0F0F0", "border_padding": 8}
```

After defining, use with: `{"type": "paragraph", "text": "Styled text", "style": "Callout"}`

---

### Available Fonts (Built-in, no installation needed)

| Font | Variants |
|------|----------|
| `Helvetica` | Helvetica, Helvetica-Bold, Helvetica-Oblique, Helvetica-BoldOblique |
| `Times-Roman` | Times-Roman, Times-Bold, Times-Italic, Times-BoldItalic |
| `Courier` | Courier, Courier-Bold, Courier-Oblique, Courier-BoldOblique |

For custom TTF fonts, use `pdf_helpers` Python approach and call `pdfmetrics.registerFont()`.

---

### Complete Example: Professional Report

```json
{
    "style": {"font": "Helvetica", "heading_font": "Helvetica", "font_size": 11, "heading_color": "1F3864", "margins": 0.75},
    "cover": {"title": "Q4 2025 Annual Review", "subtitle": "Performance & Growth Analysis", "author": "Operations Team", "date": "February 2026"},
    "toc": true,
    "watermark": "CONFIDENTIAL",
    "header": "Acme Corporation",
    "footer": "page_x_of_y",
    "title": "Q4 Annual Review",
    "author": "Operations Team",
    "content": [
        {"type": "heading", "level": 1, "text": "Executive Summary"},
        {"type": "paragraph", "text": "This report provides a comprehensive overview of Q4 performance metrics, key achievements, and strategic recommendations for the coming fiscal year."},
        {"type": "callout", "text": "All figures are preliminary and subject to final audit.", "style": "warning", "title": "Disclaimer"},

        {"type": "heading", "level": 1, "text": "Key Performance Indicators"},
        {"type": "table", "headers": ["Metric", "Target", "Actual", "Status"], "rows": [
            ["Revenue", "$10M", "$11.2M", "Exceeded"],
            ["Customer Retention", "85%", "91%", "Exceeded"],
            ["NPS Score", "45", "52", "Exceeded"],
            ["Operating Margin", "15%", "18.3%", "Exceeded"]
        ]},

        {"type": "heading", "level": 1, "text": "Revenue Trend"},
        {"type": "bar_chart", "categories": ["Q1", "Q2", "Q3", "Q4"], "datasets": [[8500, 9200, 10100, 11200]], "title": "Quarterly Revenue ($K)", "colors": ["1F3864"], "width": 5.5, "height": 3},

        {"type": "heading", "level": 1, "text": "Revenue Breakdown"},
        {"type": "pie_chart", "labels": ["Enterprise", "SMB", "Consumer"], "data": [6800, 3100, 1300], "title": "Revenue by Segment ($K)", "width": 4, "height": 3},

        {"type": "heading", "level": 2, "text": "Segment Details"},
        {"type": "list", "style": "bullet", "items": [
            "Enterprise: $6.8M (+18% YoY) — driven by 12 new accounts",
            "SMB: $3.1M (+5% YoY) — steady growth from self-service",
            "Consumer: $1.3M (-2% YoY) — planned reduction"
        ]},

        {"type": "heading", "level": 1, "text": "Recommendations"},
        {"type": "list", "style": "number", "items": [
            "Increase enterprise sales team headcount by 20%",
            "Launch SMB self-service portal by Q2 2026",
            "Restructure consumer pricing tiers",
            "Invest in customer success to maintain 90%+ retention"
        ]},

        {"type": "page_break"},
        {"type": "heading", "level": 1, "text": "Appendix"},
        {"type": "heading", "level": 2, "text": "Detailed Financial Tables"},
        {"type": "table", "headers": ["Month", "Revenue", "COGS", "Gross Profit", "Margin"], "rows": [
            ["October", "$3.5M", "$1.4M", "$2.1M", "60%"],
            ["November", "$3.7M", "$1.5M", "$2.2M", "59%"],
            ["December", "$4.0M", "$1.5M", "$2.5M", "63%"]
        ], "col_widths": [1.2, 1.2, 1.2, 1.2, 0.8]}
    ]
}
```

### Complete Example: Invoice

```json
{
    "style": {"font": "Helvetica", "font_size": 10, "margins": 0.75, "page_size": "letter"},
    "footer": "page_number",
    "content": [
        {"type": "heading", "level": 0, "text": "INVOICE", "align": "right", "color": "1F3864"},
        {"type": "spacer", "height": 0.3},

        {"type": "key_value", "data": [
            ["Invoice #", "INV-2026-0042"],
            ["Date", "February 24, 2026"],
            ["Due Date", "March 24, 2026"],
            ["Payment Terms", "Net 30"]
        ], "key_width": 1.5, "value_width": 2.5, "border": false},

        {"type": "spacer", "height": 0.3},
        {"type": "horizontal_rule"},
        {"type": "spacer", "height": 0.2},

        {"type": "paragraph", "text": "<b>Bill To:</b>", "space_after": 2},
        {"type": "paragraph", "text": "Acme Corporation<br/>123 Business Ave, Suite 400<br/>San Francisco, CA 94105<br/>accounts@acme.com"},

        {"type": "spacer", "height": 0.3},

        {"type": "table", "headers": ["Description", "Qty", "Rate", "Amount"], "rows": [
            ["Web Development Services", "40 hrs", "$150/hr", "$6,000.00"],
            ["UI/UX Design", "20 hrs", "$125/hr", "$2,500.00"],
            ["Project Management", "10 hrs", "$100/hr", "$1,000.00"],
            ["Hosting (Monthly)", "1", "$200/mo", "$200.00"]
        ], "col_widths": [3.0, 0.8, 1.0, 1.2], "align": "left", "header_bg": "1F3864"},

        {"type": "spacer", "height": 0.2},

        {"type": "key_value", "data": [
            ["Subtotal", "$9,700.00"],
            ["Tax (8.5%)", "$824.50"],
            ["Total Due", "$10,524.50"]
        ], "key_width": 4.5, "value_width": 1.5, "key_bold": true},

        {"type": "horizontal_rule"},
        {"type": "spacer", "height": 0.3},

        {"type": "callout", "text": "Payment via wire transfer to:<br/>Bank: First National Bank<br/>Account: 1234567890<br/>Routing: 021000021", "style": "info", "title": "Payment Instructions"},

        {"type": "spacer", "height": 0.5},
        {"type": "paragraph", "text": "Thank you for your business!", "align": "center", "italic": true, "color": "666666"}
    ]
}
```

### Complete Example: Certificate

```json
{
    "style": {"font": "Times-Roman", "font_size": 12, "page_size": "letter", "orientation": "landscape", "margins": 1.5},
    "content": [
        {"type": "spacer", "height": 0.5},
        {"type": "heading", "level": 0, "text": "Certificate of Achievement", "align": "center", "color": "8B6914"},
        {"type": "spacer", "height": 0.3},
        {"type": "horizontal_rule", "color": "8B6914", "thickness": 2},
        {"type": "spacer", "height": 0.4},

        {"type": "paragraph", "text": "This is to certify that", "align": "center", "font_size": 14, "color": "555555"},
        {"type": "spacer", "height": 0.2},
        {"type": "paragraph", "text": "<b>Jane Marie Anderson</b>", "align": "center", "font_size": 28, "color": "1F3864"},
        {"type": "spacer", "height": 0.2},
        {"type": "paragraph", "text": "has successfully completed the requirements for", "align": "center", "font_size": 14, "color": "555555"},
        {"type": "spacer", "height": 0.15},
        {"type": "paragraph", "text": "<b>Advanced Data Science Professional Program</b>", "align": "center", "font_size": 18, "color": "1F3864"},
        {"type": "spacer", "height": 0.15},
        {"type": "paragraph", "text": "with a cumulative score of <b>96.5%</b> (Distinction)", "align": "center", "font_size": 14, "color": "555555"},

        {"type": "spacer", "height": 0.6},
        {"type": "horizontal_rule", "color": "8B6914", "thickness": 2},
        {"type": "spacer", "height": 0.3},

        {"type": "paragraph", "text": "Awarded on February 24, 2026", "align": "center", "font_size": 11, "color": "888888"},
        {"type": "spacer", "height": 0.15},
        {"type": "paragraph", "text": "Certificate ID: CERT-DS-2026-04821", "align": "center", "font_size": 9, "color": "AAAAAA"}
    ]
}
```

### Complete Example: Technical Data Sheet

```json
{
    "style": {"font": "Helvetica", "font_size": 10, "heading_color": "2B579A", "margins": 0.6, "page_size": "a4"},
    "header": "TechCorp — Product Data Sheet",
    "footer": "page_x_of_y",
    "content": [
        {"type": "heading", "level": 1, "text": "TC-5000 Industrial Sensor"},
        {"type": "paragraph", "text": "The TC-5000 is a high-precision industrial sensor designed for continuous monitoring in harsh environments. Features IP68 protection and operates across -40C to +85C."},

        {"type": "heading", "level": 2, "text": "Key Specifications"},
        {"type": "table", "headers": ["Parameter", "Value", "Unit"], "rows": [
            ["Measurement Range", "0 - 1000", "psi"],
            ["Accuracy", "+-0.05", "% FS"],
            ["Response Time", "<1", "ms"],
            ["Operating Temperature", "-40 to +85", "C"],
            ["Supply Voltage", "10 - 30", "VDC"],
            ["Output Signal", "4 - 20", "mA"],
            ["Protection Rating", "IP68", "-"],
            ["Material (Wetted)", "316L SS", "-"],
            ["Weight", "250", "g"],
            ["Lifetime", ">10M", "cycles"]
        ], "header_bg": "2B579A", "col_widths": [2.5, 1.5, 0.8]},

        {"type": "heading", "level": 2, "text": "Performance Curve"},
        {"type": "line_chart", "x_data": [0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000], "y_datasets": [[0, 1.98, 4.01, 5.99, 8.02, 10.00, 11.98, 14.01, 16.00, 17.99, 20.00]], "title": "Output (mA) vs Pressure (psi)", "colors": ["2B579A"], "width": 5.5, "height": 2.5},

        {"type": "heading", "level": 2, "text": "Certifications"},
        {"type": "list", "style": "bullet", "items": [
            "CE Marked (EN 61326-1:2021)",
            "UL Listed (UL 61010-1)",
            "ATEX Zone 1 (Ex ia IIC T4)",
            "SIL 2 Certified (IEC 61508)"
        ]},

        {"type": "heading", "level": 2, "text": "Ordering Information"},
        {"type": "table", "headers": ["Part Number", "Description", "Price"], "rows": [
            ["TC-5000-A", "Standard, 4-20mA, 1/4 NPT", "$485"],
            ["TC-5000-B", "With display, 4-20mA, 1/4 NPT", "$625"],
            ["TC-5000-H", "High-temp variant (-40 to +150C)", "$745"],
            ["TC-5000-CAL", "NIST Calibration Certificate", "$95"]
        ], "header_bg": "2B579A", "col_widths": [1.5, 3.2, 0.8]},

        {"type": "callout", "text": "Contact sales@techcorp.com or call +1-800-555-0199 for volume pricing and custom configurations.", "style": "info", "title": "Sales Inquiries"}
    ]
}
```

### Complete Example: Meeting Minutes

```json
{
    "style": {"font": "Helvetica", "font_size": 11, "margins": 0.75},
    "header": "Board Meeting Minutes — Confidential",
    "footer": "page_x_of_y",
    "content": [
        {"type": "heading", "level": 1, "text": "Board of Directors Meeting Minutes"},
        {"type": "paragraph", "text": "<b>Date:</b> February 20, 2026 | <b>Time:</b> 2:00 PM - 4:30 PM | <b>Location:</b> Conference Room A"},
        {"type": "horizontal_rule"},

        {"type": "heading", "level": 2, "text": "Attendees"},
        {"type": "table", "headers": ["Name", "Role", "Status"], "rows": [
            ["Sarah Chen", "Chairperson", "Present"],
            ["Michael Torres", "CEO", "Present"],
            ["Priya Patel", "CFO", "Present"],
            ["James Kim", "CTO", "Remote"],
            ["Lisa Wang", "Board Member", "Absent"]
        ], "col_widths": [2, 2, 1.2]},

        {"type": "heading", "level": 2, "text": "Agenda Items"},

        {"type": "heading", "level": 3, "text": "1. Approval of Previous Minutes"},
        {"type": "paragraph", "text": "Minutes from the January 15, 2026 meeting were reviewed. Motion to approve by M. Torres, seconded by P. Patel."},
        {"type": "callout", "text": "<b>RESOLVED:</b> Minutes approved unanimously.", "style": "success"},

        {"type": "heading", "level": 3, "text": "2. Financial Report — Q4 2025"},
        {"type": "paragraph", "text": "P. Patel presented the Q4 financial results:"},
        {"type": "list", "style": "bullet", "items": [
            "Total revenue: $11.2M (12% above target)",
            "Operating expenses: $8.9M (within budget)",
            "Net income: $2.3M",
            "Cash position: $15.4M"
        ]},

        {"type": "heading", "level": 3, "text": "3. Action Items"},
        {"type": "table", "headers": ["Action", "Owner", "Due Date", "Status"], "rows": [
            ["Prepare 2026 budget proposal", "P. Patel", "Mar 1, 2026", "In Progress"],
            ["Finalize partnership agreement", "M. Torres", "Mar 15, 2026", "Pending"],
            ["Present security audit results", "J. Kim", "Mar 1, 2026", "Scheduled"]
        ], "col_widths": [2.8, 1.2, 1.2, 1]},

        {"type": "spacer", "height": 0.5},
        {"type": "paragraph", "text": "Meeting adjourned at 4:30 PM. Next meeting scheduled for March 20, 2026."},
        {"type": "spacer", "height": 0.3},
        {"type": "paragraph", "text": "Respectfully submitted,<br/><b>Sarah Chen</b>, Chairperson", "space_before": 12}
    ]
}
```

### Complete Example: Resume / CV

```json
{
    "style": {"font": "Helvetica", "font_size": 10, "heading_color": "2B579A", "margins": 0.6},
    "content": [
        {"type": "paragraph", "text": "<b>ALEX JOHNSON</b>", "align": "center", "font_size": 20, "color": "2B579A"},
        {"type": "paragraph", "text": "Senior Software Engineer", "align": "center", "font_size": 12, "color": "666666"},
        {"type": "paragraph", "text": "alex@example.com | +1 (555) 123-4567 | San Francisco, CA | <a href=\"https://linkedin.com/in/alexj\">LinkedIn</a> | <a href=\"https://github.com/alexj\">GitHub</a>", "align": "center", "font_size": 9, "color": "888888"},
        {"type": "horizontal_rule", "color": "2B579A", "thickness": 2},

        {"type": "heading", "level": 2, "text": "PROFESSIONAL SUMMARY"},
        {"type": "paragraph", "text": "Results-driven software engineer with 8+ years of experience building scalable distributed systems. Led teams of 5-12 engineers. Expertise in Go, Python, Kubernetes, and cloud architecture. Track record of reducing infrastructure costs by 40% while improving system reliability to 99.99% uptime."},

        {"type": "heading", "level": 2, "text": "EXPERIENCE"},

        {"type": "paragraph", "text": "<b>Senior Software Engineer</b> — TechCorp Inc., San Francisco, CA", "space_after": 2},
        {"type": "paragraph", "text": "<i>March 2022 - Present</i>", "font_size": 9, "color": "888888", "space_after": 4},
        {"type": "list", "style": "bullet", "items": [
            "Architected microservices platform handling 50K+ requests/second across 12 services",
            "Led migration from monolith to event-driven architecture, reducing latency by 65%",
            "Mentored 5 junior engineers; 3 promoted to mid-level within 18 months",
            "Implemented CI/CD pipeline reducing deployment time from 2 hours to 8 minutes"
        ], "font_size": 9},

        {"type": "paragraph", "text": "<b>Software Engineer</b> — StartupXYZ, San Francisco, CA", "space_before": 8, "space_after": 2},
        {"type": "paragraph", "text": "<i>June 2018 - February 2022</i>", "font_size": 9, "color": "888888", "space_after": 4},
        {"type": "list", "style": "bullet", "items": [
            "Built real-time data pipeline processing 10M+ events/day using Kafka and Spark",
            "Designed REST API serving 200+ enterprise clients with 99.95% availability",
            "Reduced cloud infrastructure costs by $180K/year through optimization and autoscaling"
        ], "font_size": 9},

        {"type": "heading", "level": 2, "text": "SKILLS"},
        {"type": "key_value", "data": [
            ["Languages", "Go, Python, TypeScript, Rust, SQL"],
            ["Infrastructure", "Kubernetes, Docker, Terraform, AWS, GCP"],
            ["Databases", "PostgreSQL, Redis, DynamoDB, Elasticsearch"],
            ["Tools", "Kafka, gRPC, GraphQL, Prometheus, Grafana"]
        ], "key_width": 1.3, "value_width": 5.0},

        {"type": "heading", "level": 2, "text": "EDUCATION"},
        {"type": "paragraph", "text": "<b>B.S. Computer Science</b> — University of California, Berkeley", "space_after": 2},
        {"type": "paragraph", "text": "Graduated May 2018 | GPA: 3.8/4.0 | Dean's List", "font_size": 9, "color": "888888"}
    ]
}
```

---

## Method 2: Python Helper Functions — Full Reference

When you need programmatic logic (loops, conditionals, dynamic data), use the `PDFDocument` class from `pdf_helpers.py`.

### Setup

```python
import sys
sys.path.insert(0, '{{SKILL_DIR}}/scripts')
from pdf_helpers import PDFDocument
```

### Document Setup & Styling

```python
doc = PDFDocument(
    'output.pdf',
    page_size='letter',       # 'letter', 'a4', 'a3', 'a5', 'legal'
    orientation='portrait',   # 'portrait' or 'landscape'
    margins=0.75,             # inches (float or dict with top/bottom/left/right)
    title='Document Title',   # PDF metadata
    author='Author Name',
    subject='Description',
)

doc.set_style(
    font='Helvetica',         # Body font
    font_size=11,             # Body size in pt
    font_color='333333',      # Body color (hex)
    heading_font='Helvetica', # Heading font
    heading_color='1F3864',   # Heading color (hex)
    line_spacing=14,          # Leading in pt
)
```

### Headers, Footers, Watermarks

```python
doc.set_header('Company Name')

# Page numbers
doc.set_footer(footer_type='page_x_of_y')  # "Page 1"
doc.set_footer(footer_type='page_number')   # Just the number
doc.set_footer(footer_type='text', text='Confidential — Do Not Distribute')

# Watermark
doc.set_watermark('DRAFT', color='C0C0C0', font_size=72)
```

### Cover Page

```python
doc.add_cover_page(
    title='Annual Report 2025',
    subtitle='Growth & Innovation',
    author='Finance Department',
    date='February 2026',
    logo_path='logo.png',
    logo_width=2.0,
    title_color='1F3864',
)
```

### Table of Contents

```python
doc.add_table_of_contents(title='Contents', max_level=3)
```

Headings (level 1-3) are automatically collected and linked. The TOC updates via a multi-pass build.

### Headings

```python
doc.add_heading('Main Section', level=1)
doc.add_heading('Subsection', level=2)
doc.add_heading('Sub-subsection', level=3)
doc.add_heading('Centered Title', level=0, align='center')
doc.add_heading('Linked Section', level=1, bookmark='sec1')  # Adds anchor
```

### Paragraphs

```python
doc.add_paragraph('Plain text.')
doc.add_paragraph('Text with <b>bold</b>, <i>italic</i>, and <u>underline</u>.')
doc.add_paragraph('<a href="https://example.com">Click here</a> for more info.')
doc.add_paragraph('Indented paragraph.', indent=0.5)
doc.add_paragraph('Custom format.', font_size=14, bold=True, color='C00000')
doc.add_paragraph('Justified text goes here...', align='justify')
```

### Code Blocks

```python
doc.add_preformatted('def hello():\n    print("Hello, World!")')
doc.add_preformatted('SELECT * FROM users WHERE active = 1;', font_size=8, bg_color='F0F0F0')
```

### Lists

```python
# Bullet list
doc.add_list(['Item one', 'Item two', 'Item three'], style='bullet')

# Numbered list
doc.add_list(['First step', 'Second step', 'Third step'], style='number')

# Nested list
doc.add_list([
    {'text': 'Category A', 'children': ['Sub-item 1', 'Sub-item 2']},
    {'text': 'Category B', 'children': ['Sub-item 3']},
], style='bullet')
```

### Tables

```python
# Professional styled table
doc.add_table(
    headers=['Name', 'Department', 'Salary'],
    rows=[['Alice', 'Engineering', '$95,000'],
          ['Bob', 'Marketing', '$82,000'],
          ['Carol', 'Sales', '$78,000']],
    header_bg='2B579A',
    header_fg='FFFFFF',
    stripe_bg='F2F2F2',
    col_widths=[2, 2, 1.5],
    align='left',
)

# Key-value table (for metadata, forms)
doc.add_key_value_table(
    data=[('Invoice #', 'INV-001'), ('Date', 'Feb 24, 2026'), ('Total', '$5,000')],
    key_bold=True,
    border=False,
)

# From a dictionary
doc.add_key_value_table({'Name': 'John', 'Email': 'john@example.com', 'Role': 'Admin'})
```

### Charts

```python
# Bar chart
doc.add_bar_chart(
    categories=['Q1', 'Q2', 'Q3', 'Q4'],
    datasets=[[100, 150, 130, 200], [80, 120, 110, 170]],
    title='Revenue vs Expenses',
    chart_colors=['4472C4', 'ED7D31'],
    width=5, height=3,
)

# Line chart
doc.add_line_chart(
    x_data=[1, 2, 3, 4, 5],
    y_datasets=[[10, 25, 30, 45, 60], [5, 15, 25, 35, 50]],
    title='Growth Trend',
    line_colors=['4472C4', 'ED7D31'],
)

# Pie chart
doc.add_pie_chart(
    labels=['Engineering', 'Marketing', 'Sales'],
    data=[45, 30, 25],
    title='Budget Allocation',
)
```

### Images

```python
doc.add_image('photo.jpg', width=4, align='center', caption='Figure 1: Overview')
doc.add_image('diagram.png', width=6, height=3)
```

### Structure

```python
doc.add_page_break()
doc.add_spacer(height=0.5)               # 0.5 inches of vertical space
doc.add_horizontal_rule(color='999999')   # Gray line
```

### Callout / Alert Boxes

```python
doc.add_callout('Important information here.', style='info', title='Note')
doc.add_callout('Be careful!', style='warning')
doc.add_callout('All good!', style='success')
doc.add_callout('Something went wrong.', style='error')
```

### Custom Shapes / Drawings

```python
doc.add_drawing(
    shapes=[
        {'type': 'rect', 'x': 10, 'y': 10, 'width': 100, 'height': 60, 'fill': '4472C4'},
        {'type': 'circle', 'cx': 200, 'cy': 40, 'r': 30, 'fill': 'ED7D31'},
        {'type': 'text', 'x': 50, 'y': 40, 'text': 'Hello', 'font_size': 14, 'color': 'FFFFFF'},
    ],
    width=5, height=2,
)
```

### Custom Styles

```python
doc.add_custom_style('Highlight', font='Helvetica', font_size=12,
                     bold=True, color='C00000', bg_color='FFF3CD',
                     border_padding=8, alignment='center')
doc.add_paragraph('Highlighted text', style='Highlight')
```

### Bookmarks

```python
doc.add_bookmark('appendix', 'Appendix A: Detailed Data')
# Link to it from text:
doc.add_paragraph('<a href="#appendix">See Appendix A</a>')
```

### Build (REQUIRED — must be called last)

```python
doc.build()
```

---

## Professional Standards

### Page Setup
- **Page size:** US Letter (8.5 x 11 in) for US, A4 for international
- **Margins:** 0.75 inch all sides (standard), 0.5 inch for data-heavy layouts, 1.0 inch for formal documents

### Typography
- **Body font:** Helvetica at 10-11pt for clean look, Times-Roman for formal/academic
- **Heading sizes:** Title 24pt, H1 18pt, H2 15pt, H3 13pt
- **Line spacing:** 1.2-1.5x font size for readability

### Structure
- Use heading levels for hierarchy — enables automatic TOC and PDF bookmarks
- Don't skip heading levels (H1 -> H3 without H2)
- Use callout boxes for important notes, warnings, disclaimers

### Colors
- Use a consistent color palette (2-3 colors max)
- Default blue (#1F3864) works well for professional documents
- Avoid pure black (#000000) for body text — use dark gray (#333333) for softer reading

---

## Common Pitfalls

| Mistake | Solution |
|---------|----------|
| Using raw canvas for body text | Use `PDFDocument.add_paragraph()` for automatic pagination |
| Hard-coding page coordinates | Use the flowable API (paragraph, table, image, etc.) |
| Forgetting `doc.build()` | Always call `.build()` as the final step |
| Using unsupported font names | Stick to Helvetica, Times-Roman, Courier (built-in) |
| Missing chart import errors | `reportlab` is pre-installed, no pip install needed |
| Overlapping content | Use spacers and proper margins, never manual y-positions |
| Text too small in tables | Default table font_size is 9pt, increase if needed |
| Charts too large | Keep width under 6 inches for letter, 5.5 for A4 |
| Image overflows / won't embed | Images auto-fit the page (aspect preserved) — never retry or describe instead. Optionally set `width` in inches for explicit sizing |

---

## Verification

After building a PDF, you can validate its structure and visually verify that pages have content.

### Built-in verification via pdf_builder.py

```bash
# Structural validation (checks file integrity, page count, metadata)
python3 {{SKILL_DIR}}/scripts/pdf_builder.py spec.json output.pdf --verify

# Structural + visual verification (renders pages, checks for blank/empty content)
python3 {{SKILL_DIR}}/scripts/pdf_builder.py spec.json output.pdf --verify --visual

# Save page screenshots for manual inspection
python3 {{SKILL_DIR}}/scripts/pdf_builder.py spec.json output.pdf --verify --visual --output-dir ./screenshots
```

### Standalone verify.py

You can also verify an existing PDF directly:

```bash
# Structural only
python3 {{SKILL_DIR}}/scripts/verify.py output.pdf

# With visual checks
python3 {{SKILL_DIR}}/scripts/verify.py output.pdf --visual

# Save page PNGs
python3 {{SKILL_DIR}}/scripts/verify.py output.pdf --visual --output-dir ./screenshots
```

**What it checks:**
- **Structural:** File exists, non-empty, valid PDF magic bytes, page count, metadata, file size
- **Visual (requires `pdf2image` + Poppler):** Renders each page at 150 DPI, detects blank pages (low pixel std deviation), checks body area has content (excludes header/footer margins)

**Exit codes:** 0 = pass, 1 = fail

**Visual verification dependencies:** `brew install poppler && pip install pdf2image`

**Example output:**
```
==================================================
PDF Verification: PASS
==================================================
  File size:    42.3KB
  Version:      %PDF-1.4
  Pages:        5
  Metadata:
    title: Q4 Annual Review
    author: Operations Team

  Visual check: 5/5 pages have content, 5/5 have body content
    Page 1: stddev=45.2, body_stddev=38.1
    Page 2: stddev=52.8, body_stddev=48.3
    ...
==================================================

OK: Valid | 5 pages | 42.3KB | Visual: 5/5 pages have content
```

---

## Quality Checklist

Before delivering the document:

- [ ] Used `set_style()` or JSON `style` block for consistent formatting
- [ ] Consistent fonts and sizes throughout
- [ ] Proper heading hierarchy (don't skip levels)
- [ ] Tables have appropriate column widths (don't overflow page)
- [ ] Charts have clear titles and reasonable dimensions
- [ ] Page numbers present for multi-page documents
- [ ] Headers/footers present if required
- [ ] Watermark applied if confidential/draft
- [ ] PDF metadata (title, author) set for professional documents
- [ ] Called `doc.build()` (Python) or ran `pdf_builder.py` (JSON)
