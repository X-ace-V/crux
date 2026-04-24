#!/usr/bin/env bash
# Extract text from a PPTX and grep for placeholder leftovers.
# Usage: bash content-qa.sh <input.pptx>

set -uo pipefail

if [[ $# -ne 1 ]]; then
  echo "Usage: bash content-qa.sh <input.pptx>" >&2
  exit 2
fi

PPTX="$1"
if [[ ! -f "$PPTX" ]]; then
  echo "Not found: $PPTX" >&2
  exit 2
fi

# Prefer markitdown; fall back to python-pptx text extraction.
TEXT=$(python3 -m markitdown "$PPTX" 2>/dev/null || true)
if [[ -z "$TEXT" ]]; then
  TEXT=$(python3 - "$PPTX" <<'PY'
import sys
from pptx import Presentation
pres = Presentation(sys.argv[1])
chunks = []
for slide in pres.slides:
    for shape in slide.shapes:
        if shape.has_text_frame:
            for para in shape.text_frame.paragraphs:
                for run in para.runs:
                    if run.text:
                        chunks.append(run.text)
print("\n".join(chunks))
PY
)
fi

PATTERN='lorem|ipsum|\bxxxx+\b|TODO|PLACEHOLDER|FIXME|this.*(page|slide).*layout|\{\{[^}]+\}\}|Your (company|name|title)'

HITS=$(printf "%s" "$TEXT" | grep -iEn "$PATTERN" || true)
if [[ -n "$HITS" ]]; then
  echo "Placeholder hits in $PPTX:" >&2
  echo "$HITS" >&2
  exit 1
fi

echo "Content QA passed: no placeholder leftovers in $PPTX"
