"""Typed, startup-validated runtime configuration for Colab Pilot."""

import os
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path

from pilot_env import (
    DEFAULT_DATA_DIR,
    DEFAULT_PROVIDER,
    DEFAULT_TIMEZONE,
    DEFAULT_TRUSTED_PROXIES,
    ENV_BOT_TOKEN,
    ENV_BOT_TOKEN_FILE,
    ENV_COLAB_ALLOW_ALLOCATE,
    ENV_DATA_DIR,
    ENV_KEY_FILE,
    ENV_ORIGIN,
    ENV_PROBE_DIR,
    ENV_PROVIDER,
    ENV_TELEGRAM_USER_ID,
    ENV_TIMEZONE,
    ENV_TOKEN,
    ENV_TRUSTED_PROXIES,
    parse_bool,
    parse_telegram_user_id,
    parse_trusted_proxies,
    validate_origin,
    validate_provider,
    validate_timezone,
    validate_token,
)


@dataclass(frozen=True)
class PilotConfig:
    """Validated runtime settings loaded once at backend startup."""

    token: str = field(repr=False)
    provider: str = DEFAULT_PROVIDER
    colab_allow_allocate: bool = False
    data_dir: Path = Path(DEFAULT_DATA_DIR)
    origin: str | None = None
    trusted_proxies: tuple[str, ...] = DEFAULT_TRUSTED_PROXIES
    key_file: str | None = None
    bot_token_file: str | None = None
    bot_token: str | None = field(default=None, repr=False)
    telegram_user_id: int = 0
    timezone: str = DEFAULT_TIMEZONE
    probe_dir: str | None = None

    @classmethod
    def from_env(
        cls,
        env: Mapping[str, str] | None = None,
        *,
        token: str | None = None,
        mode: str | None = None,
        data_dir: str | Path | None = None,
    ) -> "PilotConfig":
        """Load and strictly validate all 12 PILOT_* backend settings."""
        source = os.environ if env is None else env
        raw_token = token if token is not None else source.get(ENV_TOKEN, "")
        raw_provider = (
            mode if mode is not None else (source.get(ENV_PROVIDER) or DEFAULT_PROVIDER)
        )
        raw_data_dir = (
            data_dir
            if data_dir is not None
            else (source.get(ENV_DATA_DIR) or DEFAULT_DATA_DIR)
        )
        return cls(
            token=validate_token(raw_token),
            provider=validate_provider(raw_provider),
            colab_allow_allocate=parse_bool(source.get(ENV_COLAB_ALLOW_ALLOCATE)),
            data_dir=Path(raw_data_dir),
            origin=validate_origin(source.get(ENV_ORIGIN)),
            trusted_proxies=parse_trusted_proxies(source.get(ENV_TRUSTED_PROXIES)),
            key_file=source.get(ENV_KEY_FILE) or None,
            bot_token_file=source.get(ENV_BOT_TOKEN_FILE) or None,
            bot_token=source.get(ENV_BOT_TOKEN) or None,
            telegram_user_id=parse_telegram_user_id(source.get(ENV_TELEGRAM_USER_ID)),
            timezone=validate_timezone(source.get(ENV_TIMEZONE)),
            probe_dir=source.get(ENV_PROBE_DIR) or None,
        )

    def resolve_bot_token(self) -> str | None:
        """Return the Telegram bot token from secret file (preferred) or env fallback."""
        if self.bot_token_file:
            return Path(self.bot_token_file).read_text(encoding="utf8").strip()
        return self.bot_token
