from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from . import models  # noqa: F401  (регистрирует таблицы в Base.metadata)
from .config import settings
from .database import Base, engine
from .routers import auth, meetings, tasks, users


@asynccontextmanager
async def lifespan(app: FastAPI):
    Base.metadata.create_all(bind=engine)
    yield


app = FastAPI(title="Протоколы собраний — API", version="0.6.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    # Нужно, чтобы браузер отправлял и принимал cookie с refresh token (с явным списком адресов, не "*")
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(users.router)
app.include_router(meetings.router)
app.include_router(tasks.router)


@app.get("/health", tags=["service"])
def health():
    return {"status": "ok"}
