import time
from fastapi import WebSocket, WebSocketDisconnect
from app.core.access import patient_scope
from app.db.session import SessionLocal
from app.models.patient import Patient
from app.models.user import User


class ConnectionManager:
    def __init__(self):
        self.connections: dict[WebSocket, tuple[str, int, str | None]] = {}

    async def broadcast_patient_event(self, patient_id: str, event_type: str, data: dict):
        payload = {"type": event_type, "patient_id": patient_id, "data": data}
        targets = [(ws, uid) for ws, (uid, expiry, channel) in self.connections.items()
                   if time.time() < expiry and channel in (None, patient_id)]
        if not targets:
            return
        # Recheck access on every event, including sockets opened before removal.
        with SessionLocal() as db:
            allowed = set()
            for uid in {uid for _, uid in targets}:
                user = db.get(User, uid)
                if user and user.is_active and db.query(Patient.id).filter(
                        Patient.display_id == patient_id, patient_scope(user)).first():
                    allowed.add(uid)
        for ws, uid in targets:
            if uid in allowed:
                try:
                    await ws.send_json(payload)
                except (RuntimeError, WebSocketDisconnect, OSError):
                    self.connections.pop(ws, None)


ws_manager = ConnectionManager()
