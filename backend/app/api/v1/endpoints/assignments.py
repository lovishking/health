from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.access import clinician
from app.core.security import get_current_user, require_admin
from app.db.session import get_db
from app.models.patient import Patient
from app.models.user import Assignment, User
from app.schemas.user import Username

router = APIRouter()


@router.get("")
def list_links(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    # Only reveal a username until both sides have agreed to share the record.
    if user.role == "patient":
        rows = db.query(Assignment, User.username).join(User, User.id == Assignment.doctor_id).filter(
            Assignment.patient_id == user.patient_id)
    else:
        rows = (db.query(Assignment, Patient.display_name, Patient.display_id)
                .join(Patient, Patient.id == Assignment.patient_id)
                .filter(Assignment.doctor_id == user.id))
        return [{"id": link.patient_id, "username": name or display_id, "approved": link.approved}
                for link, name, display_id in rows]
    return [{"id": link.doctor_id, "username": name, "approved": link.approved} for link, name in rows]


@router.post("", status_code=201)
def request_access(data: Username, doctor: User = Depends(clinician), db: Session = Depends(get_db)):
    patient = db.query(User).filter_by(username=data.username, role="patient", is_active=True).first()
    if not patient or not patient.patient_id:
        raise HTTPException(404, "Patient username not found")
    db.add(Assignment(doctor_id=doctor.id, patient_id=patient.patient_id))
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Patient already added or invited")
    return {"approved": False}


@router.get("/admin")
def list_allocations(admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    rows = db.query(Assignment, User.username).join(User, User.id == Assignment.doctor_id)
    return [{"patient_id": link.patient_id, "doctor_id": link.doctor_id,
             "doctor_username": username, "approved": link.approved} for link, username in rows]


@router.put("/admin/{patient_id}/{doctor_id}", status_code=204)
def allocate(patient_id: str, doctor_id: str, admin: User = Depends(require_admin),
             db: Session = Depends(get_db)):
    if not db.get(Patient, patient_id):
        raise HTTPException(404, "Patient record not found")
    if not db.query(User.id).filter_by(id=doctor_id, role="doctor", is_active=True).first():
        raise HTTPException(404, "Approved, active doctor not found")

    key = (doctor_id, patient_id)
    link = db.get(Assignment, key)
    if link is None:
        link = Assignment(doctor_id=doctor_id, patient_id=patient_id)
        db.add(link)
    link.approved = True
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        # A concurrent allocation or patient-access request may have inserted the pair.
        link = db.get(Assignment, key)
        if link is None:
            raise
        link.approved = True
        db.commit()


@router.delete("/admin/{patient_id}/{doctor_id}", status_code=204)
def remove_allocation(patient_id: str, doctor_id: str, admin: User = Depends(require_admin),
                      db: Session = Depends(get_db)):
    link = db.get(Assignment, (doctor_id, patient_id))
    if link:
        db.delete(link)
        db.commit()


def own_link(other_id: str, user: User, db: Session):
    key = (other_id, user.patient_id) if user.role == "patient" else (user.id, other_id)
    link = db.get(Assignment, key)
    if not link:
        raise HTTPException(404, "Request not found")
    return link


@router.post("/{doctor_id}/accept")
def accept(doctor_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if user.role != "patient":
        raise HTTPException(403, "Only a patient can accept")
    link = own_link(doctor_id, user, db)
    link.approved = True
    db.commit()
    return {"approved": True}


@router.delete("/{other_id}", status_code=204)
def remove(other_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    db.delete(own_link(other_id, user, db))
    db.commit()
