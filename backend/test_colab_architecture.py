"""AST-based architecture and size guardrails for Colab runtime domain modules."""

import ast
import re
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent

COLAB_RUNTIME_MODULES = (
    "colab_transport",
    "colab_deployments",
    "colab_watchdog",
    "colab_lease",
    "colab_auto_schedule",
    "colab_hardware",
    "colab_allocation",
    "colab_runtime",
)

MAX_COLAB_MODULE_LINES = 400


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


def test_colab_domain_module_boundaries():
    forbidden = {
        "colab_transport": {
            "colab_deployments",
            "colab_watchdog",
            "colab_lease",
            "colab_auto_schedule",
            "colab_hardware",
            "colab_allocation",
            "colab_runtime",
        },
        "colab_deployments": {
            "colab_watchdog",
            "colab_lease",
            "colab_auto_schedule",
            "colab_hardware",
            "colab_allocation",
            "colab_runtime",
        },
        "colab_watchdog": {
            "colab_deployments",
            "colab_lease",
            "colab_auto_schedule",
            "colab_hardware",
            "colab_allocation",
            "colab_runtime",
        },
        "colab_lease": {
            "colab_auto_schedule",
            "colab_hardware",
            "colab_allocation",
            "colab_runtime",
        },
        "colab_auto_schedule": {
            "colab_deployments",
            "colab_watchdog",
            "colab_lease",
            "colab_hardware",
            "colab_allocation",
            "colab_runtime",
        },
        "colab_hardware": {
            "colab_deployments",
            "colab_watchdog",
            "colab_lease",
            "colab_auto_schedule",
            "colab_allocation",
            "colab_runtime",
        },
        "colab_allocation": {
            "colab_deployments",
            "colab_watchdog",
            "colab_lease",
            "colab_runtime",
        },
    }
    for mod, disallowed in forbidden.items():
        path = BACKEND_DIR / f"{mod}.py"
        assert path.exists(), f"backend/{mod}.py must exist"
        imported = _imported_top_level_modules(path)
        violations = sorted(imported & disallowed)
        assert not violations, (
            f"{mod}.py must not import higher-level or sibling modules; found: {violations}"
        )


def test_colab_runtime_module_line_count_ceiling():
    for mod in COLAB_RUNTIME_MODULES:
        path = BACKEND_DIR / f"{mod}.py"
        assert path.exists(), f"backend/{mod}.py must exist"
        line_count = len(path.read_text(encoding="utf-8").splitlines())
        assert line_count < MAX_COLAB_MODULE_LINES, (
            f"{mod}.py has {line_count} lines; ceiling is < {MAX_COLAB_MODULE_LINES}"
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
    for path in sorted(BACKEND_DIR.glob("colab_*.py")):
        source = path.read_text(encoding="utf-8")
        assert not vault_sql.search(source), (
            f"{path.name} must use shared storage helper instead of raw Vault SQL"
        )
