---
name: docx
description: "Create, edit, and format Word documents (.docx). Use when user asks for reports, memos, letters, resumes, proposals, contracts, templates, or any professional document as a Word file. Also use for reading, extracting, or modifying existing .docx files."
tags:
  - word
  - document
  - docx
  - report
  - office
---

# Word Document Creation

Create professional Word documents (.docx) using python-docx.

**Pre-installed packages** (do NOT install these):
- `python-docx` — for creating and editing Word documents

**Note:** Only `.docx` format is supported. Old `.doc` files are not supported.

---

## Document Structure

A Word document has this hierarchy:

```
Document
├── Sections (page layout, headers/footers)
│   ├── Header
│   ├── Footer
│   └── Body content
├── Paragraphs (block-level content)
│   └── Runs (text with consistent formatting)
└── Tables
    └── Rows → Cells → Paragraphs
```

**Key concept:** A "run" is a contiguous sequence of text with the same formatting. To have different formatting within one paragraph, you need multiple runs.

---

## Quick Start

```python
from docx import Document
from docx.shared import Pt, Inches, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.style import WD_STYLE_TYPE

# Create new document
doc = Document()

# Add content
doc.add_heading('Document Title', level=0)  # level 0 = Title style
doc.add_paragraph('This is body text.')
doc.add_heading('Section Heading', level=1)
doc.add_paragraph('More content here.')

# Save
doc.save('output.docx')
```

---

## Adding Content

### Headings

```python
doc.add_heading('Title', level=0)      # Title style
doc.add_heading('Heading 1', level=1)  # Main section
doc.add_heading('Heading 2', level=2)  # Subsection
doc.add_heading('Heading 3', level=3)  # Sub-subsection
```

### Paragraphs

```python
# Simple paragraph
doc.add_paragraph('Plain text paragraph.')

# Paragraph with style
doc.add_paragraph('Bullet item', style='List Bullet')
doc.add_paragraph('Numbered item', style='List Number')
doc.add_paragraph('Quote text', style='Quote')
```

### Lists

```python
# Bullet list
doc.add_paragraph('First item', style='List Bullet')
doc.add_paragraph('Second item', style='List Bullet')
doc.add_paragraph('Third item', style='List Bullet')

# Numbered list
doc.add_paragraph('Step one', style='List Number')
doc.add_paragraph('Step two', style='List Number')
doc.add_paragraph('Step three', style='List Number')

# Nested list (use List Bullet 2, List Bullet 3, etc.)
doc.add_paragraph('Main item', style='List Bullet')
doc.add_paragraph('Sub-item', style='List Bullet 2')
doc.add_paragraph('Sub-sub-item', style='List Bullet 3')
```

### Page Breaks

```python
doc.add_page_break()
```

---

## Text Formatting

Formatting is applied at the **run** level, not paragraph level.

### Basic Formatting

```python
paragraph = doc.add_paragraph()

# Add formatted runs
run1 = paragraph.add_run('Bold text ')
run1.bold = True

run2 = paragraph.add_run('Italic text ')
run2.italic = True

run3 = paragraph.add_run('Underlined ')
run3.underline = True

run4 = paragraph.add_run('Bold and italic')
run4.bold = True
run4.italic = True
```

### Font Properties

```python
from docx.shared import Pt, RGBColor

paragraph = doc.add_paragraph()
run = paragraph.add_run('Styled text')

run.font.name = 'Arial'
run.font.size = Pt(14)
run.font.color.rgb = RGBColor(0, 0, 255)  # Blue
run.font.bold = True
run.font.italic = True
run.font.underline = True
run.font.all_caps = True
```

### Common Font Colors

```python
RGBColor(0, 0, 0)        # Black
RGBColor(255, 0, 0)      # Red
RGBColor(0, 128, 0)      # Green
RGBColor(0, 0, 255)      # Blue
RGBColor(128, 128, 128)  # Gray
RGBColor(0, 51, 102)     # Dark blue (professional)
```

---

## Paragraph Formatting

```python
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.shared import Pt, Inches

paragraph = doc.add_paragraph('Formatted paragraph')
fmt = paragraph.paragraph_format

# Alignment
fmt.alignment = WD_ALIGN_PARAGRAPH.LEFT      # Left (default)
fmt.alignment = WD_ALIGN_PARAGRAPH.CENTER    # Center
fmt.alignment = WD_ALIGN_PARAGRAPH.RIGHT     # Right
fmt.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY   # Justify

# Indentation
fmt.left_indent = Inches(0.5)
fmt.right_indent = Inches(0.5)
fmt.first_line_indent = Inches(0.5)   # Positive = indent
fmt.first_line_indent = Inches(-0.5)  # Negative = hanging indent

# Spacing
fmt.space_before = Pt(12)  # Space before paragraph
fmt.space_after = Pt(12)   # Space after paragraph
fmt.line_spacing = 1.5     # Line spacing multiplier
```

---

## Tables

### Create Table

```python
# Create table with 3 rows, 4 columns
table = doc.add_table(rows=3, cols=4)
table.style = 'Table Grid'  # Adds borders

# Access cells by row/column index
cell = table.cell(0, 0)  # First row, first column
cell.text = 'Header 1'

# Or access via rows
row = table.rows[0]
row.cells[0].text = 'Header 1'
row.cells[1].text = 'Header 2'
row.cells[2].text = 'Header 3'
row.cells[3].text = 'Header 4'
```

### Populate Table from Data

```python
# Data as list of lists
data = [
    ['Name', 'Department', 'Salary'],
    ['Alice', 'Engineering', '$85,000'],
    ['Bob', 'Marketing', '$72,000'],
    ['Carol', 'Finance', '$78,000'],
]

table = doc.add_table(rows=len(data), cols=len(data[0]))
table.style = 'Table Grid'

for i, row_data in enumerate(data):
    row = table.rows[i]
    for j, cell_text in enumerate(row_data):
        row.cells[j].text = str(cell_text)
```

### Table Styles

```python
# Common built-in styles
table.style = 'Table Grid'        # Simple borders
table.style = 'Light Shading'     # Alternating rows
table.style = 'Light Grid'        # Light grid lines
table.style = 'Medium Shading 1'  # Header emphasis
```

### Set Column Widths

```python
from docx.shared import Inches

table = doc.add_table(rows=2, cols=3)
table.style = 'Table Grid'

# Set column widths
table.columns[0].width = Inches(1.5)
table.columns[1].width = Inches(3.0)
table.columns[2].width = Inches(1.5)
```

### Format Table Cells

```python
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH

cell = table.cell(0, 0)

# Add formatted text to cell
cell.text = ''  # Clear default paragraph
paragraph = cell.paragraphs[0]
run = paragraph.add_run('Bold Header')
run.bold = True
paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
```

---

## Images

```python
from docx.shared import Inches

# Add image with specific width (height scales proportionally)
doc.add_picture('image.png', width=Inches(4))

# Add image with specific height
doc.add_picture('image.png', height=Inches(3))

# Add image with both dimensions
doc.add_picture('image.png', width=Inches(4), height=Inches(3))
```

**Note:** Images are inline only. Python-docx does not support floating/wrapped images.

---

## Headers and Footers

```python
from docx.enum.text import WD_ALIGN_PARAGRAPH

section = doc.sections[0]

# Header
header = section.header
header_para = header.paragraphs[0]
header_para.text = 'Company Name'
header_para.alignment = WD_ALIGN_PARAGRAPH.CENTER

# Footer
footer = section.footer
footer_para = footer.paragraphs[0]
footer_para.text = 'Page '
# Note: Dynamic page numbers require more complex XML manipulation
```

### Different First Page Header

```python
section = doc.sections[0]
section.different_first_page_header_footer = True

# First page header
first_header = section.first_page_header
first_header.paragraphs[0].text = 'First Page Only'

# Subsequent pages header
header = section.header
header.paragraphs[0].text = 'All Other Pages'
```

---

## Page Setup

```python
from docx.shared import Inches
from docx.enum.section import WD_ORIENT

section = doc.sections[0]

# Page size - US Letter (default)
section.page_width = Inches(8.5)
section.page_height = Inches(11)

# Page size - A4
section.page_width = Inches(8.27)
section.page_height = Inches(11.69)

# Margins
section.top_margin = Inches(1)
section.bottom_margin = Inches(1)
section.left_margin = Inches(1)
section.right_margin = Inches(1)

# Orientation
section.orientation = WD_ORIENT.PORTRAIT   # Default
section.orientation = WD_ORIENT.LANDSCAPE  # Swap width/height too!

# For landscape, also swap dimensions:
section.page_width = Inches(11)
section.page_height = Inches(8.5)
section.orientation = WD_ORIENT.LANDSCAPE
```

---

## Reading Existing Documents

```python
# Open existing document
doc = Document('existing.docx')

# Read all paragraphs
for para in doc.paragraphs:
    print(para.text)
    print(f'  Style: {para.style.name}')

# Read all tables
for table in doc.tables:
    for row in table.rows:
        for cell in row.cells:
            print(cell.text)

# Modify and save
doc.paragraphs[0].text = 'New first paragraph text'
doc.save('modified.docx')
```

---

## Professional Document Standards

### Page Setup
- **Page size:** US Letter (8.5 × 11 inches) for US documents, A4 for international
- **Margins:** 1 inch all sides (standard), or 0.75 inch for more content

### Typography
- **Body font:** Arial, Calibri, or Times New Roman
- **Body size:** 11-12pt
- **Heading sizes:** Title 24-28pt, H1 16-18pt, H2 14pt, H3 12pt bold
- **Line spacing:** 1.15 or 1.5 for readability

### Structure
- Use heading styles (Heading 1, 2, 3) for hierarchy
- Consistent spacing: 12pt before headings, 6pt after
- Don't skip heading levels (H1 → H3 without H2)

---

## Common Document Patterns

### Professional Report

```python
from docx import Document
from docx.shared import Pt, Inches
from docx.enum.text import WD_ALIGN_PARAGRAPH

doc = Document()

# Page setup
section = doc.sections[0]
section.page_width = Inches(8.5)
section.page_height = Inches(11)
section.top_margin = Inches(1)
section.bottom_margin = Inches(1)
section.left_margin = Inches(1)
section.right_margin = Inches(1)

# Title
title = doc.add_heading('Quarterly Report', level=0)
title.alignment = WD_ALIGN_PARAGRAPH.CENTER

# Subtitle/date
subtitle = doc.add_paragraph('Q4 2025')
subtitle.alignment = WD_ALIGN_PARAGRAPH.CENTER

doc.add_paragraph()  # Spacer

# Executive Summary
doc.add_heading('Executive Summary', level=1)
doc.add_paragraph('Brief overview of the report findings...')

# Sections
doc.add_heading('Key Findings', level=1)
doc.add_paragraph('Finding 1: Description here.', style='List Bullet')
doc.add_paragraph('Finding 2: Description here.', style='List Bullet')

doc.add_heading('Detailed Analysis', level=1)
doc.add_paragraph('In-depth analysis content...')

doc.add_heading('Recommendations', level=1)
doc.add_paragraph('Recommendation 1', style='List Number')
doc.add_paragraph('Recommendation 2', style='List Number')

doc.save('quarterly_report.docx')
```

### Business Memo

```python
from docx import Document
from docx.shared import Pt

doc = Document()

# Memo header block
doc.add_paragraph().add_run('MEMORANDUM').bold = True

table = doc.add_table(rows=4, cols=2)
table.cell(0, 0).text = 'TO:'
table.cell(0, 1).text = 'All Staff'
table.cell(1, 0).text = 'FROM:'
table.cell(1, 1).text = 'Management'
table.cell(2, 0).text = 'DATE:'
table.cell(2, 1).text = 'February 7, 2026'
table.cell(3, 0).text = 'RE:'
table.cell(3, 1).text = 'Policy Update'

doc.add_paragraph()  # Spacer
doc.add_paragraph('_' * 50)  # Horizontal line
doc.add_paragraph()

# Body
doc.add_paragraph('This memo is to inform all staff of the following updates...')

doc.save('memo.docx')
```

### Business Letter

```python
from docx import Document
from docx.shared import Inches
from docx.enum.text import WD_ALIGN_PARAGRAPH

doc = Document()

# Sender info (right-aligned)
sender = doc.add_paragraph('Your Company Name\n123 Business St\nCity, State 12345')
sender.alignment = WD_ALIGN_PARAGRAPH.RIGHT

doc.add_paragraph()  # Spacer

# Date
doc.add_paragraph('February 7, 2026')

doc.add_paragraph()  # Spacer

# Recipient
doc.add_paragraph('Recipient Name\nCompany Name\n456 Other St\nCity, State 67890')

doc.add_paragraph()  # Spacer

# Salutation
doc.add_paragraph('Dear Mr./Ms. Last Name,')

# Body paragraphs
doc.add_paragraph('Opening paragraph stating the purpose of the letter...')
doc.add_paragraph('Body paragraph with main content and details...')
doc.add_paragraph('Closing paragraph with call to action or next steps...')

doc.add_paragraph()  # Spacer

# Closing
doc.add_paragraph('Sincerely,')
doc.add_paragraph()
doc.add_paragraph()
doc.add_paragraph('Your Name\nYour Title')

doc.save('business_letter.docx')
```

---

## Common Pitfalls

| Mistake | Solution |
|---------|----------|
| Forgetting units | Always use `Pt()`, `Inches()`, or `Cm()` for measurements |
| Formatting paragraph instead of run | Apply bold, italic, font to runs, not paragraphs |
| Using `.doc` format | Only `.docx` is supported |
| Expecting `paragraph.text` to include table content | Tables are separate; iterate `doc.tables` |
| Setting landscape without swapping dimensions | Must swap `page_width` and `page_height` too |
| Modifying built-in styles globally | Create custom styles or format individual elements |

---

## Quality Checklist

Before delivering the document:

- [ ] Consistent fonts and sizes throughout
- [ ] Proper heading hierarchy (don't skip levels)
- [ ] Adequate margins (at least 0.75 inch)
- [ ] Tables have appropriate styles and readable widths
- [ ] No orphaned headings at page bottoms
- [ ] Spell check content (agent responsibility)
- [ ] Appropriate spacing between sections
- [ ] Headers/footers present if required