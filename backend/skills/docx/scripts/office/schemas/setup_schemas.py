#!/usr/bin/env python3
"""
setup_schemas.py — Download ECMA-376 XSD schemas from the python-docx repository.

Downloads the official ECMA-376 schemas already curated by the python-docx team
from https://github.com/python-openxml/python-docx/tree/master/ref/xsd/

Usage:
    python3 setup_schemas.py          # Download missing XSD files
    python3 setup_schemas.py --force  # Re-download all files
"""

import os
import sys
import urllib.request
import urllib.error

# Base URL for raw XSD files from python-docx repo
BASE_URL = "https://raw.githubusercontent.com/python-openxml/python-docx/master/ref/xsd"

# XSD files to download: (filename, subdirectory, source_path)
XSD_FILES = [
    # Core WordprocessingML
    ("wml.xsd", "", "wml.xsd"),
    # DrawingML
    ("dml-main.xsd", "", "dml-main.xsd"),
    ("dml-wordprocessingDrawing.xsd", "", "dml-wordprocessingDrawing.xsd"),
    ("dml-picture.xsd", "", "dml-picture.xsd"),
    # Shared types
    ("shared-math.xsd", "", "shared-math.xsd"),
    ("shared-commonSimpleTypes.xsd", "", "shared-commonSimpleTypes.xsd"),
    ("shared-relationshipReference.xsd", "", "shared-relationshipReference.xsd"),
    ("shared-documentPropertiesExtended.xsd", "", "shared-documentPropertiesExtended.xsd"),
    ("shared-documentPropertiesCustom.xsd", "", "shared-documentPropertiesCustom.xsd"),
    ("shared-documentPropertiesVariantTypes.xsd", "", "shared-documentPropertiesVariantTypes.xsd"),
    ("shared-additionalCharacteristics.xsd", "", "shared-additionalCharacteristics.xsd"),
    ("shared-bibliography.xsd", "", "shared-bibliography.xsd"),
    ("shared-customXmlDataProperties.xsd", "", "shared-customXmlDataProperties.xsd"),
    ("shared-customXmlSchemaProperties.xsd", "", "shared-customXmlSchemaProperties.xsd"),
    # VML (legacy shapes)
    ("vml-main.xsd", "", "vml-main.xsd"),
    ("vml-wordprocessingDrawing.xsd", "", "vml-wordprocessingDrawing.xsd"),
    ("vml-officeDrawing.xsd", "", "vml-officeDrawing.xsd"),
    # OPC (Open Packaging Conventions) — in opc-xsd/ subdirectory in the repo
    ("opc-contentTypes.xsd", "opc", "opc-xsd/opc-contentTypes.xsd"),
    ("opc-relationships.xsd", "opc", "opc-xsd/opc-relationships.xsd"),
    ("opc-coreProperties.xsd", "opc", "opc-xsd/opc-coreProperties.xsd"),
    ("opc-digSig.xsd", "opc", "opc-xsd/opc-digSig.xsd"),
]

def get_xsd_dir():
    """Return the path to the xsd/ directory relative to this file."""
    return os.path.join(os.path.dirname(os.path.abspath(__file__)), "xsd")


def download_schemas(force=False):
    """Download XSD files from the python-docx repository.

    Args:
        force: If True, re-download even if files already exist.

    Returns:
        Tuple of (downloaded_count, skipped_count, error_count).
    """
    xsd_dir = get_xsd_dir()
    os.makedirs(xsd_dir, exist_ok=True)

    downloaded = 0
    skipped = 0
    errors = 0

    for filename, subdir, source_path in XSD_FILES:
        # Determine local path
        if subdir:
            local_dir = os.path.join(xsd_dir, subdir)
            os.makedirs(local_dir, exist_ok=True)
            local_path = os.path.join(local_dir, filename)
        else:
            local_path = os.path.join(xsd_dir, filename)

        # Skip if exists and not forcing
        if os.path.exists(local_path) and not force:
            skipped += 1
            continue

        url = f"{BASE_URL}/{source_path}"
        try:
            print(f"  Downloading {filename}...")
            req = urllib.request.Request(url, headers={"User-Agent": "opencode-docx-skill/1.0"})
            with urllib.request.urlopen(req, timeout=30) as resp:
                data = resp.read()
            with open(local_path, "wb") as f:
                f.write(data)
            downloaded += 1
        except urllib.error.HTTPError as e:
            print(f"  [ERROR] {filename}: HTTP {e.code} — {e.reason}")
            errors += 1
        except urllib.error.URLError as e:
            print(f"  [ERROR] {filename}: {e.reason}")
            errors += 1
        except Exception as e:
            print(f"  [ERROR] {filename}: {e}")
            errors += 1

    return downloaded, skipped, errors


def check_schemas():
    """Check which XSD files are present.

    Returns:
        Tuple of (present_files, missing_files).
    """
    xsd_dir = get_xsd_dir()
    present = []
    missing = []

    for filename, subdir, _ in XSD_FILES:
        if subdir:
            path = os.path.join(xsd_dir, subdir, filename)
        else:
            path = os.path.join(xsd_dir, filename)

        if os.path.exists(path):
            present.append(filename)
        else:
            missing.append(filename)

    return present, missing


if __name__ == "__main__":
    force = "--force" in sys.argv

    print("ECMA-376 XSD Schema Setup")
    print("=" * 40)

    if force:
        print("Mode: Force re-download\n")
    else:
        print("Mode: Download missing files\n")

    downloaded, skipped, errors = download_schemas(force=force)

    print(f"\nResults:")
    print(f"  Downloaded: {downloaded}")
    print(f"  Skipped:    {skipped}")
    print(f"  Errors:     {errors}")

    present, missing = check_schemas()
    print(f"\n  Total XSD files present: {len(present)}/{len(XSD_FILES)}")

    if missing:
        print(f"  Missing: {', '.join(missing)}")
        sys.exit(1)
    else:
        print("  All schemas available!")
