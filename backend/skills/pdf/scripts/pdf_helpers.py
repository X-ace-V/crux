"""
pdf_helpers.py — Utility library for professional PDF document creation.

Provides helper functions for operations that are tedious or error-prone
with raw reportlab: document setup, cover pages, table of contents,
headers/footers, page numbers, watermarks, styled tables, charts,
images, hyperlinks, bookmarks, forms, shapes, barcodes, multi-column
layouts, and more.

Usage:
    import sys
    sys.path.insert(0, '<path-to-skills/pdf/scripts>')
    from pdf_helpers import PDFDocument
"""

import os
import io
import re
import sys
import copy
import math
from datetime import datetime

from reportlab.lib import colors
from reportlab.lib.pagesizes import letter, A4, A3, A5, legal, landscape, portrait
from reportlab.lib.units import inch, cm, mm, pica
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.enums import TA_LEFT, TA_CENTER, TA_RIGHT, TA_JUSTIFY
from reportlab.platypus import (
    SimpleDocTemplate, BaseDocTemplate, Frame, PageTemplate,
    Paragraph, Spacer, PageBreak, KeepTogether, CondPageBreak,
    Table, TableStyle, Image, HRFlowable, ListFlowable, ListItem,
    NextPageTemplate, FrameBreak,
)
from reportlab.platypus.tableofcontents import TableOfContents
from reportlab.graphics.shapes import Drawing, Rect, Circle, Ellipse, Line, String, Polygon, Wedge
from reportlab.graphics.charts.barcharts import VerticalBarChart, HorizontalBarChart
from reportlab.graphics.charts.lineplots import LinePlot
from reportlab.graphics.charts.piecharts import Pie
from reportlab.graphics import renderPDF
from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib.validators import Auto

# Optional hyphenation — dramatically reduces the loose word spacing ("rivers")
# that justified text otherwise produces at narrow measures. Degrades gracefully
# when pyphen is not installed (reportlab simply skips hyphenation).
try:
    import pyphen as _pyphen  # noqa: F401
    _HYPHENATION_LANG = 'en_US'
except Exception:
    _HYPHENATION_LANG = None


# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------

PAGE_SIZES = {
    'letter': letter,
    'a4': A4,
    'a3': A3,
    'a5': A5,
    'legal': legal,
}

ALIGNMENTS = {
    'left': TA_LEFT,
    'center': TA_CENTER,
    'right': TA_RIGHT,
    'justify': TA_JUSTIFY,
}


def _parse_color(color_val):
    """Convert a color value to a reportlab Color object.

    Supports:
        - Hex string: '1F3864', '#1F3864'
        - Named color: 'red', 'blue', etc.
        - RGB tuple: (0.12, 0.22, 0.39)
        - reportlab Color object (passthrough)
    """
    if color_val is None:
        return None
    if isinstance(color_val, colors.Color):
        return color_val
    if isinstance(color_val, (list, tuple)) and len(color_val) >= 3:
        return colors.Color(color_val[0], color_val[1], color_val[2],
                            alpha=color_val[3] if len(color_val) > 3 else 1)
    if isinstance(color_val, str):
        color_val = color_val.strip().lstrip('#')
        # Try named color
        named = getattr(colors, color_val, None)
        if named is not None and isinstance(named, colors.Color):
            return named
        # Hex
        if len(color_val) == 6:
            r = int(color_val[0:2], 16) / 255.0
            g = int(color_val[2:4], 16) / 255.0
            b = int(color_val[4:6], 16) / 255.0
            return colors.Color(r, g, b)
        if len(color_val) == 8:
            r = int(color_val[0:2], 16) / 255.0
            g = int(color_val[2:4], 16) / 255.0
            b = int(color_val[4:6], 16) / 255.0
            a = int(color_val[6:8], 16) / 255.0
            return colors.Color(r, g, b, alpha=a)
    return colors.black


def _blend(c1, c2, t):
    """Linearly blend two reportlab colors: t=0 -> c1, t=1 -> c2."""
    c1 = _parse_color(c1)
    c2 = _parse_color(c2)
    return colors.Color(
        c1.red + (c2.red - c1.red) * t,
        c1.green + (c2.green - c1.green) * t,
        c1.blue + (c2.blue - c1.blue) * t,
    )


def _get_page_size(name, orient='portrait'):
    """Get a page size tuple by name and orientation."""
    size = PAGE_SIZES.get(name.lower(), letter)
    if orient == 'landscape':
        return landscape(size)
    return size


def _escape_amp(text):
    """Escape bare '&' for use in Paragraph XML without double-escaping entities."""
    return re.sub(r'&(?!amp;|lt;|gt;|quot;|apos;|#)', '&amp;', str(text))


def _warn(message):
    """Emit a non-fatal warning to stderr (keeps stdout clean for the PDF path)."""
    print(f'Warning: {message}', file=sys.stderr)


# ---------------------------------------------------------------------------
# Watermark & Header/Footer canvas handler
# ---------------------------------------------------------------------------

def _make_numbered_canvas(footer_font, footer_font_size, plain_front_pages):
    """Build a Canvas subclass that draws 'Page X of Y' once the total page
    count is known (a single deferred pass), so the footer is actually honest
    rather than showing 'Page X' with no total.
    """

    class _NumberedCanvas(canvas.Canvas):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, **kwargs)
            self._saved_states = []

        def showPage(self):
            self._saved_states.append(dict(self.__dict__))
            self._startPage()

        def save(self):
            total = len(self._saved_states)
            for idx, state in enumerate(self._saved_states, start=1):
                self.__dict__.update(state)
                if idx > plain_front_pages:
                    self._draw_page_x_of_y(idx, total)
                super().showPage()
            super().save()

        def _draw_page_x_of_y(self, page, total):
            self.saveState()
            width, _ = self._pagesize
            self.setFont(footer_font, footer_font_size)
            self.setFillColor(colors.Color(0.5, 0.5, 0.5))
            self.drawCentredString(width / 2, 0.4 * inch, f'Page {page} of {total}')
            self.restoreState()

    return _NumberedCanvas


class _DocTemplate(BaseDocTemplate):
    """Custom document template with header/footer/watermark support."""

    def __init__(self, filename, **kwargs):
        self._header_text = kwargs.pop('header_text', None)
        self._footer_text = kwargs.pop('footer_text', None)
        self._footer_type = kwargs.pop('footer_type', None)  # 'page_number', 'page_x_of_y', 'text'
        self._watermark_text = kwargs.pop('watermark_text', None)
        self._watermark_color = kwargs.pop('watermark_color', colors.Color(0.85, 0.85, 0.85, alpha=0.3))
        self._watermark_size = kwargs.pop('watermark_font_size', 60)
        self._header_font = kwargs.pop('header_font', 'Helvetica')
        self._header_font_size = kwargs.pop('header_font_size', 9)
        self._footer_font = kwargs.pop('footer_font', 'Helvetica')
        self._footer_font_size = kwargs.pop('footer_font_size', 9)
        # Number of leading pages (cover / TOC) that should NOT show the running
        # header and footer — front matter is kept clean, like a real document.
        self._plain_front_pages = kwargs.pop('plain_front_pages', 0)
        self._on_page_callbacks = []
        self._toc_entries = []
        self._heading_count = 0

        super().__init__(filename, **kwargs)

    def afterFlowable(self, flowable):
        """Track headings for TOC and bookmarks."""
        if isinstance(flowable, Paragraph):
            style_name = flowable.style.name
            text = flowable.getPlainText()
            level = None
            if style_name == 'Heading1':
                level = 0
            elif style_name == 'Heading2':
                level = 1
            elif style_name == 'Heading3':
                level = 2

            if level is not None:
                self._heading_count += 1
                # Use deterministic key so TOC converges across multiBuild passes
                key = f'h{level}_{text[:40].replace(" ", "_")}'
                self._toc_entries.append((level, text, self.page))
                self.canv.bookmarkPage(key)
                self.canv.addOutlineEntry(text, key, level=level)
                # Notify the TOC flowable so it populates entries
                self.notify('TOCEntry', (level, text, self.page, key))

    def _draw_header_footer(self, canv, doc):
        """Draw header, footer, and watermark on every page."""
        canv.saveState()
        width, height = doc.pagesize

        # Watermark
        if self._watermark_text:
            canv.saveState()
            canv.setFont('Helvetica', self._watermark_size)
            canv.setFillColor(self._watermark_color)
            canv.translate(width / 2, height / 2)
            canv.rotate(45)
            canv.drawCentredString(0, 0, self._watermark_text)
            canv.restoreState()

        # Front matter (cover, TOC) gets no running header/footer.
        if canv.getPageNumber() <= self._plain_front_pages:
            canv.restoreState()
            return

        # Header
        if self._header_text:
            canv.setFont(self._header_font, self._header_font_size)
            canv.setFillColor(colors.Color(0.5, 0.5, 0.5))
            canv.drawCentredString(width / 2, height - 0.4 * inch, self._header_text)

        # Footer
        if self._footer_type == 'page_number':
            canv.setFont(self._footer_font, self._footer_font_size)
            canv.setFillColor(colors.Color(0.5, 0.5, 0.5))
            canv.drawCentredString(width / 2, 0.4 * inch, str(canv.getPageNumber()))
        elif self._footer_type == 'page_x_of_y':
            # Drawn by the numbered canvas (needs the total page count), not here.
            pass
        elif self._footer_type == 'text' and self._footer_text:
            canv.setFont(self._footer_font, self._footer_font_size)
            canv.setFillColor(colors.Color(0.5, 0.5, 0.5))
            canv.drawCentredString(width / 2, 0.4 * inch, self._footer_text)

        canv.restoreState()


# ---------------------------------------------------------------------------
# PDFDocument — main builder class
# ---------------------------------------------------------------------------

class PDFDocument:
    """High-level PDF document builder.

    Provides a fluent API for building professional PDF documents
    without dealing with low-level reportlab details.

    Usage:
        doc = PDFDocument('output.pdf')
        doc.set_style(font='Helvetica', font_size=11)
        doc.add_heading('My Report', level=1)
        doc.add_paragraph('Hello, world!')
        doc.build()
    """

    def __init__(self, output_path, page_size='letter', orientation='portrait',
                 margins=None, title='', author='', subject=''):
        self.output_path = output_path
        self.page_size = _get_page_size(page_size, orientation)
        self.orientation = orientation
        self.title = title
        self.author = author
        self.subject = subject
        self._story = []
        self._styles = getSampleStyleSheet()
        self._custom_styles = {}
        self._toc = None
        self._header_text = None
        self._footer_type = None
        self._footer_text = None
        self._watermark_text = None
        self._watermark_color = colors.Color(0.85, 0.85, 0.85, alpha=0.3)
        self._watermark_font_size = 60
        self._has_cover = False
        self._metadata = {'title': title, 'author': author, 'subject': subject}

        # Default margins
        if margins is None:
            self._margins = {'top': 0.75 * inch, 'bottom': 0.75 * inch,
                             'left': 0.75 * inch, 'right': 0.75 * inch}
        elif isinstance(margins, (int, float)):
            m = margins * inch
            self._margins = {'top': m, 'bottom': m, 'left': m, 'right': m}
        elif isinstance(margins, dict):
            self._margins = {
                'top': margins.get('top', 0.75) * inch,
                'bottom': margins.get('bottom', 0.75) * inch,
                'left': margins.get('left', 0.75) * inch,
                'right': margins.get('right', 0.75) * inch,
            }
        else:
            self._margins = {'top': 0.75 * inch, 'bottom': 0.75 * inch,
                             'left': 0.75 * inch, 'right': 0.75 * inch}

        self._configure_default_styles()

    def _configure_default_styles(self):
        """Set up default paragraph styles."""
        self._styles['Normal'].fontSize = 11
        self._styles['Normal'].leading = 14
        self._styles['Normal'].spaceAfter = 6

        for level, (size, leading, space_before) in enumerate([
            (24, 28, 18), (18, 22, 14), (15, 18, 12), (13, 16, 10), (11, 14, 8)
        ]):
            name = 'Title' if level == 0 else f'Heading{level}'
            if name in self._styles:
                self._styles[name].fontSize = size
                self._styles[name].leading = leading
                self._styles[name].spaceBefore = space_before
                self._styles[name].spaceAfter = 6

    # -------------------------------------------------------------------
    # Document-wide settings
    # -------------------------------------------------------------------

    def set_style(self, font='Helvetica', font_size=11, font_color=None,
                  heading_font=None, heading_color=None, line_spacing=None):
        """Apply consistent fonts, sizes, and colors to the document.

        Args:
            font: Body font name.
            font_size: Body font size in pt.
            font_color: Body text color (hex string or named color).
            heading_font: Heading font (defaults to body font).
            heading_color: Heading text color.
            line_spacing: Line spacing in pt (leading).
        """
        heading_font = heading_font or font
        fc = _parse_color(font_color) if font_color else colors.black
        hc = _parse_color(heading_color) if heading_color else colors.HexColor('#1F3864')

        self._styles['Normal'].fontName = font
        self._styles['Normal'].fontSize = font_size
        self._styles['Normal'].textColor = fc
        self._styles['Normal'].spaceAfter = font_size * 0.7
        if line_spacing:
            self._styles['Normal'].leading = line_spacing
        else:
            self._styles['Normal'].leading = font_size * 1.4
        if _HYPHENATION_LANG:
            self._styles['Normal'].hyphenationLang = _HYPHENATION_LANG

        # Distinct visual weight per level: the title and H1 carry the full accent
        # color; H2 keeps it; H3 drops to a muted tone so the hierarchy reads at a
        # glance. space_before opens breathing room above each section.
        muted = _blend(hc, colors.white, 0.35)
        heading_specs = {
            0: (26, hc, 22),
            1: (19, hc, 20),
            2: (14, hc, 15),
            3: (12, muted, 11),
            4: (11, muted, 9),
        }
        for level, (size, color, space_before) in heading_specs.items():
            name = 'Title' if level == 0 else f'Heading{level}'
            if name in self._styles:
                self._styles[name].fontName = heading_font + '-Bold' if level > 0 else heading_font
                self._styles[name].fontSize = size
                self._styles[name].textColor = color
                self._styles[name].leading = size * 1.15
                self._styles[name].spaceBefore = space_before
                self._styles[name].spaceAfter = size * 0.35
                # A heading must never be stranded at the foot of a page.
                if level > 0:
                    self._styles[name].keepWithNext = 1

    def set_header(self, text):
        """Set header text displayed on every page."""
        self._header_text = text

    def set_footer(self, footer_type='page_x_of_y', text=None):
        """Set footer configuration.

        Args:
            footer_type: 'page_number', 'page_x_of_y', or 'text'.
            text: Custom footer text (only used when footer_type='text').
        """
        self._footer_type = footer_type
        self._footer_text = text

    def set_watermark(self, text, color=None, font_size=60):
        """Set watermark text displayed diagonally on every page.

        Args:
            text: Watermark text (e.g., 'DRAFT', 'CONFIDENTIAL').
            color: Watermark color (default: light gray with 30% opacity).
            font_size: Watermark font size.
        """
        self._watermark_text = text
        if color:
            self._watermark_color = _parse_color(color)
        self._watermark_font_size = font_size

    # -------------------------------------------------------------------
    # Content: Text
    # -------------------------------------------------------------------

    def add_heading(self, text, level=1, align='left', color=None, bookmark=None):
        """Add a heading.

        Args:
            text: Heading text. Supports basic HTML: <b>, <i>, <u>, <br/>.
            level: Heading level (1-4). 0 = title.
            align: 'left', 'center', 'right'.
            color: Override heading color.
            bookmark: Optional bookmark name for linking.
        """
        style_name = 'Title' if level == 0 else f'Heading{level}'
        style = copy.deepcopy(self._styles[style_name])
        style.alignment = ALIGNMENTS.get(align, TA_LEFT)
        if color:
            style.textColor = _parse_color(color)

        text = _escape_amp(text)
        if bookmark:
            text = f'<a name="{bookmark}"/>{text}'
        self._story.append(Paragraph(text, style))

        # Level-1 sections get a thin underline rule, mirroring the accent color,
        # to visually anchor the top of each section. It travels with the heading
        # (keepWithNext) so it never separates from the text that follows.
        if level == 1:
            rule = HRFlowable(
                width='100%', thickness=0.75,
                color=_blend(style.textColor, colors.white, 0.45),
                spaceBefore=2, spaceAfter=6,
            )
            rule.keepWithNext = 1
            self._story.append(rule)

    def add_paragraph(self, text, align='left', indent=0, style=None,
                      font=None, font_size=None, color=None, bold=False,
                      italic=False, space_before=None, space_after=None):
        """Add a paragraph of text.

        Args:
            text: Paragraph text. Supports HTML tags: <b>, <i>, <u>, <br/>,
                  <a href="url">link</a>, <font color="...">text</font>.
            align: 'left', 'center', 'right', 'justify'.
            indent: Left indent in inches.
            style: Custom style name (previously created with add_custom_style).
            font: Override font name.
            font_size: Override font size.
            color: Override text color.
            bold: Wrap entire text in <b> tags.
            italic: Wrap entire text in <i> tags.
            space_before: Space before paragraph in pt.
            space_after: Space after paragraph in pt.
        """
        if style and style in self._custom_styles:
            para_style = copy.deepcopy(self._custom_styles[style])
        else:
            para_style = copy.deepcopy(self._styles['Normal'])

        # Justified text at a narrow measure needs hyphenation to avoid ugly
        # loose spacing ("rivers"). When hyphenation isn't available, fall back
        # to left alignment, which keeps even word spacing and reads cleaner.
        resolved_align = align
        if align == 'justify' and not _HYPHENATION_LANG:
            resolved_align = 'left'
        para_style.alignment = ALIGNMENTS.get(resolved_align, TA_LEFT)
        if indent:
            para_style.leftIndent = indent * inch
        if font:
            para_style.fontName = font
        if font_size:
            para_style.fontSize = font_size
            para_style.leading = font_size * 1.3
        if color:
            para_style.textColor = _parse_color(color)
        if space_before is not None:
            para_style.spaceBefore = space_before
        if space_after is not None:
            para_style.spaceAfter = space_after

        text = _escape_amp(text)
        if bold:
            text = f'<b>{text}</b>'
        if italic:
            text = f'<i>{text}</i>'

        self._story.append(Paragraph(text, para_style))

    def add_preformatted(self, text, font='Courier', font_size=9, bg_color='F5F5F5'):
        """Add a preformatted code block.

        Args:
            text: Code/preformatted text.
            font: Monospace font name.
            font_size: Font size.
            bg_color: Background color hex.
        """
        style = ParagraphStyle(
            'Code',
            parent=self._styles['Normal'],
            fontName=font,
            fontSize=font_size,
            leading=font_size * 1.4,
            backColor=_parse_color(bg_color),
            leftIndent=12,
            rightIndent=12,
            spaceBefore=6,
            spaceAfter=6,
            borderPadding=8,
        )
        # Escape HTML and preserve whitespace
        text = text.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')
        text = text.replace(' ', '&nbsp;').replace('\n', '<br/>')
        self._story.append(Paragraph(text, style))

    # -------------------------------------------------------------------
    # Content: Lists
    # -------------------------------------------------------------------

    def add_list(self, items, style='bullet', indent=0, font_size=None, color=None):
        """Add a bulleted or numbered list.

        Args:
            items: List of strings, or list of dicts with 'text' and optional 'children'.
            style: 'bullet' or 'number'.
            indent: Additional left indent in inches.
            font_size: Override font size.
            color: Override text color.
        """
        bullet_type = 'bullet' if style == 'bullet' else '1'
        para_style = copy.deepcopy(self._styles['Normal'])
        if font_size:
            para_style.fontSize = font_size
            para_style.leading = font_size * 1.3
        if color:
            para_style.textColor = _parse_color(color)

        list_items = []
        for item in items:
            if isinstance(item, dict):
                text = _escape_amp(item.get('text', ''))
                children = item.get('children', [])
                li = ListItem(Paragraph(text, para_style))
                list_items.append(li)
                if children:
                    # Nested list
                    child_items = [ListItem(Paragraph(_escape_amp(c), para_style)) for c in children]
                    child_list = ListFlowable(child_items, bulletType=bullet_type,
                                              bulletFormat='%s.' if bullet_type == '1' else None,
                                              leftIndent=18)
                    list_items.append(child_list)
            else:
                list_items.append(ListItem(Paragraph(_escape_amp(item), para_style)))

        lf = ListFlowable(list_items, bulletType=bullet_type,
                           bulletFormat='%s.' if bullet_type == '1' else None,
                           bulletFontName=para_style.fontName,
                           leftIndent=(indent * inch) + 18,
                           bulletColor=para_style.textColor,
                           spaceBefore=4, spaceAfter=6, bulletDedent=14)
        self._story.append(lf)

    # -------------------------------------------------------------------
    # Content: Tables
    # -------------------------------------------------------------------

    def add_table(self, headers, rows, header_bg='2B579A', header_fg='FFFFFF',
                  stripe_bg='F2F2F2', col_widths=None, align='left',
                  font_size=9, border_color='CCCCCC'):
        """Add a professionally styled table.

        Args:
            headers: List of header strings.
            rows: List of lists (row data). Cells can be strings or numbers.
            header_bg: Header background color.
            header_fg: Header text color.
            stripe_bg: Alternating row background color.
            col_widths: List of column widths in inches, or None for auto.
            align: Cell text alignment ('left', 'center', 'right').
            font_size: Font size for table text.
            border_color: Table border color.
        """
        hbg = _parse_color(header_bg)
        hfg = _parse_color(header_fg)
        sbg = _parse_color(stripe_bg)
        bc = _parse_color(border_color)

        header_style = ParagraphStyle('TableHeader', parent=self._styles['Normal'],
                                       fontName='Helvetica-Bold', fontSize=font_size,
                                       textColor=hfg, leading=font_size * 1.3)
        cell_style = ParagraphStyle('TableCell', parent=self._styles['Normal'],
                                     fontSize=font_size, leading=font_size * 1.3)

        ta = ALIGNMENTS.get(align, TA_LEFT)
        header_style.alignment = ta
        cell_style.alignment = ta

        # reportlab requires every row to have exactly len(headers) cells or it
        # raises an opaque error at build time. Normalize ragged rows (pad short,
        # truncate long) so the document still builds, and warn about which row.
        ncols = len(headers)
        norm_rows = []
        for idx, row in enumerate(rows):
            row = list(row)
            if len(row) != ncols:
                _warn(f'table row {idx + 1} has {len(row)} cells, expected {ncols} '
                      f'(padding/truncating to fit)')
                if len(row) < ncols:
                    row = row + [''] * (ncols - len(row))
                else:
                    row = row[:ncols]
            norm_rows.append(row)

        data = [[Paragraph(_escape_amp(h), header_style) for h in headers]]
        for row in norm_rows:
            data.append([Paragraph(_escape_amp(cell), cell_style) for cell in row])

        widths = None
        if col_widths:
            widths = [w * inch for w in col_widths]

        table = Table(data, colWidths=widths, repeatRows=1)

        style_cmds = [
            ('BACKGROUND', (0, 0), (-1, 0), hbg),
            ('TEXTCOLOR', (0, 0), (-1, 0), hfg),
            ('FONTNAME', (0, 0), (-1, 0), 'Helvetica-Bold'),
            ('FONTSIZE', (0, 0), (-1, -1), font_size),
            ('BOTTOMPADDING', (0, 0), (-1, 0), 8),
            ('TOPPADDING', (0, 0), (-1, 0), 8),
            ('BOTTOMPADDING', (0, 1), (-1, -1), 5),
            ('TOPPADDING', (0, 1), (-1, -1), 5),
            ('LEFTPADDING', (0, 0), (-1, -1), 8),
            ('RIGHTPADDING', (0, 0), (-1, -1), 8),
            ('GRID', (0, 0), (-1, -1), 0.5, bc),
            ('VALIGN', (0, 0), (-1, -1), 'TOP'),
        ]

        # Alternating row colors
        for i in range(1, len(data)):
            if i % 2 == 0:
                style_cmds.append(('BACKGROUND', (0, i), (-1, i), sbg))

        table.setStyle(TableStyle(style_cmds))
        self._story.append(table)
        self._story.append(Spacer(1, 6))

    def add_key_value_table(self, data, key_width=2.0, value_width=4.0,
                             key_bold=True, border=False):
        """Add a key-value pair table (e.g., for metadata, form fields).

        Args:
            data: List of (key, value) tuples or dict.
            key_width: Key column width in inches.
            value_width: Value column width in inches.
            key_bold: Whether to bold the keys.
            border: Whether to show borders.
        """
        if isinstance(data, dict):
            data = list(data.items())

        key_style = ParagraphStyle('KVKey', parent=self._styles['Normal'],
                                    fontName='Helvetica-Bold' if key_bold else 'Helvetica',
                                    fontSize=10)
        val_style = ParagraphStyle('KVVal', parent=self._styles['Normal'], fontSize=10)

        table_data = []
        for k, v in data:
            table_data.append([Paragraph(_escape_amp(k), key_style),
                               Paragraph(_escape_amp(v), val_style)])

        table = Table(table_data, colWidths=[key_width * inch, value_width * inch])
        style_cmds = [
            ('VALIGN', (0, 0), (-1, -1), 'TOP'),
            ('TOPPADDING', (0, 0), (-1, -1), 4),
            ('BOTTOMPADDING', (0, 0), (-1, -1), 4),
            ('LEFTPADDING', (0, 0), (-1, -1), 6),
            ('RIGHTPADDING', (0, 0), (-1, -1), 6),
        ]
        if border:
            style_cmds.append(('GRID', (0, 0), (-1, -1), 0.5, colors.Color(0.8, 0.8, 0.8)))

        table.setStyle(TableStyle(style_cmds))
        self._story.append(table)

    # -------------------------------------------------------------------
    # Content: Images
    # -------------------------------------------------------------------

    def add_image(self, path, width=None, height=None, align='center', caption=None):
        """Add an image.

        Args:
            path: Path to image file (PNG, JPEG, GIF). SVG is not supported by
                  reportlab's raster Image and will fail to embed.
            width: Image width in inches (None = auto).
            height: Image height in inches (None = auto).
            align: 'left', 'center', 'right'.
            caption: Optional caption text below the image.
        """
        # Auto-fit within the usable page area so a large image never triggers
        # reportlab's "Flowable too large" LayoutError. Aspect ratio preserved.
        from reportlab.lib.utils import ImageReader

        page_w, page_h = self.page_size
        avail_w = page_w - self._margins['left'] - self._margins['right']
        avail_h = page_h - self._margins['top'] - self._margins['bottom']
        if caption:
            avail_h -= 0.5 * inch  # keep room for the caption on the same page

        # Natural pixel size → aspect ratio (best-effort; SVG/unknown → skip)
        try:
            nat_w, nat_h = ImageReader(path).getSize()
            aspect = (nat_h / nat_w) if nat_w else None
        except Exception:
            nat_w = nat_h = aspect = None

        w = width * inch if width else None
        h = height * inch if height else None

        # Fill in a missing dimension from the aspect ratio
        if w and not h and aspect:
            h = w * aspect
        elif h and not w and aspect:
            w = h / aspect
        elif not w and not h:
            if nat_w and nat_h:
                w, h = float(nat_w), float(nat_h)
            else:
                w = avail_w
                h = avail_w * (aspect or 0.75)

        # Clamp to the usable frame, preserving aspect ratio
        if w and w > avail_w:
            s = avail_w / w
            w *= s
            h = h * s if h else h
        if h and h > avail_h:
            s = avail_h / h
            h *= s
            w = w * s if w else w

        img = Image(path, width=w, height=h)

        if align == 'center':
            img.hAlign = 'CENTER'
        elif align == 'right':
            img.hAlign = 'RIGHT'
        else:
            img.hAlign = 'LEFT'

        self._story.append(img)

        if caption:
            cap_style = ParagraphStyle('Caption', parent=self._styles['Normal'],
                                        fontSize=9, textColor=colors.Color(0.5, 0.5, 0.5),
                                        alignment=ALIGNMENTS.get(align, TA_CENTER),
                                        spaceBefore=4, spaceAfter=8, italic=True)
            self._story.append(Paragraph(caption, cap_style))

    # -------------------------------------------------------------------
    # Content: Charts
    # -------------------------------------------------------------------

    def add_bar_chart(self, categories, datasets, width=5, height=3,
                      title=None, legend_labels=None, chart_colors=None,
                      horizontal=False):
        """Add a bar chart.

        Args:
            categories: List of category labels (x-axis).
            datasets: List of data lists. Each inner list is one series.
            width: Chart width in inches.
            height: Chart height in inches.
            title: Optional chart title.
            legend_labels: List of legend labels for each series.
            chart_colors: List of hex color strings for bars.
            horizontal: If True, use horizontal bar chart.
        """
        d = Drawing(width * inch, height * inch)
        ChartClass = HorizontalBarChart if horizontal else VerticalBarChart
        chart = ChartClass()
        chart.x = 50
        chart.y = 30
        chart.width = (width * inch) - 80
        chart.height = (height * inch) - 60
        chart.data = datasets
        chart.categoryAxis.categoryNames = categories
        chart.categoryAxis.labels.angle = 0
        chart.categoryAxis.labels.fontSize = 8
        chart.valueAxis.labels.fontSize = 8

        default_colors = ['4472C4', 'ED7D31', 'A5A5A5', 'FFC000', '5B9BD5', '70AD47']
        chart_colors = chart_colors or default_colors

        for i, dataset in enumerate(datasets):
            color_hex = chart_colors[i % len(chart_colors)]
            chart.bars[i].fillColor = _parse_color(color_hex)

        d.add(chart)

        if title:
            d.add(String(d.width / 2, d.height - 12, title,
                          textAnchor='middle', fontSize=10, fontName='Helvetica-Bold'))

        self._story.append(d)
        self._story.append(Spacer(1, 6))

    def add_line_chart(self, x_data, y_datasets, width=5, height=3,
                       title=None, legend_labels=None, line_colors=None):
        """Add a line chart.

        Args:
            x_data: List of x-axis values (numbers or strings).
                    Strings are auto-converted to numeric indices with labels.
            y_datasets: List of y-value lists. Each inner list is one series.
            width: Chart width in inches.
            height: Chart height in inches.
            title: Optional chart title.
            legend_labels: List of legend labels.
            line_colors: List of hex color strings.
        """
        d = Drawing(width * inch, height * inch)
        chart = LinePlot()
        chart.x = 50
        chart.y = 30
        chart.width = (width * inch) - 80
        chart.height = (height * inch) - 60

        # LinePlot requires numeric x-values. If strings are provided
        # (e.g., month names), convert to indices and set custom tick labels.
        x_labels = None
        numeric_x = []
        for val in x_data:
            if isinstance(val, (int, float)):
                numeric_x.append(float(val))
            else:
                # String labels — use indices
                x_labels = [str(v) for v in x_data]
                numeric_x = list(range(len(x_data)))
                break

        # Ensure all y-values are also numeric
        clean_y = []
        for y_vals in y_datasets:
            clean_y.append([float(v) for v in y_vals])

        # zip() would silently drop points when a series length differs from the
        # x-axis length. Warn so the mismatch isn't invisible in the output.
        for i, y_vals in enumerate(clean_y):
            if len(y_vals) != len(numeric_x):
                _warn(f'line_chart series {i + 1} has {len(y_vals)} points but '
                      f'x_data has {len(numeric_x)} (plotting the first '
                      f'{min(len(y_vals), len(numeric_x))})')

        chart.data = [list(zip(numeric_x, y_vals)) for y_vals in clean_y]

        default_colors = ['4472C4', 'ED7D31', 'A5A5A5', 'FFC000']
        line_colors = line_colors or default_colors

        for i in range(len(clean_y)):
            chart.lines[i].strokeColor = _parse_color(line_colors[i % len(line_colors)])
            chart.lines[i].strokeWidth = 2

        chart.xValueAxis.labels.fontSize = 8
        chart.yValueAxis.labels.fontSize = 8

        # Apply string labels to x-axis if we converted from strings
        if x_labels:
            chart.xValueAxis.valueMin = 0
            chart.xValueAxis.valueMax = len(x_labels) - 1
            chart.xValueAxis.valueStep = 1
            chart.xValueAxis.labelTextFormat = lambda val, labels=x_labels: (
                labels[int(round(val))] if 0 <= int(round(val)) < len(labels) else ''
            )
            # Angle labels if many categories
            if len(x_labels) > 6:
                chart.xValueAxis.labels.angle = 30
                chart.xValueAxis.labels.dy = -10

        d.add(chart)

        if title:
            d.add(String(d.width / 2, d.height - 12, title,
                          textAnchor='middle', fontSize=10, fontName='Helvetica-Bold'))

        self._story.append(d)
        self._story.append(Spacer(1, 6))

    def add_pie_chart(self, labels, data, width=4, height=3,
                      title=None, chart_colors=None):
        """Add a pie chart.

        Args:
            labels: List of slice labels.
            data: List of numeric values.
            width: Chart width in inches.
            height: Chart height in inches.
            title: Optional chart title.
            chart_colors: List of hex color strings.
        """
        d = Drawing(width * inch, height * inch)
        pie = Pie()
        pie.x = 30
        pie.y = 20
        pie.width = min((width * inch) - 60, (height * inch) - 50)
        pie.height = pie.width
        pie.data = data
        pie.labels = labels

        default_colors = ['4472C4', 'ED7D31', 'A5A5A5', 'FFC000', '5B9BD5', '70AD47']
        chart_colors = chart_colors or default_colors

        for i in range(len(data)):
            pie.slices[i].fillColor = _parse_color(chart_colors[i % len(chart_colors)])
            pie.slices[i].strokeWidth = 0.5
            pie.slices[i].strokeColor = colors.white

        pie.sideLabels = True
        pie.slices.fontSize = 8

        d.add(pie)

        if title:
            d.add(String(d.width / 2, d.height - 12, title,
                          textAnchor='middle', fontSize=10, fontName='Helvetica-Bold'))

        self._story.append(d)
        self._story.append(Spacer(1, 6))

    # -------------------------------------------------------------------
    # Content: Shapes & Drawing
    # -------------------------------------------------------------------

    def add_drawing(self, shapes, width=4, height=3):
        """Add a custom drawing with shapes.

        Args:
            shapes: List of shape dicts. Each dict has a 'type' key:
                - rect: x, y, width, height, fill, stroke
                - circle: cx, cy, r, fill, stroke
                - ellipse: cx, cy, rx, ry, fill, stroke
                - line: x1, y1, x2, y2, stroke, stroke_width
                - text: x, y, text, font_size, color, anchor
            width: Drawing width in inches.
            height: Drawing height in inches.
        """
        d = Drawing(width * inch, height * inch)
        for s in shapes:
            shape_type = s.get('type', '')
            if shape_type == 'rect':
                r = Rect(s.get('x', 0), s.get('y', 0),
                         s.get('width', 50), s.get('height', 30))
                if 'fill' in s:
                    r.fillColor = _parse_color(s['fill'])
                if 'stroke' in s:
                    r.strokeColor = _parse_color(s['stroke'])
                d.add(r)
            elif shape_type == 'circle':
                c = Circle(s.get('cx', 50), s.get('cy', 50), s.get('r', 25))
                if 'fill' in s:
                    c.fillColor = _parse_color(s['fill'])
                if 'stroke' in s:
                    c.strokeColor = _parse_color(s['stroke'])
                d.add(c)
            elif shape_type == 'ellipse':
                e = Ellipse(s.get('cx', 50), s.get('cy', 50),
                            s.get('rx', 40), s.get('ry', 25))
                if 'fill' in s:
                    e.fillColor = _parse_color(s['fill'])
                if 'stroke' in s:
                    e.strokeColor = _parse_color(s['stroke'])
                d.add(e)
            elif shape_type == 'line':
                ln = Line(s.get('x1', 0), s.get('y1', 0),
                          s.get('x2', 100), s.get('y2', 100))
                if 'stroke' in s:
                    ln.strokeColor = _parse_color(s['stroke'])
                if 'stroke_width' in s:
                    ln.strokeWidth = s['stroke_width']
                d.add(ln)
            elif shape_type == 'text':
                st = String(s.get('x', 0), s.get('y', 0), s.get('text', ''))
                st.fontSize = s.get('font_size', 10)
                if 'color' in s:
                    st.fillColor = _parse_color(s['color'])
                st.textAnchor = s.get('anchor', 'start')
                d.add(st)

        self._story.append(d)

    # -------------------------------------------------------------------
    # Content: Structure
    # -------------------------------------------------------------------

    def add_page_break(self):
        """Add a page break."""
        self._story.append(PageBreak())

    def add_spacer(self, height=0.25):
        """Add vertical space.

        Args:
            height: Space height in inches.
        """
        self._story.append(Spacer(1, height * inch))

    def add_horizontal_rule(self, color='999999', width='100%', thickness=1):
        """Add a horizontal line.

        Args:
            color: Line color.
            width: Line width (percentage string or inches float).
            thickness: Line thickness in pt.
        """
        self._story.append(HRFlowable(
            width=width,
            thickness=thickness,
            color=_parse_color(color),
            spaceBefore=6,
            spaceAfter=6,
        ))

    def add_keep_together(self, elements_fn):
        """Keep the following elements together on the same page.

        Args:
            elements_fn: Callable that adds elements to a sub-document.
                         Receives a list to append flowables to.
        """
        sub = []
        elements_fn(sub)
        self._story.append(KeepTogether(sub))

    # -------------------------------------------------------------------
    # Cover page
    # -------------------------------------------------------------------

    def add_cover_page(self, title, subtitle=None, author=None, date=None,
                       logo_path=None, logo_width=2.0, title_color='1F3864',
                       bg_color=None):
        """Add a cover/title page.

        Args:
            title: Main document title.
            subtitle: Optional subtitle.
            author: Optional author name.
            date: Optional date string (default: today).
            logo_path: Optional path to logo image.
            logo_width: Logo width in inches.
            title_color: Title text color.
            bg_color: Background color (not commonly used for PDF cover pages).
        """
        tc = _parse_color(title_color)
        self._has_cover = True

        # Vertical push
        self._story.append(Spacer(1, 2 * inch))

        # Logo
        if logo_path and os.path.exists(logo_path):
            img = Image(logo_path, width=logo_width * inch)
            img.hAlign = 'CENTER'
            self._story.append(img)
            self._story.append(Spacer(1, 0.5 * inch))

        # Title
        title_style = ParagraphStyle('CoverTitle', parent=self._styles['Title'],
                                      fontSize=32, leading=38,
                                      alignment=TA_CENTER, textColor=tc)
        self._story.append(Paragraph(title, title_style))

        # Short centered accent rule beneath the title.
        accent_rule = HRFlowable(width='22%', thickness=2, color=tc,
                                 spaceBefore=14, spaceAfter=6)
        accent_rule.hAlign = 'CENTER'
        self._story.append(accent_rule)

        # Subtitle
        if subtitle:
            sub_style = ParagraphStyle('CoverSubtitle', parent=self._styles['Normal'],
                                        fontSize=16, leading=20,
                                        alignment=TA_CENTER,
                                        textColor=colors.Color(0.4, 0.4, 0.4))
            self._story.append(Spacer(1, 0.15 * inch))
            self._story.append(Paragraph(subtitle, sub_style))

        self._story.append(Spacer(1, 1 * inch))

        # Author
        if author:
            auth_style = ParagraphStyle('CoverAuthor', parent=self._styles['Normal'],
                                         fontSize=12, alignment=TA_CENTER,
                                         textColor=colors.Color(0.3, 0.3, 0.3))
            self._story.append(Paragraph(author, auth_style))

        # Date
        date_text = date or datetime.now().strftime('%B %Y')
        date_style = ParagraphStyle('CoverDate', parent=self._styles['Normal'],
                                     fontSize=12, alignment=TA_CENTER,
                                     textColor=colors.Color(0.5, 0.5, 0.5))
        self._story.append(Spacer(1, 0.15 * inch))
        self._story.append(Paragraph(date_text, date_style))

        self._story.append(PageBreak())

    # -------------------------------------------------------------------
    # Table of Contents
    # -------------------------------------------------------------------

    def add_table_of_contents(self, title='Table of Contents', max_level=3):
        """Add a table of contents that auto-populates from headings.

        Note: The TOC requires building the document twice (handled by build()).

        Args:
            title: TOC heading text.
            max_level: Deepest heading level to include.
        """
        toc = TableOfContents()
        toc.levelStyles = [
            ParagraphStyle('TOC1', parent=self._styles['Normal'],
                           fontName='Helvetica-Bold', fontSize=12, leading=16,
                           leftIndent=0, spaceBefore=6),
            ParagraphStyle('TOC2', parent=self._styles['Normal'],
                           fontSize=11, leading=14, leftIndent=18, spaceBefore=3),
            ParagraphStyle('TOC3', parent=self._styles['Normal'],
                           fontSize=10, leading=12, leftIndent=36, spaceBefore=2),
        ][:max_level]
        self._toc = toc

        # Use a non-Heading style for the TOC title to avoid it being
        # captured as a TOC entry (which causes infinite multiBuild loops).
        toc_title_style = ParagraphStyle('TOCTitle', parent=self._styles['Heading1'],
                                          fontSize=18, leading=22, spaceBefore=14,
                                          spaceAfter=6)
        self._story.append(Paragraph(title, toc_title_style))
        self._story.append(toc)
        self._story.append(PageBreak())

    # -------------------------------------------------------------------
    # Custom styles
    # -------------------------------------------------------------------

    def add_custom_style(self, name, font=None, font_size=None, color=None,
                         bold=False, italic=False, alignment='left',
                         space_before=None, space_after=None, bg_color=None,
                         border_padding=None, left_indent=None):
        """Create a reusable custom paragraph style.

        Args:
            name: Style name for later reference.
            font: Font name.
            font_size: Font size.
            color: Text color.
            bold: Bold font.
            italic: Italic font.
            alignment: 'left', 'center', 'right', 'justify'.
            space_before: Space before in pt.
            space_after: Space after in pt.
            bg_color: Background/highlight color.
            border_padding: Padding inside border box.
            left_indent: Left indent in inches.
        """
        style = ParagraphStyle(name, parent=self._styles['Normal'])
        if font:
            fn = font
            if bold:
                fn = font + '-Bold'
            if italic:
                fn = font + '-Oblique' if not bold else font + '-BoldOblique'
            style.fontName = fn
        elif bold:
            style.fontName = 'Helvetica-Bold'
        if font_size:
            style.fontSize = font_size
            style.leading = font_size * 1.3
        if color:
            style.textColor = _parse_color(color)
        style.alignment = ALIGNMENTS.get(alignment, TA_LEFT)
        if space_before is not None:
            style.spaceBefore = space_before
        if space_after is not None:
            style.spaceAfter = space_after
        if bg_color:
            style.backColor = _parse_color(bg_color)
        if border_padding:
            style.borderPadding = border_padding
        if left_indent:
            style.leftIndent = left_indent * inch

        self._custom_styles[name] = style
        return style

    # -------------------------------------------------------------------
    # Bookmarks & Links
    # -------------------------------------------------------------------

    def add_bookmark(self, name, text=''):
        """Add a named bookmark/anchor for internal linking.

        Args:
            name: Bookmark name.
            text: Optional visible text at the bookmark location.
        """
        if text:
            self.add_paragraph(f'<a name="{name}"/>{text}')
        else:
            self._story.append(Paragraph(f'<a name="{name}"/>', self._styles['Normal']))

    # -------------------------------------------------------------------
    # Callout / Alert boxes
    # -------------------------------------------------------------------

    def add_callout(self, text, style='info', title=None):
        """Add a styled callout/alert box.

        Args:
            text: Callout text content.
            style: 'info', 'warning', 'success', 'error', 'note'.
            title: Optional callout title.
        """
        style_map = {
            'info': {'bg': 'E8F0FE', 'border': '4285F4', 'icon': 'i'},
            'warning': {'bg': 'FFF3CD', 'border': 'FFC107', 'icon': '!'},
            'success': {'bg': 'D4EDDA', 'border': '28A745', 'icon': '\u2713'},
            'error': {'bg': 'F8D7DA', 'border': 'DC3545', 'icon': '\u2717'},
            'note': {'bg': 'F0F0F0', 'border': '888888', 'icon': '\u2731'},
        }
        cfg = style_map.get(style, style_map['info'])
        bg = _parse_color(cfg['bg'])
        border = _parse_color(cfg['border'])

        content = ''
        if title:
            content += f'<b>{_escape_amp(title)}</b><br/>'
        content += _escape_amp(text)

        callout_style = ParagraphStyle('Callout', parent=self._styles['Normal'],
                                        backColor=bg, borderColor=border,
                                        borderWidth=1.5, borderPadding=10,
                                        spaceBefore=8, spaceAfter=8,
                                        leftIndent=6, rightIndent=6)
        self._story.append(Paragraph(content, callout_style))

    # -------------------------------------------------------------------
    # Build
    # -------------------------------------------------------------------

    def build(self):
        """Build and save the PDF document.

        Returns:
            The output file path.
        """
        page_w, page_h = self.page_size

        frame = Frame(
            self._margins['left'],
            self._margins['bottom'],
            page_w - self._margins['left'] - self._margins['right'],
            page_h - self._margins['top'] - self._margins['bottom'],
            id='main',
        )

        doc = _DocTemplate(
            self.output_path,
            pagesize=self.page_size,
            title=self.title,
            author=self.author,
            subject=self.subject,
            header_text=self._header_text,
            footer_text=self._footer_text,
            footer_type=self._footer_type,
            watermark_text=self._watermark_text,
            watermark_color=self._watermark_color,
            watermark_font_size=self._watermark_font_size,
            plain_front_pages=1 if self._has_cover else 0,
        )

        template = PageTemplate(
            id='main',
            frames=[frame],
            onPage=doc._draw_header_footer,
        )
        doc.addPageTemplates([template])

        # A 'page_x_of_y' footer needs the total page count, which is only known
        # after layout — draw it via a deferred numbered canvas.
        build_kwargs = {}
        if self._footer_type == 'page_x_of_y':
            build_kwargs['canvasmaker'] = _make_numbered_canvas(
                'Helvetica', 9, 1 if self._has_cover else 0,
            )

        # Build — if TOC exists, we need a multi-pass build
        if self._toc:
            doc.multiBuild(self._story, **build_kwargs)
        else:
            doc.build(self._story, **build_kwargs)

        print(f'Created: {self.output_path}')
        return self.output_path
