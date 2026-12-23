import uuid
from sqlalchemy.exc import IntegrityError
from app.models.patient import Patient
from typing import List
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from app.db.session import get_db
from app.models.user import User
from app.schemas.user import DirectoryUser, UserCreate, UserLogin, UserResponse, TokenResponse
from app.core.security import create_access_token, get_current_user, hash_password, require_admin, verify_password

router = APIRouter()


@router.get("", response_model=List[DirectoryUser])
def get_users(
    skip: int = 0,
    limit: int = 100,
    active_only: bool = False,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
):
    """Admin-only: list all registered users."""
    users = db.query(User)
    if active_only:
        users = users.filter(User.is_active.is_(True))
    return users.order_by(User.id).offset(skip).limit(limit).all()


@router.post("", response_model=UserResponse, status_code=201)
def create_user(data: UserCreate, db: Session = Depends(get_db)):
    # Legacy users.email is required. New accounts never use it for delivery.
    user = User(username=data.username, email=f"{uuid.uuid4()}@accounts.invalid",
                password_hash=hash_password(data.password), role="pending_doctor")
    try:
        if data.role == "patient":
            patient = Patient(display_id=f"P-{uuid.uuid4().hex}", display_name=data.username)
            db.add(patient)
            db.flush()
            user.patient_id = patient.id
            user.role = "patient"
        db.add(user)
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Username already taken")
    return user


@router.post("/login", response_model=TokenResponse)
def login_user(data: UserLogin, db: Session = Depends(get_db)):
    user = db.query(User).filter_by(username=data.username, is_active=True).first()
    roles = ("admin", "doctor", "pending_doctor") if data.role == "doctor" else ("patient",)
    if not user or not verify_password(data.password, user.password_hash) or user.role not in roles:
        raise HTTPException(401, "Check your role, username and password")
    if user.role == "pending_doctor":
        raise HTTPException(403, "Waiting for administrator approval")
    return TokenResponse(access_token=create_access_token(user))


@router.get("/me", response_model=UserResponse)
def get_me(user: User = Depends(get_current_user)):
    return user


@router.post("/{user_id}/approve", response_model=UserResponse)
def approve(user_id: str, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    user = db.get(User, user_id)
    if not user or user.role != "pending_doctor":
        raise HTTPException(404, "Pending doctor not found")
    user.role = "doctor"
    db.commit()
    return user
