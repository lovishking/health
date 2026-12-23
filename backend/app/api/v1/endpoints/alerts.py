from app.core.access import clinician, scoped_patient, patient_scope
from app.core.security import get_current_user, require_admin
from app.models.patient import Patient
from pydantic import EmailStr, Field
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy.orm import Session
from app.db.session import get_db
from app.schemas.alert import AlertResponse
from app.services.alert_service import AlertService
from app.services.notification_service import NotificationService
from app.models.alert import Alert
from app.models.notification_setting import NotificationSetting
from app.core.config import settings

router = APIRouter()


class DeliveryModeRequest(BaseModel):
    automatic_email: bool


@router.get("/alerts/delivery-mode")
def get_delivery_mode(user=Depends(clinician), db: Session = Depends(get_db)):
    setting = db.get(NotificationSetting, 1)
    return {"automatic_email": setting.automatic_email if setting else True}


@router.put("/alerts/delivery-mode")
def update_delivery_mode(request: DeliveryModeRequest, admin=Depends(require_admin), db: Session = Depends(get_db)):
    setting = db.get(NotificationSetting, 1)
    if setting is None:
        setting = NotificationSetting(id=1)
        db.add(setting)
    setting.automatic_email = request.automatic_email
    db.commit()
    return {"automatic_email": setting.automatic_email}


@router.post("/alerts/{alert_id}/send-email")
def send_alert_email(alert_id: str, user=Depends(clinician), db: Session = Depends(get_db)):
    alert = db.query(Alert).join(Patient).filter(Alert.id == alert_id, patient_scope(user)).first()
    if not alert:
        raise HTTPException(status_code=404, detail="Alert not found")
    if alert.severity != "critical" or alert.status != "active":
        raise HTTPException(status_code=409, detail="Only active critical alerts can be emailed")
    logs = NotificationService.send_critical_alert_emails(db, alert)
    return {"results": [{"status": log.delivery_status, "recipient": log.provider_message_id} for log in logs]}


class TestSmtpRequest(BaseModel):
    recipients: List[EmailStr] = Field(min_length=1, max_length=1)


@router.get("/alerts/smtp-status", status_code=status.HTTP_200_OK)
def get_smtp_status(user=Depends(clinician), db: Session = Depends(get_db)):
    """Check SMTP notification system status, sender configuration, and active receiver list."""
    sender_cfg = NotificationService.get_smtp_sender_credentials()
    receivers = NotificationService.get_configured_receivers(db)
    return {
        "smtp_enabled": settings.SMTP_ENABLED,
        "sender_email": sender_cfg.get("from_email"),
        "sender_name": sender_cfg.get("from_name"),
        "smtp_host": sender_cfg.get("host"),
        "smtp_port": sender_cfg.get("port"),
        "use_tls": sender_cfg.get("use_tls"),
        "receiver_count": len(receivers),
        "receivers": receivers,
    }


@router.post("/alerts/test-smtp", status_code=status.HTTP_200_OK)
def send_test_smtp_alert(req: TestSmtpRequest, user=Depends(clinician)):
    """Trigger a live test SMTP clinical alert email to one explicit recipient."""
    results = NotificationService.send_test_notification(req.recipients)
    return {
        "status": "completed",
        "results": results
    }


@router.get("/alerts", response_model=List[AlertResponse])
def get_all_alerts(user=Depends(get_current_user), status_filter: Optional[str] = None, limit: int = 50, db: Session = Depends(get_db)):
    """Fetch recent clinical alerts across patients."""
    query = db.query(Alert).join(Patient).filter(patient_scope(user))
    if status_filter:
        query = query.filter(Alert.status == status_filter)
    return query.order_by(Alert.created_at.desc()).limit(limit).all()


@router.get("/patients/{patient_id}/alerts", response_model=List[AlertResponse])
def get_patient_alerts(patient: Patient = Depends(scoped_patient), limit: int = 50, db: Session = Depends(get_db)):
    """Fetch active and acknowledged alerts for a patient."""
    return AlertService.get_patient_alerts(db, patient_id=patient.id, limit=limit)


@router.post("/alerts/{alert_id}/acknowledge", response_model=AlertResponse)
def acknowledge_alert(
    alert_id: str,
    user=Depends(clinician),
    db: Session = Depends(get_db)
):
    """Acknowledge a patient alert by clinician ID."""
    if not db.query(Alert).join(Patient).filter(Alert.id == alert_id, patient_scope(user)).first():
        raise HTTPException(404, "Alert not found")
    alert = AlertService.acknowledge_alert(
        db=db,
        alert_id=alert_id,
        acknowledged_by=user.username
    )
    if not alert:
        raise HTTPException(status_code=404, detail="Alert not found")
    return alert
