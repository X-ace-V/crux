"""
office.schemas — Schema loading, caching, and quick validation API.
"""

from typing import Optional
from office.schemas.registry import SchemaRegistry, ValidationResult, ValidationError, ValidationWarning

_registry = None


def get_registry() -> SchemaRegistry:
    """Get or create the global schema registry."""
    global _registry
    if _registry is None:
        _registry = SchemaRegistry()
    return _registry


def validate(xml_string: str, schema: Optional[str] = None) -> ValidationResult:
    """Quick validation of an XML string.

    Args:
        xml_string: XML content to validate.
        schema: Schema name (e.g. 'wml', 'dml-main'). Auto-detected if None.

    Returns:
        ValidationResult with errors/warnings.
    """
    return get_registry().validate_fragment(xml_string, schema)
