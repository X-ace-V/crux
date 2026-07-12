#!/usr/bin/env python3
"""
pdf_builder.py — CLI tool to create PDF documents from JSON specifications.

Usage:
    python3 pdf_builder.py spec.json output.pdf [options]

Options:
    --font=NAME         Override body font (default: from spec or 'Helvetica')
    --page-size=SIZE    Override page size: 'letter', 'a4', 'a3', 'a5', 'legal'
    --orientation=ORI   'portrait' or 'landscape'
    --watermark=TEXT    Add watermark text (e.g., 'DRAFT', 'CONFIDENTIAL')
    --margins=INCHES    Override margins (single value for all sides)
"""

import sys
import os
import json
import argparse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from pdf_helpers import PDFDocument, _parse_color


def build_document(spec, output_path, overrides=None):
    """Build a PDF document from a JSON specification.

    Args:
        spec: Parsed JSON spec dict.
        output_path: Path to save the .pdf file.
        overrides: Dict of CLI overrides.
    """
    overrides = overrides or {}

    # --- Style config ---
    style_conf = spec.get('style', {})
    font = overrides.get('font') or style_conf.get('font', 'Helvetica')
    heading_font = style_conf.get('heading_font', font)
    font_size = style_conf.get('font_size', 11)
    font_color = style_conf.get('font_color')
    heading_color = style_conf.get('heading_color', '1F3864')
    page_size = overrides.get('page_size') or style_conf.get('page_size', 'letter')
    orientation = overrides.get('orientation') or style_conf.get('orientation', 'portrait')
    line_spacing = style_conf.get('line_spacing')
    margins = overrides.get('margins')
    if margins is None:
        margins = style_conf.get('margins', 0.75)

    # --- Create document ---
    doc = PDFDocument(
        output_path,
        page_size=page_size,
        orientation=orientation,
        margins=margins,
        title=spec.get('title', ''),
        author=spec.get('author', ''),
        subject=spec.get('subject', ''),
    )

    doc.set_style(
        font=font,
        font_size=font_size,
        font_color=font_color,
        heading_font=heading_font,
        heading_color=heading_color,
        line_spacing=line_spacing,
    )

    # --- Watermark ---
    watermark_text = overrides.get('watermark') or spec.get('watermark')
    if watermark_text:
        wm_conf = spec.get('watermark_config', {})
        doc.set_watermark(
            watermark_text,
            color=wm_conf.get('color'),
            font_size=wm_conf.get('font_size', 60),
        )

    # --- Header ---
    header_text = spec.get('header')
    if header_text:
        doc.set_header(header_text)

    # --- Footer ---
    footer_conf = spec.get('footer')
    if footer_conf:
        if footer_conf in ('page_number', 'page_x_of_y'):
            doc.set_footer(footer_type=footer_conf)
        elif isinstance(footer_conf, str):
            doc.set_footer(footer_type='text', text=footer_conf)
        elif isinstance(footer_conf, dict):
            doc.set_footer(
                footer_type=footer_conf.get('type', 'page_x_of_y'),
                text=footer_conf.get('text'),
            )

    # --- Cover page ---
    cover = spec.get('cover')
    if cover:
        doc.add_cover_page(
            title=cover.get('title', 'Untitled'),
            subtitle=cover.get('subtitle'),
            author=cover.get('author'),
            date=cover.get('date'),
            logo_path=cover.get('logo'),
            logo_width=cover.get('logo_width', 2.0),
            title_color=cover.get('title_color', heading_color),
        )

    # --- TOC ---
    toc = spec.get('toc')
    if toc:
        toc_title = toc if isinstance(toc, str) else 'Table of Contents'
        doc.add_table_of_contents(title=toc_title)

    # --- Content blocks ---
    for block in spec.get('content', []):
        _render_block(doc, block)

    # --- Build ---
    doc.build()


def _render_block(doc, block):
    """Render a single content block.

    Args:
        doc: PDFDocument object.
        block: Dict with 'type' and type-specific keys.
    """
    block_type = block.get('type', '')

    if block_type == 'heading':
        doc.add_heading(
            text=block.get('text', ''),
            level=block.get('level', 1),
            align=block.get('align', 'left'),
            color=block.get('color'),
            bookmark=block.get('bookmark'),
        )

    elif block_type == 'paragraph':
        doc.add_paragraph(
            text=block.get('text', ''),
            align=block.get('align', 'left'),
            indent=block.get('indent', 0),
            style=block.get('style'),
            font=block.get('font'),
            font_size=block.get('font_size'),
            color=block.get('color'),
            bold=block.get('bold', False),
            italic=block.get('italic', False),
            space_before=block.get('space_before'),
            space_after=block.get('space_after'),
        )

    elif block_type == 'code':
        doc.add_preformatted(
            text=block.get('text', ''),
            font=block.get('font', 'Courier'),
            font_size=block.get('font_size', 9),
            bg_color=block.get('bg_color', 'F5F5F5'),
        )

    elif block_type == 'list':
        doc.add_list(
            items=block.get('items', []),
            style=block.get('style', 'bullet'),
            indent=block.get('indent', 0),
            font_size=block.get('font_size'),
            color=block.get('color'),
        )

    elif block_type == 'table':
        doc.add_table(
            headers=block.get('headers', []),
            rows=block.get('rows', []),
            header_bg=block.get('header_bg', '2B579A'),
            header_fg=block.get('header_fg', 'FFFFFF'),
            stripe_bg=block.get('stripe_bg', 'F2F2F2'),
            col_widths=block.get('col_widths'),
            align=block.get('align', 'left'),
            font_size=block.get('font_size', 9),
            border_color=block.get('border_color', 'CCCCCC'),
        )

    elif block_type == 'key_value':
        doc.add_key_value_table(
            data=block.get('data', []),
            key_width=block.get('key_width', 2.0),
            value_width=block.get('value_width', 4.0),
            key_bold=block.get('key_bold', True),
            border=block.get('border', False),
        )

    elif block_type == 'image':
        doc.add_image(
            path=block.get('path', ''),
            width=block.get('width'),
            height=block.get('height'),
            align=block.get('align', 'center'),
            caption=block.get('caption'),
        )

    elif block_type == 'bar_chart':
        doc.add_bar_chart(
            categories=block.get('categories', []),
            datasets=block.get('datasets', []),
            width=block.get('width', 5),
            height=block.get('height', 3),
            title=block.get('title'),
            legend_labels=block.get('legend_labels'),
            chart_colors=block.get('colors'),
            horizontal=block.get('horizontal', False),
        )

    elif block_type == 'line_chart':
        doc.add_line_chart(
            x_data=block.get('x_data', []),
            y_datasets=block.get('y_datasets', []),
            width=block.get('width', 5),
            height=block.get('height', 3),
            title=block.get('title'),
            legend_labels=block.get('legend_labels'),
            line_colors=block.get('colors'),
        )

    elif block_type == 'pie_chart':
        doc.add_pie_chart(
            labels=block.get('labels', []),
            data=block.get('data', []),
            width=block.get('width', 4),
            height=block.get('height', 3),
            title=block.get('title'),
            chart_colors=block.get('colors'),
        )

    elif block_type == 'drawing':
        doc.add_drawing(
            shapes=block.get('shapes', []),
            width=block.get('width', 4),
            height=block.get('height', 3),
        )

    elif block_type == 'page_break':
        doc.add_page_break()

    elif block_type == 'spacer':
        doc.add_spacer(height=block.get('height', 0.25))

    elif block_type == 'horizontal_rule':
        doc.add_horizontal_rule(
            color=block.get('color', '999999'),
            width=block.get('width', '100%'),
            thickness=block.get('thickness', 1),
        )

    elif block_type == 'callout':
        doc.add_callout(
            text=block.get('text', ''),
            style=block.get('style', 'info'),
            title=block.get('title'),
        )

    elif block_type == 'bookmark':
        doc.add_bookmark(
            name=block.get('name', 'bookmark'),
            text=block.get('text', ''),
        )

    elif block_type == 'custom_style':
        doc.add_custom_style(
            name=block.get('name', 'Custom'),
            font=block.get('font'),
            font_size=block.get('font_size'),
            color=block.get('color'),
            bold=block.get('bold', False),
            italic=block.get('italic', False),
            alignment=block.get('alignment', 'left'),
            space_before=block.get('space_before'),
            space_after=block.get('space_after'),
            bg_color=block.get('bg_color'),
            border_padding=block.get('border_padding'),
            left_indent=block.get('left_indent'),
        )

    else:
        print(f'Warning: Unknown block type "{block_type}", skipping.')


def main():
    parser = argparse.ArgumentParser(
        description='Create PDF documents from JSON specifications.',
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument('spec', help='Path to JSON spec file')
    parser.add_argument('output', help='Output .pdf file path')
    parser.add_argument('--font', help='Override body font')
    parser.add_argument('--page-size', choices=['letter', 'a4', 'a3', 'a5', 'legal'],
                        help='Page size')
    parser.add_argument('--orientation', choices=['portrait', 'landscape'],
                        help='Page orientation')
    parser.add_argument('--watermark', help='Watermark text')
    parser.add_argument('--margins', type=float, help='Margins in inches (all sides)')
    parser.add_argument('--verify', action='store_true',
                        help='Run structural validation after building')
    parser.add_argument('--visual', action='store_true',
                        help='Run visual verification after building (requires pdf2image + Poppler)')
    parser.add_argument('--output-dir',
                        help='Save page screenshots to this directory (implies --visual)')

    args = parser.parse_args()

    try:
        with open(args.spec, 'r', encoding='utf-8') as f:
            spec = json.load(f)
    except FileNotFoundError:
        print(f'ERROR: spec file not found: {args.spec}')
        sys.exit(1)
    except json.JSONDecodeError as e:
        print(f'ERROR: invalid JSON in {args.spec} at line {e.lineno}, column {e.colno}: {e.msg}')
        sys.exit(1)

    overrides = {}
    if args.font:
        overrides['font'] = args.font
    if args.page_size:
        overrides['page_size'] = args.page_size
    if args.orientation:
        overrides['orientation'] = args.orientation
    if args.watermark:
        overrides['watermark'] = args.watermark
    if args.margins is not None:
        overrides['margins'] = args.margins

    build_document(spec, args.output, overrides)

    # --- Post-build verification ---
    if args.output_dir:
        args.verify = True
        args.visual = True

    if args.verify or args.visual:
        from verify import validate_pdf, visual_check, print_report

        structural = validate_pdf(args.output)

        visual_result = None
        if args.visual:
            visual_result = visual_check(
                args.output,
                output_dir=args.output_dir,
            )

        print_report(structural, visual_result)

        if not structural['valid']:
            sys.exit(1)

        # Visual verification is best-effort: missing Poppler/pdf2image or a
        # render error is a warning, not a failure — the PDF is already built and
        # structurally valid. Only an actually-rendered blank page fails.
        if visual_result and visual_result.get('available') and visual_result.get('pages'):
            blank_pages = [p for p in visual_result['pages'] if p['is_blank']]
            if blank_pages:
                page_nums = ', '.join(str(p['page']) for p in blank_pages)
                print(f'FAIL: Blank pages detected: {page_nums}')
                sys.exit(1)

        # Summary line
        info = structural['info']
        summary = f"OK: Valid | {info.get('page_count', '?')} pages | {info.get('file_size_human', '?')}"
        if visual_result and visual_result.get('available') and visual_result.get('pages'):
            content_count = sum(1 for p in visual_result['pages'] if not p['is_blank'])
            total = len(visual_result['pages'])
            summary += f" | Visual: {content_count}/{total} pages have content"
        print(summary)


if __name__ == '__main__':
    main()
