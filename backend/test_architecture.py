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


def test_colab_runtime_layering_boundaries():
    domain_modules = {
        "colab_deployments",
        "colab_watchdog",
        "colab_lease",
        "colab_auto_schedule",
        "colab_hardware",
        "colab_allocation",
    }
    upper_modules = {"colab_runtime", "google_access", "main", "telegram_bot"}

    transport_path = BACKEND_DIR / "colab_transport.py"
    assert transport_path.exists(), "backend/colab_transport.py must exist"
    transport_imports = _imported_top_level_modules(transport_path)
    forbidden_for_transport = sorted(
        transport_imports & (domain_modules | upper_modules)
    )
    assert not forbidden_for_transport, (
        f"colab_transport.py must not import upper or domain modules; found: {forbidden_for_transport}"
    )

    for name in sorted(domain_modules):
        path = BACKEND_DIR / f"{name}.py"
        assert path.exists(), f"backend/{name}.py must exist"
        imported = _imported_top_level_modules(path)
        forbidden = sorted(imported & upper_modules)
        assert not forbidden, (
            f"{name}.py must not import upper modules; found: {forbidden}"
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


def _route_decorator_paths(path: Path) -> set[tuple[str, str]]:
    """Return all ``(method, route_path)`` pairs registered via ``@api.<method>(path)``."""
    tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
    routes: set[tuple[str, str]] = set()
    http_methods = {"get", "post", "put", "delete", "patch"}
    for node in ast.walk(tree):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            for dec in node.decorator_list:
                if (
                    isinstance(dec, ast.Call)
                    and isinstance(dec.func, ast.Attribute)
                    and dec.func.attr in http_methods
                    and dec.args
                    and isinstance(dec.args[0], ast.Constant)
                    and isinstance(dec.args[0].value, str)
                ):
                    routes.add((dec.func.attr.upper(), dec.args[0].value))
    return routes


def test_api_common_module_boundaries():
    forbidden = {
        "api_common": {
            "mock_api",
            "google_access",
            "colab_runtime",
            "colab_allocation",
            "colab_lease",
            "colab_transport",
            "main",
            "telegram_bot",
        },
        "google_access": {"mock_api"},
        "mock_api": {"google_access", "colab_runtime"},
    }
    for mod, disallowed in forbidden.items():
        path = BACKEND_DIR / f"{mod}.py"
        assert path.exists(), f"backend/{mod}.py must exist"
        imported = _imported_top_level_modules(path)
        violations = sorted(imported & disallowed)
        assert not violations, (
            f"{mod}.py violates API module boundaries; disallowed imports: {violations}"
        )


def test_shared_routes_defined_canonically_in_api_common():
    canonical_routes = {
        ("GET", "/accounts"),
        ("GET", "/accounts/{id}"),
        ("GET", "/gpus"),
        ("POST", "/scheduler/preflight"),
        ("GET", "/sessions"),
        ("GET", "/sessions/{id}"),
        ("GET", "/sessions/{id}/metrics"),
        ("POST", "/scheduler/tasks"),
        ("POST", "/scheduler/tasks/{id}/pause"),
        ("POST", "/scheduler/tasks/{id}/resume"),
        ("POST", "/scheduler/tasks/{id}/cancel"),
        ("POST", "/sessions/{id}/claim"),
        ("POST", "/sessions/{id}/stop"),
        ("POST", "/sessions/{id}/extend"),
    }
    api_common_routes = _route_decorator_paths(BACKEND_DIR / "api_common.py")
    missing = sorted(canonical_routes - api_common_routes)
    assert not missing, f"api_common.py is missing canonical routes: {missing}"

    for mod in ("mock_api", "google_access"):
        mod_routes = _route_decorator_paths(BACKEND_DIR / f"{mod}.py")
        duplicated = sorted(mod_routes & canonical_routes)
        assert not duplicated, (
            f"{mod}.py must delegate shared routes to api_common.py; found duplicates: {duplicated}"
        )


def test_no_raw_sql_calls_outside_storage():
    violations: list[str] = []
    for name, path in _backend_modules().items():
        if name == "storage":
            continue
        tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        for node in ast.walk(tree):
            if (
                isinstance(node, ast.Call)
                and isinstance(node.func, ast.Attribute)
                and node.func.attr in {"sql", "_sql"}
            ):
                violations.append(f"{path.name}:{node.lineno} calls .{node.func.attr}()")
    assert not violations, (
        "Raw .sql()/_sql() calls are only allowed inside backend/storage.py; found: "
        + ", ".join(violations)
    )


def _annotation_mentions_request(annotation: ast.AST | None) -> bool:
    if annotation is None:
        return False
    for node in ast.walk(annotation):
        if isinstance(node, ast.Name) and node.id == "Request":
            return True
        if isinstance(node, ast.Attribute) and node.attr == "Request":
            return True
    return False


def test_storage_and_domain_services_do_not_depend_on_fastapi_or_request():
    http_edge_modules = {
        "api_common",
        "app_routes",
        "auth_routes",
        "google_access",
        "http_security",
        "main",
        "mock_api",
        "stream",
        "templates",
    }
    for name, path in _backend_modules().items():
        if name in http_edge_modules:
            continue
        imported = _imported_top_level_modules(path)
        forbidden = sorted(imported & {"fastapi", "starlette"})
        assert not forbidden, (
            f"{path.name} must not import HTTP transport modules; found: {forbidden}"
        )
        tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        for node in ast.walk(tree):
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                all_args = [
                    *node.args.posonlyargs,
                    *node.args.args,
                    *node.args.kwonlyargs,
                ]
                for arg in all_args:
                    assert not _annotation_mentions_request(arg.annotation), (
                        f"{path.name}:{node.lineno} ({node.name}) must not accept HTTP Request parameter"
                    )

    # GoogleAccess service methods in google_access.py must not accept HTTP Request.
    ga_path = BACKEND_DIR / "google_access.py"
    ga_tree = ast.parse(ga_path.read_text(encoding="utf-8"), filename=str(ga_path))
    for node in ga_tree.body:
        if isinstance(node, ast.ClassDef) and node.name == "GoogleAccess":
            for item in node.body:
                if isinstance(item, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    for arg in [
                        *item.args.posonlyargs,
                        *item.args.args,
                        *item.args.kwonlyargs,
                    ]:
                        assert arg.arg != "request" and not _annotation_mentions_request(
                            arg.annotation
                        ), (
                            f"GoogleAccess.{item.name} must accept CommandContext, not HTTP request"
                        )

    # tg_request stub must remain removed.
    for mod in ("telegram_commands", "telegram_bot"):
        src = (BACKEND_DIR / f"{mod}.py").read_text(encoding="utf-8")
        assert "tg_request" not in src, f"{mod}.py must not reference tg_request"
