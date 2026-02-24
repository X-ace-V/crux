#!/usr/bin/env python3
"""
docx_builder.py — CLI tool to create Word documents from JSON specifications.

Usage:
    python3 docx_builder.py spec.json output.docx [options]

Options:
    --font=NAME         Override body font (default: from spec or 'Calibri')
    --heading-font=NAME Override heading font
    --page-size=SIZE    Override page size: 'letter' or 'a4'
    --watermark=TEXT    Add watermark text (e.g., 'DRAFT', 'CONFIDENTIAL')
    --margins=INCHES    Override margins (single value for all sides)
    --edit INPUT        Edit existing .docx instead of creating new

JSON spec format:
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
        "date": "February 2025",
        "logo": "path/to/logo.png",
        "title_color": "1F3864"
    },
    "toc": true,
    "watermark": "DRAFT",
    "header": "Company Name",
    "footer": "page_x_of_y",
    "content": [
        {"type": "heading", "level": 1, "text": "Section Title"},
        {"type": "paragraph", "text": "Body text with **bold** and *italic*."},
        {"type": "list", "style": "bullet", "items": ["Item 1", "Item 2"]},
        {"type": "list", "style": "number", "items": ["Step 1", "Step 2"]},
        {"type": "table", "headers": ["A", "B"], "rows": [["1", "2"]]},
        {"type": "image", "path": "image.png", "width": 4},
        {"type": "page_break"},
        {"type": "horizontal_rule"},
        {"type": "bookmark", "name": "intro", "text": "Introduction"},
        {"type": "cross_reference", "bookmark": "intro", "display": "Introduction"},
        {"type": "field", "instruction": " DATE \\@ \"yyyy-MM-dd\" ", "display": ""},
        {"type": "caption", "label": "Figure", "text": "Architecture diagram"},
        {"type": "footnote", "text": "See appendix for details.", "attach_to_previous": true},
        {"type": "checkbox", "label": "I agree", "checked": false, "tag": "agree"},
        {"type": "dropdown", "label": "Choose:", "options": ["A","B","C"], "tag": "choice"},
        {"type": "text_input", "label": "Name:", "placeholder": "Enter name...", "tag": "name"},
        {"type": "date_picker", "label": "Date:", "format": "yyyy-MM-dd", "tag": "date"},
        {"type": "text_box", "text": "Note content", "width": 3, "height": 2},
        {"type": "math", "equation": "fraction", "numerator": "a", "denominator": "b"},
        {"type": "drop_cap", "letter": "T", "text": "he rest of the paragraph.", "lines": 3},
        {"type": "section_break", "break": "continuous", "cols": 2},
        {"type": "custom_style", "name": "Highlight", "font": "Arial", "bold": true},
        {"type": "tab_line", "items": ["Item", "10.00"], "tabs": [{"position": 6, "alignment": "right", "leader": "dot"}]}
    ]
}
"""

import sys
import os
import json
import argparse

# Allow importing from same directory
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from docx import Document
from docx.shared import Pt, Inches, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml.ns import nsdecls
from docx.oxml import parse_xml

from docx_helpers import (
    set_document_style,
    create_cover_page,
    add_table_of_contents,
    populate_toc,
    add_page_number_footer,
    add_page_x_of_y_footer,
    add_horizontal_rule,
    add_styled_table,
    add_text_watermark,
    add_hyperlink,
    add_bookmark,
    add_cross_reference,
    add_field_code,
    add_seq_field,
    add_date_field,
    add_caption,
    add_custom_style,
    add_tab_stops,
    add_footnote,
    add_content_control,
    add_floating_image,
    add_text_box,
    add_shape,
    add_math_equation,
    add_drop_cap,
    add_section_break,
    edit_document,
)


def parse_inline_formatting(paragraph, text):
    """Parse **bold** and *italic* markers in text and add as runs.

    Supports:
        **bold text**
        *italic text*
        ***bold and italic***
        Plain text

    Args:
        paragraph: Paragraph to add runs to.
        text: Text with optional **bold** and *italic* markers.
    """
    if not text:
        return

    i = 0
    n = len(text)
    while i < n:
        # Check for *** (bold+italic)
        if i + 2 < n and text[i:i+3] == '***':
            end = text.find('***', i + 3)
            if end != -1:
                run = paragraph.add_run(text[i+3:end])
                run.bold = True
                run.italic = True
                i = end + 3
                continue
        # Check for ** (bold)
        if i + 1 < n and text[i:i+2] == '**':
            end = text.find('**', i + 2)
            if end != -1:
                run = paragraph.add_run(text[i+2:end])
                run.bold = True
                i = end + 2
                continue
        # Check for * (italic)
        if text[i] == '*':
            end = text.find('*', i + 1)
            if end != -1:
                run = paragraph.add_run(text[i+1:end])
                run.italic = True
                i = end + 1
                continue
        # Find next marker or end of string
        next_marker = n
        for marker in ['***', '**', '*']:
            pos = text.find(marker, i + 1)
            if pos != -1 and pos < next_marker:
                # Only consider it if it's not the current position
                next_marker = pos
        # Plain text up to next marker
        plain_end = next_marker if next_marker < n else n
        if plain_end > i:
            paragraph.add_run(text[i:plain_end])
            i = plain_end
        else:
            # Single character, no marker match
            paragraph.add_run(text[i])
            i += 1


def build_document(spec, output_path, overrides=None):
    """Build a Word document from a JSON specification.

    Args:
        spec: Parsed JSON spec dict.
        output_path: Path to save the .docx file.
        overrides: Dict of CLI overrides (font, page_size, watermark, etc.)
    """
    overrides = overrides or {}
    doc = Document()

    # --- Style ---
    style_conf = spec.get('style', {})
    font = overrides.get('font') or style_conf.get('font', 'Calibri')
    heading_font = overrides.get('heading_font') or style_conf.get('heading_font', font)
    font_size = style_conf.get('font_size', 11)
    font_color = style_conf.get('font_color')
    heading_color = style_conf.get('heading_color')
    page_size = overrides.get('page_size') or style_conf.get('page_size', 'letter')
    line_spacing = style_conf.get('line_spacing', 1.15)

    margins = overrides.get('margins')
    if margins is None:
        margins = style_conf.get('margins', 1.0)

    set_document_style(
        doc,
        font_name=font,
        font_size=font_size,
        font_color=font_color,
        heading_font=heading_font,
        heading_color=heading_color,
        margins=margins,
        page_size=page_size,
        line_spacing=line_spacing,
    )

    # --- Watermark ---
    watermark_text = overrides.get('watermark') or spec.get('watermark')
    if watermark_text:
        add_text_watermark(doc, text=watermark_text)

    # --- Cover page ---
    cover = spec.get('cover')
    if cover:
        create_cover_page(
            doc,
            title=cover.get('title', 'Untitled'),
            subtitle=cover.get('subtitle'),
            author=cover.get('author'),
            date=cover.get('date'),
            logo_path=cover.get('logo'),
            title_color=cover.get('title_color', heading_color or '1F3864'),
        )

    # --- TOC ---
    toc = spec.get('toc')
    if toc:
        toc_title = toc if isinstance(toc, str) else 'Table of Contents'
        max_level = spec.get('toc_max_level', 3)
        add_table_of_contents(doc, title=toc_title, max_level=max_level)

    # --- Header ---
    header_text = spec.get('header')
    if header_text:
        for section in doc.sections:
            header = section.header
            header.is_linked_to_previous = False
            # Add a new paragraph so we don't overwrite watermark VML in paragraph 0
            para = header.add_paragraph()
            para.text = header_text
            para.alignment = WD_ALIGN_PARAGRAPH.CENTER
            if para.runs:
                para.runs[0].font.size = Pt(9)
                para.runs[0].font.color.rgb = RGBColor(0x80, 0x80, 0x80)

    # --- Footer ---
    footer_conf = spec.get('footer')
    if footer_conf:
        if footer_conf == 'page_number':
            add_page_number_footer(doc)
        elif footer_conf == 'page_x_of_y':
            add_page_x_of_y_footer(doc)
        elif isinstance(footer_conf, str):
            # Custom static footer text
            for section in doc.sections:
                footer = section.footer
                footer.is_linked_to_previous = False
                para = footer.paragraphs[0] if footer.paragraphs else footer.add_paragraph()
                para.text = footer_conf
                para.alignment = WD_ALIGN_PARAGRAPH.CENTER

    # --- Content blocks ---
    for block in spec.get('content', []):
        _render_block(doc, block, font)

    # --- Populate TOC with static entries from headings ---
    if toc:
        populate_toc(doc, max_level=spec.get('toc_max_level', 3))

    # --- Tell Word to auto-update fields (TOC, SEQ, PAGE, etc.) on open ---
    from docx.oxml.ns import qn as _qn
    settings = doc.settings.element
    update_fields = settings.find(_qn('w:updateFields'))
    if update_fields is None:
        update_fields = parse_xml(f'<w:updateFields {nsdecls("w")} w:val="true"/>')
        settings.append(update_fields)
    else:
        update_fields.set(_qn('w:val'), 'true')

    # --- Save ---
    doc.save(output_path)
    print(f'Created: {output_path}')


def _render_block(doc, block, default_font='Calibri'):
    """Render a single content block.

    Args:
        doc: Document object.
        block: Dict with 'type' and type-specific keys.
        default_font: Fallback font name.
    """
    block_type = block.get('type', '')

    if block_type == 'heading':
        level = block.get('level', 1)
        text = block.get('text', '')
        align = block.get('align')
        h = doc.add_heading(text, level=level)
        if align:
            align_map = {
                'left': WD_ALIGN_PARAGRAPH.LEFT,
                'center': WD_ALIGN_PARAGRAPH.CENTER,
                'right': WD_ALIGN_PARAGRAPH.RIGHT,
            }
            h.alignment = align_map.get(align, WD_ALIGN_PARAGRAPH.LEFT)

    elif block_type == 'paragraph':
        text = block.get('text', '')
        align = block.get('align')
        style = block.get('style')

        para = doc.add_paragraph(style=style) if style else doc.add_paragraph()
        parse_inline_formatting(para, text)

        if align:
            align_map = {
                'left': WD_ALIGN_PARAGRAPH.LEFT,
                'center': WD_ALIGN_PARAGRAPH.CENTER,
                'right': WD_ALIGN_PARAGRAPH.RIGHT,
                'justify': WD_ALIGN_PARAGRAPH.JUSTIFY,
            }
            para.alignment = align_map.get(align, WD_ALIGN_PARAGRAPH.LEFT)

    elif block_type == 'list':
        items = block.get('items', [])
        list_style = block.get('style', 'bullet')
        level = block.get('level', 1)

        if list_style == 'number':
            style_name = 'List Number' if level == 1 else f'List Number {level}'
        else:
            style_name = 'List Bullet' if level == 1 else f'List Bullet {level}'

        for item in items:
            if isinstance(item, dict):
                # Nested: {"text": "...", "children": [...]}
                para = doc.add_paragraph(style=style_name)
                parse_inline_formatting(para, item.get('text', ''))
                for child in item.get('children', []):
                    child_block = {
                        'type': 'list',
                        'style': list_style,
                        'level': level + 1,
                        'items': [child] if isinstance(child, str) else child,
                    }
                    _render_block(doc, child_block, default_font)
            else:
                para = doc.add_paragraph(style=style_name)
                parse_inline_formatting(para, str(item))

    elif block_type == 'table':
        headers = block.get('headers', [])
        rows = block.get('rows', [])
        header_bg = block.get('header_bg', '2B579A')
        header_fg = block.get('header_fg', 'FFFFFF')
        stripe_bg = block.get('stripe_bg', 'F2F2F2')
        col_widths = block.get('col_widths')
        alignment = block.get('alignment', 'left')

        add_styled_table(
            doc,
            headers=headers,
            rows=rows,
            header_bg=header_bg,
            header_fg=header_fg,
            stripe_bg=stripe_bg,
            col_widths=col_widths,
            alignment=alignment,
        )

    elif block_type == 'image':
        path = block.get('path', '')
        width = block.get('width')
        height = block.get('height')
        kwargs = {}
        if width:
            kwargs['width'] = Inches(width)
        if height:
            kwargs['height'] = Inches(height)
        doc.add_picture(path, **kwargs)

    elif block_type == 'page_break':
        doc.add_page_break()

    elif block_type == 'horizontal_rule':
        color = block.get('color', '999999')
        add_horizontal_rule(doc, color=color)

    elif block_type == 'spacer':
        count = block.get('lines', 1)
        for _ in range(count):
            doc.add_paragraph()

    elif block_type == 'bookmark':
        name = block.get('name', 'bookmark')
        text = block.get('text', '')
        para = doc.add_paragraph()
        add_bookmark(para, name, text)

    elif block_type == 'cross_reference':
        bookmark_name = block.get('bookmark', '')
        display = block.get('display', '')
        para = doc.add_paragraph()
        add_cross_reference(para, bookmark_name, display)

    elif block_type == 'field':
        instruction = block.get('instruction', ' PAGE ')
        display = block.get('display', '')
        font_name = block.get('font')
        font_size = block.get('font_size')
        para = doc.add_paragraph()
        add_field_code(para, instruction, display, font_name, font_size)

    elif block_type == 'caption':
        label = block.get('label', 'Figure')
        text = block.get('text', '')
        fmt = block.get('format', 'ARABIC')
        add_caption(doc, label, text, fmt)

    elif block_type == 'footnote':
        text = block.get('text', '')
        attach = block.get('attach_to_previous', False)
        if attach and doc.paragraphs:
            para = doc.paragraphs[-1]
        else:
            para = doc.add_paragraph(text[:40] + '...' if len(text) > 40 else text)
        add_footnote(doc, para, text)

    elif block_type == 'checkbox':
        label = block.get('label', '')
        checked = block.get('checked', False)
        tag = block.get('tag', 'checkbox')
        if label:
            doc.add_paragraph(label)
        add_content_control(doc, 'checkbox', tag=tag, checked=checked)

    elif block_type == 'dropdown':
        label = block.get('label', '')
        options = block.get('options', ['Option 1', 'Option 2'])
        tag = block.get('tag', 'dropdown')
        default = block.get('default')
        if label:
            doc.add_paragraph(label)
        kwargs = {'tag': tag, 'options': options}
        if default:
            kwargs['default'] = default
        add_content_control(doc, 'dropdown', **kwargs)

    elif block_type == 'text_input':
        label = block.get('label', '')
        placeholder = block.get('placeholder', 'Click here to enter text.')
        tag = block.get('tag', 'text_input')
        if label:
            doc.add_paragraph(label)
        add_content_control(doc, 'text_input', tag=tag, placeholder=placeholder)

    elif block_type == 'date_picker':
        label = block.get('label', '')
        fmt = block.get('format', 'M/d/yyyy')
        tag = block.get('tag', 'date_picker')
        default = block.get('default', '')
        if label:
            doc.add_paragraph(label)
        add_content_control(doc, 'date_picker', tag=tag, fmt=fmt, default=default)

    elif block_type == 'text_box':
        text = block.get('text', '')
        width = block.get('width', 3.0)
        height = block.get('height', 2.0)
        fill = block.get('fill')
        border = block.get('border_color', '000000')
        wrap = block.get('wrap', 'square')
        para = doc.add_paragraph()
        add_text_box(para, text=text, width=width, height=height,
                     fill=fill, border_color=border, wrap=wrap)

    elif block_type == 'math':
        equation = block.get('equation', 'fraction')
        kwargs = {}
        for key in ('numerator', 'denominator', 'base', 'superscript',
                     'subscript', 'radicand', 'degree', 'rows'):
            if key in block:
                kwargs[key] = block[key]
        para = doc.add_paragraph()
        add_math_equation(para, equation, **kwargs)

    elif block_type == 'drop_cap':
        letter = block.get('letter', '')
        text = block.get('text', '')
        lines = block.get('lines', 3)
        add_drop_cap(doc, letter, text, lines)

    elif block_type == 'section_break':
        break_type = block.get('break', 'new_page')
        orientation = block.get('orientation')
        cols = block.get('cols')
        col_spacing = block.get('col_spacing', 0.5)
        add_section_break(doc, break_type=break_type, orientation=orientation,
                          cols=cols, col_spacing=col_spacing)

    elif block_type == 'custom_style':
        name = block.get('name', 'CustomStyle')
        style_type = block.get('style_type', 'paragraph')
        based_on = block.get('based_on', 'Normal')
        font = block.get('font')
        size = block.get('size')
        bold = block.get('bold', False)
        italic = block.get('italic', False)
        color = block.get('color')
        spacing_before = block.get('spacing_before')
        spacing_after = block.get('spacing_after')
        alignment = block.get('alignment')
        add_custom_style(doc, name, style_type=style_type, based_on=based_on,
                         font=font, size=size, bold=bold, italic=italic,
                         color=color, spacing_before=spacing_before,
                         spacing_after=spacing_after, alignment=alignment)

    elif block_type == 'tab_line':
        items = block.get('items', [])
        tabs = block.get('tabs', [])
        para = doc.add_paragraph()
        if tabs:
            add_tab_stops(para, tabs)
        para.add_run('\t'.join(str(item) for item in items))

    else:
        print(f'Warning: Unknown block type "{block_type}", skipping.')


def main():
    parser = argparse.ArgumentParser(
        description='Create Word documents from JSON specifications.',
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog='Example: python3 docx_builder.py spec.json output.docx --verify --watermark=DRAFT'
    )
    parser.add_argument('spec', help='Path to JSON spec file')
    parser.add_argument('output', help='Output .docx file path')
    parser.add_argument('--font', help='Override body font')
    parser.add_argument('--heading-font', help='Override heading font')
    parser.add_argument('--page-size', choices=['letter', 'a4'], help='Page size')
    parser.add_argument('--watermark', help='Watermark text (e.g., DRAFT)')
    parser.add_argument('--margins', type=float, help='Margins in inches (all sides)')
    parser.add_argument('--edit', metavar='INPUT',
                        help='Edit existing .docx instead of creating new')
    parser.add_argument('--verify', action='store_true',
                        help='Validate the output document after building')
    parser.add_argument('--pdf', action='store_true',
                        help='Export PDF via LibreOffice (implies --verify)')

    args = parser.parse_args()

    # --pdf implies --verify
    if args.pdf:
        args.verify = True

    # Read spec
    with open(args.spec, 'r', encoding='utf-8') as f:
        spec = json.load(f)

    # Edit mode: apply edits from spec to existing document
    if args.edit:
        edits = spec.get('edits', spec.get('content', []))
        result = edit_document(
            input_path=args.edit,
            output_path=args.output,
            edits=edits,
        )
        print(f'Edited: {args.output} ({result["edits_applied"]} edit(s) applied)')
        return

    # Build overrides from CLI args
    overrides = {}
    if args.font:
        overrides['font'] = args.font
    if args.heading_font:
        overrides['heading_font'] = args.heading_font
    if args.page_size:
        overrides['page_size'] = args.page_size
    if args.watermark:
        overrides['watermark'] = args.watermark
    if args.margins is not None:
        overrides['margins'] = args.margins

    build_document(spec, args.output, overrides)

    # Post-build verification
    if args.verify:
        import verify
        import soffice

        result = verify.validate_document(args.output)
        for err in result.errors:
            print(f'  ERROR: {err}', file=sys.stderr)
        for warn in result.warnings:
            print(f'  WARN: {warn}', file=sys.stderr)

        if not result.ok:
            print(f'Verification FAILED: {result.summary()}')
            sys.exit(1)

        status_parts = [result.summary()]

        # Update fields via LibreOffice if available
        if soffice.is_available():
            try:
                soffice.update_fields(args.output)
                status_parts.append('Fields updated')
            except Exception as e:
                print(f'  WARN: Field update failed: {e}', file=sys.stderr)
        else:
            print('  NOTE: LibreOffice not found — field update skipped', file=sys.stderr)

        # PDF export
        if args.pdf:
            if soffice.is_available():
                try:
                    pdf_path = soffice.convert_to_pdf(args.output)
                    status_parts.append(f'PDF exported: {pdf_path}')
                except Exception as e:
                    print(f'  WARN: PDF export failed: {e}', file=sys.stderr)
            else:
                print('  NOTE: LibreOffice not found — PDF export skipped', file=sys.stderr)

        print(f'Verified: {" | ".join(status_parts)}')


if __name__ == '__main__':
    main()
