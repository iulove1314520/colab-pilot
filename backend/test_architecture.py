"""AST-based architecture invariants for backend modules."""

import ast
import json
import sys
from pathlib import Path

from test_arch_helpers import (
    BACKEND_DIR,
    _backend_modules,
    _imported_top_level_modules,
)

DEPLOY_DIR = BACKEND_DIR.parent / "deploy"
BASELINE_PATH = BACKEND_DIR / "architecture_baseline.json"

LAYER_ORDER = (
    "foundation",
    "storage_and_primitives",
    "domain_policies",
    "runtime_orchestration",
    "app_surfaces",
)
LAYER_RANK = {layer: index for index, layer in enumerate(LAYER_ORDER)}

# Every production backend/*.py module must belong to exactly one layer.
# Imports may only target modules at the same or lower layer (and remain acyclic).
MODULE_LAYERS: dict[str, str] = {
    # Layer 0: foundation
    "auth_schemas": "foundation",
    "backup": "foundation",
    "config": "foundation",
    "model_enums": "foundation",
    "models": "foundation",
    "pilot_env": "foundation",
    "plugin_inspect": "foundation",
    "primitives": "foundation",
    "private_access": "foundation",
    "runtime_probe": "foundation",
    "telemetry": "foundation",
    "watchdog": "foundation",
    "ws_contract": "foundation",
    # Layer 1: storage_and_primitives
    "auth_store": "storage_and_primitives",
    "colab_attempt": "storage_and_primitives",
    "colab_errors": "storage_and_primitives",
    "colab_exec": "storage_and_primitives",
    "colab_exec_deploy": "storage_and_primitives",
    "colab_exec_probes": "storage_and_primitives",
    "colab_exec_watchdog": "storage_and_primitives",
    "colab_transport": "storage_and_primitives",
    "contract": "storage_and_primitives",
    "contract_examples": "storage_and_primitives",
    "contract_routes": "storage_and_primitives",
    "database": "storage_and_primitives",
    "launch_plan": "storage_and_primitives",
    "plugin_schemas": "storage_and_primitives",
    "runtime_common": "storage_and_primitives",
    "scheduler": "storage_and_primitives",
    "storage": "storage_and_primitives",
    "storage_events": "storage_and_primitives",
    "storage_queries": "storage_and_primitives",
    # Layer 2: domain_policies
    "analytics": "domain_policies",
    "auto_schedule": "domain_policies",
    "auto_schedule_outcomes": "domain_policies",
    "auto_schedule_window": "domain_policies",
    "billing": "domain_policies",
    "colab_allocation": "domain_policies",
    "colab_allocation_completion": "domain_policies",
    "colab_auto_schedule": "domain_policies",
    "colab_deployments": "domain_policies",
    "colab_hardware": "domain_policies",
    "colab_lease": "domain_policies",
    "colab_lease_accounting": "domain_policies",
    "colab_reconcile": "domain_policies",
    "colab_watchdog": "domain_policies",
    "deployments": "domain_policies",
    "google_refresh": "domain_policies",
    "web_auth": "domain_policies",
    "web_auth_passkeys": "domain_policies",
    # Layer 3: runtime_orchestration
    "colab_runtime": "runtime_orchestration",
    "google_access": "runtime_orchestration",
    "runtime": "runtime_orchestration",
    "runtime_worker": "runtime_orchestration",
    # Layer 4: app_surfaces
    "api_common": "app_surfaces",
    "app_routes": "app_surfaces",
    "auth_routes": "app_surfaces",
    "google_routes": "app_surfaces",
    "http_security": "app_surfaces",
    "main": "app_surfaces",
    "mock_api": "app_surfaces",
    "stream": "app_surfaces",
    "telegram_bot": "app_surfaces",
    "telegram_commands": "app_surfaces",
    "telegram_copy": "app_surfaces",
    "telegram_daily": "app_surfaces",
    "telegram_notifications": "app_surfaces",
    "telegram_parser": "app_surfaces",
    "telegram_views": "app_surfaces",
    "templates": "app_surfaces",
}


def _deploy_modules() -> dict[str, Path]:
    return {
        f"deploy/{path.name}": path
        for path in sorted(DEPLOY_DIR.glob("*.py"))
        if not path.name.startswith("test_")
    }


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
    allowed = set(sys.stdlib_module_names) | {"models", "pilot_env", "primitives"}
    disallowed = sorted(imported - allowed)
    assert not disallowed, (
        f"runtime_common.py may only import stdlib, models, pilot_env, and primitives; found: {disallowed}"
    )


def test_pilot_env_is_stdlib_only():
    path = BACKEND_DIR / "pilot_env.py"
    assert path.exists(), "backend/pilot_env.py must exist"
    imported = _imported_top_level_modules(path)
    disallowed = sorted(imported - set(sys.stdlib_module_names))
    assert not disallowed, (
        f"pilot_env.py must only import Python stdlib modules; found: {disallowed}"
    )


def test_telegram_views_dependency_boundary():
    allowed_by_module = {
        "telegram_copy": set(sys.stdlib_module_names)
        | {"aiogram", "models", "runtime_common"},
        "telegram_parser": set(sys.stdlib_module_names)
        | {"models", "primitives", "runtime_common", "telegram_copy"},
        "telegram_views": set(sys.stdlib_module_names)
        | {"aiogram", "models", "telegram_copy"},
    }
    for mod, allowed in allowed_by_module.items():
        path = BACKEND_DIR / f"{mod}.py"
        assert path.exists(), f"backend/{mod}.py must exist"
        imported = _imported_top_level_modules(path)
        disallowed = sorted(imported - allowed)
        assert not disallowed, (
            f"{mod}.py imported disallowed modules; found: {disallowed}"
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
        "colab_lease_accounting",
        "colab_auto_schedule",
        "colab_hardware",
        "colab_reconcile",
        "colab_allocation",
        "colab_allocation_completion",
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
        "telegram_copy": {
            "telegram_parser",
            "telegram_views",
            "telegram_daily",
            "telegram_commands",
            "telegram_notifications",
            "telegram_bot",
            "runtime",
            "colab_runtime",
        },
        "telegram_parser": {
            "telegram_views",
            "telegram_daily",
            "telegram_commands",
            "telegram_notifications",
            "telegram_bot",
            "runtime",
            "colab_runtime",
        },
        "telegram_views": {
            "telegram_daily",
            "telegram_commands",
            "telegram_notifications",
            "telegram_bot",
            "runtime",
            "colab_runtime",
        },
        "telegram_daily": {
            "telegram_commands",
            "telegram_notifications",
            "telegram_bot",
            "runtime",
            "colab_runtime",
        },
        "telegram_commands": {"telegram_notifications", "telegram_bot"},
        "telegram_notifications": {"telegram_bot"},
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
            "google_routes",
            "colab_runtime",
            "colab_allocation",
            "colab_lease",
            "colab_transport",
            "main",
            "telegram_bot",
        },
        "app_routes": {"mock_api"},
        "google_access": {"mock_api"},
        "google_routes": {"mock_api"},
        "mock_api": {"google_access", "google_routes", "colab_runtime"},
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
        ("POST", "/scheduler/tasks/{id}/adjust-wait"),
        ("POST", "/sessions/{id}/claim"),
        ("POST", "/sessions/{id}/stop"),
        ("POST", "/sessions/{id}/extend"),
    }
    api_common_routes = _route_decorator_paths(BACKEND_DIR / "api_common.py")
    missing = sorted(canonical_routes - api_common_routes)
    assert not missing, f"api_common.py is missing canonical routes: {missing}"

    for mod in ("mock_api", "google_routes"):
        mod_routes = _route_decorator_paths(BACKEND_DIR / f"{mod}.py")
        duplicated = sorted(mod_routes & canonical_routes)
        assert not duplicated, (
            f"{mod}.py must delegate shared routes to api_common.py; found duplicates: {duplicated}"
        )


STORAGE_MODULES = frozenset({"database", "storage", "storage_queries"})
SQLITE3_ALLOWLIST = frozenset({"backup"})
PILOT_ENV_READ_ALLOWLIST = frozenset({"config"})


def _is_pilot_env_name(node: ast.AST | None) -> bool:
    return (
        isinstance(node, ast.Constant)
        and isinstance(node.value, str)
        and node.value.startswith("PILOT_")
    )


def _is_os_environ(node: ast.AST) -> bool:
    return (
        isinstance(node, ast.Attribute)
        and isinstance(node.value, ast.Name)
        and node.value.id == "os"
        and node.attr == "environ"
    ) or (isinstance(node, ast.Name) and node.id == "environ")


def _find_direct_pilot_env_reads(source: str, filename: str) -> list[str]:
    """Return violations for direct PILOT_* reads via os.getenv or os.environ."""
    tree = ast.parse(source, filename=filename)
    violations: list[str] = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Call):
            first_arg = node.args[0] if node.args else None
            if (
                isinstance(node.func, ast.Attribute)
                and isinstance(node.func.value, ast.Name)
                and node.func.value.id == "os"
                and node.func.attr == "getenv"
                and _is_pilot_env_name(first_arg)
            ):
                violations.append(
                    f"{filename}:{node.lineno} calls os.getenv({first_arg.value!r})"  # type: ignore[union-attr]
                )
            elif (
                isinstance(node.func, ast.Name)
                and node.func.id == "getenv"
                and _is_pilot_env_name(first_arg)
            ):
                violations.append(
                    f"{filename}:{node.lineno} calls getenv({first_arg.value!r})"  # type: ignore[union-attr]
                )
            elif (
                isinstance(node.func, ast.Attribute)
                and _is_os_environ(node.func.value)
                and node.func.attr in {"get", "pop", "setdefault"}
                and _is_pilot_env_name(first_arg)
            ):
                violations.append(
                    f"{filename}:{node.lineno} calls os.environ.{node.func.attr}({first_arg.value!r})"  # type: ignore[union-attr]
                )
        elif (
            isinstance(node, ast.Subscript)
            and _is_os_environ(node.value)
            and _is_pilot_env_name(node.slice)
        ):
            violations.append(
                f"{filename}:{node.lineno} reads os.environ[{node.slice.value!r}]"  # type: ignore[union-attr]
            )
    return violations


def test_no_direct_pilot_env_reads_outside_config():
    violations: list[str] = []
    for name, path in _backend_modules().items():
        if name in PILOT_ENV_READ_ALLOWLIST:
            continue
        violations.extend(
            _find_direct_pilot_env_reads(
                path.read_text(encoding="utf-8"),
                path.name,
            )
        )
    assert not violations, (
        "Direct PILOT_* environment reads are only allowed inside backend/config.py; "
        "found: " + ", ".join(violations)
    )


def test_no_raw_sql_calls_outside_storage():
    violations: list[str] = []
    for name, path in _backend_modules().items():
        if name in STORAGE_MODULES:
            continue
        violations.extend(
            _find_storage_encapsulation_violations(
                path.read_text(encoding="utf-8"),
                path.name,
                allow_sqlite3=name in SQLITE3_ALLOWLIST,
            )
        )
    assert not violations, (
        "Database internals (.sql/_sql/exec_driver_sql/.conn/sqlalchemy/sqlite3) "
        "are only allowed inside storage modules; found: " + ", ".join(violations)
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
        "google_routes",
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

    # tg_request stub must remain removed.
    for mod in ("telegram_commands", "telegram_notifications", "telegram_bot"):
        src = (BACKEND_DIR / f"{mod}.py").read_text(encoding="utf-8")
        assert "tg_request" not in src, f"{mod}.py must not reference tg_request"


def _find_layer_violations(
    graph: dict[str, set[str]],
    module_layers: dict[str, str],
) -> tuple[list[str], list[str], list[str]]:
    """Validate 100% layer assignment and strictly downward/same-layer imports."""
    actual = set(graph)
    configured = set(module_layers)
    unclassified = sorted(actual - configured)
    stale = sorted(configured - actual)
    upward: list[str] = []

    for mod in sorted(actual & configured):
        src_layer = module_layers[mod]
        src_rank = LAYER_RANK[src_layer]
        allowed_layers = ", ".join(LAYER_ORDER[: src_rank + 1])
        for dep in sorted(graph[mod]):
            dst_layer = module_layers.get(dep)
            if dst_layer is None:
                continue
            if LAYER_RANK[dst_layer] > src_rank:
                upward.append(
                    f"{mod}.py ({src_layer}) imports {dep}.py ({dst_layer}); "
                    f"allowed target layers: [{allowed_layers}]"
                )
    return unclassified, stale, upward


def _find_storage_encapsulation_violations(
    source: str, filename: str, *, allow_sqlite3: bool = False
) -> list[str]:
    tree = ast.parse(source, filename=filename)
    violations: list[str] = []
    forbidden_imports = {"sqlalchemy"} if allow_sqlite3 else {"sqlalchemy", "sqlite3"}
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                top = alias.name.split(".")[0]
                if top in forbidden_imports:
                    violations.append(f"{filename}:{node.lineno} imports {top}")
        elif isinstance(node, ast.ImportFrom) and node.module:
            top = node.module.split(".")[0]
            if top in forbidden_imports:
                violations.append(f"{filename}:{node.lineno} imports {top}")
        elif (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Attribute)
            and node.func.attr in {"sql", "_sql", "exec_driver_sql"}
        ):
            violations.append(f"{filename}:{node.lineno} calls .{node.func.attr}()")
        elif isinstance(node, ast.Attribute) and node.attr in {"conn", "_conn"}:
            violations.append(f"{filename}:{node.lineno} accesses .{node.attr}")
    return violations


def _collect_function_line_counts(source: str, filename: str) -> dict[str, int]:
    """Return ``{filename:qualname -> line_count}`` for all functions in ``source``."""
    tree = ast.parse(source, filename=filename)
    counts: dict[str, int] = {}
    scope: list[str] = []

    class _Visitor(ast.NodeVisitor):
        def visit_ClassDef(self, node: ast.ClassDef) -> None:
            scope.append(node.name)
            self.generic_visit(node)
            scope.pop()

        def _visit_fn(self, node: ast.FunctionDef | ast.AsyncFunctionDef) -> None:
            qual = ".".join([*scope, node.name])
            key = f"{filename}:{qual}"
            length = (node.end_lineno or node.lineno) - node.lineno + 1
            counts[key] = max(counts.get(key, 0), length)
            scope.append(node.name)
            self.generic_visit(node)
            scope.pop()

        visit_FunctionDef = _visit_fn
        visit_AsyncFunctionDef = _visit_fn

    _Visitor().visit(tree)
    return counts


_BRANCH_NODES = (
    ast.If,
    ast.IfExp,
    ast.For,
    ast.AsyncFor,
    ast.While,
    ast.ExceptHandler,
)


def _node_complexity_delta(node: ast.AST) -> int:
    if isinstance(node, _BRANCH_NODES):
        return 1
    if isinstance(node, ast.BoolOp):
        return len(node.values) - 1
    if isinstance(node, ast.comprehension):
        return 1 + len(node.ifs)
    if isinstance(node, ast.match_case):
        is_wildcard = (
            isinstance(node.pattern, ast.MatchAs)
            and node.pattern.name is None
            and node.guard is None
        )
        return 0 if is_wildcard else 1
    return 0


def _function_complexity(fn_node: ast.FunctionDef | ast.AsyncFunctionDef) -> int:
    """Compute Radon-style McCabe complexity for ``fn_node`` (excluding nested defs)."""
    score = 1
    stack = list(ast.iter_child_nodes(fn_node))
    while stack:
        child = stack.pop()
        if isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            continue
        score += _node_complexity_delta(child)
        stack.extend(ast.iter_child_nodes(child))
    return score


def _collect_function_complexities(source: str, filename: str) -> dict[str, int]:
    """Return ``{filename:qualname -> complexity}`` for all functions in ``source``."""
    tree = ast.parse(source, filename=filename)
    complexities: dict[str, int] = {}
    scope: list[str] = []

    class _Visitor(ast.NodeVisitor):
        def visit_ClassDef(self, node: ast.ClassDef) -> None:
            scope.append(node.name)
            self.generic_visit(node)
            scope.pop()

        def _visit_fn(self, node: ast.FunctionDef | ast.AsyncFunctionDef) -> None:
            qual = ".".join([*scope, node.name])
            key = f"{filename}:{qual}"
            complexities[key] = max(
                complexities.get(key, 0), _function_complexity(node)
            )
            scope.append(node.name)
            self.generic_visit(node)
            scope.pop()

        visit_FunctionDef = _visit_fn
        visit_AsyncFunctionDef = _visit_fn

    _Visitor().visit(tree)
    return complexities


def _is_private_name(name: str) -> bool:
    return name.startswith("_") and not (name.startswith("__") and name.endswith("__"))


def _collect_module_bindings(
    tree: ast.AST, current_mod: str, internal_modules: set[str]
) -> tuple[dict[str, str], set[str], list[str]]:
    """Return ``(internal_mod_aliases, external_names, private_import_violations)``."""
    internal_aliases: dict[str, str] = {}
    external_names: set[str] = set()
    private_imports: list[str] = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                top = alias.name.split(".")[0]
                local = alias.asname or top
                if top in internal_modules and top != current_mod:
                    internal_aliases[local] = top
                elif top not in internal_modules:
                    external_names.add(local)
        elif isinstance(node, ast.ImportFrom) and node.module:
            top = node.module.split(".")[0]
            is_internal = top in internal_modules and top != current_mod
            for alias in node.names:
                local = alias.asname or alias.name
                if is_internal and _is_private_name(alias.name):
                    private_imports.append(
                        f"{node.lineno}:imports private symbol {top}.{alias.name}"
                    )
                elif not is_internal and top not in internal_modules:
                    external_names.add(local)
    return internal_aliases, external_names, private_imports


def _is_external_call(node: ast.AST | None, external_names: set[str]) -> bool:
    if not isinstance(node, ast.Call):
        return False
    func = node.func
    while isinstance(func, ast.Attribute):
        func = func.value
    return isinstance(func, ast.Name) and func.id in external_names


def _collect_external_object_names(tree: ast.AST, external_names: set[str]) -> set[str]:
    """Return variable names assigned directly from external SDK calls."""
    external_objs: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Assign) and _is_external_call(
            node.value, external_names
        ):
            for target in node.targets:
                if isinstance(target, ast.Name):
                    external_objs.add(target.id)
        elif (
            isinstance(node, ast.AnnAssign)
            and isinstance(node.target, ast.Name)
            and _is_external_call(node.value, external_names)
        ):
            external_objs.add(node.target.id)
    return external_objs


def _find_cross_module_private_accesses(
    source: str, filename: str, internal_modules: set[str]
) -> list[str]:
    """Reject private imports from internal modules and private attribute accesses on internal objects."""
    tree = ast.parse(source, filename=filename)
    current_mod = Path(filename).stem
    internal_aliases, external_names, raw_imports = _collect_module_bindings(
        tree, current_mod, internal_modules
    )
    external_objs = _collect_external_object_names(tree, external_names)
    violations = [f"{filename}:{entry}" for entry in raw_imports]

    for node in ast.walk(tree):
        if not (
            isinstance(node, ast.Attribute)
            and _is_private_name(node.attr)
            and isinstance(node.value, ast.Name)
        ):
            continue
        owner = node.value.id
        if owner in ("self", "cls") or owner in external_objs:
            continue
        if owner in internal_aliases:
            violations.append(
                f"{filename}:{node.lineno}:accesses private module attribute "
                f"{owner}.{node.attr} ({internal_aliases[owner]})"
            )
        elif owner not in external_names:
            violations.append(
                f"{filename}:{node.lineno}:accesses private attribute {owner}.{node.attr}"
            )
    return violations


def _check_size_ratchet(
    actual_counts: dict[str, int],
    *,
    default_limit: int,
    baseline_overrides: dict[str, int],
    label: str,
    unit: str = "lines",
) -> tuple[list[str], list[str]]:
    """Compare measured counts against a ratcheting baseline.

    Returns ``(growth_violations, tightening_prompts)``.
    """
    growth: list[str] = []
    tighten: list[str] = []

    for key, actual in sorted(actual_counts.items()):
        limit = baseline_overrides.get(key, default_limit)
        if actual > limit:
            growth.append(f"{key} has {actual} {unit} (limit: {limit})")

    for key, recorded in sorted(baseline_overrides.items()):
        actual = actual_counts.get(key)
        if actual is None:
            tighten.append(
                f"Stale {label} baseline entry '{key}' (recorded {recorded}) no longer exists; "
                "remove it from backend/architecture_baseline.json."
            )
        elif actual <= default_limit:
            tighten.append(
                f"{label} '{key}' is now {actual} {unit} (<= default {default_limit}); "
                "remove it from backend/architecture_baseline.json."
            )
        elif actual < recorded:
            tighten.append(
                f"{label} '{key}' shrank to {actual} {unit} (baseline: {recorded}); "
                "tighten backend/architecture_baseline.json to lock in the improvement."
            )
    return growth, tighten


def test_all_backend_modules_assigned_to_layers_and_respect_direction():
    modules = _backend_modules()
    graph = {
        name: (_imported_top_level_modules(path) & set(modules)) - {name}
        for name, path in modules.items()
    }
    unclassified, stale, upward = _find_layer_violations(graph, MODULE_LAYERS)
    assert not unclassified, (
        "New backend production module(s) missing MODULE_LAYERS entry in test_architecture.py: "
        f"{unclassified}"
    )
    assert not stale, (
        f"Stale MODULE_LAYERS entry(ies) for removed backend module(s): {stale}"
    )
    assert not upward, "Upward layer imports detected:\n  - " + "\n  - ".join(upward)


def test_backend_module_and_function_size_ratchets():
    assert BASELINE_PATH.exists(), "backend/architecture_baseline.json must exist"
    baseline = json.loads(BASELINE_PATH.read_text(encoding="utf-8"))

    module_counts: dict[str, int] = {}
    function_counts: dict[str, int] = {}
    for path in _backend_modules().values():
        source = path.read_text(encoding="utf-8")
        module_counts[path.name] = len(source.splitlines())
        function_counts.update(_collect_function_line_counts(source, path.name))
    for label, path in _deploy_modules().items():
        source = path.read_text(encoding="utf-8")
        module_counts[label] = len(source.splitlines())
        function_counts.update(_collect_function_line_counts(source, label))

    mod_growth, mod_tighten = _check_size_ratchet(
        module_counts,
        default_limit=baseline["default_max_module_lines"],
        baseline_overrides=baseline["max_module_lines"],
        label="module",
    )
    assert not mod_growth, "Backend module size limit exceeded:\n  - " + "\n  - ".join(
        mod_growth
    )
    assert not mod_tighten, (
        "Backend module baseline can be tightened:\n  - " + "\n  - ".join(mod_tighten)
    )

    fn_growth, fn_tighten = _check_size_ratchet(
        function_counts,
        default_limit=baseline["default_max_function_lines"],
        baseline_overrides=baseline["max_function_lines"],
        label="function",
    )
    assert not fn_growth, "Backend function size limit exceeded:\n  - " + "\n  - ".join(
        fn_growth
    )
    assert not fn_tighten, (
        "Backend function baseline can be tightened:\n  - " + "\n  - ".join(fn_tighten)
    )


def test_backend_function_complexity_ratchet():
    assert BASELINE_PATH.exists(), "backend/architecture_baseline.json must exist"
    baseline = json.loads(BASELINE_PATH.read_text(encoding="utf-8"))

    complexities: dict[str, int] = {}
    for path in _backend_modules().values():
        source = path.read_text(encoding="utf-8")
        complexities.update(_collect_function_complexities(source, path.name))
    for label, path in _deploy_modules().items():
        source = path.read_text(encoding="utf-8")
        complexities.update(_collect_function_complexities(source, label))

    cc_growth, cc_tighten = _check_size_ratchet(
        complexities,
        default_limit=baseline["default_max_function_complexity"],
        baseline_overrides=baseline["max_function_complexity"],
        label="function complexity",
        unit="complexity",
    )
    assert not cc_growth, (
        "Backend function complexity limit exceeded:\n  - " + "\n  - ".join(cc_growth)
    )
    assert not cc_tighten, (
        "Backend function complexity baseline can be tightened:\n  - "
        + "\n  - ".join(cc_tighten)
    )


def test_no_cross_module_private_accesses():
    modules = _backend_modules()
    internal_modules = set(modules)
    violations: list[str] = []
    for path in modules.values():
        violations.extend(
            _find_cross_module_private_accesses(
                path.read_text(encoding="utf-8"),
                path.name,
                internal_modules,
            )
        )
    assert not violations, (
        "Cross-module private imports or attribute accesses are forbidden:\n  - "
        + "\n  - ".join(violations)
    )


def test_synthetic_negative_layer_guardrails():
    layers = {
        "models": "foundation",
        "storage": "storage_and_primitives",
        "billing": "domain_policies",
    }
    graph = {
        "models": {"billing"},
        "storage": set(),
        "billing": set(),
        "new_unclassified": set(),
    }
    unclassified, stale, upward = _find_layer_violations(graph, layers)
    assert unclassified == ["new_unclassified"]
    assert stale == []
    assert len(upward) == 1
    assert "models.py (foundation) imports billing.py (domain_policies)" in upward[0]


def test_synthetic_negative_raw_sql_guardrail():
    bad_source = "def query(store):\n    return store.sql('SELECT 1')\n"
    assert _find_storage_encapsulation_violations(
        bad_source, "synthetic_domain.py"
    ) == ["synthetic_domain.py:2 calls .sql()"]

    bad_private = "def query(store):\n    return store._sql('SELECT 1')\n"
    assert _find_storage_encapsulation_violations(
        bad_private, "synthetic_domain.py"
    ) == ["synthetic_domain.py:2 calls ._sql()"]

    bad_conn = "def nested(store):\n    return store.conn.begin_nested()\n"
    assert _find_storage_encapsulation_violations(bad_conn, "synthetic_domain.py") == [
        "synthetic_domain.py:2 accesses .conn"
    ]

    bad_private_conn = "def nested(store):\n    return store._conn.begin_nested()\n"
    assert _find_storage_encapsulation_violations(
        bad_private_conn, "synthetic_domain.py"
    ) == ["synthetic_domain.py:2 accesses ._conn"]

    bad_driver = (
        "def raw(conn):\n    return conn.exec_driver_sql('PRAGMA user_version')\n"
    )
    assert _find_storage_encapsulation_violations(
        bad_driver, "synthetic_domain.py"
    ) == ["synthetic_domain.py:2 calls .exec_driver_sql()"]

    bad_sqlalchemy = "from sqlalchemy import text\n"
    assert _find_storage_encapsulation_violations(
        bad_sqlalchemy, "synthetic_domain.py"
    ) == ["synthetic_domain.py:1 imports sqlalchemy"]

    bad_sqlite = "import sqlite3\n"
    assert _find_storage_encapsulation_violations(
        bad_sqlite, "synthetic_domain.py"
    ) == ["synthetic_domain.py:1 imports sqlite3"]

    # backend/backup.py is allowlisted for sqlite3 only, not sqlalchemy or .conn.
    backup_src = (BACKEND_DIR / "backup.py").read_text(encoding="utf-8")
    assert (
        _find_storage_encapsulation_violations(
            backup_src, "backup.py", allow_sqlite3=True
        )
        == []
    )
    assert _find_storage_encapsulation_violations(
        "import sqlite3\nfrom sqlalchemy import text\n",
        "backup.py",
        allow_sqlite3=True,
    ) == ["backup.py:2 imports sqlalchemy"]
    assert _find_storage_encapsulation_violations(
        "import sqlite3\ndef leak(store):\n    return store.conn\n",
        "backup.py",
        allow_sqlite3=True,
    ) == ["backup.py:3 accesses .conn"]


def test_synthetic_negative_size_ratchet_guardrails():
    growth, tighten = _check_size_ratchet(
        {"bloated.py": 350, "over_baseline.py": 420, "shrunk.py": 340, "fixed.py": 250},
        default_limit=300,
        baseline_overrides={
            "over_baseline.py": 400,
            "shrunk.py": 380,
            "fixed.py": 320,
            "deleted.py": 310,
        },
        label="module",
    )
    assert len(growth) == 2
    assert any("bloated.py has 350 lines (limit: 300)" in msg for msg in growth)
    assert any("over_baseline.py has 420 lines (limit: 400)" in msg for msg in growth)

    assert len(tighten) == 3
    assert any("shrunk.py" in msg and "tighten" in msg for msg in tighten)
    assert any("fixed.py" in msg and "remove it" in msg for msg in tighten)
    assert any("deleted.py" in msg and "no longer exists" in msg for msg in tighten)


def test_synthetic_negative_pilot_env_read_guardrail():
    bad_getenv = 'import os\nx = os.getenv("PILOT_TOKEN")\n'
    assert _find_direct_pilot_env_reads(bad_getenv, "synthetic.py") == [
        "synthetic.py:2 calls os.getenv('PILOT_TOKEN')"
    ]

    bad_environ_get = 'import os\nx = os.environ.get("PILOT_ORIGIN")\n'
    assert _find_direct_pilot_env_reads(bad_environ_get, "synthetic.py") == [
        "synthetic.py:2 calls os.environ.get('PILOT_ORIGIN')"
    ]

    bad_environ_sub = 'import os\nx = os.environ["PILOT_TIMEZONE"]\n'
    assert _find_direct_pilot_env_reads(bad_environ_sub, "synthetic.py") == [
        "synthetic.py:2 reads os.environ['PILOT_TIMEZONE']"
    ]

    bad_from_getenv = 'from os import getenv\nx = getenv("PILOT_PROBE_DIR")\n'
    assert _find_direct_pilot_env_reads(bad_from_getenv, "synthetic.py") == [
        "synthetic.py:2 calls getenv('PILOT_PROBE_DIR')"
    ]

    safe_other = 'import os\nx = os.getenv("HOME")\n'
    assert _find_direct_pilot_env_reads(safe_other, "synthetic.py") == []


def test_synthetic_negative_complexity_ratchet_guardrails():
    branches = "\n".join(f"    if x == {i}:\n        return {i}" for i in range(16))
    complex_src = f"def too_complex(x):\n{branches}\n    return -1\n"
    measured = _collect_function_complexities(complex_src, "synthetic.py")
    assert measured["synthetic.py:too_complex"] == 17

    growth, tighten = _check_size_ratchet(
        {
            "synthetic.py:too_complex": measured["synthetic.py:too_complex"],
            "synthetic.py:improved": 16,
            "synthetic.py:now_simple": 12,
        },
        default_limit=15,
        baseline_overrides={
            "synthetic.py:improved": 19,
            "synthetic.py:now_simple": 17,
            "synthetic.py:removed": 18,
        },
        label="function complexity",
        unit="complexity",
    )
    assert growth == ["synthetic.py:too_complex has 17 complexity (limit: 15)"]
    assert len(tighten) == 3
    assert any("improved" in msg and "tighten" in msg for msg in tighten)
    assert any("now_simple" in msg and "remove it" in msg for msg in tighten)
    assert any("removed" in msg and "no longer exists" in msg for msg in tighten)


def test_synthetic_negative_cross_module_private_access_guardrail():
    internal = {"storage", "database", "colab_lease", "colab_lease_accounting"}

    bad_import = "from colab_lease_accounting import _is_expired\n"
    assert _find_cross_module_private_accesses(
        bad_import, "colab_lease.py", internal
    ) == ["colab_lease.py:1:imports private symbol colab_lease_accounting._is_expired"]

    bad_mod_attr = (
        "import colab_lease_accounting as la\n"
        "def check(s, at):\n"
        "    return la._is_expired(s, at)\n"
    )
    assert _find_cross_module_private_accesses(
        bad_mod_attr, "colab_lease.py", internal
    ) == [
        "colab_lease.py:3:accesses private module attribute la._is_expired (colab_lease_accounting)"
    ]

    bad_obj_attr = "def read(store):\n    return store._emitted\n"
    assert _find_cross_module_private_accesses(
        bad_obj_attr, "database.py", internal
    ) == ["database.py:2:accesses private attribute store._emitted"]

    # External SDK private accesses and self/cls private accesses are allowed.
    safe_external = (
        "import requests\n"
        "from colab_cli import client\n"
        "class Foo:\n"
        "    def run(self):\n"
        "        resp = requests.Response()\n"
        "        resp._content = b'ok'\n"
        "        api = client.Client()\n"
        "        api._get_assignment()\n"
        "        return self._state\n"
    )
    assert (
        _find_cross_module_private_accesses(safe_external, "colab_attempt.py", internal)
        == []
    )
