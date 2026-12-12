"""FastAPI application. The OpenAPI document served here lists implemented routes only."""

import logging

from fastapi import FastAPI, HTTPException
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy.exc import OperationalError

from app.config import get_settings
from app.errors import error_body
from app.routes import allocation, audit, benchmarks, dashboard, disruptions, geography, messages, resources, system

logger = logging.getLogger("toofan")
MAX_BODY_BYTES = 100_000


def create_app(*, webhook_only: bool = False) -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="Toofan Grid webhook" if webhook_only else "Toofan Grid API",
        version="0.1.0",
        description=(
            "SMS Gateway for Android webhook only. Operator routes are not mounted."
            if webhook_only
            else (
                "Partial implementation of the v1 contract. "
                "Reads, allocation, messaging, extraction review, disruptions, "
                "approval, audit history, and stored benchmark reads are implemented."
            )
        ),
        docs_url=None if webhook_only else "/docs",
        redoc_url=None if webhook_only else "/redoc",
        openapi_url=None if webhook_only else "/openapi.json",
    )
    @app.middleware("http")
    async def limit_request_body(request, call_next):
        if request.method not in {"GET", "HEAD", "OPTIONS"}:
            declared = request.headers.get("content-length")
            if declared is not None and (not declared.isdigit() or int(declared) > MAX_BODY_BYTES):
                return JSONResponse(
                    status_code=413,
                    content=error_body("validation_error", "The request body exceeds 100000 bytes."),
                )
            received = 0
            chunks = []
            async for chunk in request.stream():
                received += len(chunk)
                if received > MAX_BODY_BYTES:
                    return JSONResponse(
                        status_code=413,
                        content=error_body("validation_error", "The request body exceeds 100000 bytes."),
                    )
                chunks.append(chunk)
            request._body = b"".join(chunks)
        return await call_next(request)

    if not webhook_only:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=settings.cors_origins,
            allow_credentials=False,
            allow_methods=["GET", "POST", "PATCH", "OPTIONS"],
            allow_headers=["Authorization", "Content-Type", "Idempotency-Key"],
        )
        app.include_router(system.router)
        app.include_router(dashboard.router)
        app.include_router(geography.router)
        app.include_router(resources.router)
        app.include_router(allocation.router)
        app.include_router(disruptions.router)
        app.include_router(audit.router)
        app.include_router(messages.operator)
        app.include_router(messages.webhooks)
        app.include_router(benchmarks.router)
    app.include_router(messages.android_webhook)
    if webhook_only:

        @app.get("/health")
        def webhook_health() -> dict:
            return {"status": "ok", "listener": "android-sms-webhook"}

    @app.exception_handler(HTTPException)
    async def http_exception_handler(_request, exc: HTTPException) -> JSONResponse:
        if isinstance(exc.detail, dict) and "error" in exc.detail:
            return JSONResponse(status_code=exc.status_code, content=exc.detail)
        return JSONResponse(
            status_code=exc.status_code,
            content=error_body("internal_error", "The request could not be completed."),
        )

    @app.exception_handler(RequestValidationError)
    async def validation_handler(_request, exc: RequestValidationError) -> JSONResponse:
        details = []
        for err in exc.errors():
            loc = [str(part) for part in err.get("loc", []) if part not in {"body", "query", "path"}]
            details.append({"field": ".".join(loc) or "request", "issue": err.get("msg", "invalid")})
        return JSONResponse(
            status_code=422,
            content=error_body("validation_error", "Request validation failed.", details),
        )

    @app.exception_handler(OperationalError)
    async def database_handler(_request, exc: OperationalError) -> JSONResponse:
        logger.error("Database operation failed: %s", type(exc).__name__)
        return JSONResponse(
            status_code=503,
            content=error_body("integration_unavailable", "The database is unavailable."),
        )

    @app.exception_handler(Exception)
    async def unhandled_handler(_request, exc: Exception) -> JSONResponse:
        logger.error("Unhandled error: %s", type(exc).__name__)
        return JSONResponse(
            status_code=500,
            content=error_body("internal_error", "The request could not be completed."),
        )

    return app


app = create_app()
webhook_app = create_app(webhook_only=True)
