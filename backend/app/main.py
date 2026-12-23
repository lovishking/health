from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text, inspect
from app.core.config import settings
from app.core.security import hash_password
from app.db.base import Base
import app.models  # Register all models on Base.metadata
from app.db.session import SessionLocal, engine
from app.api.v1.api import api_router
from app.api.v1.endpoints import health
from app.models.user import User


def ensure_sqlite_user_columns():
    if not str(engine.url).startswith("sqlite"):
        return

    columns = {
        "smtp_host": "VARCHAR(255)",
        "smtp_port": "VARCHAR(16)",
        "smtp_username": "VARCHAR(255)",
        "smtp_password": "VARCHAR(255)",
        "smtp_from_email": "VARCHAR(255)",
        "smtp_from_name": "VARCHAR(128)",
        "smtp_use_tls": "BOOLEAN NOT NULL DEFAULT 1",
        "smtp_enabled": "BOOLEAN NOT NULL DEFAULT 0",
    }
    with engine.begin() as connection:
        existing = {row[1] for row in connection.exec_driver_sql("PRAGMA table_info(users)").fetchall()}
        for name, definition in columns.items():
            if name not in existing:
                connection.exec_driver_sql(f"ALTER TABLE users ADD COLUMN {name} {definition}")


def migrate_accounts():
    # Additive migration keeps existing account IDs, passwords and patient history.
    with engine.begin() as conn:
        names = {c["name"] for c in inspect(conn).get_columns("users")}
        if "username" not in names:
            conn.execute(text("ALTER TABLE users ADD COLUMN username VARCHAR(255)"))
            conn.execute(text("CREATE UNIQUE INDEX uq_username ON users(username)"))
        if "patient_id" not in names:
            conn.execute(text("ALTER TABLE users ADD COLUMN patient_id VARCHAR(64) REFERENCES patients(id)"))
            conn.execute(text("CREATE UNIQUE INDEX uq_user_patient ON users(patient_id)"))

    with SessionLocal() as db:
        for user in db.query(User).filter(User.username.is_(None)).all():
            user.username = user.email.lower()
            if user.role != "admin":
                user.role = "pending_doctor"
        if settings.ENVIRONMENT != "test":
            email = settings.BOOTSTRAP_ADMIN_EMAIL
            if settings.BOOTSTRAP_ADMIN_PASSWORD and not db.query(User).filter_by(email=email).first():
                db.add(User(email=email, username=email.lower(), role="admin",
                            password_hash=hash_password(settings.BOOTSTRAP_ADMIN_PASSWORD)))
        db.commit()


# Auto-create tables on startup (or when run locally with SQLite)
@asynccontextmanager
async def lifespan(app: FastAPI):
    # Initialize database tables
    Base.metadata.create_all(bind=engine)
    ensure_sqlite_user_columns()
    migrate_accounts()
    yield


app = FastAPI(
    title=settings.PROJECT_NAME,
    description="Real-Time Healthcare Decision Support System (RT-HDSS) for patient deterioration early-warning.",
    version="1.0.0",
    lifespan=lifespan
)

# Configure CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.BACKEND_CORS_ORIGINS,
    allow_origin_regex=(r"https?://(localhost|127\.0\.0\.1)(:\d+)?" if settings.ENVIRONMENT == "development" else None),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Root health check endpoint
app.include_router(health.router, tags=["Health"])

# Include v1 API routes
app.include_router(api_router, prefix=settings.API_V1_STR)


@app.get("/")
def root():
    return {
        "project": settings.PROJECT_NAME,
        "status": "online",
        "docs_url": "/docs",
        "health_url": "/health",
        "version": "1.0.0"
    }
