"""
xlsx_helpers.py — Utility library for professional Excel spreadsheet creation.

Provides helper functions wrapping repetitive openpyxl patterns:
styled tables, charts, financial formatting, conditional formatting,
print setup, data validation, and workbook editing.

Usage:
    import sys
    sys.path.insert(0, '<path-to-skills/xlsx/scripts>')
    from xlsx_helpers import set_workbook_style, add_styled_table, add_chart
"""

from openpyxl import Workbook, load_workbook
from openpyxl.styles import (
    Font, PatternFill, Alignment, Border, Side, NamedStyle, numbers
)
from openpyxl.utils import get_column_letter
from openpyxl.chart import (
    BarChart, BarChart3D, LineChart, PieChart, DoughnutChart,
    AreaChart, ScatterChart, Reference
)
from openpyxl.formatting.rule import (
    DataBarRule, ColorScaleRule, IconSetRule, CellIsRule, FormulaRule
)
from openpyxl.worksheet.datavalidation import DataValidation
from copy import copy


# ---------------------------------------------------------------------------
# Workbook Setup
# ---------------------------------------------------------------------------

def set_workbook_style(wb, font_name='Calibri', font_size=11):
    """Apply default font and size to the Normal style of a workbook.

    Can be called at any point — before or after creating sheets/data.
    Modifies the workbook in place AND returns it (safe for both styles):
        set_workbook_style(wb, 'Arial', 11)     # OK
        wb = set_workbook_style(wb, 'Arial', 11) # also OK

    Args:
        wb: Workbook object.
        font_name: Default font name.
        font_size: Default font size in points.

    Returns:
        The workbook (for optional chaining).
    """
    default_font = Font(name=font_name, size=font_size)

    # Set the Normal named style's font (this is the workbook default)
    for ns in wb._named_styles:
        if ns.name == 'Normal':
            ns.font = default_font
            break

    return wb


def setup_print(ws, orientation='portrait', margins=None, fit_to_page=False,
                print_area=None, repeat_rows=None):
    """Configure print layout for a worksheet.

    Args:
        ws: Worksheet object.
        orientation: 'portrait' or 'landscape'.
        margins: Dict with keys top/bottom/left/right/header/footer in inches,
                 or single float for all page margins.
        fit_to_page: If True, fit content to one page wide.
        print_area: Range string like 'A1:G50'.
        repeat_rows: Row range to repeat on each page, e.g. '1:1' for header row.
    """
    ws.sheet_properties.pageSetUpPr = ws.sheet_properties.pageSetUpPr or None
    ws.page_setup.orientation = orientation

    if margins is not None:
        if isinstance(margins, (int, float)):
            margins = {
                'top': margins, 'bottom': margins,
                'left': margins, 'right': margins,
            }
        ws.page_margins.top = margins.get('top', 0.75)
        ws.page_margins.bottom = margins.get('bottom', 0.75)
        ws.page_margins.left = margins.get('left', 0.7)
        ws.page_margins.right = margins.get('right', 0.7)
        ws.page_margins.header = margins.get('header', 0.3)
        ws.page_margins.footer = margins.get('footer', 0.3)

    if fit_to_page:
        ws.page_setup.fitToWidth = 1
        ws.page_setup.fitToHeight = 0
        ws.sheet_properties.pageSetUpPr = ws.sheet_properties.pageSetUpPr
        if ws.sheet_properties.pageSetUpPr is not None:
            ws.sheet_properties.pageSetUpPr.fitToPage = True
        else:
            from openpyxl.worksheet.properties import PageSetupProperties
            ws.sheet_properties.pageSetUpPr = PageSetupProperties(fitToPage=True)

    if print_area:
        ws.print_area = print_area

    if repeat_rows:
        ws.print_title_rows = repeat_rows


def freeze_panes(ws, cell='A2'):
    """Freeze rows/columns at the specified cell.

    Args:
        ws: Worksheet object.
        cell: Cell reference string (e.g., 'A2' freezes row 1, 'B3' freezes
              row 1-2 and column A).
    """
    ws.freeze_panes = cell


def auto_fit_columns(ws, min_width=8, max_width=50, padding=2):
    """Auto-adjust column widths based on cell content.

    Args:
        ws: Worksheet object.
        min_width: Minimum column width.
        max_width: Maximum column width.
        padding: Extra character padding to add.
    """
    for col_cells in ws.columns:
        max_length = 0
        col_letter = get_column_letter(col_cells[0].column)
        for cell in col_cells:
            if cell.value is not None:
                cell_len = len(str(cell.value))
                if cell_len > max_length:
                    max_length = cell_len
        adjusted = min(max(max_length + padding, min_width), max_width)
        ws.column_dimensions[col_letter].width = adjusted


# ---------------------------------------------------------------------------
# Styled Tables
# ---------------------------------------------------------------------------

def add_styled_table(ws, headers, rows, start_row=1, start_col=1,
                     header_bg='4472C4', header_fg='FFFFFF',
                     stripe_bg='D9E2F3', col_widths=None,
                     number_formats=None, border_style='thin'):
    """Add a professional table with header coloring, alternating rows, and borders.

    Args:
        ws: Worksheet object.
        headers: List of header strings.
        rows: List of lists (row data).
        start_row: Starting row number (1-indexed).
        start_col: Starting column number (1-indexed).
        header_bg: Header background hex color.
        header_fg: Header text hex color.
        stripe_bg: Alternating row background hex color.
        col_widths: List of column widths (optional).
        number_formats: Dict mapping column index (0-based) to format string.
        border_style: Border style ('thin', 'medium', 'thick', or None).

    Returns:
        Tuple of (end_row, end_col) — the last row/col of the table.
    """
    number_formats = number_formats or {}

    header_fill = PatternFill('solid', fgColor=header_bg)
    header_font = Font(bold=True, color=header_fg)
    stripe_fill = PatternFill('solid', fgColor=stripe_bg)

    border = None
    if border_style:
        side = Side(style=border_style, color='000000')
        border = Border(left=side, right=side, top=side, bottom=side)

    # Write headers
    for j, header_text in enumerate(headers):
        cell = ws.cell(row=start_row, column=start_col + j, value=header_text)
        cell.font = header_font
        cell.fill = header_fill
        cell.alignment = Alignment(horizontal='center', vertical='center', wrap_text=True)
        if border:
            cell.border = border

    # Write data rows
    for i, row_data in enumerate(rows):
        row_num = start_row + 1 + i
        for j, value in enumerate(row_data):
            cell = ws.cell(row=row_num, column=start_col + j, value=value)
            if i % 2 == 1:
                cell.fill = stripe_fill
            if border:
                cell.border = border
            if j in number_formats:
                cell.number_format = number_formats[j]

    # Column widths
    if col_widths:
        for j, width in enumerate(col_widths):
            col_letter = get_column_letter(start_col + j)
            ws.column_dimensions[col_letter].width = width

    end_row = start_row + len(rows)
    end_col = start_col + len(headers) - 1
    return end_row, end_col


def add_summary_row(ws, row, start_col, end_col, formulas=None, label=None,
                    bold=True):
    """Add a summary/totals row with formulas.

    Args:
        ws: Worksheet object.
        row: Row number for the summary row.
        start_col: First data column (1-indexed).
        end_col: Last data column (1-indexed).
        formulas: Dict mapping column number (1-indexed) to formula string.
                  Use 'SUM', 'AVERAGE', 'COUNT', 'MIN', 'MAX' as shortcuts —
                  they'll be expanded to formulas referencing the column above.
        label: Optional label text for the first column.
        bold: Whether to bold the summary row.

    Returns:
        The row number.
    """
    formulas = formulas or {}

    thick_side = Side(style='medium', color='000000')
    top_border = Border(top=thick_side, bottom=thick_side)
    bold_font = Font(bold=True) if bold else None

    if label:
        cell = ws.cell(row=row, column=start_col, value=label)
        if bold_font:
            cell.font = bold_font
        cell.border = top_border

    # Find the data range (from the row after header to row before summary)
    # Assume header is at start_row and data starts at start_row+1
    # The summary row is at `row`, so data is from header+1 to row-1
    data_start_row = None
    for r in range(row - 1, 0, -1):
        # Walk up to find where data starts (first non-empty row above)
        val = ws.cell(row=r, column=start_col).value
        if val is not None:
            continue
        else:
            data_start_row = r + 1
            break
    if data_start_row is None:
        data_start_row = 2  # Default: assume header at row 1

    for col_num, formula_spec in formulas.items():
        col_letter = get_column_letter(col_num)
        shortcuts = {'SUM', 'AVERAGE', 'COUNT', 'MIN', 'MAX'}
        if formula_spec.upper() in shortcuts:
            func = formula_spec.upper()
            formula = f'={func}({col_letter}{data_start_row}:{col_letter}{row - 1})'
        else:
            formula = formula_spec

        cell = ws.cell(row=row, column=col_num, value=formula)
        if bold_font:
            cell.font = bold_font
        cell.border = top_border

    # Apply border to remaining cells in the row
    for c in range(start_col, end_col + 1):
        cell = ws.cell(row=row, column=c)
        cell.border = top_border
        if bold_font and cell.font == Font():
            cell.font = bold_font

    return row


def add_financial_table(ws, headers, rows, start_row=1, start_col=1,
                        input_cols=None, formula_cols=None, link_cols=None):
    """Add a financial model table with standard color coding.

    Color conventions:
        - Blue text (0,0,255): Hardcoded inputs (input_cols)
        - Black text (0,0,0): Formulas/calculations (formula_cols)
        - Green text (0,128,0): Links from other worksheets (link_cols)

    Args:
        ws: Worksheet object.
        headers: List of header strings.
        rows: List of lists (row data — can include formulas as strings).
        start_row: Starting row number.
        start_col: Starting column number.
        input_cols: Set/list of column indices (0-based) that contain inputs.
        formula_cols: Set/list of column indices (0-based) for formulas.
        link_cols: Set/list of column indices (0-based) for cross-sheet links.

    Returns:
        Tuple of (end_row, end_col).
    """
    input_cols = set(input_cols or [])
    formula_cols = set(formula_cols or [])
    link_cols = set(link_cols or [])

    blue_font = Font(color='0000FF')
    black_font = Font(color='000000')
    green_font = Font(color='008000')
    header_font = Font(bold=True, color='000000')
    thin_side = Side(style='thin', color='000000')
    border = Border(bottom=thin_side)

    # Headers
    for j, header_text in enumerate(headers):
        cell = ws.cell(row=start_row, column=start_col + j, value=header_text)
        cell.font = header_font
        cell.border = Border(bottom=Side(style='medium', color='000000'))

    # Data rows
    for i, row_data in enumerate(rows):
        row_num = start_row + 1 + i
        for j, value in enumerate(row_data):
            cell = ws.cell(row=row_num, column=start_col + j, value=value)
            cell.border = border
            if j in input_cols:
                cell.font = blue_font
            elif j in link_cols:
                cell.font = green_font
            elif j in formula_cols:
                cell.font = black_font
            else:
                # Auto-detect: formulas start with '='
                if isinstance(value, str) and value.startswith('='):
                    cell.font = black_font
                else:
                    cell.font = blue_font

    end_row = start_row + len(rows)
    end_col = start_col + len(headers) - 1
    return end_row, end_col


# ---------------------------------------------------------------------------
# Number Formatting
# ---------------------------------------------------------------------------

def _apply_format_to_range(ws, cell_range, fmt):
    """Apply a number format to a cell range.

    Args:
        ws: Worksheet object.
        cell_range: Range string like 'B2:B10' or 'C3'.
        fmt: Number format string.
    """
    for row in ws[cell_range]:
        if not isinstance(row, tuple):
            row = (row,)
        for cell in row:
            cell.number_format = fmt


def format_currency(ws, cell_range, symbol='$', decimals=0):
    """Apply currency format to a range.

    Args:
        ws: Worksheet object.
        cell_range: Range string like 'B2:B10'.
        symbol: Currency symbol.
        decimals: Number of decimal places.
    """
    dec_part = '.' + '0' * decimals if decimals > 0 else ''
    fmt = f'{symbol}#,##0{dec_part};({symbol}#,##0{dec_part});"-"'
    _apply_format_to_range(ws, cell_range, fmt)


def format_percentage(ws, cell_range, decimals=1):
    """Apply percentage format to a range.

    Args:
        ws: Worksheet object.
        cell_range: Range string like 'C2:C10'.
        decimals: Number of decimal places.
    """
    dec_part = '.' + '0' * decimals if decimals > 0 else ''
    fmt = f'0{dec_part}%;(0{dec_part}%);"-"'
    _apply_format_to_range(ws, cell_range, fmt)


def format_number(ws, cell_range, decimals=0, use_comma=True):
    """Apply number format to a range.

    Args:
        ws: Worksheet object.
        cell_range: Range string.
        decimals: Number of decimal places.
        use_comma: Whether to use comma separator.
    """
    dec_part = '.' + '0' * decimals if decimals > 0 else ''
    if use_comma:
        fmt = f'#,##0{dec_part}'
    else:
        fmt = f'0{dec_part}'
    _apply_format_to_range(ws, cell_range, fmt)


def format_accounting(ws, cell_range):
    """Apply accounting format: parentheses for negatives, dash for zero.

    Args:
        ws: Worksheet object.
        cell_range: Range string.
    """
    fmt = '$#,##0;($#,##0);"-"'
    _apply_format_to_range(ws, cell_range, fmt)


def format_date(ws, cell_range, fmt='YYYY-MM-DD'):
    """Apply date format to a range.

    Args:
        ws: Worksheet object.
        cell_range: Range string.
        fmt: Date format string (e.g., 'YYYY-MM-DD', 'MM/DD/YYYY', 'DD-MMM-YYYY').
    """
    _apply_format_to_range(ws, cell_range, fmt)


# ---------------------------------------------------------------------------
# Charts
# ---------------------------------------------------------------------------

CHART_TYPES = {
    'bar': BarChart,
    'column': BarChart,
    'line': LineChart,
    'pie': PieChart,
    'doughnut': DoughnutChart,
    'area': AreaChart,
    'scatter': ScatterChart,
}

# ── Chart Auto-Layout Constants ──
# Default Excel column width (8.43 char widths) ≈ 64px ≈ 1.71cm @ 96dpi
APPROX_COL_WIDTH_CM = 1.71
# Default Excel row height (15pt) ≈ 20px ≈ 0.53cm @ 96dpi
APPROX_ROW_HEIGHT_CM = 0.53
CHART_GAP_CELLS = 2


def _chart_cell_footprint(width_cm, height_cm):
    """Approximate (cols, rows) span of a chart given its cm dimensions."""
    import math
    cols = max(1, math.ceil(width_cm / APPROX_COL_WIDTH_CM))
    rows = max(1, math.ceil(height_cm / APPROX_ROW_HEIGHT_CM))
    return cols, rows


def _next_chart_anchor(ws, footprint):
    """Pick a cell anchor that won't overlap data or previously placed charts.

    Places to the right of the data, then stacks subsequent charts that share
    the column range vertically with a CHART_GAP_CELLS buffer.
    """
    cols, _ = footprint
    placements = getattr(ws, '_chart_placements', [])

    data_right_col = ws.max_column or 1
    anchor_col = data_right_col + CHART_GAP_CELLS
    anchor_row = 1

    anchor_right = anchor_col + cols - 1
    overlapping = [p for p in placements
                   if not (p[2] < anchor_col or p[0] > anchor_right)]
    if overlapping:
        anchor_row = max(p[3] for p in overlapping) + CHART_GAP_CELLS

    return f'{get_column_letter(anchor_col)}{anchor_row}'


def _ensure_position_non_overlapping(ws, position, footprint):
    """Slide a spec-provided position down until it no longer collides with a
    prior chart.

    Spec JSON commonly hardcodes chart positions copied from SKILL.md examples;
    two charts with overlapping cell ranges then render on top of each other.
    Preserving the column choice and only pushing down keeps the agent's
    intended layout while rescuing it from pairwise collisions.
    """
    from openpyxl.utils.cell import coordinate_from_string, column_index_from_string
    col_str, row = coordinate_from_string(position)
    col = column_index_from_string(col_str)
    cols, rows = footprint
    right = col + cols - 1

    placements = getattr(ws, '_chart_placements', [])
    # Guard with iteration cap — pathological data would otherwise loop forever
    # if every row keeps colliding.
    for _ in range(len(placements) + 1):
        bottom = row + rows - 1
        overlapping = [
            p for p in placements
            if not (p[2] < col or p[0] > right)
            and not (p[3] < row or p[1] > bottom)
        ]
        if not overlapping:
            break
        row = max(p[3] for p in overlapping) + CHART_GAP_CELLS

    return f'{get_column_letter(col)}{row}'


def _register_chart_placement(ws, anchor, footprint):
    """Record a chart's cell footprint so later auto-placements skip it."""
    from openpyxl.utils.cell import coordinate_from_string, column_index_from_string
    col_str, row = coordinate_from_string(anchor)
    col = column_index_from_string(col_str)
    cols, rows = footprint
    placements = getattr(ws, '_chart_placements', [])
    placements.append((col, row, col + cols - 1, row + rows - 1))
    ws._chart_placements = placements


def add_chart(ws, chart_type, data_range, categories_range=None,
              title=None, position=None, width=15, height=10, style=None,
              from_rows=False):
    """Add a chart to a worksheet.

    Args:
        ws: Worksheet object.
        chart_type: One of 'bar', 'column', 'line', 'pie', 'doughnut',
                    'area', 'scatter'.
        data_range: Data range string like 'B1:B10' or Reference object.
        categories_range: Categories range string like 'A2:A10' or Reference.
        title: Chart title string.
        position: Cell where chart is anchored (e.g., 'E2'). If None,
                  auto-positions to the right of data and stacks below
                  previously placed charts so they never overlap.
        width: Chart width in cm.
        height: Chart height in cm.
        style: Chart style number (1-48).
        from_rows: If True, data series are in rows rather than columns.

    Returns:
        The chart object.
    """
    chart_class = CHART_TYPES.get(chart_type)
    if chart_class is None:
        raise ValueError(f'Unknown chart type: {chart_type}. '
                         f'Supported: {", ".join(CHART_TYPES.keys())}')

    chart = chart_class()

    # Column charts are BarCharts with type='col'
    if chart_type == 'column':
        chart.type = 'col'
    elif chart_type == 'bar':
        chart.type = 'bar'

    if title:
        chart.title = title
    chart.width = width
    chart.height = height
    if style:
        chart.style = style

    # Parse data reference
    if isinstance(data_range, str):
        data_ref = _parse_range_to_reference(ws, data_range)
    else:
        data_ref = data_range

    # Parse categories reference
    cats_ref = None
    if categories_range:
        if isinstance(categories_range, str):
            cats_ref = _parse_range_to_reference(ws, categories_range)
        else:
            cats_ref = categories_range

    if chart_type == 'scatter':
        from openpyxl.chart import Series as ChartSeries
        series = ChartSeries(data_ref, xvalues=cats_ref, title_from_data=True)
        chart.series.append(series)
    else:
        chart.add_data(data_ref, titles_from_data=True, from_rows=from_rows)
        if cats_ref:
            chart.set_categories(cats_ref)

    footprint = _chart_cell_footprint(width, height)
    if position is None:
        position = _next_chart_anchor(ws, footprint)
    else:
        position = _ensure_position_non_overlapping(ws, position, footprint)
    _register_chart_placement(ws, position, footprint)

    ws.add_chart(chart, position)
    return chart


def _parse_range_to_reference(ws, range_str):
    """Convert a range string like 'B1:B10' to an openpyxl Reference.

    Args:
        ws: Worksheet object (used only for parent workbook).
        range_str: Cell range string.

    Returns:
        openpyxl Reference object.
    """
    from openpyxl.utils.cell import range_boundaries
    min_col, min_row, max_col, max_row = range_boundaries(range_str)
    return Reference(ws, min_col=min_col, min_row=min_row,
                     max_col=max_col, max_row=max_row)


# ---------------------------------------------------------------------------
# Conditional Formatting
# ---------------------------------------------------------------------------

def add_data_bars(ws, cell_range, color='4472C4'):
    """Add data bar visualization to a range.

    Args:
        ws: Worksheet object.
        cell_range: Range string like 'B2:B10'.
        color: Bar color hex string.
    """
    rule = DataBarRule(
        start_type='min', end_type='max',
        color=color,
    )
    ws.conditional_formatting.add(cell_range, rule)


def add_color_scale(ws, cell_range, min_color='F8696B', mid_color=None,
                    max_color='63BE7B'):
    """Add 2 or 3 color scale to a range.

    Args:
        ws: Worksheet object.
        cell_range: Range string.
        min_color: Color for minimum values.
        mid_color: Color for midpoint (None for 2-color scale).
        max_color: Color for maximum values.
    """
    if mid_color:
        rule = ColorScaleRule(
            start_type='min', start_color=min_color,
            mid_type='percentile', mid_value=50, mid_color=mid_color,
            end_type='max', end_color=max_color,
        )
    else:
        rule = ColorScaleRule(
            start_type='min', start_color=min_color,
            end_type='max', end_color=max_color,
        )
    ws.conditional_formatting.add(cell_range, rule)


def add_icon_set(ws, cell_range, icon_style='3Arrows'):
    """Add icon set conditional formatting.

    Args:
        ws: Worksheet object.
        cell_range: Range string.
        icon_style: Icon set name. Options: '3Arrows', '3ArrowsGray',
                    '3Flags', '3TrafficLights1', '3TrafficLights2',
                    '3Signs', '3Symbols', '3Symbols2',
                    '4Arrows', '4ArrowsGray', '4RedToBlack',
                    '4Rating', '4TrafficLights',
                    '5Arrows', '5ArrowsGray', '5Rating', '5Quarters'.
    """
    rule = IconSetRule(icon_style=icon_style, type='percent',
                       values=[0, 33, 67])
    ws.conditional_formatting.add(cell_range, rule)


def add_highlight_rule(ws, cell_range, operator, threshold, fill_color='FFFF00',
                       font_color=None):
    """Add a cell highlight conditional formatting rule.

    Args:
        ws: Worksheet object.
        cell_range: Range string.
        operator: Comparison operator — 'greaterThan', 'lessThan', 'equal',
                  'greaterThanOrEqual', 'lessThanOrEqual', 'notEqual',
                  'between', 'notBetween'.
        threshold: Value or list of two values for 'between'/'notBetween'.
        fill_color: Highlight fill color hex.
        font_color: Font color hex (optional).
    """
    fill = PatternFill('solid', fgColor=fill_color)
    font = Font(color=font_color) if font_color else None

    if isinstance(threshold, (list, tuple)):
        formula = [str(threshold[0]), str(threshold[1])]
    else:
        formula = [str(threshold)]

    rule = CellIsRule(
        operator=operator,
        formula=formula,
        fill=fill,
        font=font,
    )
    ws.conditional_formatting.add(cell_range, rule)


# ---------------------------------------------------------------------------
# Data Validation
# ---------------------------------------------------------------------------

def add_dropdown(ws, cell_range, options):
    """Add a dropdown list validation to a range.

    Args:
        ws: Worksheet object.
        cell_range: Range string like 'C2:C100'.
        options: List of allowed values.
    """
    formula = '"' + ','.join(str(o) for o in options) + '"'
    dv = DataValidation(type='list', formula1=formula, allow_blank=True)
    dv.error = 'Please select a valid option.'
    dv.errorTitle = 'Invalid Input'
    dv.prompt = 'Select from the list.'
    dv.promptTitle = 'Options'
    ws.add_data_validation(dv)
    dv.add(cell_range)


def add_number_validation(ws, cell_range, min_val=None, max_val=None):
    """Add numeric range validation to a range.

    Args:
        ws: Worksheet object.
        cell_range: Range string.
        min_val: Minimum allowed value.
        max_val: Maximum allowed value.
    """
    if min_val is not None and max_val is not None:
        dv = DataValidation(type='whole', operator='between',
                            formula1=str(min_val), formula2=str(max_val),
                            allow_blank=True)
        dv.error = f'Value must be between {min_val} and {max_val}.'
    elif min_val is not None:
        dv = DataValidation(type='whole', operator='greaterThanOrEqual',
                            formula1=str(min_val), allow_blank=True)
        dv.error = f'Value must be >= {min_val}.'
    elif max_val is not None:
        dv = DataValidation(type='whole', operator='lessThanOrEqual',
                            formula1=str(max_val), allow_blank=True)
        dv.error = f'Value must be <= {max_val}.'
    else:
        dv = DataValidation(type='whole', allow_blank=True)

    dv.errorTitle = 'Invalid Number'
    ws.add_data_validation(dv)
    dv.add(cell_range)


# ---------------------------------------------------------------------------
# Utilities
# ---------------------------------------------------------------------------

def col_letter(n):
    """Convert column number to letter(s). 1→A, 26→Z, 27→AA.

    Args:
        n: Column number (1-indexed).

    Returns:
        Column letter string.
    """
    return get_column_letter(n)


def cell_range(r1, c1, r2, c2):
    """Build a range string from row/col numbers.

    Args:
        r1: Start row (1-indexed).
        c1: Start column (1-indexed).
        r2: End row.
        c2: End column.

    Returns:
        Range string like 'B2:D10'.
    """
    return f'{get_column_letter(c1)}{r1}:{get_column_letter(c2)}{r2}'


def merge_and_center(ws, range_str, value=None, font=None, fill=None):
    """Merge cells and center content.

    Args:
        ws: Worksheet object.
        range_str: Range string like 'A1:D1'.
        value: Value to set in the merged cell.
        font: Font object (optional).
        fill: PatternFill object (optional).
    """
    ws.merge_cells(range_str)
    # Get the top-left cell
    from openpyxl.utils.cell import range_boundaries
    min_col, min_row, _, _ = range_boundaries(range_str)
    cell = ws.cell(row=min_row, column=min_col)
    if value is not None:
        cell.value = value
    cell.alignment = Alignment(horizontal='center', vertical='center')
    if font:
        cell.font = font
    if fill:
        cell.fill = fill


def apply_border(ws, cell_range, style='thin'):
    """Apply borders to all cells in a range.

    Args:
        ws: Worksheet object.
        cell_range: Range string like 'A1:D10'.
        style: Border style — 'thin', 'medium', 'thick', 'double',
               'dotted', 'dashed'.
    """
    side = Side(style=style, color='000000')
    border = Border(left=side, right=side, top=side, bottom=side)
    for row in ws[cell_range]:
        if not isinstance(row, tuple):
            row = (row,)
        for cell in row:
            cell.border = border


def set_cell_style(ws, cell_range, bold=None, italic=None, font_color=None,
                   bg_color=None, number_format=None, font_size=None,
                   horizontal=None, vertical=None, wrap_text=None):
    """Apply styles to all cells in a range.

    Args:
        ws: Worksheet object.
        cell_range: Range string like 'A1:D10'.
        bold: Whether bold (or None to leave unchanged).
        italic: Whether italic.
        font_color: Hex font color.
        bg_color: Hex background fill color.
        number_format: Number format string.
        font_size: Font size in points.
        horizontal: Horizontal alignment ('left', 'center', 'right').
        vertical: Vertical alignment ('top', 'center', 'bottom').
        wrap_text: Whether to wrap text.
    """
    for row in ws[cell_range]:
        if not isinstance(row, tuple):
            row = (row,)
        for cell in row:
            # Build new font from existing
            if bold is not None or italic is not None or font_color or font_size:
                old = cell.font
                new_kwargs = {
                    'name': old.name,
                    'size': font_size if font_size else old.size,
                    'bold': bold if bold is not None else old.bold,
                    'italic': italic if italic is not None else old.italic,
                    'color': font_color if font_color else old.color,
                }
                cell.font = Font(**new_kwargs)

            if bg_color:
                cell.fill = PatternFill('solid', fgColor=bg_color)

            if number_format:
                cell.number_format = number_format

            if horizontal or vertical or wrap_text is not None:
                old_align = cell.alignment
                cell.alignment = Alignment(
                    horizontal=horizontal or old_align.horizontal,
                    vertical=vertical or old_align.vertical,
                    wrap_text=wrap_text if wrap_text is not None else old_align.wrap_text,
                )


# ---------------------------------------------------------------------------
# Document Editing
# ---------------------------------------------------------------------------

def edit_workbook(input_path, output_path, edits):
    """Edit an existing workbook with high-level operations.

    Args:
        input_path: Path to existing .xlsx file.
        output_path: Path for the modified .xlsx file.
        edits: List of edit operation dicts. Each has a 'type' key:
            - 'replace_value': Replace a cell value.
              Keys: sheet, cell, value
            - 'add_row': Insert a row after a given position.
              Keys: sheet, after (row number), data (list)
            - 'delete_row': Delete a row.
              Keys: sheet, row (row number)
            - 'add_sheet': Add a new worksheet.
              Keys: name
            - 'update_style': Apply styles to a range.
              Keys: sheet, range, bold, fill, font_color, number_format,
                    border, font_size

    Returns:
        Dict with 'edits_applied' count.
    """
    wb = load_workbook(input_path)
    edits_applied = 0

    for edit in edits:
        edit_type = edit.get('type', '')

        if edit_type == 'replace_value':
            sheet_name = edit.get('sheet')
            ws = wb[sheet_name] if sheet_name and sheet_name in wb.sheetnames else wb.active
            cell_ref = edit.get('cell', 'A1')
            ws[cell_ref] = edit.get('value')
            edits_applied += 1

        elif edit_type == 'add_row':
            sheet_name = edit.get('sheet')
            ws = wb[sheet_name] if sheet_name and sheet_name in wb.sheetnames else wb.active
            after = edit.get('after', ws.max_row)
            ws.insert_rows(after + 1)
            data = edit.get('data', [])
            for j, val in enumerate(data):
                ws.cell(row=after + 1, column=j + 1, value=val)
            edits_applied += 1

        elif edit_type == 'delete_row':
            sheet_name = edit.get('sheet')
            ws = wb[sheet_name] if sheet_name and sheet_name in wb.sheetnames else wb.active
            row_num = edit.get('row', 1)
            ws.delete_rows(row_num)
            edits_applied += 1

        elif edit_type == 'add_sheet':
            name = edit.get('name', 'NewSheet')
            wb.create_sheet(title=name)
            edits_applied += 1

        elif edit_type == 'update_style':
            sheet_name = edit.get('sheet')
            ws = wb[sheet_name] if sheet_name and sheet_name in wb.sheetnames else wb.active
            rng = edit.get('range', 'A1')
            set_cell_style(
                ws, rng,
                bold=edit.get('bold'),
                italic=edit.get('italic'),
                font_color=edit.get('font_color'),
                bg_color=edit.get('fill'),
                number_format=edit.get('number_format'),
                font_size=edit.get('font_size'),
            )
            if edit.get('border'):
                apply_border(ws, rng, style=edit.get('border', 'thin'))
            edits_applied += 1

    wb.save(output_path)
    return {'edits_applied': edits_applied}
