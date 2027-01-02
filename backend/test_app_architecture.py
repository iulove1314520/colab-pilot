"""AST-based layering and boundary guardrails for app factory and web auth modules."""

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


def _transitive_imports(start_module: str) -> set[str]:
    modules = _backend_modules()
    seen: set[str] = set()
    external: set[str] = set()
    stack = [start_module]
    while stack:
        current = stack.pop()
        if current in seen or current not in modules:
            continue
        seen.add(current)
        imports = _imported_top_level_modules(modules[current])
        external.update(imports)
        for mod in imports:
            if mod in modules and mod not in seen:
                stack.append(mod)
    return external


def test_auth_schemas_imports_no_web_db_or_crypto():
    path = BACKEND_DIR / "auth_schemas.py"
    assert path.exists(), "backend/auth_schemas.py must exist"
    imported = _imported_top_level_modules(path)
    disallowed = {
        "fastapi",
        "starlette",
        "sqlalchemy",
        "alembic",
        "webauthn",
        "cryptography",
        "auth_store",
        "web_auth",
        "web_auth_passkeys",
        "auth_routes",
        "http_security",
        "storage",
    }
    violations = sorted(imported & disallowed)
    assert not violations, f"auth_schemas.py must stay pure; found: {violations}"


def test_contract_imports_auth_schemas_without_runtime_auth_or_web():
    path = BACKEND_DIR / "contract.py"
    direct = _imported_top_level_modules(path)
    assert "auth_schemas" in direct, "contract.py must import auth_schemas"
    assert "web_auth" not in direct, "contract.py must not import web_auth"
    assert "web_auth_passkeys" not in direct, (
        "contract.py must not import web_auth_passkeys"
    )
    assert "auth_routes" not in direct, "contract.py must not import auth_routes"

    transitive = _transitive_imports("contract")
    disallowed = {
        "web_auth",
        "web_auth_passkeys",
        "auth_routes",
        "fastapi",
        "starlette",
        "webauthn",
    }
    violations = sorted(transitive & disallowed)
    assert not violations, (
        f"contract.py must not directly or transitively import runtime web/auth deps; found: {violations}"
    )


def test_auth_store_imports_no_fastapi_or_webauthn():
    path = BACKEND_DIR / "auth_store.py"
    assert path.exists(), "backend/auth_store.py must exist"
    imported = _imported_top_level_modules(path)
    disallowed = {
        "fastapi",
        "starlette",
        "webauthn",
        "web_auth",
        "web_auth_passkeys",
        "auth_routes",
    }
    violations = sorted(imported & disallowed)
    assert not violations, f"auth_store.py violated layer boundary: {violations}"


def test_web_auth_imports_no_fastapi_and_has_no_raw_sql():
    disallowed = {"fastapi", "starlette", "auth_routes"}
    for filename in ("web_auth.py", "web_auth_passkeys.py"):
        path = BACKEND_DIR / filename
        source = path.read_text(encoding="utf-8")
        imported = _imported_top_level_modules(path)
        violations = sorted(imported & disallowed)
        assert not violations, (
            f"{filename} must not import FastAPI/routes; found: {violations}"
        )

        tree = ast.parse(source, filename=str(path))
        for node in ast.walk(tree):
            if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
                assert node.func.attr != "sql", (
                    f"{filename} must not execute raw SQLite queries"
                )
            if isinstance(node, ast.Constant) and isinstance(node.value, str):
                upper = node.value.upper()
                assert "DELETE FROM" not in upper and "SELECT " not in upper, (
                    f"{filename} must not embed raw SQL: {node.value!r}"
                )


def test_main_is_thin_composition_root():
    path = BACKEND_DIR / "main.py"
    tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
    forbidden_decorators = {
        "get",
        "post",
        "put",
        "delete",
        "patch",
        "middleware",
        "exception_handler",
    }
    for node in ast.walk(tree):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            for dec in node.decorator_list:
                if (
                    isinstance(dec, ast.Call)
                    and isinstance(dec.func, ast.Attribute)
                    and dec.func.attr in forbidden_decorators
                ):
                    raise AssertionError(
                        f"main.py should not define inline @{dec.func.attr} handlers ({node.name})"
                    )
