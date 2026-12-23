import os
import sys
import pytest

# Ensure backend directory is in sys.path
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

os.environ.update(ENVIRONMENT="test", DATABASE_URL="sqlite:///:memory:",
                  SMTP_ENABLED="false", SMTP_PASSWORD="", BOOTSTRAP_USER_SMTP_PASSWORD="",
                  SMTP_RECEIVER_EMAILS="test@example.org")
from app.models.user import User
from app.core.security import create_access_token, hash_password
from app.main import app
from app.db.base import Base
from app.db.session import get_db

# Use in-memory SQLite database for fast isolated tests
SQLALCHEMY_DATABASE_URL = "sqlite:///:memory:"

engine = create_engine(
    SQLALCHEMY_DATABASE_URL,
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


@pytest.fixture(scope="function")
def db_session():
    Base.metadata.create_all(bind=engine)
    db = TestingSessionLocal()
    try:
        yield db
    finally:
        db.close()
        Base.metadata.drop_all(bind=engine)


@pytest.fixture(scope="function")
def client(db_session, monkeypatch):
    monkeypatch.setattr("app.api.v1.endpoints.websocket.SessionLocal", TestingSessionLocal)
    monkeypatch.setattr("app.realtime.connection_manager.SessionLocal", TestingSessionLocal)

    def override_get_db():
        try:
            yield db_session
        finally:
            pass

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()


@pytest.fixture
def admin_client(client, db_session):
    admin = User(username="admin", email="admin@example.org", role="admin",
                 password_hash=hash_password("TestPassword"))
    db_session.add(admin)
    db_session.commit()
    client.headers["Authorization"] = "Bearer " + create_access_token(admin)
    return client
