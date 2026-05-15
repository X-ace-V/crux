---
name: xlsx
description: "Use this skill any time a spreadsheet file is the primary input or output. This means any task where the user wants to: open, read, edit, or fix an existing .xlsx, .xlsm, .csv, or .tsv file (e.g., adding columns, computing formulas, formatting, charting, cleaning messy data); create a new spreadsheet from scratch or from other data sources; or convert between tabular file formats. Trigger especially when the user references a spreadsheet file by name or path — even casually (like \"the xlsx in my downloads\") — and wants something done to it or produced from it. Also trigger for cleaning or restructuring messy tabular data files (malformed rows, misplaced headers, junk data) into proper spreadsheets. The deliverable must be a spreadsheet file. Do NOT trigger when the primary deliverable is a Word document, HTML report, standalone Python script, database pipeline, or Google Sheets API integration, even if tabular data is involved."
---

# Excel Spreadsheet Creation

Create professional Excel spreadsheets (.xlsx) using the helper libraries in this skill.

**Pre-installed packages** (do NOT install these):
- `openpyxl` — for creating and editing Excel files with formatting, formulas, and charts
- `pandas` — for data analysis and bulk operations

---

## CRITICAL: How to Build Spreadsheets

**You MUST use the helper libraries provided in this skill.** There are two approaches, in order of preference:

### Approach 1: JSON Spec Builder (RECOMMENDED)

Write a JSON spec file and run `xlsx_builder.py`. This is the safest and most reliable method — it handles styling, formatting, charts, conditional formatting, and validation automatically.

```bash
python3 {{SKILL_DIR}}/scripts/xlsx_builder.py spec.json output.xlsx
```

### Approach 2: Python with xlsx_helpers

Import and use the helper functions from `xlsx_helpers.py`. This gives you programmatic control while avoiding repetitive openpyxl boilerplate.

```python
import sys
sys.path.insert(0, '{{SKILL_DIR}}/scripts')
from xlsx_helpers import (
    set_workbook_style, setup_print, freeze_panes, auto_fit_columns,
    add_styled_table, add_summary_row, add_financial_table,
    format_currency, format_percentage, format_number, format_accounting,
    add_chart, add_data_bars, add_color_scale, add_icon_set, add_highlight_rule,
    add_dropdown, add_number_validation,
    merge_and_center, apply_border, set_cell_style,
    edit_workbook,
)
from openpyxl import Workbook

wb = Workbook()
ws = wb.active
# ... use helper functions ...
wb.save('output.xlsx')
```

### NEVER Do This

Do NOT write standalone Python scripts using raw openpyxl without importing `xlsx_helpers`. The following patterns are error-prone and produce inferior spreadsheets:

| Forbidden Pattern | What Happens | Use Instead |
|---|---|---|
| Manual cell-by-cell styling loops | Tedious, inconsistent formatting | `add_styled_table()` or `set_cell_style()` |
| Hardcoding `$#,##0` on each cell | Inconsistent number formats | `format_currency()`, `format_percentage()` |
| Building charts from scratch | Missing titles, legends, sizing | `add_chart()` with type/data/title |
| Manual conditional formatting XML | Namespace errors, broken rules | `add_data_bars()`, `add_color_scale()` |
| Manual data validation setup | Missing error messages, incomplete | `add_dropdown()`, `add_number_validation()` |
| Computing values in Python and hardcoding | Spreadsheet not dynamic | Use Excel formulas (see below) |

---

## Method 1: JSON Spec Builder — Full Reference

The JSON spec builder (`xlsx_builder.py`) converts a JSON specification into a complete Excel workbook. This is the recommended approach for all spreadsheet types.

### Usage

```bash
# Create new workbook
python3 {{SKILL_DIR}}/scripts/xlsx_builder.py spec.json output.xlsx

# Edit existing workbook
python3 {{SKILL_DIR}}/scripts/xlsx_builder.py edits.json modified.xlsx --edit original.xlsx
```

### JSON Spec Structure

```json
{
    "style": {
        "font": "Calibri",
        "font_size": 11
    },
    "sheets": [
        { "name": "Sheet1", ... },
        { "name": "Sheet2", ... }
    ]
}
```

**Top-level keys:**

| Key | Type | Description |
|-----|------|-------------|
| `style` | object | Workbook-wide font settings (`font`, `font_size`) |
| `sheets` | array | List of sheet definitions (see below) |

### Sheet Definition

Each item in the `sheets` array supports these keys:

| Key | Type | Description |
|-----|------|-------------|
| `name` | string | Sheet tab name |
| `tab_color` | string | Tab color hex (e.g., `"4472C4"`) |
| `freeze` | string | Freeze panes cell (e.g., `"A2"` freezes row 1) |
| `columns` | array | Column definitions with header, width, format |
| `data` | array | 2D array of row data |
| `formulas` | array | Formula cell definitions |
| `merge` | array | Cell merge definitions |
| `charts` | array | Chart definitions |
| `conditional_formatting` | array | CF rule definitions |
| `validation` | array | Data validation definitions |
| `style_ranges` | array | Style overrides for ranges |
| `print` | object | Print setup (orientation, margins, fit_to_page) |

### Column Definitions

```json
"columns": [
    {"header": "Name", "width": 20},
    {"header": "Revenue ($)", "width": 15, "format": "currency"},
    {"header": "Growth", "width": 12, "format": "percentage"},
    {"header": "Date", "width": 14, "format": "date"}
]
```

**Available format presets:**

| Preset | Format | Example |
|--------|--------|---------|
| `currency` | `$#,##0;($#,##0);"-"` | $50,000 |
| `currency_2` | `$#,##0.00;($#,##0.00);"-"` | $50,000.00 |
| `percentage` | `0.0%` | 12.5% |
| `percentage_0` | `0%` | 13% |
| `percentage_2` | `0.00%` | 12.50% |
| `number` | `#,##0` | 1,234 |
| `number_2` | `#,##0.00` | 1,234.56 |
| `accounting` | `$#,##0;($#,##0);"-"` | $50,000 |
| `date` | `YYYY-MM-DD` | 2026-01-15 |
| `date_us` | `MM/DD/YYYY` | 01/15/2026 |
| `date_eu` | `DD/MM/YYYY` | 15/01/2026 |
| `text` | `@` | (as-is) |
| `multiples` | `0.0x` | 8.5x |

Or pass any custom format string directly (e.g., `"#,##0.0"`).

### Formula Definitions

Two ways to define formulas: raw formula strings, or **preset types** (recommended for IFERROR/growth/margin formulas to avoid JSON escaping issues).

#### Raw Formulas

```json
"formulas": [
    {"cell": "B4", "formula": "=SUM(B2:B3)", "label": "Total"},
    {"cell": "C4", "formula": "=AVERAGE(C2:C3)"}
]
```

The optional `label` is placed in the cell to the left of the formula cell.

#### Formula Presets (RECOMMENDED for IFERROR formulas)

Use `"type"` instead of `"formula"` to auto-generate formulas with proper IFERROR wrapping — no quote escaping needed:

```json
"formulas": [
    {"cell": "G2", "type": "growth", "current": "F2", "previous": "H2"},
    {"cell": "E2", "type": "margin", "numerator": "D2", "denominator": "B2"},
    {"cell": "F2", "type": "sum_row", "from": "B2", "to": "E2"},
    {"cell": "D2", "type": "pct_of_total", "value": "C2", "total": "C$10"},
    {"cell": "H2", "type": "delta", "current": "F2", "previous": "E2"},
    {"cell": "I2", "type": "ratio", "numerator": "G2", "denominator": "F2"}
]
```

**Available presets:**

| Preset | Generated Formula | Required Keys |
|--------|-------------------|---------------|
| `growth` | `=IFERROR((current-previous)/previous,"-")` | `current`, `previous` |
| `margin` | `=IFERROR(numerator/denominator,"-")` | `numerator`, `denominator` |
| `pct_of_total` | `=IFERROR(value/total,"-")` | `value`, `total` |
| `sum_row` | `=SUM(from:to)` | `from`, `to` |
| `sum_col` | `=SUM(from:to)` | `from`, `to` |
| `delta` | `=current-previous` | `current`, `previous` |
| `ratio` | `=IFERROR(numerator/denominator,"-")` | `numerator`, `denominator` |

**NOTE:** The builder also auto-fixes common JSON escaping mistakes (like `""-""` or trailing commas), but using presets avoids these issues entirely.

### Merge Definitions

```json
"merge": [
    {"range": "A1:D1", "value": "Report Title", "font": {"bold": true, "size": 16}, "fill": "4472C4"}
]
```

### Chart Types

```json
"charts": [
    {"type": "column", "data": "B1:B5", "categories": "A2:A5", "title": "Sales"},
    {"type": "line", "data": "C1:C5", "categories": "A2:A5", "title": "Trend"}
]
```

**Supported chart types:** `bar`, `column`, `line`, `pie`, `doughnut`, `area`, `scatter`

**Chart placement: prefer auto.** Omit `"position"` and let the builder anchor charts to the right of the data and stack subsequent ones vertically with a gap. Hardcoded positions in multi-chart specs are the #1 source of overlapping renders. Set `"position"` only when you need a chart in a specific cell (e.g. embedded inside a layout); the builder will still slide it down if it collides with a prior chart.

Chart keys:

| Key | Type | Description |
|-----|------|-------------|
| `type` | string | Chart type (see above) |
| `data` | string | Data range (e.g., `"B1:B10"`) — include header row |
| `categories` | string | Category labels range (e.g., `"A2:A10"`) |
| `title` | string | Chart title |
| `position` | string | Cell anchor (e.g., `"F2"`). **Omit to auto-position** — charts are placed to the right of the data and stacked vertically with spacing so they never overlap. |
| `width` | number | Width in cm (default 15) |
| `height` | number | Height in cm (default 10) |
| `style` | number | Chart style 1-48 |

**Auto-layout (recommended):** if you don't set `position`, the builder places each chart to the right of the existing data, then stacks additional charts that share a column range vertically with a 2-cell gap. Manual positions are honored and also tracked, so subsequent auto-placed charts won't collide with them.

### Conditional Formatting Types

```json
"conditional_formatting": [
    {"range": "B2:B10", "type": "data_bars", "color": "4472C4"},
    {"range": "C2:C10", "type": "color_scale", "min_color": "F8696B", "max_color": "63BE7B"},
    {"range": "D2:D10", "type": "color_scale", "min_color": "F8696B", "mid_color": "FFEB84", "max_color": "63BE7B"},
    {"range": "E2:E10", "type": "icon_set", "icon_style": "3TrafficLights1"},
    {"range": "F2:F10", "type": "highlight", "operator": "greaterThan", "threshold": 100, "fill_color": "C6EFCE", "font_color": "006100"}
]
```

**Highlight operators:** `greaterThan`, `lessThan`, `equal`, `greaterThanOrEqual`, `lessThanOrEqual`, `notEqual`, `between`, `notBetween`

**Icon set styles:** `3Arrows`, `3ArrowsGray`, `3Flags`, `3TrafficLights1`, `3TrafficLights2`, `3Signs`, `3Symbols`, `4Arrows`, `4ArrowsGray`, `4RedToBlack`, `4Rating`, `4TrafficLights`, `5Arrows`, `5ArrowsGray`, `5Rating`, `5Quarters`

### Data Validation Types

```json
"validation": [
    {"range": "C2:C100", "type": "dropdown", "options": ["Yes", "No", "N/A"]},
    {"range": "D2:D100", "type": "number", "min": 0, "max": 100}
]
```

### Style Ranges

```json
"style_ranges": [
    {"range": "A1:D1", "bold": true, "fill": "4472C4", "font_color": "FFFFFF"},
    {"range": "B2:B10", "number_format": "$#,##0", "horizontal": "right"},
    {"range": "A1:D10", "border": "thin"}
]
```

### Print Setup

```json
"print": {
    "orientation": "landscape",
    "margins": 0.75,
    "fit_to_page": true,
    "print_area": "A1:G50",
    "repeat_rows": "1:1"
}
```

### Edit Mode

Edit existing .xlsx files:

```bash
python3 {{SKILL_DIR}}/scripts/xlsx_builder.py edits.json modified.xlsx --edit original.xlsx
```

**Edit spec format:**
```json
{
    "edits": [
        {"type": "replace_value", "sheet": "Sheet1", "cell": "A1", "value": "Updated"},
        {"type": "add_row", "sheet": "Sheet1", "after": 5, "data": ["X", 100, 200]},
        {"type": "delete_row", "sheet": "Sheet1", "row": 3},
        {"type": "add_sheet", "name": "NewSheet"},
        {"type": "update_style", "sheet": "Sheet1", "range": "A1:D1", "bold": true, "fill": "4472C4"}
    ]
}
```

| Operation | Description | Keys |
|-----------|-------------|------|
| `replace_value` | Set a cell value | `sheet`, `cell`, `value` |
| `add_row` | Insert a row after position | `sheet`, `after`, `data` |
| `delete_row` | Delete a row | `sheet`, `row` |
| `add_sheet` | Add a new worksheet | `name` |
| `update_style` | Apply styles to a range | `sheet`, `range`, `bold`, `italic`, `fill`, `font_color`, `number_format`, `border`, `font_size` |

### Complete Example: Financial Report

```json
{
    "style": {"font": "Calibri", "font_size": 11},
    "sheets": [
        {
            "name": "Income Statement",
            "tab_color": "4472C4",
            "freeze": "B2",
            "columns": [
                {"header": "Line Item", "width": 30},
                {"header": "FY2024", "width": 15, "format": "currency"},
                {"header": "FY2025", "width": 15, "format": "currency"},
                {"header": "FY2026E", "width": 15, "format": "currency"},
                {"header": "YoY Growth", "width": 14, "format": "percentage"}
            ],
            "data": [
                ["Revenue", 10000000, 12500000, 15000000],
                ["COGS", -6000000, -7200000, -8400000],
                ["Gross Profit"],
                ["Operating Expenses", -2000000, -2400000, -2800000],
                ["EBITDA"]
            ],
            "formulas": [
                {"cell": "B4", "formula": "=B2+B3"},
                {"cell": "C4", "formula": "=C2+C3"},
                {"cell": "D4", "formula": "=D2+D3"},
                {"cell": "B6", "formula": "=B4+B5"},
                {"cell": "C6", "formula": "=C4+C5"},
                {"cell": "D6", "formula": "=D4+D5"},
                {"cell": "E2", "formula": "=(D2-C2)/C2"},
                {"cell": "E3", "formula": "=(D3-C3)/C3"},
                {"cell": "E4", "formula": "=(D4-C4)/C4"},
                {"cell": "E5", "formula": "=(D5-C5)/C5"},
                {"cell": "E6", "formula": "=(D6-C6)/C6"}
            ],
            "style_ranges": [
                {"range": "A4:E4", "bold": true, "border": "medium"},
                {"range": "A6:E6", "bold": true, "border": "medium"}
            ],
            "print": {"orientation": "landscape", "fit_to_page": true, "repeat_rows": "1:1"}
        },
        {
            "name": "Charts",
            "tab_color": "70AD47",
            "data": [
                ["Year", "Revenue", "EBITDA"],
                ["FY2024", 10000000, 2000000],
                ["FY2025", 12500000, 2900000],
                ["FY2026E", 15000000, 3800000]
            ],
            "charts": [
                {"type": "column", "data": "B1:C4", "categories": "A2:A4", "title": "Revenue vs EBITDA", "width": 18, "height": 12}
            ]
        }
    ]
}
```

### Complete Example: Sales Dashboard

```json
{
    "style": {"font": "Calibri", "font_size": 11},
    "sheets": [
        {
            "name": "Dashboard",
            "tab_color": "FFC000",
            "freeze": "A2",
            "columns": [
                {"header": "Sales Rep", "width": 20},
                {"header": "Region", "width": 15},
                {"header": "Q1 Sales", "width": 14, "format": "currency"},
                {"header": "Q2 Sales", "width": 14, "format": "currency"},
                {"header": "Q3 Sales", "width": 14, "format": "currency"},
                {"header": "Q4 Sales", "width": 14, "format": "currency"},
                {"header": "Total", "width": 14, "format": "currency"},
                {"header": "vs Target", "width": 12, "format": "percentage"}
            ],
            "data": [
                ["Alice Smith", "North", 125000, 140000, 155000, 180000],
                ["Bob Jones", "South", 95000, 88000, 110000, 125000],
                ["Carol Wu", "East", 150000, 165000, 145000, 190000],
                ["David Lee", "West", 80000, 92000, 105000, 115000]
            ],
            "formulas": [
                {"cell": "G2", "formula": "=SUM(C2:F2)"},
                {"cell": "G3", "formula": "=SUM(C3:F3)"},
                {"cell": "G4", "formula": "=SUM(C4:F4)"},
                {"cell": "G5", "formula": "=SUM(C5:F5)"},
                {"cell": "H2", "formula": "=G2/500000-1"},
                {"cell": "H3", "formula": "=G3/500000-1"},
                {"cell": "H4", "formula": "=G4/500000-1"},
                {"cell": "H5", "formula": "=G5/500000-1"}
            ],
            "conditional_formatting": [
                {"range": "G2:G5", "type": "data_bars", "color": "4472C4"},
                {"range": "H2:H5", "type": "highlight", "operator": "greaterThanOrEqual", "threshold": 0, "fill_color": "C6EFCE", "font_color": "006100"},
                {"range": "H2:H5", "type": "highlight", "operator": "lessThan", "threshold": 0, "fill_color": "FFC7CE", "font_color": "9C0006"}
            ],
            "validation": [
                {"range": "B2:B100", "type": "dropdown", "options": ["North", "South", "East", "West"]}
            ],
            "charts": [
                {"type": "column", "data": "C1:F5", "categories": "A2:A5", "title": "Quarterly Sales by Rep", "width": 20, "height": 12}
            ],
            "print": {"orientation": "landscape", "fit_to_page": true}
        }
    ]
}
```

### Complete Example: Budget Template

```json
{
    "style": {"font": "Calibri", "font_size": 11},
    "sheets": [
        {
            "name": "Monthly Budget",
            "tab_color": "70AD47",
            "freeze": "B2",
            "columns": [
                {"header": "Category", "width": 25},
                {"header": "Jan", "width": 12, "format": "currency"},
                {"header": "Feb", "width": 12, "format": "currency"},
                {"header": "Mar", "width": 12, "format": "currency"},
                {"header": "Q1 Total", "width": 14, "format": "currency"}
            ],
            "data": [
                ["Rent", 2000, 2000, 2000],
                ["Utilities", 150, 180, 140],
                ["Groceries", 500, 450, 520],
                ["Transportation", 200, 180, 220],
                ["Entertainment", 100, 150, 80]
            ],
            "formulas": [
                {"cell": "E2", "formula": "=SUM(B2:D2)"},
                {"cell": "E3", "formula": "=SUM(B3:D3)"},
                {"cell": "E4", "formula": "=SUM(B4:D4)"},
                {"cell": "E5", "formula": "=SUM(B5:D5)"},
                {"cell": "E6", "formula": "=SUM(B6:D6)"},
                {"cell": "B7", "formula": "=SUM(B2:B6)", "label": "Total"},
                {"cell": "C7", "formula": "=SUM(C2:C6)"},
                {"cell": "D7", "formula": "=SUM(D2:D6)"},
                {"cell": "E7", "formula": "=SUM(E2:E6)"}
            ],
            "style_ranges": [
                {"range": "A7:E7", "bold": true, "border": "medium"}
            ],
            "charts": [
                {"type": "pie", "data": "E1:E6", "categories": "A2:A6", "title": "Q1 Spending Breakdown", "width": 14, "height": 12}
            ],
            "conditional_formatting": [
                {"range": "B2:D6", "type": "color_scale", "min_color": "63BE7B", "max_color": "F8696B"}
            ]
        }
    ]
}
```

### Complete Example: Invoice

```json
{
    "style": {"font": "Calibri", "font_size": 11},
    "sheets": [
        {
            "name": "Invoice",
            "tab_color": "4472C4",
            "merge": [
                {"range": "A1:F1", "value": "INVOICE", "font": {"bold": true, "size": 24, "color": "4472C4"}},
                {"range": "A2:C2", "value": "Your Company Name"},
                {"range": "D2:F2", "value": "Invoice #: INV-2026-001"}
            ],
            "columns": [
                {"header": "Description", "width": 35},
                {"header": "Qty", "width": 10},
                {"header": "Unit Price", "width": 15, "format": "currency_2"},
                {"header": "Amount", "width": 15, "format": "currency_2"}
            ],
            "data": [
                ["Web Development Services", 40, 150.00],
                ["UI/UX Design", 20, 125.00],
                ["Project Management", 10, 100.00]
            ],
            "formulas": [
                {"cell": "D5", "formula": "=B5*C5"},
                {"cell": "D6", "formula": "=B6*C6"},
                {"cell": "D7", "formula": "=B7*C7"},
                {"cell": "D8", "formula": "=SUM(D5:D7)", "label": "Subtotal"},
                {"cell": "D9", "formula": "=D8*0.1", "label": "Tax (10%)"},
                {"cell": "D10", "formula": "=D8+D9", "label": "Total Due"}
            ],
            "style_ranges": [
                {"range": "C8:D8", "bold": true, "border": "thin"},
                {"range": "C10:D10", "bold": true, "fill": "4472C4", "font_color": "FFFFFF", "border": "medium"}
            ],
            "print": {"orientation": "portrait", "margins": 1.0}
        }
    ]
}
```

---

## Method 2: Python Helper Functions — Full Reference

When you need programmatic logic (loops, conditionals, dynamic data), use `xlsx_helpers.py` functions. Always import from the skill's scripts directory.

### Setup

```python
import sys
sys.path.insert(0, '{{SKILL_DIR}}/scripts')
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment
from xlsx_helpers import (
    set_workbook_style, setup_print, freeze_panes, auto_fit_columns,
    add_styled_table, add_summary_row, add_financial_table,
    format_currency, format_percentage, format_number, format_accounting, format_date,
    add_chart,
    add_data_bars, add_color_scale, add_icon_set, add_highlight_rule,
    add_dropdown, add_number_validation,
    col_letter, cell_range, merge_and_center, apply_border, set_cell_style,
    edit_workbook,
)
```

### Workbook Setup & Styling

```python
wb = Workbook()
ws = wb.active
ws.title = 'Report'

# Set default font (applies to all cells without explicit styling)
set_workbook_style(wb, font_name='Calibri', font_size=11)

# Print setup
setup_print(ws,
    orientation='landscape',       # 'portrait' or 'landscape'
    margins=0.75,                  # Single float or dict {top, bottom, left, right}
    fit_to_page=True,              # Fit to one page wide
    print_area='A1:G50',          # Print area range
    repeat_rows='1:1',            # Repeat header row on each page
)

# Freeze panes
freeze_panes(ws, 'A2')    # Freeze row 1
freeze_panes(ws, 'B3')    # Freeze rows 1-2 and column A

# Auto-fit column widths based on content
auto_fit_columns(ws, min_width=8, max_width=50, padding=2)
```

### Tables

```python
# Professional styled table (recommended)
end_row, end_col = add_styled_table(ws,
    headers=['Name', 'Department', 'Salary'],
    rows=[['Alice', 'Engineering', 85000], ['Bob', 'Marketing', 72000]],
    start_row=1,           # Starting row (default 1)
    start_col=1,           # Starting column (default 1)
    header_bg='4472C4',    # Header background color
    header_fg='FFFFFF',    # Header text color
    stripe_bg='D9E2F3',   # Alternating row background
    col_widths=[20, 20, 15],   # Column widths
    number_formats={2: '$#,##0'},  # Format column 2 (0-indexed) as currency
    border_style='thin',   # 'thin', 'medium', 'thick', or None
)

# Summary/totals row
add_summary_row(ws,
    row=end_row + 1,       # Row number for summary
    start_col=1,
    end_col=end_col,
    formulas={3: 'SUM'},   # Column 3: =SUM(C2:C3) shortcut
    label='Total',         # Label in the first column
    bold=True,
)

# Financial table with color-coded inputs/formulas/links
add_financial_table(ws,
    headers=['Item', 'FY2024', 'FY2025', 'Growth'],
    rows=[
        ['Revenue', 10000000, 12500000, '=(C2-B2)/B2'],
        ['COGS', -6000000, -7200000, '=(C3-B3)/B3'],
    ],
    start_row=1,
    start_col=1,
    input_cols={1, 2},     # Blue text: hardcoded inputs
    formula_cols={3},       # Black text: formulas
    link_cols=set(),        # Green text: cross-sheet links
)
```

### Number Formatting

```python
# Currency: $50,000 or ($50,000) for negatives, "-" for zeros
format_currency(ws, 'B2:B10', symbol='$', decimals=0)
format_currency(ws, 'C2:C10', symbol='$', decimals=2)  # $50,000.00

# Percentage: 12.5%
format_percentage(ws, 'D2:D10', decimals=1)

# Plain numbers: 1,234 or 1,234.56
format_number(ws, 'E2:E10', decimals=0, use_comma=True)

# Accounting: parentheses for negatives, dash for zero
format_accounting(ws, 'F2:F10')

# Dates
format_date(ws, 'G2:G10', fmt='YYYY-MM-DD')
format_date(ws, 'G2:G10', fmt='MM/DD/YYYY')
```

### Charts

```python
# Supported types: bar, column, line, pie, doughnut, area, scatter
chart = add_chart(ws,
    chart_type='column',           # Chart type
    data_range='B1:B10',           # Data range (include header for series name)
    categories_range='A2:A10',     # Category labels
    title='Revenue by Product',
    position='E2',                 # Anchor cell. Omit/None → auto-place
                                   # right of data, stacked w/o overlap.
    width=15,                      # Width in cm
    height=10,                     # Height in cm
    style=10,                      # Style number 1-48 (optional)
)

# Multi-series, auto-positioned (recommended)
add_chart(ws, 'line', data_range='B1:D10', categories_range='A2:A10',
          title='Quarterly Trends')

# Pie chart, auto-positioned below the previous one
add_chart(ws, 'pie', data_range='B1:B6', categories_range='A2:A6',
          title='Market Share')
```

### Conditional Formatting

```python
# Data bars
add_data_bars(ws, 'B2:B10', color='4472C4')

# 2-color scale (red → green)
add_color_scale(ws, 'C2:C10', min_color='F8696B', max_color='63BE7B')

# 3-color scale (red → yellow → green)
add_color_scale(ws, 'C2:C10', min_color='F8696B', mid_color='FFEB84', max_color='63BE7B')

# Icon sets
add_icon_set(ws, 'D2:D10', icon_style='3TrafficLights1')

# Highlight rules
add_highlight_rule(ws, 'E2:E10',
    operator='greaterThan',    # See operators below
    threshold=100,
    fill_color='C6EFCE',      # Green background
    font_color='006100',       # Dark green text
)
```

**Highlight operators:** `greaterThan`, `lessThan`, `equal`, `greaterThanOrEqual`, `lessThanOrEqual`, `notEqual`, `between` (pass `[min, max]` as threshold), `notBetween`

### Data Validation

```python
# Dropdown list
add_dropdown(ws, 'C2:C100', options=['Yes', 'No', 'N/A'])

# Numeric range
add_number_validation(ws, 'D2:D100', min_val=0, max_val=100)
add_number_validation(ws, 'E2:E100', min_val=0)  # No max
```

### Utilities

```python
# Column number to letter
col_letter(1)    # 'A'
col_letter(26)   # 'Z'
col_letter(27)   # 'AA'

# Build range string
cell_range(2, 1, 10, 4)  # 'A2:D10'

# Merge and center
merge_and_center(ws, 'A1:D1', value='Report Title',
    font=Font(bold=True, size=16),
    fill=PatternFill('solid', fgColor='4472C4'))

# Apply borders to a range
apply_border(ws, 'A1:D10', style='thin')    # thin, medium, thick, double, dotted, dashed

# Batch style application
set_cell_style(ws, 'A1:D1',
    bold=True,
    font_color='FFFFFF',
    bg_color='4472C4',
    font_size=12,
    horizontal='center',
    wrap_text=True,
)
```

### Editing Existing Workbooks

```python
result = edit_workbook(
    input_path='original.xlsx',
    output_path='modified.xlsx',
    edits=[
        {'type': 'replace_value', 'sheet': 'Sheet1', 'cell': 'A1', 'value': 'Updated'},
        {'type': 'add_row', 'sheet': 'Sheet1', 'after': 5, 'data': ['X', 100, 200]},
        {'type': 'delete_row', 'sheet': 'Sheet1', 'row': 3},
        {'type': 'add_sheet', 'name': 'NewSheet'},
        {'type': 'update_style', 'sheet': 'Sheet1', 'range': 'A1:D1',
         'bold': True, 'fill': '4472C4'},
    ],
)
print(f'Applied {result["edits_applied"]} edits')
```

### Reading and Analyzing Data

For data analysis use **pandas** which provides powerful data manipulation capabilities:

```python
import pandas as pd

# Read Excel
df = pd.read_excel('file.xlsx')                    # Default: first sheet
all_sheets = pd.read_excel('file.xlsx', sheet_name=None)  # All sheets as dict

# Analyze
df.head()       # Preview data
df.info()       # Column info
df.describe()   # Statistics

# Write Excel
df.to_excel('output.xlsx', index=False)
```

For reading with openpyxl (preserves formulas and formatting):

```python
from openpyxl import load_workbook

wb = load_workbook('existing.xlsx')
ws = wb.active  # or wb['SheetName']

# Read cell values
for row in ws.iter_rows(min_row=1, max_row=10, values_only=True):
    print(row)

# Read calculated values (WARNING: saves will lose formulas)
wb_data = load_workbook('existing.xlsx', data_only=True)
```

---

## Requirements for Outputs

### All Excel Files

#### Professional Font
- Use a consistent, professional font (e.g., Calibri, Arial) for all deliverables unless otherwise instructed by the user

#### Zero Formula Errors
- Every Excel model MUST be delivered with ZERO formula errors (#REF!, #DIV/0!, #VALUE!, #N/A, #NAME?)

#### Preserve Existing Templates (when updating templates)
- Study and EXACTLY match existing format, style, and conventions when modifying files
- Never impose standardized formatting on files with established patterns
- Existing template conventions ALWAYS override these guidelines

### Financial Models

#### Color Coding Standards
Unless otherwise stated by the user or existing template

##### Industry-Standard Color Conventions
- **Blue text (RGB: 0,0,255)**: Hardcoded inputs, and numbers users will change for scenarios
- **Black text (RGB: 0,0,0)**: ALL formulas and calculations
- **Green text (RGB: 0,128,0)**: Links pulling from other worksheets within same workbook
- **Red text (RGB: 255,0,0)**: External links to other files
- **Yellow background (RGB: 255,255,0)**: Key assumptions needing attention or cells that need to be updated

#### Number Formatting Standards

##### Required Format Rules
- **Years**: Format as text strings (e.g., "2024" not "2,024")
- **Currency**: Use $#,##0 format; ALWAYS specify units in headers ("Revenue ($mm)")
- **Zeros**: Use number formatting to make all zeros "-", including percentages (e.g., "$#,##0;($#,##0);-")
- **Percentages**: Default to 0.0% format (one decimal)
- **Multiples**: Format as 0.0x for valuation multiples (EV/EBITDA, P/E)
- **Negative numbers**: Use parentheses (123) not minus -123

### Formula Construction Rules

#### Assumptions Placement
- Place ALL assumptions (growth rates, margins, multiples, etc.) in separate assumption cells
- Use cell references instead of hardcoded values in formulas
- Example: Use =B5*(1+$B$6) instead of =B5*1.05

#### Formula Error Prevention
- Verify all cell references are correct
- Check for off-by-one errors in ranges
- Ensure consistent formulas across all projection periods
- Test with edge cases (zero values, negative numbers)
- Verify no unintended circular references

#### Documentation Requirements for Hardcodes
- Comment or in cells beside (if end of table). Format: "Source: [System/Document], [Date], [Specific Reference], [URL if applicable]"
- Examples:
  - "Source: Company 10-K, FY2024, Page 45, Revenue Note, [SEC EDGAR URL]"
  - "Source: Bloomberg Terminal, 8/15/2025, AAPL US Equity"

## CRITICAL: Use Formulas, Not Hardcoded Values

**Always use Excel formulas instead of calculating values in Python and hardcoding them.** This ensures the spreadsheet remains dynamic and updateable.

### WRONG — Hardcoding Calculated Values
```python
# Bad: Calculating in Python and hardcoding result
total = df['Sales'].sum()
sheet['B10'] = total  # Hardcodes 5000

# Bad: Computing growth rate in Python
growth = (df.iloc[-1]['Revenue'] - df.iloc[0]['Revenue']) / df.iloc[0]['Revenue']
sheet['C5'] = growth  # Hardcodes 0.15
```

### CORRECT — Using Excel Formulas
```python
# Good: Let Excel calculate
sheet['B10'] = '=SUM(B2:B9)'
sheet['C5'] = '=(C4-C2)/C2'
sheet['D20'] = '=AVERAGE(D2:D19)'
```

This applies to ALL calculations — totals, percentages, ratios, differences, etc. The spreadsheet should be able to recalculate when source data changes.

---

## Common Pitfalls

| Mistake | Solution |
|---------|----------|
| Computing values in Python and hardcoding | Use Excel formulas: `=SUM()`, `=AVERAGE()`, etc. |
| Cell indices off-by-one | openpyxl is 1-based (row=1, column=1 = cell A1) |
| Opening with `data_only=True` then saving | Formulas are permanently lost — only use for reading |
| Not specifying units in headers | Always include units: "Revenue ($mm)", "Growth (%)" |
| Year columns formatted as numbers | Format years as text `@` to avoid "2,024" |
| Missing negative number formatting | Use parentheses format: `$#,##0;($#,##0);"-"` |
| Division by zero in formulas | Use `=IF(B2=0,"-",A2/B2)` or `=IFERROR(A2/B2,"-")` |
| Wrong cross-sheet reference syntax | Use `Sheet1!A1` format for cross-sheet references |
| Not freezing header row | Use `freeze_panes(ws, 'A2')` for data tables |
| Forgetting to auto-fit columns | Use `auto_fit_columns(ws)` or specify explicit widths |
| IFERROR with `"-"` in JSON spec | Escape quotes carefully: `"=IFERROR(A1/B1,\"-\")"` — avoid `\n` inside strings |
| `set_workbook_style` return value | Function returns `wb` — both `set_workbook_style(wb, ...)` and `wb = set_workbook_style(wb, ...)` work |
| Creating duplicate sheets | Call `wb.create_sheet()` once per sheet, don't create the same sheet name twice |

### JSON Formula Escaping

**BEST: Use formula presets** to avoid escaping issues entirely:
```json
{"cell": "G2", "type": "growth", "current": "F2", "previous": "H2"}
```

If you must write raw IFERROR formulas, the builder auto-fixes common mistakes (`""-""`, trailing commas), but correct escaping is:
```json
{"cell": "G2", "formula": "=IFERROR((F2-H2)/H2,\"-\")"}
```

For complex formulas with quotes, prefer **Python with xlsx_helpers** (Approach 2) where string escaping is simpler:
```python
ws['G2'] = '=IFERROR((F2-H2)/H2,"-")'
```

---

## Quality Checklist

Before delivering the spreadsheet:

- [ ] Used helper functions or JSON builder (not raw openpyxl boilerplate)
- [ ] All calculations use Excel formulas, not hardcoded Python values
- [ ] Zero formula errors (#REF!, #DIV/0!, #VALUE!, #N/A, #NAME?)
- [ ] Consistent font and formatting throughout
- [ ] Number formats applied (currency, percentages, dates)
- [ ] Header row frozen for data tables
- [ ] Column widths appropriate (auto-fit or explicit)
- [ ] Print setup configured if user may print
- [ ] Financial models follow color coding standards (blue/black/green)
- [ ] Negative numbers use parentheses, zeros show as "-"

---

## Code Style Guidelines

**IMPORTANT**: When generating Python code for Excel operations:
- Write minimal, concise Python code without unnecessary comments
- Avoid verbose variable names and redundant operations
- Avoid unnecessary print statements

**For Excel files themselves**:
- Add comments to cells with complex formulas or important assumptions
- Document data sources for hardcoded values
- Include notes for key calculations and model sections
