import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes.auth import router as auth_router
from app.api.routes.activity import router as activity_router
from app.api.routes.chat import router as chat_router
from app.api.routes.health import router as health_router
from app.api.routes.officer import router as officer_router
from app.api.routes.safety import router as safety_router
from app.core.config import settings
from app.database.session import Base, engine
from app import models


logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(_: FastAPI):
    key_diagnostic = settings.ai_api_key_diagnostic()
    logger.info(
        "AI provider configuration: provider=%s key_present=%s key_length=%d",
        key_diagnostic["provider"],
        key_diagnostic["present"],
        key_diagnostic["length"],
    )
    Base.metadata.create_all(bind=engine)
    logger.info("Database schema is ready.")
    yield


app = FastAPI(title="SafeSteps API", lifespan=lifespan)
origins = [origin.strip() for origin in settings.cors_origins.split(",") if origin.strip()]
if origins:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
app.include_router(health_router)
app.include_router(auth_router, prefix="/auth", tags=["authentication"])
app.include_router(activity_router)
app.include_router(chat_router)
app.include_router(safety_router)
app.include_router(officer_router)
