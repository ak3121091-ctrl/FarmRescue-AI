"""FastAPI application entrypoint for FarmRescue AI."""

from __future__ import annotations

from contextlib import asynccontextmanager
import logging
from typing import AsyncIterator

import anyio
from fastapi import FastAPI, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.routes import ai, health, listings, matching, notifications, orders
from app.core.config import Settings, get_settings
from app.core.security import RequestBodyLimitMiddleware, SecurityHeadersMiddleware
from app.core.supabase import DatabaseOperationError, SupabaseConfigurationError

logger = logging.getLogger(__name__)


def _configure_logging(debug: bool) -> None:
    """Configure baseline application logging if not already configured by the server."""
    root_logger = logging.getLogger()
    if not root_logger.handlers:
        logging.basicConfig(
            level=logging.DEBUG if debug else logging.INFO,
            format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
        )
    logging.getLogger("app").setLevel(logging.DEBUG if debug else logging.INFO)


@asynccontextmanager
async def _lifespan(app: FastAPI) -> AsyncIterator[None]:
    """Tune AnyIO worker threadpool capacity for high-concurrency sync Supabase calls."""
    _ = app
    settings = get_settings()
    try:
        limiter = anyio.to_thread.current_default_thread_limiter()
        limiter.total_tokens = max(40, settings.anyio_thread_pool_tokens)
    except Exception:
        logger.debug("Could not adjust AnyIO threadpool tokens during lifespan.")
    yield


def create_app(settings: Settings | None = None) -> FastAPI:
    """Create and configure the FastAPI application instance."""
    settings = settings or get_settings()
    _configure_logging(settings.debug)

    application = FastAPI(
        title=settings.app_name,
        version=settings.app_version,
        description=(
            "Backend API for FarmRescue AI — connecting farmers with surplus crops "
            "to nearby restaurants, retailers, wholesalers, and food processors."
        ),
        docs_url="/docs",
        redoc_url="/redoc",
        lifespan=_lifespan,
    )

    # Request size limit, HTTP security headers, and CORS
    application.add_middleware(
        RequestBodyLimitMiddleware,
        max_bytes=settings.max_request_body_bytes,
    )
    application.add_middleware(SecurityHeadersMiddleware)
    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.allowed_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @application.exception_handler(SupabaseConfigurationError)
    async def supabase_config_exception_handler(
        request: Request,
        exc: SupabaseConfigurationError,
    ) -> JSONResponse:
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content={
                "error": "supabase_not_configured",
                "detail": exc.message,
            },
        )

    @application.exception_handler(DatabaseOperationError)
    async def database_operation_exception_handler(
        request: Request,
        exc: DatabaseOperationError,
    ) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code,
            content={
                "error": "database_error",
                "detail": exc.message,
            },
        )

    @application.exception_handler(Exception)
    async def unhandled_exception_handler(
        request: Request,
        exc: Exception,
    ) -> JSONResponse:
        logger.error("Unhandled error on %s %s: %s", request.method, request.url.path, type(exc).__name__)
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content={
                "error": "internal_server_error",
                "detail": "An unexpected internal server error occurred.",
            },
        )

    # Register API routes under /api
    api_prefix = settings.api_prefix.rstrip("/")
    application.include_router(health.router, prefix=api_prefix)
    application.include_router(listings.router, prefix=api_prefix)
    application.include_router(matching.router, prefix=api_prefix)
    application.include_router(orders.router, prefix=api_prefix)
    application.include_router(notifications.router, prefix=api_prefix)
    application.include_router(ai.router, prefix=api_prefix)

    @application.get("/", include_in_schema=False)
    def root() -> dict[str, str]:
        return {
            "service": settings.app_name,
            "health": f"{api_prefix}/health",
            "ready": f"{api_prefix}/ready",
            "docs": "/docs",
        }

    return application


app = create_app()
