"""Shared AST helpers for backend architecture guardrail tests."""

import ast
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent


def _backend_modules() -> dict[str, Path]:
    return {
        path.stem: path
        for path in sorted(BACKEND_DIR.glob("*.py"))
        if not path.name.startswith("test_")
    }


def _imported_top_level_modules(path: Path) -> set[str]:
    """Return all top-level module names imported anywhere in ``path`` (including local imports)."""
    tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
    imported: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                imported.add(alias.name.split(".")[0])
        elif isinstance(node, ast.ImportFrom):
            if node.module:
                imported.add(node.module.split(".")[0])
            elif node.level > 0:
                for alias in node.names:
                    imported.add(alias.name.split(".")[0])
    return imported
