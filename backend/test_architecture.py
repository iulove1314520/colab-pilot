"""AST-based architecture invariants for backend modules."""

import ast
import sys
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


def _find_cycles(graph: dict[str, set[str]]) -> list[list[str]]:
    """Detect directed cycles in ``graph`` using DFS."""
    state: dict[str, int] = {}  # 0/absent=unvisited, 1=visiting, 2=visited
    stack: list[str] = []
    cycles: list[list[str]] = []

    def dfs(node: str) -> None:
        state[node] = 1
        stack.append(node)
        for neighbor in sorted(graph.get(node, ())):
            neighbor_state = state.get(neighbor, 0)
            if neighbor_state == 1:
                idx = stack.index(neighbor)
                cycles.append([*stack[idx:], neighbor])
            elif neighbor_state == 0:
                dfs(neighbor)
        stack.pop()
        state[node] = 2

    for node in sorted(graph):
        if state.get(node, 0) == 0:
            dfs(node)
    return cycles


def test_no_circular_backend_imports():
    modules = _backend_modules()
    graph = {
        name: (_imported_top_level_modules(path) & set(modules)) - {name}
        for name, path in modules.items()
    }
    cycles = _find_cycles(graph)
    assert not cycles, "Circular backend dependencies detected: " + "; ".join(
        " -> ".join(cycle) for cycle in cycles
    )


def test_runtime_common_dependency_boundary():
    path = BACKEND_DIR / "runtime_common.py"
    assert path.exists(), "backend/runtime_common.py must exist"
    imported = _imported_top_level_modules(path)
    allowed = set(sys.stdlib_module_names) | {"models", "storage"}
    disallowed = sorted(imported - allowed)
    assert not disallowed, (
        f"runtime_common.py may only import stdlib, models, and storage; found: {disallowed}"
    )


def test_telegram_views_dependency_boundary():
    path = BACKEND_DIR / "telegram_views.py"
    assert path.exists(), "backend/telegram_views.py must exist"
    imported = _imported_top_level_modules(path)
    allowed = set(sys.stdlib_module_names) | {
        "aiogram",
        "analytics",
        "models",
        "storage",
    }
    disallowed = sorted(imported - allowed)
    assert not disallowed, (
        f"telegram_views.py may only import stdlib, aiogram, analytics, models, and storage; found: {disallowed}"
    )


def test_cycle_detector_catches_synthetic_cycles():
    cyclic = {"a": {"b"}, "b": {"c"}, "c": {"a"}}
    assert _find_cycles(cyclic) == [["a", "b", "c", "a"]]
    acyclic = {"a": {"b"}, "b": {"c"}, "c": set()}
    assert _find_cycles(acyclic) == []


def test_colab_runtime_module_boundaries():
    forbidden = {
        "colab_transport": {"colab_lease", "colab_allocation", "colab_runtime"},
        "colab_lease": {"colab_allocation", "colab_runtime"},
        "colab_allocation": {"colab_runtime"},
    }
    for mod, disallowed in forbidden.items():
        path = BACKEND_DIR / f"{mod}.py"
        assert path.exists(), f"backend/{mod}.py must exist"
        imported = _imported_top_level_modules(path)
        violations = sorted(imported & disallowed)
        assert not violations, (
            f"{mod}.py must not import higher-level modules; found: {violations}"
        )


def test_telegram_module_boundaries():
    forbidden = {
        "telegram_views": {
            "telegram_daily",
            "telegram_commands",
            "telegram_bot",
            "runtime",
            "colab_runtime",
        },
        "telegram_daily": {
            "telegram_commands",
            "telegram_bot",
            "runtime",
            "colab_runtime",
        },
        "telegram_commands": {"telegram_bot"},
    }
    for mod, disallowed in forbidden.items():
        path = BACKEND_DIR / f"{mod}.py"
        assert path.exists(), f"backend/{mod}.py must exist"
        imported = _imported_top_level_modules(path)
        violations = sorted(imported & disallowed)
        assert not violations, (
            f"{mod}.py must not import higher-level modules; found: {violations}"
        )
