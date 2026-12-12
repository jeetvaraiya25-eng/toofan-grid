"""Environment configuration. Empty local defaults never include real credentials."""

from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_env: str = "development"
    log_level: str = "INFO"
    database_url: str = ""
    operator_api_token: str = ""
    cors_allow_origin: str = "http://localhost:3000"
    api_base_url: str = "http://localhost:8000"
    ai_provider: str = ""
    gemini_api_key: str = ""
    gemini_model: str = ""
    gemini_timeout_seconds: float = 30
    gemini_max_retries: int = 1
    featherless_base_url: str = "https://api.featherless.ai/v1"
    featherless_api_key: str = ""
    featherless_model: str = ""
    featherless_timeout_seconds: float = 8
    featherless_max_retries: int = 1
    contact_freshness_hours: int = 24
    sms_provider: str = "simulator"
    sms_gateway_signing_key: str = ""
    sms_gateway_device_id: str = ""
    sms_gateway_max_skew_seconds: int = 300
    twilio_account_sid: str = ""
    twilio_auth_token: str = ""
    twilio_from_number: str = ""
    exotel_api_key: str = ""
    exotel_api_token: str = ""
    exotel_account_sid: str = ""
    exotel_sender: str = ""

    @property
    def cors_origins(self) -> list[str]:
        return [item.strip() for item in self.cors_allow_origin.split(",") if item.strip()]

    @property
    def resolved_database_url(self) -> str:
        url = self.database_url.strip()
        if not url:
            if self.app_env == "production":
                raise RuntimeError("Production requires DATABASE_URL pointing at PostgreSQL.")
            return "sqlite:///./toofan_dev.db"
        if url.startswith("postgres://"):
            return "postgresql+psycopg://" + url[len("postgres://") :]
        if url.startswith("postgresql://") and "+psycopg" not in url.split("://", 1)[0]:
            return "postgresql+psycopg://" + url[len("postgresql://") :]
        return url

    def validate_runtime(self) -> None:
        """Reject a production process that is not pointed at PostgreSQL with a token."""
        if self.app_env != "production":
            return
        url = self.resolved_database_url
        if not url.startswith("postgresql+psycopg://"):
            raise RuntimeError(
                "Production DATABASE_URL must be PostgreSQL. "
                "SQLite is only for local development and tests."
            )
        if not self.operator_api_token:
            raise RuntimeError("Production requires OPERATOR_API_TOKEN.")
        if self.operator_api_token in {"local-dev-token", "test-operator-token", "changeme"}:
            raise RuntimeError("Production refuses a published local operator token.")


@lru_cache
def get_settings() -> Settings:
    settings = Settings()
    settings.validate_runtime()
    return settings
