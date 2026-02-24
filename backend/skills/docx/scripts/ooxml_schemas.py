"""
ooxml_schemas.py — OOXML XML schema templates and namespace registry.

Provides everything AI models need to compose advanced Word documents:
- Complete namespace registry for all 15 OOXML namespaces
- Measurement constants and conversion functions
- Field code constants and date format patterns
- Preset shape geometries
- XML schema template functions for bookmarks, cross-references, field codes,
  captions, footnotes, content controls, floating images, text boxes, shapes,
  math equations, drop caps, and section breaks.

All template functions return valid XML strings that can be parsed with
``docx.oxml.parse_xml()``.
"""

from docx.oxml.ns import nsdecls

# ---------------------------------------------------------------------------
# 1a. Namespace Registry
# ---------------------------------------------------------------------------

OOXML_NS = {
    'w':    'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
    'r':    'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
    'wp':   'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing',
    'a':    'http://schemas.openxmlformats.org/drawingml/2006/main',
    'pic':  'http://schemas.openxmlformats.org/drawingml/2006/picture',
    'wps':  'http://schemas.microsoft.com/office/word/2010/wordprocessingShape',
    'wpg':  'http://schemas.microsoft.com/office/word/2010/wordprocessingGroup',
    'mc':   'http://schemas.openxmlformats.org/markup-compatibility/2006',
    'v':    'urn:schemas-microsoft-com:vml',
    'o':    'urn:schemas-microsoft-com:office:office',
    'w10':  'urn:schemas-microsoft-com:office:word',
    'm':    'http://schemas.openxmlformats.org/officeDocument/2006/math',
    'w14':  'http://schemas.microsoft.com/office/word/2010/wordml',
    'w15':  'http://schemas.microsoft.com/office/word/2012/wordml',
    'wp14': 'http://schemas.microsoft.com/office/word/2010/wordprocessingDrawing',
}

# Prefixes that python-docx's nsdecls() knows about
_PYDOCX_PREFIXES = {'w', 'r', 'wp', 'a', 'pic', 'm', 'w14'}


def _ns_decl(*prefixes):
    """Build namespace declarations for the given prefixes.

    Uses ``nsdecls()`` for prefixes registered in python-docx's nsmap,
    and falls back to manual ``xmlns:`` for others.

    Args:
        *prefixes: Namespace prefix strings (e.g. 'w', 'wps', 'mc').

    Returns:
        A string of namespace declarations suitable for embedding in XML.
    """
    pydocx = [p for p in prefixes if p in _PYDOCX_PREFIXES]
    manual = [p for p in prefixes if p not in _PYDOCX_PREFIXES]

    parts = []
    if pydocx:
        parts.append(nsdecls(*pydocx))
    for p in manual:
        uri = OOXML_NS.get(p)
        if uri:
            parts.append(f'xmlns:{p}="{uri}"')
    return ' '.join(parts)


# ---------------------------------------------------------------------------
# 1b. Constants
# ---------------------------------------------------------------------------

# Measurement conversions
EMU_PER_INCH = 914400
TWIPS_PER_INCH = 1440
EMU_PER_CM = 360000
EMU_PER_PT = 12700


def inches_to_emu(inches):
    """Convert inches to EMUs (English Metric Units)."""
    return int(inches * EMU_PER_INCH)


def inches_to_twips(inches):
    """Convert inches to twips (1/1440 inch)."""
    return int(inches * TWIPS_PER_INCH)


def cm_to_emu(cm):
    """Convert centimeters to EMUs."""
    return int(cm * EMU_PER_CM)


def pt_to_emu(pt):
    """Convert points to EMUs."""
    return int(pt * EMU_PER_PT)


def emu_to_inches(emu):
    """Convert EMUs to inches."""
    return emu / EMU_PER_INCH


# Field codes
FIELD_CODES = {
    'page':      'PAGE',
    'numpages':  'NUMPAGES',
    'date':      'DATE',
    'time':      'TIME',
    'author':    'AUTHOR',
    'title':     'TITLE',
    'filename':  'FILENAME',
    'toc':       'TOC',
    'ref':       'REF',
    'seq':       'SEQ',
    'styleref':  'STYLEREF',
    'if':        'IF',
    'mergefield': 'MERGEFIELD',
    'hyperlink': 'HYPERLINK',
    'bookmark':  'PAGEREF',
}

DATE_FORMATS = {
    'us_short':      r'M/d/yyyy',
    'us_long':       r'MMMM d, yyyy',
    'eu_short':      r'd/M/yyyy',
    'eu_long':       r'd MMMM yyyy',
    'iso':           r'yyyy-MM-dd',
    'month_year':    r'MMMM yyyy',
    'day_month':     r'd MMMM',
    'time_12h':      r'h:mm AM/PM',
    'time_24h':      r'HH:mm',
    'datetime_us':   r'M/d/yyyy h:mm AM/PM',
    'datetime_iso':  r'yyyy-MM-dd HH:mm',
}

# Preset shape geometries (DrawingML preset names)
PRESET_GEOMETRIES = {
    'rect':             'rect',
    'round_rect':       'roundRect',
    'ellipse':          'ellipse',
    'triangle':         'triangle',
    'diamond':          'diamond',
    'pentagon':         'pentagon',
    'hexagon':          'hexagon',
    'arrow_right':      'rightArrow',
    'arrow_left':       'leftArrow',
    'arrow_up':         'upArrow',
    'arrow_down':       'downArrow',
    'star5':            'star5',
    'star4':            'star4',
    'heart':            'heart',
    'lightning':        'lightningBolt',
    'callout_rect':     'wedgeRectCallout',
    'callout_round':    'wedgeRoundRectCallout',
    'line':             'line',
    'bracket_pair':     'bracketPair',
    'brace_pair':       'bracePair',
    'cloud':            'cloud',
    'plus':             'mathPlus',
    'minus':            'mathMinus',
}


# ---------------------------------------------------------------------------
# 1c. XML Schema Template Functions
# ---------------------------------------------------------------------------

# ---- Tier 1: High Value ----

def bookmark_start_xml(bookmark_id, name):
    """XML for w:bookmarkStart element.

    Args:
        bookmark_id: Unique integer ID for the bookmark.
        name: Bookmark name string.

    Returns:
        XML string for ``<w:bookmarkStart>``.
    """
    return (
        f'<w:bookmarkStart {_ns_decl("w")} '
        f'w:id="{bookmark_id}" w:name="{name}"/>'
    )


def bookmark_end_xml(bookmark_id):
    """XML for w:bookmarkEnd element.

    Args:
        bookmark_id: Must match the corresponding bookmarkStart ID.

    Returns:
        XML string for ``<w:bookmarkEnd>``.
    """
    return f'<w:bookmarkEnd {_ns_decl("w")} w:id="{bookmark_id}"/>'


def cross_reference_xml(bookmark_name, display_text=''):
    """XML for a REF field in a w:r container (cross-reference to a bookmark).

    Args:
        bookmark_name: Name of the target bookmark.
        display_text: Text to display before field updates.

    Returns:
        XML string for a complete field code run sequence.
    """
    return field_code_xml(f' REF {bookmark_name} \\h ', display_text)


def field_code_xml(instruction, display_text=''):
    """XML for a generic Word field code (begin/instrText/separate/end).

    Args:
        instruction: The field instruction string (e.g. ' PAGE ', ' TOC \\\\o "1-3" ').
        display_text: Placeholder display text.

    Returns:
        XML string containing the full field code run sequence wrapped in w:r elements.
    """
    ns = _ns_decl('w')
    parts = [
        f'<w:r {ns}><w:fldChar w:fldCharType="begin"/></w:r>',
        f'<w:r {ns}><w:instrText xml:space="preserve">{instruction}</w:instrText></w:r>',
        f'<w:r {ns}><w:fldChar w:fldCharType="separate"/></w:r>',
    ]
    if display_text:
        parts.append(f'<w:r {ns}><w:t xml:space="preserve">{display_text}</w:t></w:r>')
    parts.append(f'<w:r {ns}><w:fldChar w:fldCharType="end"/></w:r>')
    # Wrap in a paragraph so it parses as a single element
    return f'<w:p {ns}>{"".join(parts)}</w:p>'


def seq_field_xml(identifier='Figure', fmt='ARABIC'):
    """XML for a SEQ (auto-numbering) field.

    Args:
        identifier: Sequence name (e.g. 'Figure', 'Table', 'Equation').
        fmt: Number format — ARABIC, roman, Roman, alphabetic, ALPHABETIC.

    Returns:
        XML string for a SEQ field code paragraph.
    """
    fmt_switch = f' \\* {fmt}' if fmt and fmt != 'ARABIC' else ''
    return field_code_xml(f' SEQ {identifier}{fmt_switch} ')


def styleref_field_xml(style_name):
    """XML for a STYLEREF field that references the nearest heading of a given style.

    Args:
        style_name: Name of the style to reference (e.g. 'Heading 1').

    Returns:
        XML string for a STYLEREF field code paragraph.
    """
    return field_code_xml(f' STYLEREF "{style_name}" ')


def if_field_xml(expression, true_text, false_text):
    """XML for an IF field.

    Args:
        expression: Comparison expression (e.g. '1 = 1').
        true_text: Text if expression is true.
        false_text: Text if expression is false.

    Returns:
        XML string for an IF field code paragraph.
    """
    return field_code_xml(f' IF {expression} "{true_text}" "{false_text}" ')


def date_field_xml(format_key='iso'):
    """XML for a DATE field with a format pattern.

    Args:
        format_key: Key from DATE_FORMATS dict, or a raw date format string.

    Returns:
        XML string for a DATE field code paragraph.
    """
    fmt = DATE_FORMATS.get(format_key, format_key)
    return field_code_xml(f' DATE \\@ "{fmt}" ')


def caption_paragraph_xml(label='Figure', text='', fmt='ARABIC'):
    """XML for a caption paragraph like "Figure 1: Description".

    Combines a label, a SEQ field, and optional description text.

    Args:
        label: Caption label (e.g. 'Figure', 'Table').
        text: Description text after the number.
        fmt: Number format for the SEQ field.

    Returns:
        XML string for a complete caption paragraph.
    """
    ns = _ns_decl('w')
    fmt_switch = f' \\* {fmt}' if fmt and fmt != 'ARABIC' else ''
    sep = ': ' if text else ''
    return (
        f'<w:p {ns}>'
        f'  <w:pPr><w:pStyle w:val="Caption"/></w:pPr>'
        f'  <w:r><w:t xml:space="preserve">{label} </w:t></w:r>'
        f'  <w:r><w:fldChar w:fldCharType="begin"/></w:r>'
        f'  <w:r><w:instrText xml:space="preserve"> SEQ {label}{fmt_switch} </w:instrText></w:r>'
        f'  <w:r><w:fldChar w:fldCharType="separate"/></w:r>'
        f'  <w:r><w:t>0</w:t></w:r>'
        f'  <w:r><w:fldChar w:fldCharType="end"/></w:r>'
        f'  <w:r><w:t xml:space="preserve">{sep}{text}</w:t></w:r>'
        f'</w:p>'
    )


def custom_paragraph_style_xml(name, based_on='Normal', font_name=None,
                                font_size=None, bold=False, italic=False,
                                color=None, alignment=None,
                                space_before=None, space_after=None):
    """XML for a w:style element (paragraph style definition reference).

    This is primarily for AI model reference. In practice, use
    ``doc.styles.add_style()`` via the helper function.

    Args:
        name: Style name.
        based_on: Base style name.
        font_name: Font name.
        font_size: Font size in half-points.
        bold: Whether bold.
        italic: Whether italic.
        color: Hex color string (e.g. '1F3864').
        alignment: 'left', 'center', 'right', 'both'.
        space_before: Space before in twips.
        space_after: Space after in twips.

    Returns:
        XML string for a w:style element.
    """
    ns = _ns_decl('w')

    rpr_parts = []
    if font_name:
        rpr_parts.append(f'<w:rFonts w:ascii="{font_name}" w:hAnsi="{font_name}"/>')
    if font_size:
        rpr_parts.append(f'<w:sz w:val="{font_size}"/>')
    if bold:
        rpr_parts.append('<w:b/>')
    if italic:
        rpr_parts.append('<w:i/>')
    if color:
        rpr_parts.append(f'<w:color w:val="{color}"/>')

    ppr_parts = []
    if alignment:
        ppr_parts.append(f'<w:jc w:val="{alignment}"/>')
    if space_before is not None or space_after is not None:
        sb = f' w:before="{space_before}"' if space_before is not None else ''
        sa = f' w:after="{space_after}"' if space_after is not None else ''
        ppr_parts.append(f'<w:spacing{sb}{sa}/>')

    rpr_xml = f'<w:rPr>{"".join(rpr_parts)}</w:rPr>' if rpr_parts else ''
    ppr_xml = f'<w:pPr>{"".join(ppr_parts)}</w:pPr>' if ppr_parts else ''

    return (
        f'<w:style {ns} w:type="paragraph" w:styleId="{name}">'
        f'  <w:name w:val="{name}"/>'
        f'  <w:basedOn w:val="{based_on}"/>'
        f'  {ppr_xml}'
        f'  {rpr_xml}'
        f'</w:style>'
    )


def tab_stop_xml(position_twips, alignment='left', leader='none'):
    """XML for a single w:tab element inside w:tabs.

    Args:
        position_twips: Tab stop position in twips.
        alignment: 'left', 'center', 'right', 'decimal'.
        leader: 'none', 'dot', 'hyphen', 'underscore'.

    Returns:
        XML string for a w:tab element.
    """
    return (
        f'<w:tab w:val="{alignment}" w:pos="{position_twips}" w:leader="{leader}"/>'
    )


def tab_stops_ppr_xml(tabs):
    """XML for w:tabs element containing multiple tab stops.

    Args:
        tabs: List of dicts with keys 'position' (inches), 'alignment', 'leader'.

    Returns:
        XML string for a w:tabs element (to be placed inside w:pPr).
    """
    ns = _ns_decl('w')
    tab_elements = []
    for t in tabs:
        pos = inches_to_twips(t.get('position', 0))
        align = t.get('alignment', 'left')
        leader = t.get('leader', 'none')
        tab_elements.append(
            f'<w:tab w:val="{align}" w:pos="{pos}" w:leader="{leader}"/>'
        )
    return f'<w:tabs {ns}>{"".join(tab_elements)}</w:tabs>'


def footnotes_part_xml():
    """XML for an initial footnotes.xml part with separator footnotes (IDs -1, 0).

    Returns:
        Complete XML string for the footnotes part.
    """
    ns = _ns_decl('w', 'r')
    return (
        f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        f'<w:footnotes {ns}>'
        f'  <w:footnote w:type="separator" w:id="-1">'
        f'    <w:p><w:r><w:separator/></w:r></w:p>'
        f'  </w:footnote>'
        f'  <w:footnote w:type="continuationSeparator" w:id="0">'
        f'    <w:p><w:r><w:continuationSeparator/></w:r></w:p>'
        f'  </w:footnote>'
        f'</w:footnotes>'
    )


def footnote_content_xml(footnote_id, text):
    """XML for a footnote element to go inside the footnotes part.

    Args:
        footnote_id: Unique integer ID (>= 1).
        text: Footnote text content.

    Returns:
        XML string for a w:footnote element.
    """
    ns = _ns_decl('w')
    return (
        f'<w:footnote {ns} w:id="{footnote_id}">'
        f'  <w:p>'
        f'    <w:pPr><w:pStyle w:val="FootnoteText"/></w:pPr>'
        f'    <w:r>'
        f'      <w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr>'
        f'      <w:footnoteRef/>'
        f'    </w:r>'
        f'    <w:r><w:t xml:space="preserve"> {text}</w:t></w:r>'
        f'  </w:p>'
        f'</w:footnote>'
    )


def footnote_reference_xml(footnote_id):
    """XML for a footnote reference run to be inserted in body text.

    Args:
        footnote_id: Must match the footnote element ID.

    Returns:
        XML string for a w:r containing the footnote reference.
    """
    ns = _ns_decl('w')
    return (
        f'<w:r {ns}>'
        f'  <w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr>'
        f'  <w:footnoteReference w:id="{footnote_id}"/>'
        f'</w:r>'
    )


# ---- Tier 2: Medium Value ----

def sdt_checkbox_xml(tag='checkbox1', checked=False):
    """XML for a structured document tag checkbox (w14:checkbox).

    Args:
        tag: Tag name for the content control.
        checked: Whether the checkbox is initially checked.

    Returns:
        XML string for a w:sdt checkbox element.
    """
    ns = _ns_decl('w', 'w14')
    checked_val = '1' if checked else '0'
    char_checked = '\u2612'  # ballot box with check
    char_unchecked = '\u2610'  # ballot box
    display_char = char_checked if checked else char_unchecked
    return (
        f'<w:sdt {ns}>'
        f'  <w:sdtPr>'
        f'    <w:tag w:val="{tag}"/>'
        f'    <w14:checkbox>'
        f'      <w14:checked w14:val="{checked_val}"/>'
        f'      <w14:checkedState w14:val="2612" w14:font="MS Gothic"/>'
        f'      <w14:uncheckedState w14:val="2610" w14:font="MS Gothic"/>'
        f'    </w14:checkbox>'
        f'  </w:sdtPr>'
        f'  <w:sdtContent>'
        f'    <w:r>'
        f'      <w:rPr><w:rFonts w:ascii="MS Gothic" w:hAnsi="MS Gothic"/></w:rPr>'
        f'      <w:t>{display_char}</w:t>'
        f'    </w:r>'
        f'  </w:sdtContent>'
        f'</w:sdt>'
    )


def sdt_dropdown_xml(tag='dropdown1', options=None, default=None):
    """XML for a structured document tag dropdown list.

    Args:
        tag: Tag name for the content control.
        options: List of option strings.
        default: Default display value.

    Returns:
        XML string for a w:sdt dropdown element.
    """
    ns = _ns_decl('w')
    options = options or ['Option 1', 'Option 2']
    default = default or options[0]
    opts_xml = ''.join(
        f'<w:listItem w:displayText="{o}" w:value="{o}"/>' for o in options
    )
    return (
        f'<w:sdt {ns}>'
        f'  <w:sdtPr>'
        f'    <w:tag w:val="{tag}"/>'
        f'    <w:dropDownList>{opts_xml}</w:dropDownList>'
        f'  </w:sdtPr>'
        f'  <w:sdtContent>'
        f'    <w:r><w:t>{default}</w:t></w:r>'
        f'  </w:sdtContent>'
        f'</w:sdt>'
    )


def sdt_text_input_xml(tag='textinput1', placeholder='Click here to enter text.'):
    """XML for a structured document tag plain text input.

    Args:
        tag: Tag name for the content control.
        placeholder: Placeholder text shown when empty.

    Returns:
        XML string for a w:sdt text input element.
    """
    ns = _ns_decl('w')
    return (
        f'<w:sdt {ns}>'
        f'  <w:sdtPr>'
        f'    <w:tag w:val="{tag}"/>'
        f'    <w:showingPlcHdr/>'
        f'    <w:text/>'
        f'  </w:sdtPr>'
        f'  <w:sdtContent>'
        f'    <w:r>'
        f'      <w:rPr><w:rStyle w:val="PlaceholderText"/></w:rPr>'
        f'      <w:t>{placeholder}</w:t>'
        f'    </w:r>'
        f'  </w:sdtContent>'
        f'</w:sdt>'
    )


def sdt_date_picker_xml(tag='datepicker1', fmt='M/d/yyyy', default=''):
    """XML for a structured document tag date picker.

    Args:
        tag: Tag name for the content control.
        fmt: Date display format string.
        default: Default date string to display.

    Returns:
        XML string for a w:sdt date picker element.
    """
    ns = _ns_decl('w')
    display = default or 'Click here to enter a date.'
    return (
        f'<w:sdt {ns}>'
        f'  <w:sdtPr>'
        f'    <w:tag w:val="{tag}"/>'
        f'    <w:date>'
        f'      <w:dateFormat w:val="{fmt}"/>'
        f'      <w:lid w:val="en-US"/>'
        f'      <w:storeMappedDataAs w:val="dateTime"/>'
        f'    </w:date>'
        f'  </w:sdtPr>'
        f'  <w:sdtContent>'
        f'    <w:r><w:t>{display}</w:t></w:r>'
        f'  </w:sdtContent>'
        f'</w:sdt>'
    )


def floating_image_anchor_xml(r_id, width_emu, height_emu,
                               wrap_type='square',
                               pos_h='column', offset_h=0,
                               pos_h_align=None,
                               pos_v='paragraph', offset_v=0,
                               pos_v_align=None,
                               name='Picture', desc=''):
    """XML for a wp:anchor element with an inline pic:pic (floating image).

    Args:
        r_id: Relationship ID to the image part.
        width_emu: Image width in EMUs.
        height_emu: Image height in EMUs.
        wrap_type: 'square', 'tight', 'through', 'topAndBottom', 'none'.
        pos_h: Horizontal relative-to: 'column', 'page', 'margin'.
        offset_h: Horizontal offset in EMUs.
        pos_h_align: If set, use alignment ('left', 'center', 'right') instead of offset.
        pos_v: Vertical relative-to: 'paragraph', 'page', 'margin'.
        offset_v: Vertical offset in EMUs.
        pos_v_align: If set, use alignment ('top', 'center', 'bottom') instead of offset.
        name: Image name attribute.
        desc: Image description attribute.

    Returns:
        XML string for a wp:anchor element.
    """
    ns = _ns_decl('wp', 'a', 'pic', 'r')

    # Horizontal position
    if pos_h_align:
        h_pos = f'<wp:positionH relativeFrom="{pos_h}"><wp:align>{pos_h_align}</wp:align></wp:positionH>'
    else:
        h_pos = f'<wp:positionH relativeFrom="{pos_h}"><wp:posOffset>{offset_h}</wp:posOffset></wp:positionH>'

    # Vertical position
    if pos_v_align:
        v_pos = f'<wp:positionV relativeFrom="{pos_v}"><wp:align>{pos_v_align}</wp:align></wp:positionV>'
    else:
        v_pos = f'<wp:positionV relativeFrom="{pos_v}"><wp:posOffset>{offset_v}</wp:posOffset></wp:positionV>'

    # Wrap type
    wrap_map = {
        'square': '<wp:wrapSquare wrapText="bothSides"/>',
        'tight': '<wp:wrapTight wrapText="bothSides"><wp:wrapPolygon edited="0"><wp:start x="0" y="0"/><wp:lineTo x="0" y="21600"/><wp:lineTo x="21600" y="21600"/><wp:lineTo x="21600" y="0"/><wp:lineTo x="0" y="0"/></wp:wrapPolygon></wp:wrapTight>',
        'through': '<wp:wrapThrough wrapText="bothSides"><wp:wrapPolygon edited="0"><wp:start x="0" y="0"/><wp:lineTo x="0" y="21600"/><wp:lineTo x="21600" y="21600"/><wp:lineTo x="21600" y="0"/><wp:lineTo x="0" y="0"/></wp:wrapPolygon></wp:wrapThrough>',
        'topAndBottom': '<wp:wrapTopAndBottom/>',
        'none': '<wp:wrapNone/>',
    }
    wrap_xml = wrap_map.get(wrap_type, '<wp:wrapSquare wrapText="bothSides"/>')

    return (
        f'<wp:anchor {ns} distT="0" distB="0" distL="114300" distR="114300" '
        f'simplePos="0" relativeHeight="251658240" behindDoc="0" locked="0" '
        f'layoutInCell="1" allowOverlap="1">'
        f'  <wp:simplePos x="0" y="0"/>'
        f'  {h_pos}'
        f'  {v_pos}'
        f'  <wp:extent cx="{width_emu}" cy="{height_emu}"/>'
        f'  <wp:effectExtent l="0" t="0" r="0" b="0"/>'
        f'  {wrap_xml}'
        f'  <wp:docPr id="1" name="{name}" descr="{desc}"/>'
        f'  <a:graphic>'
        f'    <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">'
        f'      <pic:pic>'
        f'        <pic:nvPicPr>'
        f'          <pic:cNvPr id="0" name="{name}"/>'
        f'          <pic:cNvPicPr/>'
        f'        </pic:nvPicPr>'
        f'        <pic:blipFill>'
        f'          <a:blip r:embed="{r_id}"/>'
        f'          <a:stretch><a:fillRect/></a:stretch>'
        f'        </pic:blipFill>'
        f'        <pic:spPr>'
        f'          <a:xfrm>'
        f'            <a:off x="0" y="0"/>'
        f'            <a:ext cx="{width_emu}" cy="{height_emu}"/>'
        f'          </a:xfrm>'
        f'          <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>'
        f'        </pic:spPr>'
        f'      </pic:pic>'
        f'    </a:graphicData>'
        f'  </a:graphic>'
        f'</wp:anchor>'
    )


def text_box_xml(text='', width_emu=2743200, height_emu=1828800,
                  fill_color=None, border_color='000000', border_width=12700,
                  pos_h='column', offset_h=0, pos_v='paragraph', offset_v=0,
                  wrap_type='square'):
    """XML for a text box (wp:anchor with wps:wsp txbxContent).

    Args:
        text: Text content inside the box.
        width_emu: Box width in EMUs (default ~3 inches).
        height_emu: Box height in EMUs (default ~2 inches).
        fill_color: Fill color hex string, or None for no fill.
        border_color: Border color hex string.
        border_width: Border width in EMUs (default ~1pt).
        pos_h: Horizontal relative-to.
        offset_h: Horizontal offset in EMUs.
        pos_v: Vertical relative-to.
        offset_v: Vertical offset in EMUs.
        wrap_type: Wrapping style.

    Returns:
        XML string for a wp:anchor text box element.
    """
    ns = _ns_decl('wp', 'a', 'wps', 'mc')

    fill_xml = f'<a:solidFill><a:srgbClr val="{fill_color}"/></a:solidFill>' if fill_color else '<a:noFill/>'
    border_xml = f'<a:ln w="{border_width}"><a:solidFill><a:srgbClr val="{border_color}"/></a:solidFill></a:ln>'

    wrap_map = {
        'square': '<wp:wrapSquare wrapText="bothSides"/>',
        'tight': '<wp:wrapTight wrapText="bothSides"><wp:wrapPolygon edited="0"><wp:start x="0" y="0"/><wp:lineTo x="0" y="21600"/><wp:lineTo x="21600" y="21600"/><wp:lineTo x="21600" y="0"/><wp:lineTo x="0" y="0"/></wp:wrapPolygon></wp:wrapTight>',
        'topAndBottom': '<wp:wrapTopAndBottom/>',
        'none': '<wp:wrapNone/>',
    }
    wrap_xml = wrap_map.get(wrap_type, '<wp:wrapSquare wrapText="bothSides"/>')

    # Escape text for XML
    text_escaped = text.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')

    return (
        f'<wp:anchor {ns} distT="0" distB="0" distL="114300" distR="114300" '
        f'simplePos="0" relativeHeight="251659264" behindDoc="0" locked="0" '
        f'layoutInCell="1" allowOverlap="1">'
        f'  <wp:simplePos x="0" y="0"/>'
        f'  <wp:positionH relativeFrom="{pos_h}"><wp:posOffset>{offset_h}</wp:posOffset></wp:positionH>'
        f'  <wp:positionV relativeFrom="{pos_v}"><wp:posOffset>{offset_v}</wp:posOffset></wp:positionV>'
        f'  <wp:extent cx="{width_emu}" cy="{height_emu}"/>'
        f'  <wp:effectExtent l="0" t="0" r="0" b="0"/>'
        f'  {wrap_xml}'
        f'  <wp:docPr id="2" name="Text Box 1"/>'
        f'  <a:graphic>'
        f'    <a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape">'
        f'      <wps:wsp>'
        f'        <wps:cNvSpPr txBox="1"/>'
        f'        <wps:spPr>'
        f'          <a:xfrm>'
        f'            <a:off x="0" y="0"/>'
        f'            <a:ext cx="{width_emu}" cy="{height_emu}"/>'
        f'          </a:xfrm>'
        f'          <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>'
        f'          {fill_xml}'
        f'          {border_xml}'
        f'        </wps:spPr>'
        f'        <wps:txbx>'
        f'          <w:txbxContent xmlns:w="{OOXML_NS["w"]}">'
        f'            <w:p><w:r><w:t>{text_escaped}</w:t></w:r></w:p>'
        f'          </w:txbxContent>'
        f'        </wps:txbx>'
        f'        <wps:bodyPr rot="0" vert="horz" wrap="square" '
        f'          lIns="91440" tIns="45720" rIns="91440" bIns="45720" anchor="t">'
        f'          <a:noAutofit/>'
        f'        </wps:bodyPr>'
        f'      </wps:wsp>'
        f'    </a:graphicData>'
        f'  </a:graphic>'
        f'</wp:anchor>'
    )


# ---- Tier 3: Advanced ----

def drawingml_shape_xml(preset='rect', width_emu=1828800, height_emu=1828800,
                         fill_color='4472C4', line_color='2F528F', line_width=12700,
                         text=''):
    """XML for a DrawingML shape via wps:wsp (modern shape).

    Args:
        preset: Preset geometry name from PRESET_GEOMETRIES values (e.g. 'rect', 'ellipse').
        width_emu: Shape width in EMUs.
        height_emu: Shape height in EMUs.
        fill_color: Fill color hex string.
        line_color: Line/border color hex string.
        line_width: Line width in EMUs.
        text: Optional text inside the shape.

    Returns:
        XML string for a wp:anchor with a wps:wsp shape.
    """
    ns = _ns_decl('wp', 'a', 'wps')

    text_escaped = text.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;') if text else ''
    txbx = ''
    if text:
        txbx = (
            f'<wps:txbx>'
            f'  <w:txbxContent xmlns:w="{OOXML_NS["w"]}">'
            f'    <w:p><w:pPr><w:jc w:val="center"/></w:pPr>'
            f'    <w:r><w:t>{text_escaped}</w:t></w:r></w:p>'
            f'  </w:txbxContent>'
            f'</wps:txbx>'
        )

    return (
        f'<wp:anchor {ns} distT="0" distB="0" distL="114300" distR="114300" '
        f'simplePos="0" relativeHeight="251660288" behindDoc="0" locked="0" '
        f'layoutInCell="1" allowOverlap="1">'
        f'  <wp:simplePos x="0" y="0"/>'
        f'  <wp:positionH relativeFrom="column"><wp:posOffset>0</wp:posOffset></wp:positionH>'
        f'  <wp:positionV relativeFrom="paragraph"><wp:posOffset>0</wp:posOffset></wp:positionV>'
        f'  <wp:extent cx="{width_emu}" cy="{height_emu}"/>'
        f'  <wp:effectExtent l="0" t="0" r="0" b="0"/>'
        f'  <wp:wrapSquare wrapText="bothSides"/>'
        f'  <wp:docPr id="3" name="Shape 1"/>'
        f'  <a:graphic>'
        f'    <a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape">'
        f'      <wps:wsp>'
        f'        <wps:cNvSpPr/>'
        f'        <wps:spPr>'
        f'          <a:xfrm>'
        f'            <a:off x="0" y="0"/>'
        f'            <a:ext cx="{width_emu}" cy="{height_emu}"/>'
        f'          </a:xfrm>'
        f'          <a:prstGeom prst="{preset}"><a:avLst/></a:prstGeom>'
        f'          <a:solidFill><a:srgbClr val="{fill_color}"/></a:solidFill>'
        f'          <a:ln w="{line_width}">'
        f'            <a:solidFill><a:srgbClr val="{line_color}"/></a:solidFill>'
        f'          </a:ln>'
        f'        </wps:spPr>'
        f'        {txbx}'
        f'        <wps:bodyPr rot="0" vert="horz" wrap="square" '
        f'          lIns="91440" tIns="45720" rIns="91440" bIns="45720" anchor="ctr">'
        f'          <a:noAutofit/>'
        f'        </wps:bodyPr>'
        f'      </wps:wsp>'
        f'    </a:graphicData>'
        f'  </a:graphic>'
        f'</wp:anchor>'
    )


def math_fraction_xml(numerator='a', denominator='b'):
    """XML for a math fraction (m:f inside m:oMath).

    Args:
        numerator: Numerator text.
        denominator: Denominator text.

    Returns:
        XML string for an m:oMath fraction element.
    """
    ns = _ns_decl('m')
    return (
        f'<m:oMath {ns}>'
        f'  <m:f>'
        f'    <m:num><m:r><m:t>{numerator}</m:t></m:r></m:num>'
        f'    <m:den><m:r><m:t>{denominator}</m:t></m:r></m:den>'
        f'  </m:f>'
        f'</m:oMath>'
    )


def math_superscript_xml(base='x', superscript='2'):
    """XML for a math superscript (m:sSup inside m:oMath).

    Args:
        base: Base text.
        superscript: Superscript text.

    Returns:
        XML string for an m:oMath superscript element.
    """
    ns = _ns_decl('m')
    return (
        f'<m:oMath {ns}>'
        f'  <m:sSup>'
        f'    <m:e><m:r><m:t>{base}</m:t></m:r></m:e>'
        f'    <m:sup><m:r><m:t>{superscript}</m:t></m:r></m:sup>'
        f'  </m:sSup>'
        f'</m:oMath>'
    )


def math_subscript_xml(base='x', subscript='i'):
    """XML for a math subscript (m:sSub inside m:oMath).

    Args:
        base: Base text.
        subscript: Subscript text.

    Returns:
        XML string for an m:oMath subscript element.
    """
    ns = _ns_decl('m')
    return (
        f'<m:oMath {ns}>'
        f'  <m:sSub>'
        f'    <m:e><m:r><m:t>{base}</m:t></m:r></m:e>'
        f'    <m:sub><m:r><m:t>{subscript}</m:t></m:r></m:sub>'
        f'  </m:sSub>'
        f'</m:oMath>'
    )


def math_radical_xml(radicand='x', degree=''):
    """XML for a math radical/root (m:rad inside m:oMath).

    Args:
        radicand: Expression under the radical.
        degree: Root degree (empty for square root).

    Returns:
        XML string for an m:oMath radical element.
    """
    ns = _ns_decl('m')
    if degree:
        deg_xml = f'<m:deg><m:r><m:t>{degree}</m:t></m:r></m:deg>'
        hide_deg = ''
    else:
        deg_xml = '<m:deg/>'
        hide_deg = '<m:radPr><m:degHide m:val="1"/></m:radPr>'
    return (
        f'<m:oMath {ns}>'
        f'  <m:rad>'
        f'    {hide_deg}'
        f'    {deg_xml}'
        f'    <m:e><m:r><m:t>{radicand}</m:t></m:r></m:e>'
        f'  </m:rad>'
        f'</m:oMath>'
    )


def math_matrix_xml(rows=None):
    """XML for a math matrix (m:m inside m:oMath).

    Args:
        rows: List of lists of cell value strings. E.g. [['a','b'],['c','d']].

    Returns:
        XML string for an m:oMath matrix element.
    """
    ns = _ns_decl('m')
    rows = rows or [['a', 'b'], ['c', 'd']]
    mr_elements = []
    for row in rows:
        cells = ''.join(f'<m:e><m:r><m:t>{cell}</m:t></m:r></m:e>' for cell in row)
        mr_elements.append(f'<m:mr>{cells}</m:mr>')
    return (
        f'<m:oMath {ns}>'
        f'  <m:m>'
        f'    {"".join(mr_elements)}'
        f'  </m:m>'
        f'</m:oMath>'
    )


def drop_cap_xml(lines=3):
    """XML for a w:framePr with dropCap attribute (to be added to paragraph properties).

    Args:
        lines: Number of lines the drop cap spans (typically 2-4).

    Returns:
        XML string for a w:framePr element.
    """
    ns = _ns_decl('w')
    return (
        f'<w:framePr {ns} w:dropCap="drop" w:lines="{lines}" '
        f'w:wrap="around" w:vAnchor="text" w:hAnchor="text"/>'
    )


def section_break_xml(break_type='nextPage', orientation='portrait',
                       cols=1, col_spacing_twips=720,
                       page_w=12240, page_h=15840):
    """XML for a w:sectPr element (section properties with break type).

    Args:
        break_type: 'nextPage', 'continuous', 'evenPage', 'oddPage'.
        orientation: 'portrait' or 'landscape'.
        cols: Number of columns.
        col_spacing_twips: Space between columns in twips.
        page_w: Page width in twips (default letter portrait).
        page_h: Page height in twips (default letter portrait).

    Returns:
        XML string for a w:sectPr element.
    """
    ns = _ns_decl('w')
    orient = ''
    if orientation == 'landscape':
        orient = ' w:orient="landscape"'
        page_w, page_h = page_h, page_w

    cols_xml = ''
    if cols > 1:
        cols_xml = f'<w:cols w:num="{cols}" w:space="{col_spacing_twips}"/>'

    return (
        f'<w:sectPr {ns}>'
        f'  <w:type w:val="{break_type}"/>'
        f'  <w:pgSz w:w="{page_w}" w:h="{page_h}"{orient}/>'
        f'  {cols_xml}'
        f'</w:sectPr>'
    )


