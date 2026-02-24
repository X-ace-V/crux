#!/usr/bin/env python3
"""
soffice.py — Lightweight LibreOffice headless wrapper.

Provides helper functions for detecting LibreOffice, updating document fields
(TOC, SEQ, PAGE), and converting documents to PDF.

Works without LibreOffice installed — callers should check is_available() first.
"""

import os
import shutil
import subprocess
import sys
import tempfile

# Known LibreOffice binary locations
_SOFFICE_PATHS = [
    "/Applications/LibreOffice.app/Contents/MacOS/soffice",  # macOS .app
    "/opt/homebrew/bin/soffice",                              # Homebrew (Apple Silicon)
    "/usr/local/bin/soffice",                                 # Homebrew (Intel) / manual
]


def find_soffice():
    """Find the LibreOffice soffice binary.

    Returns:
        Absolute path to soffice, or None if not found.
    """
    # Check PATH first
    path = shutil.which("soffice")
    if path:
        return path

    # Check known locations
    for candidate in _SOFFICE_PATHS:
        if os.path.isfile(candidate) and os.access(candidate, os.X_OK):
            return candidate

    return None


def is_available():
    """Check whether LibreOffice is installed and reachable."""
    return find_soffice() is not None


def _run_soffice(args, timeout=120):
    """Run soffice with standard headless flags.

    Args:
        args: List of additional arguments after --headless --norestore.
        timeout: Seconds before killing the process.

    Returns:
        CompletedProcess instance.

    Raises:
        FileNotFoundError: If LibreOffice is not installed.
        subprocess.TimeoutExpired: If the process exceeds timeout.
        subprocess.CalledProcessError: If soffice exits with non-zero status.
    """
    binary = find_soffice()
    if not binary:
        raise FileNotFoundError("LibreOffice (soffice) not found on this system.")

    cmd = [binary, "--headless", "--norestore"] + args
    return subprocess.run(
        cmd,
        capture_output=True,
        text=True,
        timeout=timeout,
        check=True,
    )


def update_fields(docx_path):
    """Open a .docx, resolve all fields (TOC, SEQ, PAGE), and re-save.

    LibreOffice re-evaluates every field when it opens and converts a document.
    Converting docx → docx forces a full field update cycle.

    Args:
        docx_path: Path to the .docx file (modified in-place).

    Returns:
        True on success.

    Raises:
        FileNotFoundError: If LibreOffice is not installed or docx_path missing.
    """
    docx_path = os.path.abspath(docx_path)
    if not os.path.isfile(docx_path):
        raise FileNotFoundError(f"Document not found: {docx_path}")

    outdir = os.path.dirname(docx_path)

    _run_soffice([
        "--convert-to", "docx:Office Open XML Text",
        "--outdir", outdir,
        docx_path,
    ])
    return True


def convert_to_pdf(docx_path, outdir=None):
    """Export a .docx to PDF via LibreOffice.

    Args:
        docx_path: Path to the .docx file.
        outdir: Directory for the PDF. Defaults to same directory as docx.

    Returns:
        Path to the generated PDF file.

    Raises:
        FileNotFoundError: If LibreOffice is not installed or docx_path missing.
    """
    docx_path = os.path.abspath(docx_path)
    if not os.path.isfile(docx_path):
        raise FileNotFoundError(f"Document not found: {docx_path}")

    if outdir is None:
        outdir = os.path.dirname(docx_path)
    outdir = os.path.abspath(outdir)

    _run_soffice([
        "--convert-to", "pdf",
        "--outdir", outdir,
        docx_path,
    ])

    # Derive expected PDF path
    base = os.path.splitext(os.path.basename(docx_path))[0]
    pdf_path = os.path.join(outdir, base + ".pdf")
    return pdf_path
