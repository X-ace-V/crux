"""
docx_helpers.py — Utility library for professional Word document creation.

Provides helper functions for operations that are tedious or impossible
with raw python-docx: page numbers, TOC fields, watermarks, hyperlinks,
styled tables, cover pages, consistent document styling, bookmarks,
cross-references, field codes, captions, footnotes, content controls,
floating images, text boxes, shapes, math equations, drop caps,
section breaks, custom styles, and tab stops.

Usage:
    import sys
    sys.path.insert(0, '<path-to-skills/docx/scripts>')
    from docx_helpers import set_document_style, add_styled_table, add_page_number_footer
"""

from docx import Document
from docx.shared import Pt, Inches, Cm, RGBColor, Emu
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.section import WD_ORIENT
from docx.enum.style import WD_STYLE_TYPE
from docx.oxml.ns import qn, nsdecls
from docx.oxml import parse_xml
from docx.opc.constants import RELATIONSHIP_TYPE as RT
import copy
import os

from ooxml_schemas import (
    OOXML_NS, _ns_decl, inches_to_emu, inches_to_twips,
    bookmark_start_xml, bookmark_end_xml,
    field_code_xml, caption_paragraph_xml,
    footnotes_part_xml, footnote_content_xml, footnote_reference_xml,
    sdt_checkbox_xml, sdt_dropdown_xml, sdt_text_input_xml, sdt_date_picker_xml,
    floating_image_anchor_xml, text_box_xml as _text_box_xml,
    drawingml_shape_xml, math_fraction_xml, math_superscript_xml,
    math_subscript_xml, math_radical_xml, math_matrix_xml,
    drop_cap_xml, section_break_xml as _section_break_xml,
    tab_stops_ppr_xml, DATE_FORMATS, PRESET_GEOMETRIES,
)


# ---------------------------------------------------------------------------
# Document-wide styling
# ---------------------------------------------------------------------------

def set_document_style(doc, font_name='Calibri', font_size=11, font_color=None,
                       heading_font=None, heading_color=None,
                       margins=None, page_size='letter', line_spacing=1.15):
    """Apply consistent fonts, sizes, colors, margins to entire document.

    Args:
        doc: Document object.
        font_name: Body font name (default 'Calibri').
        font_size: Body font size in pt (default 11).
        font_color: Body font RGBColor or hex string like '333333'.
        heading_font: Heading font name (defaults to font_name).
        heading_color: Heading font RGBColor or hex string.
        margins: Dict with keys top/bottom/left/right in inches, or single float.
        page_size: 'letter' or 'a4'.
        line_spacing: Line spacing multiplier (default 1.15).
    """
    heading_font = heading_font or font_name
    font_color = _parse_color(font_color) if font_color else None
    heading_color = _parse_color(heading_color) if heading_color else None

    # Page size & margins
    section = doc.sections[0]
    if page_size.lower() == 'a4':
        section.page_width = Cm(21.0)
        section.page_height = Cm(29.7)
    else:  # letter
        section.page_width = Inches(8.5)
        section.page_height = Inches(11)

    if margins is not None:
        if isinstance(margins, (int, float)):
            margins = {'top': margins, 'bottom': margins, 'left': margins, 'right': margins}
        section.top_margin = Inches(margins.get('top', 1))
        section.bottom_margin = Inches(margins.get('bottom', 1))
        section.left_margin = Inches(margins.get('left', 1))
        section.right_margin = Inches(margins.get('right', 1))

    # Normal style
    style = doc.styles['Normal']
    style.font.name = font_name
    style.font.size = Pt(font_size)
    if font_color:
        style.font.color.rgb = font_color
    style.paragraph_format.line_spacing = line_spacing
    style.paragraph_format.space_after = Pt(6)

    # Heading styles
    heading_sizes = {0: 28, 1: 18, 2: 15, 3: 13, 4: 11}
    for level, size in heading_sizes.items():
        style_name = 'Title' if level == 0 else f'Heading {level}'
        try:
            h_style = doc.styles[style_name]
            h_style.font.name = heading_font
            h_style.font.size = Pt(size)
            if heading_color:
                h_style.font.color.rgb = heading_color
            h_style.paragraph_format.space_before = Pt(12) if level > 0 else Pt(0)
            h_style.paragraph_format.space_after = Pt(6)
        except KeyError:
            pass


# ---------------------------------------------------------------------------
# Page numbers
# ---------------------------------------------------------------------------

def add_page_number_footer(doc, align='center', font_name=None, font_size=9):
    """Add automatic page numbers to the footer using Word field codes.

    Args:
        doc: Document object.
        align: 'left', 'center', or 'right'.
        font_name: Font for page number (optional).
        font_size: Font size in pt (default 9).
    """
    alignment_map = {
        'left': WD_ALIGN_PARAGRAPH.LEFT,
        'center': WD_ALIGN_PARAGRAPH.CENTER,
        'right': WD_ALIGN_PARAGRAPH.RIGHT,
    }
    for section in doc.sections:
        footer = section.footer
        footer.is_linked_to_previous = False
        para = footer.paragraphs[0] if footer.paragraphs else footer.add_paragraph()
        para.alignment = alignment_map.get(align, WD_ALIGN_PARAGRAPH.CENTER)

        run = para.add_run()
        if font_name:
            run.font.name = font_name
        run.font.size = Pt(font_size)
        run.font.color.rgb = RGBColor(0x80, 0x80, 0x80)

        # PAGE field
        fld_char_begin = parse_xml(f'<w:fldChar {nsdecls("w")} w:fldCharType="begin"/>')
        instr_text = parse_xml(f'<w:instrText {nsdecls("w")} xml:space="preserve"> PAGE </w:instrText>')
        fld_char_end = parse_xml(f'<w:fldChar {nsdecls("w")} w:fldCharType="end"/>')

        run._r.append(fld_char_begin)
        run._r.append(instr_text)
        run._r.append(fld_char_end)


def add_page_x_of_y_footer(doc, align='center', font_name=None, font_size=9,
                            prefix='Page ', separator=' of '):
    """Add "Page X of Y" footer using Word field codes.

    Args:
        doc: Document object.
        align: 'left', 'center', or 'right'.
        font_name: Font for footer text.
        font_size: Font size in pt.
        prefix: Text before page number.
        separator: Text between page number and total.
    """
    alignment_map = {
        'left': WD_ALIGN_PARAGRAPH.LEFT,
        'center': WD_ALIGN_PARAGRAPH.CENTER,
        'right': WD_ALIGN_PARAGRAPH.RIGHT,
    }
    for section in doc.sections:
        footer = section.footer
        footer.is_linked_to_previous = False
        para = footer.paragraphs[0] if footer.paragraphs else footer.add_paragraph()
        para.alignment = alignment_map.get(align, WD_ALIGN_PARAGRAPH.CENTER)

        def _make_run(text=None, field=None):
            run = para.add_run(text or '')
            if font_name:
                run.font.name = font_name
            run.font.size = Pt(font_size)
            run.font.color.rgb = RGBColor(0x80, 0x80, 0x80)
            if field:
                fld_begin = parse_xml(f'<w:fldChar {nsdecls("w")} w:fldCharType="begin"/>')
                instr = parse_xml(f'<w:instrText {nsdecls("w")} xml:space="preserve"> {field} </w:instrText>')
                fld_end = parse_xml(f'<w:fldChar {nsdecls("w")} w:fldCharType="end"/>')
                run._r.append(fld_begin)
                run._r.append(instr)
                run._r.append(fld_end)
            return run

        _make_run(text=prefix)
        _make_run(field='PAGE')
        _make_run(text=separator)
        _make_run(field='NUMPAGES')


# ---------------------------------------------------------------------------
# Table of Contents
# ---------------------------------------------------------------------------

def add_table_of_contents(doc, title='Table of Contents', max_level=3):
    """Insert a TOC field that updates when opened in Word.

    Args:
        doc: Document object.
        title: TOC heading text.
        max_level: Deepest heading level to include (1-9).
    """
    doc.add_heading(title, level=1)
    para = doc.add_paragraph()
    run = para.add_run()

    fld_begin = parse_xml(f'<w:fldChar {nsdecls("w")} w:fldCharType="begin"/>')
    instr = parse_xml(
        f'<w:instrText {nsdecls("w")} xml:space="preserve">'
        f' TOC \\o "1-{max_level}" \\h \\z \\u '
        f'</w:instrText>'
    )
    fld_separate = parse_xml(f'<w:fldChar {nsdecls("w")} w:fldCharType="separate"/>')
    fld_end = parse_xml(f'<w:fldChar {nsdecls("w")} w:fldCharType="end"/>')

    run._r.append(fld_begin)
    run._r.append(instr)
    run._r.append(fld_separate)
    run._r.append(fld_end)

    doc.add_page_break()


def populate_toc(doc, max_level=3):
    """Populate an existing TOC field with static entries from document headings.

    Scans the document for heading paragraphs and injects them as visible
    text between the TOC field's separate and end markers. This gives a
    pre-populated TOC that displays correctly in all viewers (Word,
    LibreOffice, PDF export, Google Docs) without needing field updates.

    Call this AFTER all content has been added to the document.

    Args:
        doc: Document object with an existing TOC field.
        max_level: Deepest heading level to include (1-9).
    """
    w_ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'

    # 1. Collect headings from the document
    headings = []
    for para in doc.paragraphs:
        style_name = para.style.name or ''
        if style_name.startswith('Heading'):
            try:
                level = int(style_name.replace('Heading ', '').strip())
            except ValueError:
                continue
            if 1 <= level <= max_level:
                text = para.text.strip()
                if text:
                    headings.append((level, text))

    if not headings:
        return

    # 2. Find the TOC field in the document body XML
    body = doc.element.body
    toc_separate = None
    toc_end_run = None

    # Walk all runs looking for the TOC field markers
    all_paragraphs = body.findall(f'.//{{{w_ns}}}p')
    in_toc_field = False
    toc_para = None

    for p in all_paragraphs:
        for r in p.findall(f'{{{w_ns}}}r'):
            fld_char = r.find(f'{{{w_ns}}}fldChar')
            instr_text = r.find(f'{{{w_ns}}}instrText')

            if instr_text is not None and 'TOC' in (instr_text.text or ''):
                in_toc_field = True
                toc_para = p

            if fld_char is not None:
                fld_type = fld_char.get(f'{{{w_ns}}}fldCharType')
                if in_toc_field and fld_type == 'separate':
                    toc_separate = r
                elif in_toc_field and fld_type == 'end':
                    toc_end_run = r
                    break
        if toc_end_run is not None:
            break

    if toc_separate is None or toc_end_run is None or toc_para is None:
        return

    # 3. Find the paragraph containing the end marker
    toc_end_para = None
    for p in all_paragraphs:
        for r in p.findall(f'{{{w_ns}}}r'):
            if r is toc_end_run:
                toc_end_para = p
                break
        if toc_end_para is not None:
            break

    if toc_end_para is None:
        return

    # 4. Remove any existing content between separate and end
    #    (the separate and end are in the same paragraph's runs)
    parent_para = toc_para
    runs = list(parent_para.findall(f'{{{w_ns}}}r'))
    sep_idx = None
    end_idx = None
    for i, r in enumerate(runs):
        if r is toc_separate:
            sep_idx = i
        if r is toc_end_run:
            end_idx = i

    # Move the end field char out — we'll re-append it after TOC entries
    # First, detach it from its current parent
    toc_end_run.getparent().remove(toc_end_run)

    # Remove any runs between separate and where end was
    if sep_idx is not None and end_idx is not None:
        for r in runs[sep_idx + 1:end_idx]:
            parent_para.remove(r)

    # 5. Insert TOC entry paragraphs before the page break that follows the TOC
    #    Find the page break paragraph (first paragraph after toc_para with a page break)
    body_children = list(body)
    toc_para_idx = None
    for i, child in enumerate(body_children):
        if child is parent_para:
            toc_para_idx = i
            break

    if toc_para_idx is None:
        return

    # Insert new paragraphs after the TOC field paragraph
    insert_point = toc_para_idx + 1

    # Indent sizes per level (in twips, 1 inch = 1440 twips)
    indent_per_level = 360  # 0.25 inch

    for level, text in headings:
        indent = (level - 1) * indent_per_level
        # Build a TOC entry paragraph with proper indentation
        toc_entry_xml = (
            f'<w:p {nsdecls("w")}>'
            f'  <w:pPr>'
            f'    <w:pStyle w:val="TOC{level}"/>'
        )
        if indent > 0:
            toc_entry_xml += f'    <w:ind w:left="{indent}"/>'
        toc_entry_xml += (
            f'    <w:tabs>'
            f'      <w:tab w:val="right" w:leader="dot" w:pos="9360"/>'
            f'    </w:tabs>'
            f'  </w:pPr>'
            f'  <w:r>'
            f'    <w:t xml:space="preserve">{_escape_xml(text)}</w:t>'
            f'  </w:r>'
            f'</w:p>'
        )
        entry_para = parse_xml(toc_entry_xml)
        body.insert(insert_point, entry_para)
        insert_point += 1

    # 6. Create a new paragraph for the field end marker
    end_para_xml = (
        f'<w:p {nsdecls("w")}>'
        f'  <w:r/>'
        f'</w:p>'
    )
    end_para = parse_xml(end_para_xml)
    end_run = end_para.find(f'{{{w_ns}}}r')
    end_run.append(toc_end_run.find(f'{{{w_ns}}}fldChar'))
    body.insert(insert_point, end_para)


def _escape_xml(text):
    """Escape special XML characters in text."""
    return (text
            .replace('&', '&amp;')
            .replace('<', '&lt;')
            .replace('>', '&gt;')
            .replace('"', '&quot;')
            .replace("'", '&apos;'))


# ---------------------------------------------------------------------------
# Horizontal rule
# ---------------------------------------------------------------------------

def add_horizontal_rule(doc, color='999999', width=0.5):
    """Add a horizontal rule as a paragraph bottom border.

    Args:
        doc: Document object.
        color: Hex color string (default '999999').
        width: Border width in pt (default 0.5).
    """
    para = doc.add_paragraph()
    p_pr = para._p.get_or_add_pPr()
    p_borders = parse_xml(
        f'<w:pBdr {nsdecls("w")}>'
        f'  <w:bottom w:val="single" w:sz="{int(width * 8)}" w:space="1" w:color="{color}"/>'
        f'</w:pBdr>'
    )
    p_pr.append(p_borders)
    return para


# ---------------------------------------------------------------------------
# Table cell shading
# ---------------------------------------------------------------------------

def set_cell_shading(cell, color):
    """Set background color on a table cell.

    Args:
        cell: Table cell object.
        color: Hex color string like 'E8F0FE' or RGBColor.
    """
    if isinstance(color, RGBColor):
        # Pylance stubs for RGBColor do not expose red/green/blue attributes.
        # RGBColor.__str__ returns a 6-char hex value suitable for OOXML fill colors.
        color = str(color)
    color = color.lstrip('#')
    shading = parse_xml(
        f'<w:shd {nsdecls("w")} w:fill="{color}" w:val="clear"/>'
    )
    cell._tc.get_or_add_tcPr().append(shading)


# ---------------------------------------------------------------------------
# Styled table
# ---------------------------------------------------------------------------

def add_styled_table(doc, headers, rows, header_bg='2B579A', header_fg='FFFFFF',
                     stripe_bg='F2F2F2', col_widths=None, alignment='left'):
    """Add a professional table with header coloring, row striping, and auto widths.

    Args:
        doc: Document object.
        headers: List of header strings.
        rows: List of lists (row data).
        header_bg: Header background hex color.
        header_fg: Header text hex color.
        stripe_bg: Alternating row background hex color.
        col_widths: List of column widths in inches (optional).
        alignment: Table cell text alignment ('left', 'center', 'right').

    Returns:
        The created Table object.
    """
    table = doc.add_table(rows=1 + len(rows), cols=len(headers))
    table.style = 'Table Grid'
    table.alignment = WD_TABLE_ALIGNMENT.CENTER

    align_map = {
        'left': WD_ALIGN_PARAGRAPH.LEFT,
        'center': WD_ALIGN_PARAGRAPH.CENTER,
        'right': WD_ALIGN_PARAGRAPH.RIGHT,
    }
    cell_align = align_map.get(alignment, WD_ALIGN_PARAGRAPH.LEFT)

    # Header row
    for j, header_text in enumerate(headers):
        cell = table.cell(0, j)
        set_cell_shading(cell, header_bg)
        cell.text = ''
        para = cell.paragraphs[0]
        run = para.add_run(str(header_text))
        run.bold = True
        run.font.color.rgb = _parse_color(header_fg)
        run.font.size = Pt(10)
        para.alignment = cell_align

    # Data rows
    for i, row_data in enumerate(rows):
        for j, cell_text in enumerate(row_data):
            cell = table.cell(i + 1, j)
            if i % 2 == 1:
                set_cell_shading(cell, stripe_bg)
            cell.text = ''
            para = cell.paragraphs[0]
            run = para.add_run(str(cell_text))
            run.font.size = Pt(10)
            para.alignment = cell_align

    # Column widths
    if col_widths:
        for j, width in enumerate(col_widths):
            table.columns[j].width = Inches(width)

    return table


# ---------------------------------------------------------------------------
# Cover page
# ---------------------------------------------------------------------------

def create_cover_page(doc, title, subtitle=None, author=None, date=None,
                      logo_path=None, logo_width=2.0,
                      title_color='1F3864', bg_color=None):
    """Create a title/cover page with title, subtitle, author, date, optional logo.

    Args:
        doc: Document object.
        title: Main document title.
        subtitle: Optional subtitle.
        author: Optional author name.
        date: Optional date string.
        logo_path: Path to logo image (optional).
        logo_width: Logo width in inches.
        title_color: Title text hex color.
        bg_color: Not used (Word doesn't support page background easily).

    Returns:
        None (modifies doc in place).
    """
    title_color_rgb = _parse_color(title_color)

    # Add vertical spacing (push content to ~1/3 down the page)
    for _ in range(6):
        doc.add_paragraph()

    # Logo
    if logo_path:
        logo_para = doc.add_paragraph()
        logo_para.alignment = WD_ALIGN_PARAGRAPH.CENTER
        logo_para.add_run().add_picture(logo_path, width=Inches(logo_width))
        doc.add_paragraph()

    # Title
    title_para = doc.add_paragraph()
    title_para.alignment = WD_ALIGN_PARAGRAPH.CENTER
    title_run = title_para.add_run(title)
    title_run.bold = True
    title_run.font.size = Pt(32)
    title_run.font.color.rgb = title_color_rgb

    # Subtitle
    if subtitle:
        sub_para = doc.add_paragraph()
        sub_para.alignment = WD_ALIGN_PARAGRAPH.CENTER
        sub_run = sub_para.add_run(subtitle)
        sub_run.font.size = Pt(16)
        sub_run.font.color.rgb = RGBColor(0x66, 0x66, 0x66)

    # Spacer
    doc.add_paragraph()
    doc.add_paragraph()

    # Author
    if author:
        author_para = doc.add_paragraph()
        author_para.alignment = WD_ALIGN_PARAGRAPH.CENTER
        author_run = author_para.add_run(author)
        author_run.font.size = Pt(12)
        author_run.font.color.rgb = RGBColor(0x44, 0x44, 0x44)

    # Date
    if date:
        date_para = doc.add_paragraph()
        date_para.alignment = WD_ALIGN_PARAGRAPH.CENTER
        date_run = date_para.add_run(date)
        date_run.font.size = Pt(12)
        date_run.font.color.rgb = RGBColor(0x80, 0x80, 0x80)

    doc.add_page_break()


# ---------------------------------------------------------------------------
# Watermark
# ---------------------------------------------------------------------------

def add_text_watermark(doc, text='DRAFT', color='C0C0C0', font_size=72):
    """Add a diagonal text watermark via the header shape.

    Args:
        doc: Document object.
        text: Watermark text (e.g., 'DRAFT', 'CONFIDENTIAL').
        color: Hex color string.
        font_size: Font size for watermark text.
    """
    color_rgb = _parse_color(color)
    color_hex = str(color_rgb)  # RGBColor.__str__ returns hex like 'C0C0C0'

    for section in doc.sections:
        header = section.header
        header.is_linked_to_previous = False

        # Word watermarks use VML shapes in the header
        # VML namespaces aren't in python-docx's nsmap, so declare manually
        ns_w = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
        ns_v = 'xmlns:v="urn:schemas-microsoft-com:vml"'
        ns_o = 'xmlns:o="urn:schemas-microsoft-com:office:office"'
        ns_w10 = 'xmlns:w10="urn:schemas-microsoft-com:office:word"'
        all_ns = f'{ns_w} {ns_v} {ns_o} {ns_w10}'
        watermark_xml = (
            f'<w:r {all_ns}>'
            f'  <w:rPr><w:noProof/></w:rPr>'
            f'  <w:pict>'
            f'    <v:shapetype id="_x0000_t136" coordsize="21600,21600" '
            f'      o:spt="136" adj="10800" path="m@7,l@8,m@5,21600l@6,21600e">'
            f'      <v:formulas>'
            f'        <v:f eqn="sum #0 0 10800"/>'
            f'        <v:f eqn="prod #0 2 1"/>'
            f'        <v:f eqn="sum 21600 0 @1"/>'
            f'        <v:f eqn="sum 0 0 @2"/>'
            f'        <v:f eqn="sum 21600 0 @3"/>'
            f'        <v:f eqn="if @0 @3 0"/>'
            f'        <v:f eqn="if @0 21600 @1"/>'
            f'        <v:f eqn="if @0 0 @2"/>'
            f'        <v:f eqn="if @0 @4 21600"/>'
            f'        <v:f eqn="mid @5 @6"/>'
            f'        <v:f eqn="mid @8 @5"/>'
            f'        <v:f eqn="mid @7 @8"/>'
            f'        <v:f eqn="mid @6 @7"/>'
            f'        <v:f eqn="sum @6 0 @5"/>'
            f'      </v:formulas>'
            f'      <v:path textpathok="t" o:connecttype="custom" '
            f'        o:connectlocs="@9,0;@10,10800;@11,21600;@12,10800" '
            f'        o:connectangles="270,180,90,0"/>'
            f'      <v:textpath on="t" fitshape="t"/>'
            f'      <v:handles><v:h position="#0,bottomRight" xrange="6629,14971"/></v:handles>'
            f'      <o:lock v:ext="edit" text="t" shapetype="t"/>'
            f'    </v:shapetype>'
            f'    <v:shape id="PowerPlusWaterMarkObject" o:spid="_x0000_s2049" '
            f'      type="#_x0000_t136" '
            f'      style="position:absolute;margin-left:0;margin-top:0;width:527.85pt;height:131.95pt;'
            f'        rotation:315;z-index:-251658752;mso-position-horizontal:center;'
            f'        mso-position-horizontal-relative:margin;mso-position-vertical:center;'
            f'        mso-position-vertical-relative:margin" '
            f'      o:allowincell="f" fillcolor="#{color_hex}" stroked="f">'
            f'      <v:fill opacity=".25"/>'
            f'      <v:textpath style="font-family:&quot;Calibri&quot;;font-size:{font_size}pt" '
            f'        string="{text}"/>'
            f'      <w10:wrap anchorx="margin" anchory="margin"/>'
            f'    </v:shape>'
            f'  </w:pict>'
            f'</w:r>'
        )

        # Add to header paragraph
        para = header.paragraphs[0] if header.paragraphs else header.add_paragraph()
        para._p.append(parse_xml(watermark_xml))


# ---------------------------------------------------------------------------
# Multi-column layout
# ---------------------------------------------------------------------------

def set_columns(doc, num_cols=2, spacing=0.5, section_index=0):
    """Set multi-column section layout.

    Args:
        doc: Document object.
        num_cols: Number of columns (2 or 3 recommended).
        spacing: Space between columns in inches.
        section_index: Which section to modify (default 0).
    """
    section = doc.sections[section_index]
    sect_pr = section._sectPr
    cols_elem = sect_pr.find(qn('w:cols'))
    if cols_elem is None:
        cols_elem = parse_xml(f'<w:cols {nsdecls("w")}/>')
        sect_pr.append(cols_elem)
    cols_elem.set(qn('w:num'), str(num_cols))
    cols_elem.set(qn('w:space'), str(int(spacing * 1440)))  # twips


# ---------------------------------------------------------------------------
# Hyperlink
# ---------------------------------------------------------------------------

def add_hyperlink(paragraph, text, url, color='0563C1', underline=True):
    """Add a clickable hyperlink to a paragraph.

    python-docx has no native hyperlink API, so this uses OoXML directly.

    Args:
        paragraph: Paragraph object to add the hyperlink to.
        text: Display text for the link.
        url: Target URL.
        color: Link color hex string.
        underline: Whether to underline the link.

    Returns:
        The hyperlink element.
    """
    part = paragraph.part
    r_id = part.relate_to(url, 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink', is_external=True)

    hyperlink = parse_xml(f'<w:hyperlink {nsdecls("w", "r")} r:id="{r_id}"/>')

    run_xml = parse_xml(
        f'<w:r {nsdecls("w")}>'
        f'  <w:rPr>'
        f'    <w:color w:val="{color}"/>'
        f'    {"<w:u w:val=\"single\"/>" if underline else ""}'
        f'    <w:rStyle w:val="Hyperlink"/>'
        f'  </w:rPr>'
        f'  <w:t xml:space="preserve">{text}</w:t>'
        f'</w:r>'
    )
    hyperlink.append(run_xml)
    paragraph._p.append(hyperlink)
    return hyperlink


# ---------------------------------------------------------------------------
# Bookmarks & Cross-references
# ---------------------------------------------------------------------------

_bookmark_counter = 0


def _next_bookmark_id():
    """Return a unique bookmark ID."""
    global _bookmark_counter
    _bookmark_counter += 1
    return _bookmark_counter


def add_bookmark(paragraph, name, text=''):
    """Insert a bookmark around text in a paragraph.

    Args:
        paragraph: Paragraph object.
        name: Bookmark name (must be unique in document).
        text: Text to wrap with the bookmark.

    Returns:
        The bookmark ID.
    """
    bm_id = _next_bookmark_id()
    p = paragraph._p
    start = parse_xml(bookmark_start_xml(bm_id, name))
    p.append(start)
    if text:
        run = paragraph.add_run(text)
    end = parse_xml(bookmark_end_xml(bm_id))
    p.append(end)
    return bm_id


def add_cross_reference(paragraph, bookmark_name, display=''):
    """Insert a REF field cross-reference to a bookmark.

    Args:
        paragraph: Paragraph object.
        bookmark_name: Name of the target bookmark.
        display: Display text before the field updates.
    """
    ns = nsdecls('w')
    # begin
    r_begin = parse_xml(f'<w:r {ns}><w:fldChar w:fldCharType="begin"/></w:r>')
    paragraph._p.append(r_begin)
    # instrText
    r_instr = parse_xml(
        f'<w:r {ns}><w:instrText xml:space="preserve"> REF {bookmark_name} \\h </w:instrText></w:r>'
    )
    paragraph._p.append(r_instr)
    # separate
    r_sep = parse_xml(f'<w:r {ns}><w:fldChar w:fldCharType="separate"/></w:r>')
    paragraph._p.append(r_sep)
    # display text
    if display:
        r_disp = parse_xml(
            f'<w:r {ns}><w:t xml:space="preserve">{display}</w:t></w:r>'
        )
        paragraph._p.append(r_disp)
    # end
    r_end = parse_xml(f'<w:r {ns}><w:fldChar w:fldCharType="end"/></w:r>')
    paragraph._p.append(r_end)


# ---------------------------------------------------------------------------
# Field codes
# ---------------------------------------------------------------------------

def add_field_code(paragraph, instruction, display='', font_name=None, font_size=None):
    """Insert a generic Word field code into a paragraph.

    Args:
        paragraph: Paragraph object.
        instruction: Field instruction (e.g. ' PAGE ', ' DATE \\\\@ "yyyy-MM-dd" ').
        display: Placeholder text.
        font_name: Optional font name for the field runs.
        font_size: Optional font size in pt.
    """
    ns = nsdecls('w')

    rpr = ''
    if font_name or font_size:
        rpr_parts = []
        if font_name:
            rpr_parts.append(f'<w:rFonts w:ascii="{font_name}" w:hAnsi="{font_name}"/>')
        if font_size:
            rpr_parts.append(f'<w:sz w:val="{int(font_size * 2)}"/>')
        rpr = f'<w:rPr>{"".join(rpr_parts)}</w:rPr>'

    # begin
    r_begin = parse_xml(f'<w:r {ns}>{rpr}<w:fldChar w:fldCharType="begin"/></w:r>')
    paragraph._p.append(r_begin)
    # instrText
    r_instr = parse_xml(
        f'<w:r {ns}>{rpr}<w:instrText xml:space="preserve">{instruction}</w:instrText></w:r>'
    )
    paragraph._p.append(r_instr)
    # separate
    r_sep = parse_xml(f'<w:r {ns}>{rpr}<w:fldChar w:fldCharType="separate"/></w:r>')
    paragraph._p.append(r_sep)
    # display text
    if display:
        r_disp = parse_xml(
            f'<w:r {ns}>{rpr}<w:t xml:space="preserve">{display}</w:t></w:r>'
        )
        paragraph._p.append(r_disp)
    # end
    r_end = parse_xml(f'<w:r {ns}>{rpr}<w:fldChar w:fldCharType="end"/></w:r>')
    paragraph._p.append(r_end)


def add_seq_field(paragraph, identifier='Figure', fmt='ARABIC'):
    """Insert a SEQ auto-numbering field into a paragraph.

    Args:
        paragraph: Paragraph object.
        identifier: Sequence name (e.g. 'Figure', 'Table').
        fmt: Number format.
    """
    fmt_switch = f' \\* {fmt}' if fmt and fmt != 'ARABIC' else ''
    add_field_code(paragraph, f' SEQ {identifier}{fmt_switch} ')


def add_date_field(paragraph, format_key='iso'):
    """Insert a DATE field into a paragraph.

    Args:
        paragraph: Paragraph object.
        format_key: Key from DATE_FORMATS dict or a raw format string.
    """
    fmt = DATE_FORMATS.get(format_key, format_key)
    add_field_code(paragraph, f' DATE \\@ "{fmt}" ')


# ---------------------------------------------------------------------------
# Captions
# ---------------------------------------------------------------------------

def add_caption(doc, label='Figure', text='', fmt='ARABIC'):
    """Append a caption paragraph (e.g. "Figure 1: Description") to the document body.

    Args:
        doc: Document object.
        label: Caption label (e.g. 'Figure', 'Table').
        text: Description text after the number.
        fmt: Number format.

    Returns:
        The caption paragraph.
    """
    caption_xml = caption_paragraph_xml(label, text, fmt)
    caption_el = parse_xml(caption_xml)
    # Insert before sectPr (last child of body) so caption stays in order
    body = doc.element.body
    body.insert(len(body) - 1, caption_el)
    return doc.paragraphs[-1]


# ---------------------------------------------------------------------------
# Custom styles
# ---------------------------------------------------------------------------

def add_custom_style(doc, name, style_type='paragraph', based_on='Normal',
                     font=None, size=None, bold=False, italic=False,
                     color=None, spacing_before=None, spacing_after=None,
                     alignment=None):
    """Add a custom style to the document using the native python-docx API.

    Args:
        doc: Document object.
        name: Style name.
        style_type: 'paragraph' or 'character'.
        based_on: Base style name.
        font: Font name.
        size: Font size in pt.
        bold: Whether bold.
        italic: Whether italic.
        color: Hex color string.
        spacing_before: Space before in pt.
        spacing_after: Space after in pt.
        alignment: 'left', 'center', 'right', 'justify'.

    Returns:
        The created Style object.
    """
    wsd_type = (WD_STYLE_TYPE.PARAGRAPH if style_type == 'paragraph'
                else WD_STYLE_TYPE.CHARACTER)

    # Check if style already exists
    try:
        style = doc.styles[name]
        return style
    except KeyError:
        pass

    style = doc.styles.add_style(name, wsd_type)
    try:
        style.base_style = doc.styles[based_on]
    except KeyError:
        pass

    if font:
        style.font.name = font
    if size:
        style.font.size = Pt(size)
    if bold:
        style.font.bold = True
    if italic:
        style.font.italic = True
    if color:
        style.font.color.rgb = _parse_color(color)

    if style_type == 'paragraph':
        if spacing_before is not None:
            style.paragraph_format.space_before = Pt(spacing_before)
        if spacing_after is not None:
            style.paragraph_format.space_after = Pt(spacing_after)
        if alignment:
            align_map = {
                'left': WD_ALIGN_PARAGRAPH.LEFT,
                'center': WD_ALIGN_PARAGRAPH.CENTER,
                'right': WD_ALIGN_PARAGRAPH.RIGHT,
                'justify': WD_ALIGN_PARAGRAPH.JUSTIFY,
            }
            style.paragraph_format.alignment = align_map.get(alignment)

    return style


# ---------------------------------------------------------------------------
# Tab stops
# ---------------------------------------------------------------------------

def add_tab_stops(paragraph, tabs):
    """Add tab stops to a paragraph using the native python-docx API.

    Args:
        paragraph: Paragraph object.
        tabs: List of dicts with keys:
            - 'position': Tab position in inches.
            - 'alignment': 'LEFT', 'CENTER', 'RIGHT', 'DECIMAL' (default 'LEFT').
            - 'leader': 'DOTS', 'DASHES', 'LINES', or None (default None).
    """
    from docx.enum.text import WD_TAB_ALIGNMENT, WD_TAB_LEADER
    tab_stops = paragraph.paragraph_format.tab_stops

    align_map = {
        'LEFT': WD_TAB_ALIGNMENT.LEFT,
        'CENTER': WD_TAB_ALIGNMENT.CENTER,
        'RIGHT': WD_TAB_ALIGNMENT.RIGHT,
        'DECIMAL': WD_TAB_ALIGNMENT.DECIMAL,
        'left': WD_TAB_ALIGNMENT.LEFT,
        'center': WD_TAB_ALIGNMENT.CENTER,
        'right': WD_TAB_ALIGNMENT.RIGHT,
        'decimal': WD_TAB_ALIGNMENT.DECIMAL,
    }
    leader_map = {
        'DOTS': WD_TAB_LEADER.DOTS,
        'DASHES': WD_TAB_LEADER.DASHES,
        'LINES': WD_TAB_LEADER.LINES,
        'dots': WD_TAB_LEADER.DOTS,
        'dashes': WD_TAB_LEADER.DASHES,
        'lines': WD_TAB_LEADER.LINES,
        'dot': WD_TAB_LEADER.DOTS,
        None: None,
    }

    for t in tabs:
        pos = Inches(t.get('position', 0))
        align = align_map.get(t.get('alignment', 'LEFT'), WD_TAB_ALIGNMENT.LEFT)
        leader = leader_map.get(t.get('leader'), None)
        if leader is not None:
            tab_stops.add_tab_stop(pos, align, leader)
        else:
            tab_stops.add_tab_stop(pos, align)


# ---------------------------------------------------------------------------
# Footnotes
# ---------------------------------------------------------------------------

_footnote_counter = 0


def _next_footnote_id():
    """Return a unique footnote ID (starting at 1)."""
    global _footnote_counter
    _footnote_counter += 1
    return _footnote_counter


def _ensure_footnotes_part(doc):
    """Ensure the document has a footnotes.xml part. Creates it if missing.

    Returns:
        The footnotes part element.
    """
    from docx.opc.part import Part
    from docx.opc.packuri import PackURI

    FOOTNOTES_URI = '/word/footnotes.xml'
    FOOTNOTES_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes'
    FOOTNOTES_CT = 'application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml'

    # Check if footnotes part already exists
    doc_part = doc.part
    for rel in doc_part.rels.values():
        if rel.reltype == FOOTNOTES_REL:
            return rel.target_part

    # Create footnotes XML
    import xml.etree.ElementTree as ET
    fn_xml = footnotes_part_xml()

    # Create the part
    fn_part = Part(
        PackURI(FOOTNOTES_URI),
        FOOTNOTES_CT,
        fn_xml.encode('utf-8'),
        doc_part.package,
    )
    doc_part.relate_to(fn_part, FOOTNOTES_REL)
    return fn_part


def add_footnote(doc, paragraph, text):
    """Add a footnote to a paragraph.

    Creates the footnotes part if it doesn't exist, adds the footnote content,
    and inserts a superscript reference in the paragraph.

    Args:
        doc: Document object.
        paragraph: Paragraph to attach the footnote reference to.
        text: Footnote text content.

    Returns:
        The footnote ID.
    """
    fn_id = _next_footnote_id()
    fn_part = _ensure_footnotes_part(doc)

    # Parse current footnotes XML and add new footnote
    import xml.etree.ElementTree as ET
    tree = ET.fromstring(fn_part.blob)

    # Register namespace to avoid ns0: prefix
    for prefix, uri in OOXML_NS.items():
        ET.register_namespace(prefix, uri)

    fn_content = footnote_content_xml(fn_id, text)
    fn_element = ET.fromstring(fn_content)
    tree.append(fn_element)

    # Serialize back
    fn_part._blob = ET.tostring(tree, encoding='unicode').encode('utf-8')

    # Add footnote reference in the body paragraph
    ref_xml = footnote_reference_xml(fn_id)
    ref_el = parse_xml(ref_xml)
    paragraph._p.append(ref_el)

    return fn_id


# ---------------------------------------------------------------------------
# Content controls (structured document tags)
# ---------------------------------------------------------------------------

def add_content_control(doc, control_type, **kwargs):
    """Add a structured document tag (content control) to the document.

    Args:
        doc: Document object.
        control_type: 'checkbox', 'dropdown', 'text_input', or 'date_picker'.
        **kwargs: Type-specific arguments passed to the XML template function.

    Returns:
        The created paragraph.
    """
    xml_map = {
        'checkbox': sdt_checkbox_xml,
        'dropdown': sdt_dropdown_xml,
        'text_input': sdt_text_input_xml,
        'date_picker': sdt_date_picker_xml,
    }
    fn = xml_map.get(control_type)
    if not fn:
        raise ValueError(f'Unknown content control type: {control_type}')

    sdt_xml = fn(**kwargs)
    sdt_el = parse_xml(sdt_xml)

    # Wrap in a paragraph
    para = doc.add_paragraph()
    para._p.append(sdt_el)
    return para


# ---------------------------------------------------------------------------
# Floating images
# ---------------------------------------------------------------------------

def add_floating_image(doc, paragraph, image_path, width=3.0, height=2.0,
                       wrap='square', pos_h='column', offset_h=0,
                       pos_v='paragraph', offset_v=0):
    """Add a floating (anchored) image to a paragraph.

    Args:
        doc: Document object.
        paragraph: Paragraph to attach the anchor to.
        image_path: Path to the image file.
        width: Image width in inches.
        height: Image height in inches.
        wrap: Wrap type ('square', 'tight', 'through', 'topAndBottom', 'none').
        pos_h: Horizontal relative-to.
        offset_h: Horizontal offset in inches.
        pos_v: Vertical relative-to.
        offset_v: Vertical offset in inches.
    """
    from docx.opc.constants import RELATIONSHIP_TYPE as RT_CONST

    IMAGE_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image'

    # Add image part and get relationship ID
    image_part, r_id = doc.part.get_or_add_image_part(image_path)

    w_emu = inches_to_emu(width)
    h_emu = inches_to_emu(height)
    off_h = inches_to_emu(offset_h)
    off_v = inches_to_emu(offset_v)

    anchor_xml = floating_image_anchor_xml(
        r_id, w_emu, h_emu,
        wrap_type=wrap,
        pos_h=pos_h, offset_h=off_h,
        pos_v=pos_v, offset_v=off_v,
    )
    anchor_el = parse_xml(anchor_xml)

    # Wrap in w:drawing
    drawing = parse_xml(f'<w:drawing {nsdecls("w")}/>')
    drawing.append(anchor_el)

    run = paragraph.add_run()
    run._r.append(drawing)


# ---------------------------------------------------------------------------
# Text boxes
# ---------------------------------------------------------------------------

def add_text_box(paragraph, text='', width=3.0, height=2.0,
                 fill=None, border_color='000000',
                 pos_h='column', offset_h=0,
                 pos_v='paragraph', offset_v=0,
                 wrap='square'):
    """Add a text box to a paragraph.

    Args:
        paragraph: Paragraph object.
        text: Text content inside the text box.
        width: Box width in inches.
        height: Box height in inches.
        fill: Fill color hex string, or None for no fill.
        border_color: Border color hex string.
        pos_h: Horizontal relative-to.
        offset_h: Horizontal offset in inches.
        pos_v: Vertical relative-to.
        offset_v: Vertical offset in inches.
        wrap: Wrap type.
    """
    w_emu = inches_to_emu(width)
    h_emu = inches_to_emu(height)
    off_h = inches_to_emu(offset_h)
    off_v = inches_to_emu(offset_v)

    anchor_xml = _text_box_xml(
        text, w_emu, h_emu,
        fill_color=fill, border_color=border_color,
        pos_h=pos_h, offset_h=off_h,
        pos_v=pos_v, offset_v=off_v,
        wrap_type=wrap,
    )
    anchor_el = parse_xml(anchor_xml)

    drawing = parse_xml(f'<w:drawing {nsdecls("w")}/>')
    drawing.append(anchor_el)

    run = paragraph.add_run()
    run._r.append(drawing)


# ---------------------------------------------------------------------------
# Shapes
# ---------------------------------------------------------------------------

def add_shape(paragraph, preset='rect', width=2.0, height=2.0,
              fill='4472C4', line='2F528F', text=''):
    """Add a DrawingML shape to a paragraph.

    Args:
        paragraph: Paragraph object.
        preset: Preset geometry name (see PRESET_GEOMETRIES).
        width: Shape width in inches.
        height: Shape height in inches.
        fill: Fill color hex string.
        line: Line/border color hex string.
        text: Optional text inside the shape.
    """
    resolved = PRESET_GEOMETRIES.get(preset, preset)
    w_emu = inches_to_emu(width)
    h_emu = inches_to_emu(height)

    anchor_xml = drawingml_shape_xml(
        resolved, w_emu, h_emu,
        fill_color=fill, line_color=line,
        text=text,
    )
    anchor_el = parse_xml(anchor_xml)

    drawing = parse_xml(f'<w:drawing {nsdecls("w")}/>')
    drawing.append(anchor_el)

    run = paragraph.add_run()
    run._r.append(drawing)


# ---------------------------------------------------------------------------
# Math equations
# ---------------------------------------------------------------------------

def add_math_equation(paragraph, equation_type, **kwargs):
    """Add a math equation to a paragraph.

    Args:
        paragraph: Paragraph object.
        equation_type: 'fraction', 'superscript', 'subscript', 'radical', or 'matrix'.
        **kwargs: Type-specific arguments:
            fraction: numerator, denominator
            superscript: base, superscript
            subscript: base, subscript
            radical: radicand, degree
            matrix: rows (list of lists)
    """
    xml_map = {
        'fraction': lambda: math_fraction_xml(
            kwargs.get('numerator', 'a'), kwargs.get('denominator', 'b')),
        'superscript': lambda: math_superscript_xml(
            kwargs.get('base', 'x'), kwargs.get('superscript', '2')),
        'subscript': lambda: math_subscript_xml(
            kwargs.get('base', 'x'), kwargs.get('subscript', 'i')),
        'radical': lambda: math_radical_xml(
            kwargs.get('radicand', 'x'), kwargs.get('degree', '')),
        'matrix': lambda: math_matrix_xml(kwargs.get('rows')),
    }
    fn = xml_map.get(equation_type)
    if not fn:
        raise ValueError(f'Unknown math equation type: {equation_type}')

    math_el = parse_xml(fn())
    paragraph._p.append(math_el)


# ---------------------------------------------------------------------------
# Drop caps
# ---------------------------------------------------------------------------

def add_drop_cap(doc, letter, following_text='', lines=3):
    """Add a drop cap paragraph followed by remaining text.

    Args:
        doc: Document object.
        letter: The drop cap letter (typically 1 character).
        following_text: The rest of the text for the paragraph.
        lines: Number of lines the drop cap spans.

    Returns:
        Tuple of (drop_cap_paragraph, text_paragraph).
    """
    # Drop cap paragraph (just the letter)
    dc_para = doc.add_paragraph()
    dc_para.add_run(letter)
    pPr = dc_para._p.get_or_add_pPr()
    frame_el = parse_xml(drop_cap_xml(lines))
    pPr.append(frame_el)

    # Following text paragraph
    text_para = None
    if following_text:
        text_para = doc.add_paragraph(following_text)

    return dc_para, text_para


# ---------------------------------------------------------------------------
# Section breaks
# ---------------------------------------------------------------------------

def add_section_break(doc, break_type='new_page', orientation=None, cols=None,
                      col_spacing=0.5):
    """Add a section break with optional configuration.

    Uses the native ``doc.add_section()`` API and then configures the new section.

    Args:
        doc: Document object.
        break_type: 'new_page', 'continuous', 'even_page', 'odd_page'.
        orientation: 'portrait' or 'landscape' (default: keep current).
        cols: Number of columns (default: keep current).
        col_spacing: Space between columns in inches.

    Returns:
        The new Section object.
    """
    from docx.enum.section import WD_SECTION_START

    type_map = {
        'new_page': WD_SECTION_START.NEW_PAGE,
        'continuous': WD_SECTION_START.CONTINUOUS,
        'even_page': WD_SECTION_START.EVEN_PAGE,
        'odd_page': WD_SECTION_START.ODD_PAGE,
    }
    start_type = type_map.get(break_type, WD_SECTION_START.NEW_PAGE)

    new_section = doc.add_section(start_type)

    if orientation == 'landscape':
        new_section.orientation = WD_ORIENT.LANDSCAPE
        # Swap width and height
        w, h = new_section.page_width, new_section.page_height
        new_section.page_width = max(w, h)
        new_section.page_height = min(w, h)
    elif orientation == 'portrait':
        new_section.orientation = WD_ORIENT.PORTRAIT
        w, h = new_section.page_width, new_section.page_height
        new_section.page_width = min(w, h)
        new_section.page_height = max(w, h)

    if cols and cols > 1:
        set_columns(doc, num_cols=cols, spacing=col_spacing,
                     section_index=len(doc.sections) - 1)

    return new_section


# ---------------------------------------------------------------------------
# Document Editing (unpack/edit/repack workflow)
# ---------------------------------------------------------------------------

def edit_document(input_path, output_path, edits):
    """Edit an existing .docx file using high-level edit operations.

    Args:
        input_path: Path to existing .docx file.
        output_path: Path for the modified .docx file.
        edits: List of edit operation dicts. Each dict has a 'type' key:
            - 'replace_text': Replace text. Keys: old_text, new_text
            - 'add_paragraph': Insert paragraph. Keys: text, after (search text), style
            - 'delete_paragraph': Remove paragraph. Keys: search_text
            - 'update_styles': Modify styles. Keys: changes (dict of style→properties)

    Returns:
        Dict with 'edits_applied' (int) count.
    """
    doc = Document(input_path)
    edits_applied = 0

    for edit in edits:
        edit_type = edit.get('type', '')

        if edit_type == 'replace_text':
            count = replace_text(doc, edit.get('old_text', ''), edit.get('new_text', ''))
            edits_applied += count

        elif edit_type == 'add_paragraph':
            result = insert_after_paragraph(
                doc,
                edit.get('after', ''),
                edit.get('text', ''),
                style=edit.get('style'),
            )
            if result is not None:
                edits_applied += 1

        elif edit_type == 'delete_paragraph':
            count = delete_paragraph(doc, edit.get('search_text', ''))
            edits_applied += count

        elif edit_type == 'update_styles':
            count = update_styles(doc, edit.get('changes', {}))
            edits_applied += count

    doc.save(output_path)

    return {
        'edits_applied': edits_applied,
    }


def replace_text(doc, old_text, new_text):
    """Replace all occurrences of text in a document.

    Args:
        doc: Document object.
        old_text: Text to find.
        new_text: Replacement text.

    Returns:
        Number of replacements made.
    """
    count = 0
    for para in doc.paragraphs:
        if old_text in para.text:
            for run in para.runs:
                if old_text in run.text:
                    run.text = run.text.replace(old_text, new_text)
                    count += 1
    # Also check tables
    for table in doc.tables:
        for row in table.rows:
            for cell in row.cells:
                for para in cell.paragraphs:
                    if old_text in para.text:
                        for run in para.runs:
                            if old_text in run.text:
                                run.text = run.text.replace(old_text, new_text)
                                count += 1
    return count


def insert_after_paragraph(doc, search_text, new_content, style=None):
    """Insert a new paragraph after the first paragraph containing search_text.

    Args:
        doc: Document object.
        search_text: Text to search for in existing paragraphs.
        new_content: Text for the new paragraph.
        style: Optional paragraph style name.

    Returns:
        The new paragraph, or None if search_text not found.
    """
    for i, para in enumerate(doc.paragraphs):
        if search_text and search_text in para.text:
            # Insert after this paragraph using XML manipulation
            new_p = parse_xml(
                f'<w:p {nsdecls("w")}>'
                f'  <w:r><w:t xml:space="preserve">{new_content}</w:t></w:r>'
                f'</w:p>'
            )
            para._p.addnext(new_p)
            if style:
                try:
                    # Apply style by finding the style definition
                    from docx.oxml.ns import qn as _qn
                    pPr = new_p.find(_qn('w:pPr'))
                    if pPr is None:
                        pPr = parse_xml(f'<w:pPr {nsdecls("w")}><w:pStyle w:val="{style}"/></w:pPr>')
                        new_p.insert(0, pPr)
                    else:
                        pStyle = parse_xml(f'<w:pStyle {nsdecls("w")} w:val="{style}"/>')
                        pPr.insert(0, pStyle)
                except Exception:
                    pass
            return new_p

    # search_text not found — append to end
    if not search_text:
        para = doc.add_paragraph(new_content, style=style)
        return para._p
    return None


def delete_paragraph(doc, search_text):
    """Delete all paragraphs containing the search text.

    Args:
        doc: Document object.
        search_text: Text to search for.

    Returns:
        Number of paragraphs deleted.
    """
    count = 0
    for para in list(doc.paragraphs):
        if search_text in para.text:
            p_element = para._p
            p_element.getparent().remove(p_element)
            count += 1
    return count


def update_styles(doc, style_changes):
    """Update document styles.

    Args:
        doc: Document object.
        style_changes: Dict mapping style names to property dicts.
            Properties: font, size, bold, italic, color, alignment,
                       spacing_before, spacing_after.

    Returns:
        Number of styles updated.
    """
    count = 0
    for style_name, props in style_changes.items():
        try:
            style = doc.styles[style_name]
        except KeyError:
            continue

        if 'font' in props:
            style.font.name = props['font']
        if 'size' in props:
            style.font.size = Pt(props['size'])
        if 'bold' in props:
            style.font.bold = props['bold']
        if 'italic' in props:
            style.font.italic = props['italic']
        if 'color' in props:
            style.font.color.rgb = _parse_color(props['color'])
        if hasattr(style, 'paragraph_format'):
            if 'alignment' in props:
                align_map = {
                    'left': WD_ALIGN_PARAGRAPH.LEFT,
                    'center': WD_ALIGN_PARAGRAPH.CENTER,
                    'right': WD_ALIGN_PARAGRAPH.RIGHT,
                    'justify': WD_ALIGN_PARAGRAPH.JUSTIFY,
                }
                style.paragraph_format.alignment = align_map.get(props['alignment'])
            if 'spacing_before' in props:
                style.paragraph_format.space_before = Pt(props['spacing_before'])
            if 'spacing_after' in props:
                style.paragraph_format.space_after = Pt(props['spacing_after'])
        count += 1

    return count


# ---------------------------------------------------------------------------
# Internal helpers
# ---------------------------------------------------------------------------

def _parse_color(color):
    """Convert a hex color string or RGBColor to RGBColor."""
    if isinstance(color, RGBColor):
        return color
    color = str(color).lstrip('#')
    return RGBColor(int(color[0:2], 16), int(color[2:4], 16), int(color[4:6], 16))
