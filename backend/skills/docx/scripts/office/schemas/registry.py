"""
registry.py — Schema registry for loading, caching, and validating against ECMA-376 XSD schemas.

Handles XSD import resolution across the ECMA-376 schema set, where schemas
cross-reference each other via namespace imports.
"""

import os
import glob
import logging
from dataclasses import dataclass, field
import lxml.etree as etree

logger = logging.getLogger(__name__)


@dataclass
class ValidationError:
    """A single validation error."""
    message: str
    line: int = 0
    column: int = 0
    element: str = ""
    schema: str = ""

    def __str__(self):
        loc = f" (line {self.line})" if self.line else ""
        elem = f" [{self.element}]" if self.element else ""
        return f"ERROR{loc}{elem}: {self.message}"


@dataclass
class ValidationWarning:
    """A single validation warning."""
    message: str
    element: str = ""
    schema: str = ""

    def __str__(self):
        elem = f" [{self.element}]" if self.element else ""
        return f"WARNING{elem}: {self.message}"


@dataclass
class ValidationResult:
    """Result of a validation operation."""
    valid: bool = True
    errors: list = field(default_factory=list)
    warnings: list = field(default_factory=list)
    schema_name: str = ""

    def summary(self) -> str:
        """Return a human-readable summary."""
        if self.valid and not self.warnings:
            return f"Valid ({self.schema_name})" if self.schema_name else "Valid"

        parts = []
        if not self.valid:
            parts.append(f"{len(self.errors)} error(s)")
        if self.warnings:
            parts.append(f"{len(self.warnings)} warning(s)")
        schema = f" [{self.schema_name}]" if self.schema_name else ""
        return f"{'INVALID' if not self.valid else 'Valid'}{schema}: {', '.join(parts)}"

    def raise_if_invalid(self):
        """Raise ValueError if validation failed (for strict mode)."""
        if not self.valid:
            msg = self.summary() + "\n" + "\n".join(str(e) for e in self.errors[:10])
            raise ValueError(msg)

    def merge(self, other: "ValidationResult") -> "ValidationResult":
        """Merge another result into this one."""
        self.valid = self.valid and other.valid
        self.errors.extend(other.errors)
        self.warnings.extend(other.warnings)
        return self


# Namespace URI → schema name mapping for auto-detection
_NS_TO_SCHEMA = {
    "http://schemas.openxmlformats.org/wordprocessingml/2006/main": "wml",
    "http://schemas.openxmlformats.org/drawingml/2006/main": "dml-main",
    "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing": "dml-wordprocessingDrawing",
    "http://schemas.openxmlformats.org/drawingml/2006/picture": "dml-picture",
    "http://schemas.openxmlformats.org/officeDocument/2006/math": "shared-math",
    "urn:schemas-microsoft-com:vml": "vml-main",
    "urn:schemas-microsoft-com:office:word": "vml-wordprocessingDrawing",
    "urn:schemas-microsoft-com:office:office": "vml-officeDrawing",
}

# Namespace URI → XSD file path (relative to xsd/ dir) for import resolution
_NS_TO_XSD_FILE = {
    "http://schemas.openxmlformats.org/wordprocessingml/2006/main": "wml.xsd",
    "http://schemas.openxmlformats.org/drawingml/2006/main": "dml-main.xsd",
    "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing": "dml-wordprocessingDrawing.xsd",
    "http://schemas.openxmlformats.org/drawingml/2006/picture": "dml-picture.xsd",
    "http://schemas.openxmlformats.org/officeDocument/2006/math": "shared-math.xsd",
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships": "shared-relationshipReference.xsd",
    "http://schemas.openxmlformats.org/officeDocument/2006/sharedTypes": "shared-commonSimpleTypes.xsd",
    "urn:schemas-microsoft-com:vml": "vml-main.xsd",
    "urn:schemas-microsoft-com:office:word": "vml-wordprocessingDrawing.xsd",
    "urn:schemas-microsoft-com:office:office": "vml-officeDrawing.xsd",
    "http://schemas.openxmlformats.org/package/2006/content-types": "opc/opc-contentTypes.xsd",
    "http://schemas.openxmlformats.org/package/2006/relationships": "opc/opc-relationships.xsd",
    "http://schemas.openxmlformats.org/package/2006/metadata/core-properties": "opc/opc-coreProperties.xsd",
}


class _SchemaResolver(etree.Resolver):
    """Custom resolver that finds imported XSD schemas from our local xsd/ directory."""

    def __init__(self, xsd_dir):
        super().__init__()
        self._xsd_dir = xsd_dir
        # Build a map of namespace → local file path
        self._ns_map = {}
        for ns, rel_path in _NS_TO_XSD_FILE.items():
            full_path = os.path.join(xsd_dir, rel_path)
            if os.path.exists(full_path):
                self._ns_map[ns] = full_path

    def resolve(self, system_url, public_id, context):
        """Resolve an XSD import by namespace or system URL."""
        # Try system URL as namespace
        if system_url in self._ns_map:
            return self.resolve_filename(self._ns_map[system_url], context)

        # Try as a relative file path from xsd/
        if system_url:
            local_path = os.path.join(self._xsd_dir, system_url)
            if os.path.exists(local_path):
                return self.resolve_filename(local_path, context)

            # Try just the filename
            basename = os.path.basename(system_url)
            local_path = os.path.join(self._xsd_dir, basename)
            if os.path.exists(local_path):
                return self.resolve_filename(local_path, context)

            # Try in opc/ subdir
            opc_path = os.path.join(self._xsd_dir, "opc", basename)
            if os.path.exists(opc_path):
                return self.resolve_filename(opc_path, context)

        return None


class SchemaRegistry:
    """Loads, caches, and provides XSD schemas for validation.

    Handles cross-schema imports using a custom resolver that maps
    ECMA-376 namespace URIs to local XSD files.
    """

    def __init__(self, xsd_dir: str | None = None):
        if xsd_dir is None:
            xsd_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "xsd")
        self._xsd_dir = xsd_dir
        self._cache: dict[str, etree.XMLSchema] = {}
        self._available: list[str] | None = None
        self._parser = None
        self._resolver = None
        self._setup_resolver()

    def _setup_resolver(self):
        """Set up the XML parser with our custom schema resolver."""
        if os.path.isdir(self._xsd_dir):
            self._resolver = _SchemaResolver(self._xsd_dir)
            self._parser = etree.XMLParser()
            self._parser.resolvers.add(self._resolver)

    def _schema_path(self, name: str) -> str:
        """Resolve a schema name to a file path."""
        # Check in opc/ subdirectory first
        opc_path = os.path.join(self._xsd_dir, "opc", f"{name}.xsd")
        if os.path.exists(opc_path):
            return opc_path
        # Then root xsd/ directory
        path = os.path.join(self._xsd_dir, f"{name}.xsd")
        if os.path.exists(path):
            return path
        return ""

    def get_schema(self, name: str) -> etree.XMLSchema | None:
        """Get a parsed XMLSchema by name (e.g. 'wml', 'dml-main').

        Handles cross-schema imports automatically using the resolver.
        Returns None if the schema file is not found or fails to parse.
        """
        if name in self._cache:
            return self._cache[name]

        path = self._schema_path(name)
        if not path:
            logger.debug("Schema '%s' not found in %s", name, self._xsd_dir)
            return None

        try:
            parser = self._parser or etree.XMLParser()
            doc = etree.parse(path, parser)
            schema = etree.XMLSchema(doc)
            self._cache[name] = schema
            return schema
        except etree.XMLSchemaParseError as e:
            # Log at debug level — many ECMA-376 schemas have complex import
            # chains that may not fully resolve. This is expected.
            logger.debug("Failed to parse schema '%s': %s", name, e)
            return None

    def validate_element(self, element, schema_name: str | None = None) -> ValidationResult:
        """Validate an lxml element against a specific schema.

        Args:
            element: lxml Element to validate.
            schema_name: Schema name. Auto-detected if None.

        Returns:
            ValidationResult.
        """
        if schema_name is None:
            schema_name = self.detect_schema(element)
        if schema_name is None:
            return ValidationResult(
                valid=True,
                warnings=[ValidationWarning("Could not auto-detect schema for element", element=element.tag)],
            )

        schema = self.get_schema(schema_name)
        if schema is None:
            return ValidationResult(
                valid=True,
                warnings=[ValidationWarning(f"Schema '{schema_name}' not available — skipping XSD validation")],
                schema_name=schema_name,
            )

        result = ValidationResult(schema_name=schema_name)
        try:
            is_valid = schema.validate(element)
            result.valid = is_valid
            if not is_valid:
                for error in schema.error_log:
                    result.errors.append(ValidationError(
                        message=error.message,
                        line=error.line,
                        column=error.column,
                        schema=schema_name,
                    ))
        except Exception as e:
            result.warnings.append(ValidationWarning(
                f"Schema validation exception: {e}",
                schema=schema_name,
            ))
        return result

    def validate_fragment(self, xml_string: str, schema_name: str | None = None) -> ValidationResult:
        """Parse and validate an XML string fragment.

        Args:
            xml_string: XML content to validate.
            schema_name: Schema name. Auto-detected if None.

        Returns:
            ValidationResult.
        """
        try:
            element = etree.fromstring(xml_string.encode("utf-8") if isinstance(xml_string, str) else xml_string)
        except etree.XMLSyntaxError as e:
            return ValidationResult(
                valid=False,
                errors=[ValidationError(f"XML parse error: {e}")],
            )
        return self.validate_element(element, schema_name)

    def detect_schema(self, element) -> str | None:
        """Auto-detect which schema an element belongs to by namespace.

        Args:
            element: lxml Element.

        Returns:
            Schema name string or None.
        """
        tag = element.tag
        if isinstance(tag, str) and tag.startswith("{"):
            ns = tag[1:tag.index("}")]
            return _NS_TO_SCHEMA.get(ns)
        return None

    @property
    def available_schemas(self) -> list[str]:
        """List all available schema names (files found in xsd/ directory)."""
        if self._available is not None:
            return self._available

        self._available = []
        if not os.path.isdir(self._xsd_dir):
            return self._available

        for f in os.listdir(self._xsd_dir):
            if f.endswith(".xsd"):
                self._available.append(f[:-4])

        # Check opc/ subdirectory
        opc_dir = os.path.join(self._xsd_dir, "opc")
        if os.path.isdir(opc_dir):
            for f in os.listdir(opc_dir):
                if f.endswith(".xsd"):
                    self._available.append(f[:-4])

        self._available.sort()
        return self._available

    @property
    def schemas_available(self) -> bool:
        """Check if any XSD schemas have been downloaded."""
        return len(self.available_schemas) > 0
