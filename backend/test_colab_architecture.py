"""AST-based architecture and size guardrails for Colab runtime domain modules."""

import ast
import re
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent

MAX_COLAB_MODULE_LINES = 300

COLAB_MODULE_TIERS: dict[str, str] = {
    # Primitive tier: low-level errors, attempt protocol, proxy execution, transport.
    "colab_attempt": "primitive",
    "colab_errors": "primitive",
    "colab_exec": "primitive",
    "colab_exec_deploy": "primitive",
    "colab_exec_probes": "primitive",
    "colab_exec_watchdog": "primitive",
    "colab_transport": "primitive",
    # Domain tier: focused runtime policies and lifecycle managers.
    "colab_allocation": "domain",
    "colab_allocation_completion": "domain",
    "colab_auto_schedule": "domain",
    "colab_deployments": "domain",
    "colab_hardware": "domain",
    "colab_lease": "domain",
    "colab_lease_accounting": "domain",
    "colab_reconcile": "domain",
    "colab_watchdog": "domain",
    # Orchestration tier: top-level facade composing primitives and domain managers.
    "colab_runtime": "orchestration",
}

ALLOWED_DOMAIN_IMPORTS: dict[str, set[str]] = {
    "colab_allocation": {
        "colab_allocation_completion",
        "colab_auto_schedule",
        "colab_hardware",
    },
    "colab_hardware": {
        "colab_reconcile",
    },
    "colab_lease": {
        "colab_deployments",
        "colab_lease_accounting",
        "colab_watchdog",
    },
}


def _colab_module_paths() -> list[Path]:
    return sorted(BACKEND_DIR.glob("colab_*.py"))


def _imported_top_level_modules(path: Path) -> set[str]:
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


def _find_colab_boundary_violations(
    graph: dict[str, set[str]],
    tiers: dict[str, str],
    allowed_domain_imports: dict[str, set[str]] | None = None,
) -> tuple[list[str], list[str], list[str]]:
    """Return ``(missing_tiers, stale_tiers, boundary_violations)``."""
    allowed_domain = allowed_domain_imports or {}
    discovered = set(graph)
    configured = set(tiers)
    missing = sorted(discovered - configured)
    stale = sorted(configured - discovered)

    domain_modules = {m for m, tier in tiers.items() if tier == "domain"}
    orchestration_modules = {m for m, tier in tiers.items() if tier == "orchestration"}

    violations: list[str] = []
    for mod in sorted(discovered & configured):
        tier = tiers[mod]
        if tier == "primitive":
            disallowed = domain_modules | orchestration_modules
        elif tier == "domain":
            disallowed = orchestration_modules | (
                (domain_modules - {mod}) - allowed_domain.get(mod, set())
            )
        elif tier == "orchestration":
            disallowed = set()
        else:
            violations.append(f"{mod}.py has unknown tier: {tier!r}")
            continue
        found = sorted(graph[mod] & disallowed)
        if found:
            violations.append(
                f"{mod}.py ({tier}) must not import higher-level or sibling modules; found: {found}"
            )
    return missing, stale, violations


def test_colab_domain_module_boundaries():
    paths = _colab_module_paths()
    assert paths, "Expected at least one backend/colab_*.py module"
    graph = {path.stem: _imported_top_level_modules(path) for path in paths}
    missing, stale, violations = _find_colab_boundary_violations(
        graph, COLAB_MODULE_TIERS, ALLOWED_DOMAIN_IMPORTS
    )
    assert not missing, (
        f"Unclassified colab_*.py module(s) missing from COLAB_MODULE_TIERS: {missing}"
    )
    assert not stale, (
        f"Stale COLAB_MODULE_TIERS entry(ies) for removed colab_*.py module(s): {stale}"
    )
    assert not violations, "\n".join(violations)


def test_colab_boundary_guardrail_catches_missing_stale_and_tier_violations():
    tiers = {
        "colab_exec": "primitive",
        "colab_lease": "domain",
        "colab_hardware": "domain",
        "colab_runtime": "orchestration",
        "colab_removed": "primitive",
    }
    graph = {
        "colab_exec": {"colab_lease"},
        "colab_lease": {"colab_hardware", "colab_runtime"},
        "colab_hardware": set(),
        "colab_runtime": {"colab_exec", "colab_lease"},
        "colab_untracked": set(),
    }
    missing, stale, violations = _find_colab_boundary_violations(graph, tiers)
    assert missing == ["colab_untracked"]
    assert stale == ["colab_removed"]
    assert len(violations) == 2
    assert any("colab_exec.py (primitive)" in msg for msg in violations)
    assert any("colab_lease.py (domain)" in msg for msg in violations)


def test_colab_runtime_module_line_count_ceiling():
    paths = _colab_module_paths()
    assert paths, "Expected at least one backend/colab_*.py module"
    for path in paths:
        line_count = len(path.read_text(encoding="utf-8").splitlines())
        assert line_count < MAX_COLAB_MODULE_LINES, (
            f"{path.name} has {line_count} lines; ceiling is < {MAX_COLAB_MODULE_LINES}"
        )


def test_colab_runtime_has_no_lambdas_or_aliased_private_locks():
    path = BACKEND_DIR / "colab_runtime.py"
    tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
    lambdas = [node for node in ast.walk(tree) if isinstance(node, ast.Lambda)]
    assert not lambdas, (
        f"colab_runtime.py must not contain lambda callbacks; found {len(lambdas)}"
    )

    forbidden_aliases = {
        "_lease_lock",
        "_release_lock",
        "_probe_lock",
        "_deploy_tasks",
        "_probe_tasks",
    }
    assigned_attrs: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Assign):
            for target in node.targets:
                if (
                    isinstance(target, ast.Attribute)
                    and isinstance(target.value, ast.Name)
                    and target.value.id == "self"
                ):
                    assigned_attrs.add(target.attr)
    aliased = sorted(assigned_attrs & forbidden_aliases)
    assert not aliased, (
        f"colab_runtime.py must not alias private lock/task attributes: {aliased}"
    )


def test_no_raw_vault_sql_in_colab_modules():
    vault_sql = re.compile(r"kind\s*=\s*['\"]Vault['\"]")
    for path in _colab_module_paths():
        source = path.read_text(encoding="utf-8")
        assert not vault_sql.search(source), (
            f"{path.name} must use shared storage helper instead of raw Vault SQL"
        )
