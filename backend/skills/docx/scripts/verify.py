#!/usr/bin/env python3
"""
verify.py — Validate and optionally post-process a .docx file.

Structural validation (always available, no external dependencies):
  - Verify file is a valid ZIP archive
  - Check required OOXML parts exist
  - Validate all XML files are well-formed
  - Check relationship targets resolve to existing parts
  - Report paragraph, table, and section counts

Field update & PDF export (when LibreOffice is available):
  - Update all fields (TOC, SEQ, PAGE) via soffice.py
  - Export PDF preview

Usage:
    python3 verify.py output.docx                    # Validate only
    python3 verify.py output.docx --update-fields    # Validate + update fields
    python3 verify.py output.docx --pdf              # Validate + update fields + PDF
"""

import argparse
import os
import sys
import xml.etree.ElementTree as ET
import zipfile

# Allow importing from same directory
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

# Required parts in any valid .docx (OOXML package)
REQUIRED_PARTS = [
    "[Content_Types].xml",
    "word/document.xml",
    "word/styles.xml",
    "_rels/.rels",
]


class ValidationResult:
    """Accumulates validation findings."""

    def __init__(self):
        self.errors = []
        self.warnings = []
        self.stats = {}

    @property
    def ok(self):
        return len(self.errors) == 0

    def error(self, msg):
        self.errors.append(msg)

    def warn(self, msg):
        self.warnings.append(msg)

    def summary(self):
        parts = []
        if self.ok:
            parts.append("Valid")
        else:
            parts.append(f"INVALID ({len(self.errors)} error(s))")
        for key, value in self.stats.items():
            parts.append(f"{value} {key}")
        return " | ".join(parts)


def validate_document(docx_path):
    """Run structural validation on a .docx file.

    Args:
        docx_path: Path to the .docx file.

    Returns:
        ValidationResult with errors, warnings, and document stats.
    """
    result = ValidationResult()
    docx_path = os.path.abspath(docx_path)

    # 1. Check file exists
    if not os.path.isfile(docx_path):
        result.error(f"File not found: {docx_path}")
        return result

    # 2. Check valid ZIP
    if not zipfile.is_zipfile(docx_path):
        result.error("Not a valid ZIP archive (corrupt or wrong format)")
        return result

    with zipfile.ZipFile(docx_path, "r") as zf:
        names = set(zf.namelist())

        # 3. Check required parts
        for part in REQUIRED_PARTS:
            if part not in names:
                result.error(f"Missing required part: {part}")

        # 4. Validate all XML files are well-formed
        for name in sorted(names):
            if name.endswith(".xml") or name.endswith(".rels"):
                try:
                    data = zf.read(name)
                    ET.fromstring(data)
                except ET.ParseError as e:
                    result.error(f"Malformed XML in {name}: {e}")

        # 5. Check relationship targets resolve
        for name in sorted(names):
            if name.endswith(".rels"):
                try:
                    data = zf.read(name)
                    root = ET.fromstring(data)
                except ET.ParseError:
                    continue  # Already reported above

                rels_dir = os.path.dirname(name)
                # .rels in _rels/ dir — targets are relative to package root
                # word/_rels/document.xml.rels — targets relative to word/
                if rels_dir == "_rels":
                    base_dir = ""
                else:
                    # e.g. word/_rels -> word
                    base_dir = os.path.dirname(rels_dir)

                ns = "http://schemas.openxmlformats.org/package/2006/relationships"
                for rel in root.findall(f"{{{ns}}}Relationship"):
                    target = rel.get("Target", "")
                    target_mode = rel.get("TargetMode", "")
                    # Skip external targets (URLs)
                    if target_mode == "External" or target.startswith("http"):
                        continue
                    # Resolve relative path
                    if base_dir:
                        resolved = os.path.normpath(os.path.join(base_dir, target))
                    else:
                        resolved = os.path.normpath(target)
                    resolved = resolved.replace("\\", "/")
                    if resolved not in names:
                        result.warn(f"Relationship target not found: {resolved} (from {name})")

        # 6. Gather stats from word/document.xml
        if "word/document.xml" in names:
            try:
                data = zf.read("word/document.xml")
                root = ET.fromstring(data)
                w_ns = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"

                paragraphs = root.findall(f".//{{{w_ns}}}p")
                tables = root.findall(f".//{{{w_ns}}}tbl")
                sections = root.findall(f".//{{{w_ns}}}sectPr")

                result.stats["paragraphs"] = len(paragraphs)
                result.stats["tables"] = len(tables)
                result.stats["sections"] = len(sections)
            except ET.ParseError:
                pass  # Already reported

    return result


def main():
    parser = argparse.ArgumentParser(
        description="Validate and optionally post-process a .docx file."
    )
    parser.add_argument("docx", help="Path to the .docx file")
    parser.add_argument(
        "--update-fields",
        action="store_true",
        help="Update TOC/SEQ/PAGE fields via LibreOffice (requires LibreOffice)",
    )
    parser.add_argument(
        "--pdf",
        action="store_true",
        help="Export PDF preview via LibreOffice (implies --update-fields)",
    )

    args = parser.parse_args()

    # --pdf implies --update-fields
    if args.pdf:
        args.update_fields = True

    # Structural validation (always runs)
    result = validate_document(args.docx)

    # Print errors and warnings
    for err in result.errors:
        print(f"  ERROR: {err}", file=sys.stderr)
    for warn in result.warnings:
        print(f"  WARN: {warn}", file=sys.stderr)

    if not result.ok:
        print(f"FAIL: {result.summary()}")
        sys.exit(1)

    status_parts = [result.summary()]

    # Field update via LibreOffice (optional)
    if args.update_fields:
        import soffice

        if soffice.is_available():
            try:
                soffice.update_fields(args.docx)
                status_parts.append("Fields updated")
            except Exception as e:
                print(f"  WARN: Field update failed: {e}", file=sys.stderr)
        else:
            print("  WARN: LibreOffice not found — skipping field update", file=sys.stderr)

    # PDF export via LibreOffice (optional)
    if args.pdf:
        import soffice

        if soffice.is_available():
            try:
                pdf_path = soffice.convert_to_pdf(args.docx)
                status_parts.append(f"PDF exported: {pdf_path}")
            except Exception as e:
                print(f"  WARN: PDF export failed: {e}", file=sys.stderr)
        else:
            print("  WARN: LibreOffice not found — skipping PDF export", file=sys.stderr)

    print(f"OK: {' | '.join(status_parts)}")
    sys.exit(0)


if __name__ == "__main__":
    main()
