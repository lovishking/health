import asyncio
import time
from fastapi import APIRouter, WebSocket, WebSocketDisconnect, HTTPException

from app.core.access import scoped_patient
from app.core.security import decode_access_token
from app.db.session import SessionLocal
from app.models.user import User
from app.realtime.connection_manager import ws_manager

router = APIRouter()


@router.websocket("/ws/live")
@router.websocket("/ws/patients/{patient_id}")
async def stream(websocket: WebSocket):
    await websocket.accept()
    try:
        # Authenticate in the first frame so tokens stay out of URLs and access logs.
        payload = decode_access_token(await asyncio.wait_for(websocket.receive_text(), 5))
        channel = websocket.path_params.get("patient_id")
        with SessionLocal() as db:
            user = db.get(User, payload["sub"])
            if not user or not user.is_active or user.role not in ("patient", "doctor", "admin"):
                raise HTTPException(401)
            if channel:
                channel = scoped_patient(channel, db, user).display_id
            ws_manager.connections[websocket] = (user.id, payload["exp"], channel)
        await websocket.send_json({"type": "connection_established", "patient_id": channel})
        while True:
            msg = await asyncio.wait_for(websocket.receive_text(), payload["exp"] - time.time())
            if msg == "ping":
                await websocket.send_text("pong")
    except WebSocketDisconnect:
        pass
    except (HTTPException, asyncio.TimeoutError, KeyError):
        await websocket.close(code=1008)
    finally:
        ws_manager.connections.pop(websocket, None)
