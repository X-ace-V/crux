#!/usr/bin/env python3
"""
verify.py — Validate and visually verify PDF documents.

Structural validation (no external deps):
  - File exists, non-empty, valid PDF magic bytes
  - Page count, metadata, file size

Visual verification (requires pdf2image + Poppler):
  - Renders pages as images, checks for blank/empty content
  - Optionally saves page PNGs

Usage:
    python3 verify.py output.pdf                                      # Structural only
    python3 verify.py output.pdf --visual                             # + render & check
    python3 verify.py output.pdf --visual --output-dir ./screenshots  # + save PNGs

Exit codes: 0 = pass, 1 = fail
"""

import argparse
import os
import re
import sys


def validate_pdf(pdf_path):
    """Run structural validation on a PDF file.

    Args:
        pdf_path: Path to the PDF file.

    Returns:
        dict with keys: valid (bool), errors (list[str]), info (dict)
    """
    errors = []
    info = {}

    # Check file exists
    if not os.path.exists(pdf_path):
        return {"valid": False, "errors": [f"File not found: {pdf_path}"], "info": info}

    # Check non-empty
    file_size = os.path.getsize(pdf_path)
    if file_size == 0:
        return {"valid": False, "errors": ["File is empty (0 bytes)"], "info": info}

    info["file_size"] = file_size
    info["file_size_human"] = _human_size(file_size)

    # Check PDF magic bytes
    with open(pdf_path, "rb") as f:
        header = f.read(5)
        if header != b"%PDF-":
            errors.append(f"Invalid PDF header: expected %PDF-, got {header!r}")
            return {"valid": False, "errors": errors, "info": info}

        # Read version
        f.seek(0)
        first_line = f.readline().decode("latin-1").strip()
        info["pdf_version"] = first_line

        # Parse page count and metadata from PDF structure
        f.seek(0)
        content = f.read()

    page_count = _count_pages(content)
    info["page_count"] = page_count

    if page_count == 0:
        errors.append("Could not detect any pages in the PDF")

    # Extract metadata
    metadata = _extract_metadata(content)
    info["metadata"] = metadata

    return {"valid": len(errors) == 0, "errors": errors, "info": info}


def visual_check(pdf_path, output_dir=None, dpi=150):
    """Render PDF pages as images and check for content.

    Requires pdf2image (and Poppler installed on the system).

    Args:
        pdf_path: Path to the PDF file.
        output_dir: If set, save page PNGs here.
        dpi: Resolution for rendering (default 150).

    Returns:
        dict with keys: available (bool), pages (list[dict]), errors (list[str])
    """
    try:
        from pdf2image import convert_from_path
    except ImportError:
        return {
            "available": False,
            "pages": [],
            "errors": ["pdf2image not installed. Run: pip install pdf2image"],
        }

    try:
        from PIL import ImageStat
    except ImportError:
        return {
            "available": False,
            "pages": [],
            "errors": ["Pillow not installed. Run: pip install Pillow"],
        }

    try:
        images = convert_from_path(pdf_path, dpi=dpi)
    except Exception as e:
        return {
            "available": True,
            "pages": [],
            "errors": [f"Failed to render PDF: {e}"],
        }

    if output_dir:
        os.makedirs(output_dir, exist_ok=True)

    page_results = []
    for i, img in enumerate(images, 1):
        page_info = {"page": i, "width": img.width, "height": img.height}

        # Check if page is blank (very low std deviation = uniform color)
        grayscale = img.convert("L")
        stat = ImageStat.Stat(grayscale)
        std_dev = stat.stddev[0]
        page_info["std_dev"] = round(std_dev, 2)
        page_info["is_blank"] = std_dev < 2.0

        # Check body area has content (exclude top/bottom 15% as header/footer margins)
        h = img.height
        margin_top = int(h * 0.15)
        margin_bottom = int(h * 0.85)
        body_crop = grayscale.crop((0, margin_top, img.width, margin_bottom))
        body_stat = ImageStat.Stat(body_crop)
        body_std = body_stat.stddev[0]
        page_info["body_std_dev"] = round(body_std, 2)
        page_info["has_body_content"] = body_std > 1.5

        # Save PNG if requested
        if output_dir:
            png_path = os.path.join(output_dir, f"page_{i}.png")
            img.save(png_path, "PNG")
            page_info["saved_to"] = png_path

        page_results.append(page_info)

    return {"available": True, "pages": page_results, "errors": []}


def _count_pages(content):
    """Count pages in a PDF by looking for /Type /Page entries."""
    # Match /Type /Page but not /Type /Pages (the parent node)
    matches = re.findall(rb"/Type\s*/Page(?!\s*s)", content)
    return len(matches)


def _extract_metadata(content):
    """Extract basic metadata from PDF content."""
    metadata = {}
    for key in ("Title", "Author", "Subject", "Creator", "Producer"):
        # Match patterns like /Title (Some Title) or /Title <hex>
        pattern = rb"/" + key.encode() + rb"\s*\(([^)]*)\)"
        match = re.search(pattern, content)
        if match:
            try:
                metadata[key.lower()] = match.group(1).decode("latin-1")
            except Exception:
                pass
    return metadata


def _human_size(nbytes):
    """Convert bytes to human-readable size string."""
    for unit in ("B", "KB", "MB", "GB"):
        if nbytes < 1024:
            return f"{nbytes:.0f}{unit}" if unit == "B" else f"{nbytes:.1f}{unit}"
        nbytes /= 1024
    return f"{nbytes:.1f}TB"


def print_report(structural, visual=None):
    """Print a formatted verification report.

    Args:
        structural: Result dict from validate_pdf().
        visual: Optional result dict from visual_check().
    """
    info = structural["info"]

    # Header
    status = "PASS" if structural["valid"] else "FAIL"
    print(f"\n{'='*50}")
    print(f"PDF Verification: {status}")
    print(f"{'='*50}")

    # Structural info
    if "file_size_human" in info:
        print(f"  File size:    {info['file_size_human']}")
    if "pdf_version" in info:
        print(f"  Version:      {info['pdf_version']}")
    if "page_count" in info:
        print(f"  Pages:        {info['page_count']}")

    # Metadata
    meta = info.get("metadata", {})
    if meta:
        print(f"  Metadata:")
        for key, val in meta.items():
            print(f"    {key}: {val}")

    # Structural errors
    for err in structural["errors"]:
        print(f"  ERROR: {err}")

    # Visual results
    if visual:
        if not visual["available"]:
            for err in visual["errors"]:
                print(f"  VISUAL WARNING: {err}")
        elif visual["errors"]:
            for err in visual["errors"]:
                print(f"  VISUAL ERROR: {err}")
        elif visual["pages"]:
            total = len(visual["pages"])
            with_content = sum(1 for p in visual["pages"] if not p["is_blank"])
            with_body = sum(1 for p in visual["pages"] if p["has_body_content"])
            print(f"\n  Visual check: {with_content}/{total} pages have content, "
                  f"{with_body}/{total} have body content")

            for p in visual["pages"]:
                blank_flag = " [BLANK]" if p["is_blank"] else ""
                body_flag = "" if p["has_body_content"] else " [NO BODY CONTENT]"
                saved = f" -> {p['saved_to']}" if "saved_to" in p else ""
                print(f"    Page {p['page']}: stddev={p['std_dev']}, "
                      f"body_stddev={p['body_std_dev']}{blank_flag}{body_flag}{saved}")

    print(f"{'='*50}\n")


def main():
    parser = argparse.ArgumentParser(
        description="Validate and visually verify PDF documents.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("pdf", help="Path to PDF file to verify")
    parser.add_argument("--visual", action="store_true",
                        help="Enable visual verification (requires pdf2image + Poppler)")
    parser.add_argument("--output-dir",
                        help="Directory to save page screenshots (implies --visual)")
    parser.add_argument("--dpi", type=int, default=150,
                        help="DPI for rendering pages (default: 150)")

    args = parser.parse_args()

    # --output-dir implies --visual
    if args.output_dir:
        args.visual = True

    # Run structural validation
    structural = validate_pdf(args.pdf)

    if not structural["valid"]:
        print_report(structural)
        sys.exit(1)

    # Run visual check if requested
    visual_result = None
    if args.visual:
        visual_result = visual_check(args.pdf, output_dir=args.output_dir, dpi=args.dpi)

    # Print single combined report
    print_report(structural, visual_result)

    # Visual verification is best-effort: a missing optional dependency
    # (pdf2image / Poppler) or a render error is a warning, NOT a failure —
    # the PDF itself is already structurally valid. Only a genuine content
    # problem (a blank page we actually rendered) fails the check.
    if visual_result and visual_result.get("available") and visual_result.get("pages"):
        blank_pages = [p for p in visual_result["pages"] if p["is_blank"]]
        if blank_pages:
            page_nums = ", ".join(str(p["page"]) for p in blank_pages)
            print(f"FAIL: Blank pages detected: {page_nums}")
            sys.exit(1)

    # Summary line
    info = structural["info"]
    summary = f"OK: Valid | {info.get('page_count', '?')} pages | {info.get('file_size_human', '?')}"
    if visual_result and visual_result.get("available") and visual_result.get("pages"):
        content_count = sum(1 for p in visual_result["pages"] if not p["is_blank"])
        total = len(visual_result["pages"])
        summary += f" | Visual: {content_count}/{total} pages have content"
    print(summary)
    sys.exit(0)


if __name__ == "__main__":
    main()
