#!/usr/bin/env python3
"""
xlsx_builder.py — CLI tool to create Excel spreadsheets from JSON specifications.

Usage:
    python3 xlsx_builder.py spec.json output.xlsx
    python3 xlsx_builder.py edits.json modified.xlsx --edit original.xlsx

JSON spec format:
{
    "style": {"font": "Calibri", "font_size": 11},
    "sheets": [
        {
            "name": "Sheet1",
            "tab_color": "4472C4",
            "freeze": "A2",
            "columns": [
                {"header": "Name", "width": 20},
                {"header": "Revenue", "width": 15, "format": "currency"}
            ],
            "data": [["Product A", 50000], ["Product B", 75000]],
            "formulas": [{"cell": "B4", "formula": "=SUM(B2:B3)", "label": "Total"}],
            "charts": [{"type": "bar", "data": "B1:B3", "categories": "A2:A3",
                         "title": "Revenue", "position": "D2"}],
            "conditional_formatting": [{"range": "B2:B3", "type": "data_bars"}],
            "validation": [{"range": "C2:C10", "type": "dropdown",
                            "options": ["Yes", "No"]}],
            "print": {"orientation": "landscape", "fit_to_page": true}
        }
    ]
}

Edit mode spec:
{
    "edits": [
        {"type": "replace_value", "sheet": "Sheet1", "cell": "A1", "value": "Updated"},
        {"type": "add_row", "sheet": "Sheet1", "after": 5, "data": ["X", 100]},
        {"type": "delete_row", "sheet": "Sheet1", "row": 3},
        {"type": "add_sheet", "name": "NewSheet"},
        {"type": "update_style", "sheet": "Sheet1", "range": "A1:D1",
         "bold": true, "fill": "4472C4"}
    ]
}
"""

import sys
import os
import json
import re
import argparse

# Allow importing from same directory
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter

from xlsx_helpers import (
    set_workbook_style,
    setup_print,
    freeze_panes,
    auto_fit_columns,
    add_styled_table,
    add_summary_row,
    add_financial_table,
    format_currency,
    format_percentage,
    format_number,
    format_accounting,
    format_date,
    add_chart,
    add_data_bars,
    add_color_scale,
    add_icon_set,
    add_highlight_rule,
    add_dropdown,
    add_number_validation,
    merge_and_center,
    apply_border,
    set_cell_style,
    edit_workbook,
)

# Column format presets mapping
FORMAT_PRESETS = {
    'currency': '$#,##0;($#,##0);"-"',
    'currency_2': '$#,##0.00;($#,##0.00);"-"',
    'percentage': '0.0%',
    'percentage_0': '0%',
    'percentage_2': '0.00%',
    'number': '#,##0',
    'number_2': '#,##0.00',
    'accounting': '$#,##0;($#,##0);"-"',
    'date': 'YYYY-MM-DD',
    'date_us': 'MM/DD/YYYY',
    'date_eu': 'DD/MM/YYYY',
    'text': '@',
    'multiples': '0.0x',
}


def _sanitize_json(text):
    """Fix common JSON mistakes that LLMs make with formula strings.

    Handles:
        - ""-""  → \\"-\\"  (double-double quotes → escaped quotes)
        - "-\\n" → "-\\"    (accidental newline before closing quote)
        - Trailing commas before ] or }
    """
    # Fix ""-"" pattern (unescaped inner quotes in IFERROR etc.)
    # e.g. =IFERROR(X, ""-"") → =IFERROR(X, \"-\")
    text = re.sub(r'""-""', r'\\"-\\"', text)

    # Fix "-\n" pattern (newline before closing quote)
    text = text.replace('"-\\n"', '"-"')
    # Also handle actual literal \n in strings
    text = re.sub(r'\\n"(\s*[}\]])', r'"\\1', text)

    # Fix trailing commas: ,] or ,}
    text = re.sub(r',\s*]', ']', text)
    text = re.sub(r',\s*}', '}', text)

    return text


# Formula presets — use "type" key instead of "formula" to auto-generate
# common financial formulas without needing IFERROR escaping in JSON.
#
# Example:
#   {"cell": "G2", "type": "growth", "current": "F2", "previous": "H2"}
#   → =IFERROR((F2-H2)/H2,"-")
#
#   {"cell": "E2", "type": "margin", "numerator": "D2", "denominator": "B2"}
#   → =IFERROR(D2/B2,"-")
#
#   {"cell": "F2", "type": "sum_row", "from": "B2", "to": "E2"}
#   → =SUM(B2:E2)
FORMULA_PRESETS = {
    'growth': lambda d: f'=IFERROR(({d["current"]}-{d["previous"]})/{d["previous"]},"-")',
    'margin': lambda d: f'=IFERROR({d["numerator"]}/{d["denominator"]},"-")',
    'pct_of_total': lambda d: f'=IFERROR({d["value"]}/{d["total"]},"-")',
    'sum_row': lambda d: f'=SUM({d["from"]}:{d["to"]})',
    'sum_col': lambda d: f'=SUM({d["from"]}:{d["to"]})',
    'delta': lambda d: f'={d["current"]}-{d["previous"]}',
    'ratio': lambda d: f'=IFERROR({d["numerator"]}/{d["denominator"]},"-")',
}


def build_workbook(spec, output_path):
    """Build an Excel workbook from a JSON specification.

    Args:
        spec: Parsed JSON spec dict.
        output_path: Path to save the .xlsx file.
    """
    wb = Workbook()

    # --- Workbook-level style ---
    style_conf = spec.get('style', {})
    font_name = style_conf.get('font', 'Calibri')
    font_size = style_conf.get('font_size', 11)

    # Remove the default sheet if we're creating named sheets
    sheets_spec = spec.get('sheets', [])
    default_sheet = wb.active

    if not sheets_spec:
        # No sheets defined — just save empty workbook with style
        set_workbook_style(wb, font_name, font_size)
        wb.save(output_path)
        print(f'Created: {output_path}')
        return

    for idx, sheet_spec in enumerate(sheets_spec):
        if idx == 0:
            ws = default_sheet
            ws.title = sheet_spec.get('name', 'Sheet1')
        else:
            ws = wb.create_sheet(title=sheet_spec.get('name', f'Sheet{idx + 1}'))

        _build_sheet(ws, sheet_spec, font_name, font_size)

    # Apply default font
    default_font = Font(name=font_name, size=font_size)
    for ws in wb.worksheets:
        for row in ws.iter_rows():
            for cell in row:
                if cell.font == Font():
                    cell.font = default_font

    wb.save(output_path)
    print(f'Created: {output_path}')


def _build_sheet(ws, spec, font_name='Calibri', font_size=11):
    """Build a single worksheet from its spec.

    Args:
        ws: Worksheet object.
        spec: Sheet-level spec dict.
        font_name: Default font name.
        font_size: Default font size.
    """
    # --- Tab color ---
    tab_color = spec.get('tab_color')
    if tab_color:
        ws.sheet_properties.tabColor = tab_color

    # --- Merge (write early so we can calculate starting row) ---
    merge_defs = spec.get('merge', [])
    max_merge_row = 0
    for merge_def in merge_defs:
        range_str = merge_def.get('range')
        value = merge_def.get('value')
        font_spec = merge_def.get('font', {})
        fill_spec = merge_def.get('fill')

        font_obj = None
        if font_spec:
            font_obj = Font(
                name=font_spec.get('name', font_name),
                size=font_spec.get('size', font_size),
                bold=font_spec.get('bold', False),
                color=font_spec.get('color'),
            )
        fill_obj = PatternFill('solid', fgColor=fill_spec) if fill_spec else None
        merge_and_center(ws, range_str, value=value, font=font_obj, fill=fill_obj)

        # Track the highest row used by merges
        from openpyxl.utils.cell import range_boundaries
        _, _, _, max_r = range_boundaries(range_str)
        if max_r > max_merge_row:
            max_merge_row = max_r

    # --- Columns and Data ---
    columns = spec.get('columns', [])
    data = spec.get('data', [])
    # Start after merge rows (with a blank gap row if merges exist)
    if max_merge_row > 0:
        current_row = max_merge_row + 2  # gap row after merges
    else:
        current_row = 1

    if columns:
        # Write headers
        header_row = current_row
        for j, col_def in enumerate(columns):
            header = col_def if isinstance(col_def, str) else col_def.get('header', '')
            cell = ws.cell(row=current_row, column=j + 1, value=header)
            cell.font = Font(name=font_name, size=font_size, bold=True,
                             color='FFFFFF')
            cell.fill = PatternFill('solid', fgColor='4472C4')
            cell.alignment = Alignment(horizontal='center', vertical='center',
                                       wrap_text=True)

            # Column width
            if isinstance(col_def, dict):
                width = col_def.get('width')
                if width:
                    ws.column_dimensions[get_column_letter(j + 1)].width = width

        current_row += 1

        # Write data rows
        col_formats = {}
        for j, col_def in enumerate(columns):
            if isinstance(col_def, dict):
                fmt = col_def.get('format')
                if fmt:
                    col_formats[j] = FORMAT_PRESETS.get(fmt, fmt)

        for i, row_data in enumerate(data):
            for j, value in enumerate(row_data):
                cell = ws.cell(row=current_row + i, column=j + 1, value=value)
                cell.font = Font(name=font_name, size=font_size)
                if j in col_formats:
                    cell.number_format = col_formats[j]
                # Alternating row shading
                if i % 2 == 1:
                    cell.fill = PatternFill('solid', fgColor='D9E2F3')

        # Add thin borders to the table
        if data:
            thin_side = Side(style='thin', color='000000')
            border = Border(left=thin_side, right=thin_side,
                            top=thin_side, bottom=thin_side)
            for r in range(header_row, current_row + len(data)):
                for c in range(1, len(columns) + 1):
                    ws.cell(row=r, column=c).border = border

        current_row += len(data)

    elif data:
        # No columns defined, just write data
        for i, row_data in enumerate(data):
            for j, value in enumerate(row_data):
                ws.cell(row=current_row + i, column=j + 1, value=value)
        current_row += len(data)

    # --- Formulas ---
    for formula_def in spec.get('formulas', []):
        cell_ref = formula_def.get('cell')
        formula = formula_def.get('formula')
        label = formula_def.get('label')

        # Support formula presets (e.g., "type": "growth")
        formula_type = formula_def.get('type')
        if formula_type and formula_type in FORMULA_PRESETS and not formula:
            try:
                formula = FORMULA_PRESETS[formula_type](formula_def)
            except KeyError as e:
                print(f'Warning: Formula preset "{formula_type}" missing key {e} for cell {cell_ref}')
                continue

        if cell_ref and formula:
            ws[cell_ref] = formula
            ws[cell_ref].font = Font(name=font_name, size=font_size, bold=True)
        if label:
            # Put label in the column before the formula cell
            from openpyxl.utils.cell import coordinate_from_string, column_index_from_string
            col_str, row_num = coordinate_from_string(cell_ref)
            col_idx = column_index_from_string(col_str)
            if col_idx > 1:
                label_cell = ws.cell(row=row_num, column=col_idx - 1, value=label)
                label_cell.font = Font(name=font_name, size=font_size, bold=True)

    # --- Charts ---
    # Omitting "position" lets add_chart auto-place to the right of the data
    # and stack additional charts below — prevents the openpyxl default of
    # anchoring every chart at the same cell.
    for chart_def in spec.get('charts', []):
        add_chart(
            ws,
            chart_type=chart_def.get('type', 'column'),
            data_range=chart_def.get('data', 'B1:B10'),
            categories_range=chart_def.get('categories'),
            title=chart_def.get('title'),
            position=chart_def.get('position'),
            width=chart_def.get('width', 15),
            height=chart_def.get('height', 10),
            style=chart_def.get('style'),
        )

    # --- Conditional Formatting ---
    for cf_def in spec.get('conditional_formatting', []):
        cf_range = cf_def.get('range')
        cf_type = cf_def.get('type')
        if not cf_range or not cf_type:
            continue

        if cf_type == 'data_bars':
            add_data_bars(ws, cf_range, color=cf_def.get('color', '4472C4'))
        elif cf_type == 'color_scale':
            add_color_scale(
                ws, cf_range,
                min_color=cf_def.get('min_color', 'F8696B'),
                mid_color=cf_def.get('mid_color'),
                max_color=cf_def.get('max_color', '63BE7B'),
            )
        elif cf_type == 'icon_set':
            add_icon_set(ws, cf_range, icon_style=cf_def.get('icon_style', '3Arrows'))
        elif cf_type == 'highlight':
            add_highlight_rule(
                ws, cf_range,
                operator=cf_def.get('operator', 'greaterThan'),
                threshold=cf_def.get('threshold', 0),
                fill_color=cf_def.get('fill_color', 'FFFF00'),
                font_color=cf_def.get('font_color'),
            )

    # --- Validation ---
    for val_def in spec.get('validation', []):
        val_range = val_def.get('range')
        val_type = val_def.get('type')
        if not val_range or not val_type:
            continue

        if val_type == 'dropdown':
            add_dropdown(ws, val_range, options=val_def.get('options', []))
        elif val_type == 'number':
            add_number_validation(
                ws, val_range,
                min_val=val_def.get('min'),
                max_val=val_def.get('max'),
            )

    # --- Style ranges ---
    for style_def in spec.get('style_ranges', []):
        rng = style_def.get('range')
        if not rng:
            continue
        set_cell_style(
            ws, rng,
            bold=style_def.get('bold'),
            italic=style_def.get('italic'),
            font_color=style_def.get('font_color'),
            bg_color=style_def.get('fill'),
            number_format=style_def.get('number_format'),
            font_size=style_def.get('font_size'),
            horizontal=style_def.get('horizontal'),
            vertical=style_def.get('vertical'),
            wrap_text=style_def.get('wrap_text'),
        )
        if style_def.get('border'):
            apply_border(ws, rng, style=style_def.get('border', 'thin'))

    # --- Freeze panes ---
    freeze = spec.get('freeze')
    if freeze:
        freeze_panes(ws, freeze)

    # --- Print setup ---
    print_conf = spec.get('print')
    if print_conf:
        setup_print(
            ws,
            orientation=print_conf.get('orientation', 'portrait'),
            margins=print_conf.get('margins'),
            fit_to_page=print_conf.get('fit_to_page', False),
            print_area=print_conf.get('print_area'),
            repeat_rows=print_conf.get('repeat_rows'),
        )

    # --- Auto-fit columns if no explicit widths ---
    if not columns or not any(
        isinstance(c, dict) and c.get('width') for c in columns
    ):
        auto_fit_columns(ws)


def main():
    parser = argparse.ArgumentParser(
        description='Create Excel spreadsheets from JSON specifications.',
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog='Example: python3 xlsx_builder.py spec.json output.xlsx'
    )
    parser.add_argument('spec', help='Path to JSON spec file')
    parser.add_argument('output', help='Output .xlsx file path')
    parser.add_argument('--edit', metavar='INPUT',
                        help='Edit existing .xlsx instead of creating new')

    args = parser.parse_args()

    # Read spec (with sanitization for common LLM JSON mistakes)
    with open(args.spec, 'r', encoding='utf-8') as f:
        raw = f.read()
    sanitized = _sanitize_json(raw)
    try:
        spec = json.loads(sanitized)
    except json.JSONDecodeError as e:
        print(f'JSON parse error: {e}')
        print('Hint: Check formula strings with quotes — use \\"-\\" for IFERROR fallbacks,')
        print('      or use formula presets: {{"cell": "G2", "type": "growth", "current": "F2", "previous": "H2"}}')
        sys.exit(1)

    # Edit mode
    if args.edit:
        edits = spec.get('edits', [])
        result = edit_workbook(
            input_path=args.edit,
            output_path=args.output,
            edits=edits,
        )
        print(f'Edited: {args.output} ({result["edits_applied"]} edit(s) applied)')
        return

    # Build mode
    build_workbook(spec, args.output)


if __name__ == '__main__':
    main()
