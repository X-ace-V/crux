"""
office — OOXML schema reference package.

Provides ECMA-376 XSD schemas as reference material for correct
OOXML document construction. Schemas can be loaded via the registry
to understand element structure, allowed attributes, and namespace rules.
"""

from office.schemas import get_registry
