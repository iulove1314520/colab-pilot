import os
import shutil
import stat
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
INSTALL_SH = ROOT / "deploy" / "install.sh"
BOOTSTRAP_PY = ROOT / "deploy" / "bootstrap.py"
VALIDATION_PY = ROOT / "deploy" / "validation.py"
PILOT_ENV_PY = ROOT / "backend" / "pilot_env.py"

pytestmark = pytest.mark.skipif(
    os.name != "posix" or shutil.which("bash") is None,
    reason="deploy/install.sh requires POSIX bash",
)


def _write_executable(path: Path, content: str) -> None:
    path.write_text(content, encoding="utf-8")
    path.chmod(0o755)


def _setup_workspace(tmp_path: Path) -> tuple[Path, Path, Path]:
    workdir = tmp_path / "repo"
    deploy_dir = workdir / "deploy"
    backend_dir = workdir / "backend"
    deploy_dir.mkdir(parents=True)
    backend_dir.mkdir(parents=True)
    shutil.copy2(INSTALL_SH, deploy_dir / "install.sh")
    shutil.copy2(BOOTSTRAP_PY, deploy_dir / "bootstrap.py")
    shutil.copy2(VALIDATION_PY, deploy_dir / "validation.py")
    shutil.copy2(PILOT_ENV_PY, backend_dir / "pilot_env.py")
    (deploy_dir / "preflight.py").write_text(
        "import os, sys\n"
        "cur = os.umask(0o022)\n"
        "os.umask(cur)\n"
        "print(f'preflight-umask={cur:04o}')\n"
        "sys.exit(0)\n",
        encoding="utf-8",
    )

    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    log_file = tmp_path / "trace.log"

    real_tr = shutil.which("tr")
    real_chmod = shutil.which("chmod")
    assert real_tr and real_chmod

    _write_executable(
        bin_dir / "docker",
        "#!/usr/bin/env bash\nexit 0\n",
    )
    _write_executable(
        bin_dir / "sudo",
        "#!/usr/bin/env bash\nexit 0\n",
    )
    _write_executable(
        bin_dir / "chown",
        "#!/usr/bin/env bash\nexit 0\n",
    )
    _write_executable(
        bin_dir / "tr",
        f"""#!/usr/bin/env bash
dir_mode="$(stat -c '%a' "{workdir}/secrets" 2>/dev/null || echo missing)"
file_mode="$(stat -c '%a' "{workdir}/secrets/telegram.key" 2>/dev/null || echo missing)"
printf 'before_tr DIR=%s FILE=%s\\n' "$dir_mode" "$file_mode" >> "{log_file}"
exec "{real_tr}" "$@"
""",
    )
    _write_executable(
        bin_dir / "chmod",
        f"""#!/usr/bin/env bash
dir_mode="$(stat -c '%a' "{workdir}/secrets" 2>/dev/null || echo missing)"
file_mode="$(stat -c '%a' "{workdir}/secrets/telegram.key" 2>/dev/null || echo missing)"
has_marker="no"
if [[ -f "{workdir}/secrets/telegram.key" ]] && grep -q 'INERT_MARKER_' "{workdir}/secrets/telegram.key"; then
  has_marker="yes"
fi
printf 'before_chmod ARGS=%s DIR=%s FILE=%s HAS_MARKER=%s\\n' "$*" "$dir_mode" "$file_mode" "$has_marker" >> "{log_file}"
exec "{real_chmod}" "$@"
""",
    )
    return workdir, bin_dir, log_file


def _run_install(
    workdir: Path,
    bin_dir: Path,
    args: list[str],
    *,
    stdin_text: str | None = None,
) -> subprocess.CompletedProcess[str]:
    env = os.environ.copy()
    env["PATH"] = f"{bin_dir}:{env.get('PATH', '')}"
    cmd = [
        "bash",
        "-c",
        'umask 0022; exec bash "$0" "$@"',
        str(workdir / "deploy" / "install.sh"),
        *args,
    ]
    return subprocess.run(
        cmd,
        cwd=workdir,
        env=env,
        input=stdin_text,
        text=True,
        capture_output=True,
        timeout=30,
        check=False,
    )


def _assert_no_group_or_world_bits_before_chmod640(log_file: Path) -> list[str]:
    lines = log_file.read_text(encoding="utf-8").splitlines()
    assert lines, "expected tr/chmod trace entries"
    seen_before_key_chmod = False
    for line in lines:
        if line.startswith("before_tr "):
            assert "DIR=700 FILE=600" in line, f"unexpected pre-tr modes: {line}"
        if line.startswith("before_chmod ARGS=600 ") and "telegram.key" in line:
            seen_before_key_chmod = True
            assert "DIR=700 FILE=600 HAS_MARKER=yes" in line, (
                f"unexpected pre-chmod600 modes: {line}"
            )
    assert seen_before_key_chmod, f"missing chmod 600 trace: {lines}"
    return lines


@pytest.mark.skipif(
    not sys.platform.startswith("linux"), reason="uses GNU stat -c '%a'"
)
def test_install_token_file_creates_private_secret_under_umask_0022(tmp_path: Path):
    workdir, bin_dir, log_file = _setup_workspace(tmp_path)
    marker = "123456:INERT_MARKER_TOKEN_FILE"
    token_src = tmp_path / "token.txt"
    token_src.write_text(f"{marker}\r\n", encoding="utf-8")

    result = _run_install(
        workdir,
        bin_dir,
        [
            "--provider",
            "mock",
            "--origin",
            "https://pilot.example.invalid",
            "--telegram-token-file",
            str(token_src),
            "--non-interactive",
            "--skip-start",
        ],
    )
    assert result.returncode == 0, result.stderr
    assert "preflight-umask=0022" in result.stdout
    _assert_no_group_or_world_bits_before_chmod640(log_file)

    secrets_dir = workdir / "secrets"
    key_file = secrets_dir / "telegram.key"
    assert key_file.read_text(encoding="utf-8") == f"{marker}\n"
    assert stat.S_IMODE(secrets_dir.stat().st_mode) == 0o750
    assert stat.S_IMODE(key_file.stat().st_mode) == 0o640


@pytest.mark.skipif(
    not sys.platform.startswith("linux"), reason="uses GNU stat -c '%a'"
)
def test_install_interactive_creates_private_secret_and_dir_when_env_exists(
    tmp_path: Path,
):
    workdir, bin_dir, log_file = _setup_workspace(tmp_path)
    (workdir / ".env").write_text(
        "PILOT_ORIGIN=https://pilot.example.invalid\n", encoding="utf-8"
    )
    marker = "123456:INERT_MARKER_INTERACTIVE"

    result = _run_install(
        workdir,
        bin_dir,
        [
            "--provider",
            "mock",
            "--origin",
            "https://pilot.example.invalid",
            "--telegram-user-id",
            "123456",
            "--skip-start",
        ],
        stdin_text=f"{marker}\n",
    )
    assert result.returncode == 0, result.stderr
    assert "preflight-umask=0022" in result.stdout
    _assert_no_group_or_world_bits_before_chmod640(log_file)

    secrets_dir = workdir / "secrets"
    key_file = secrets_dir / "telegram.key"
    assert key_file.read_text(encoding="utf-8") == f"{marker}\n"
    assert stat.S_IMODE(secrets_dir.stat().st_mode) == 0o750
    assert stat.S_IMODE(key_file.stat().st_mode) == 0o640


@pytest.mark.skipif(
    not sys.platform.startswith("linux"), reason="uses GNU stat -c '%a'"
)
def test_install_token_file_rerun_tightens_existing_key_without_leaking_umask(
    tmp_path: Path,
):
    workdir, bin_dir, log_file = _setup_workspace(tmp_path)
    (workdir / ".env").write_text(
        "PILOT_ORIGIN=https://pilot.example.invalid\n", encoding="utf-8"
    )
    secrets_dir = workdir / "secrets"
    secrets_dir.mkdir(mode=0o750)
    os.chmod(secrets_dir, 0o750)
    key_file = secrets_dir / "telegram.key"
    key_file.write_text("old-token\n", encoding="utf-8")
    os.chmod(key_file, 0o640)

    marker = "123456:INERT_MARKER_RERUN"
    token_src = tmp_path / "token.txt"
    token_src.write_text(f"{marker}\n", encoding="utf-8")

    result = _run_install(
        workdir,
        bin_dir,
        [
            "--provider",
            "mock",
            "--origin",
            "https://pilot.example.invalid",
            "--telegram-token-file",
            str(token_src),
            "--non-interactive",
            "--skip-start",
        ],
    )
    assert result.returncode == 0, result.stderr
    assert "preflight-umask=0022" in result.stdout
    _assert_no_group_or_world_bits_before_chmod640(log_file)
    assert key_file.read_text(encoding="utf-8") == f"{marker}\n"
    assert stat.S_IMODE(secrets_dir.stat().st_mode) == 0o750
    assert stat.S_IMODE(key_file.stat().st_mode) == 0o640


def test_install_rejects_symlinked_secrets_dir(tmp_path: Path):
    workdir, bin_dir, _ = _setup_workspace(tmp_path)
    (workdir / ".env").write_text(
        "PILOT_ORIGIN=https://pilot.example.invalid\n", encoding="utf-8"
    )
    outside_dir = tmp_path / "outside"
    outside_dir.mkdir()
    (workdir / "secrets").symlink_to(outside_dir)

    token_src = tmp_path / "token.txt"
    token_src.write_text("123456:SHOULD_NOT_WRITE\n", encoding="utf-8")

    result = _run_install(
        workdir,
        bin_dir,
        [
            "--provider",
            "mock",
            "--origin",
            "https://pilot.example.invalid",
            "--telegram-token-file",
            str(token_src),
            "--non-interactive",
            "--skip-start",
        ],
    )
    assert result.returncode != 0
    assert "symlink" in result.stderr.lower()
    assert not (outside_dir / "telegram.key").exists()


def test_install_rejects_symlinked_telegram_key(tmp_path: Path):
    workdir, bin_dir, _ = _setup_workspace(tmp_path)
    (workdir / ".env").write_text(
        "PILOT_ORIGIN=https://pilot.example.invalid\n", encoding="utf-8"
    )
    secrets_dir = workdir / "secrets"
    secrets_dir.mkdir(mode=0o700)
    target_file = tmp_path / "outside.key"
    target_file.write_text("original\n", encoding="utf-8")
    (secrets_dir / "telegram.key").symlink_to(target_file)

    token_src = tmp_path / "token.txt"
    token_src.write_text("123456:SHOULD_NOT_WRITE\n", encoding="utf-8")

    result = _run_install(
        workdir,
        bin_dir,
        [
            "--provider",
            "mock",
            "--origin",
            "https://pilot.example.invalid",
            "--telegram-token-file",
            str(token_src),
            "--non-interactive",
            "--skip-start",
        ],
    )
    assert result.returncode != 0
    assert "symlink" in result.stderr.lower()
    assert target_file.read_text(encoding="utf-8") == "original\n"


def test_install_interactive_rejects_dangling_symlinked_telegram_key(tmp_path: Path):
    workdir, bin_dir, _ = _setup_workspace(tmp_path)
    (workdir / ".env").write_text(
        "PILOT_ORIGIN=https://pilot.example.invalid\n", encoding="utf-8"
    )
    secrets_dir = workdir / "secrets"
    secrets_dir.mkdir(mode=0o700)
    target_file = tmp_path / "does-not-exist.key"
    (secrets_dir / "telegram.key").symlink_to(target_file)

    result = _run_install(
        workdir,
        bin_dir,
        [
            "--provider",
            "mock",
            "--origin",
            "https://pilot.example.invalid",
            "--telegram-user-id",
            "123456",
            "--skip-start",
        ],
        stdin_text="123456:SHOULD_NOT_WRITE\n",
    )
    assert result.returncode != 0
    assert "symlink" in result.stderr.lower()
    assert not target_file.exists()


def test_install_writes_trusted_proxies_to_env(tmp_path: Path):
    workdir, bin_dir, _ = _setup_workspace(tmp_path)
    result = _run_install(
        workdir,
        bin_dir,
        [
            "--provider",
            "mock",
            "--origin",
            "https://pilot.example.invalid",
            "--trusted-proxies",
            "127.0.0.1,172.16.0.0/12",
            "--non-interactive",
            "--skip-start",
        ],
    )
    assert result.returncode == 0, result.stderr
    env_text = (workdir / ".env").read_text(encoding="ascii")
    assert "PILOT_TRUSTED_PROXIES=127.0.0.1,172.16.0.0/12" in env_text


def test_install_rejects_invalid_trusted_proxies(tmp_path: Path):
    workdir, bin_dir, _ = _setup_workspace(tmp_path)
    result = _run_install(
        workdir,
        bin_dir,
        [
            "--provider",
            "mock",
            "--origin",
            "https://pilot.example.invalid",
            "--trusted-proxies",
            "172.16.0.0/99",
            "--non-interactive",
            "--skip-start",
        ],
    )
    assert result.returncode != 0
    assert "PILOT_TRUSTED_PROXIES" in result.stderr
    assert not (workdir / ".env").exists()
