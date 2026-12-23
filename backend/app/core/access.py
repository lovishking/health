from fastapi import Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.security import get_current_user
from app.db.session import get_db
from app.models.patient import Patient
from app.models.user import Assignment, User
from app.services.patient_service import PatientService


def clinician(user: User = Depends(get_current_user)):
    if user.role not in ("doctor", "admin"):
        raise HTTPException(403, "Doctor access required")
    return user


def patient_scope(user: User):
    if user.role == "admin":
        return True
    if user.role == "patient":
        return Patient.id == user.patient_id
    if user.role == "doctor":
        return Patient.id.in_(select(Assignment.patient_id).where(
            Assignment.doctor_id == user.id, Assignment.approved.is_(True)))
    return False


def scoped_patient(patient_id: str, db: Session = Depends(get_db),
                   user: User = Depends(get_current_user)):
    patient = PatientService.get_by_id_or_display(db, patient_id)
    if not patient or not db.query(Patient.id).filter(
            Patient.id == patient.id, patient_scope(user)).first():
        raise HTTPException(404, "Patient not found")
    return patient
