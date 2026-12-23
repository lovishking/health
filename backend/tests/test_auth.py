from unittest.mock import patch

import pytest
from fastapi.websockets import WebSocketDisconnect

from app.core.config import settings

BASE = "/api/v1"
PATIENT = dict(username="casey", password="Pass1234", role="patient")
DOCTOR = dict(username="lee", password="Pass1234", role="doctor")


def signup(client, credentials):
    response = client.post(BASE + "/users", json=credentials)
    assert response.status_code == 201, response.text
    assert set(response.json()) == {"username", "role", "id"}
    return response.json()


def login(client, credentials):
    response = client.post(BASE + "/users/login", json=credentials)
    assert response.status_code == 200
    token = response.json()["access_token"]
    client.headers["Authorization"] = "Bearer " + token
    return token


def test_public_auth(client):
    assert signup(client, PATIENT)["role"] == "patient"
    assert client.post(BASE + "/users", json={**PATIENT, "username": "Casey"}).status_code == 409
    assert client.post(BASE + "/users", json={**DOCTOR, "role": "admin"}).status_code == 422
    for key, value in [("role", "doctor"), ("password", "incorrect")]:
        assert client.post(BASE + "/users/login", json={**PATIENT, key: value}).status_code == 401
    for url in ["/patients", "/alerts", "/alerts/smtp-status", "/replay/status"]:
        assert client.get(BASE + url).status_code == 401
    with client.websocket_connect(BASE + "/ws/live") as ws:
        ws.send_text("invalid")
        with pytest.raises(WebSocketDisconnect):
            ws.receive_json()
    token = login(client, PATIENT)
    assert client.get(BASE + "/users").status_code == 403
    assert client.get(BASE + "/replay/status").status_code == 403
    assert client.post(BASE + "/alerts/test-smtp", json={"recipients": ["test@example.org"]}).status_code == 403
    with client.websocket_connect(BASE + "/ws/patients/OTHER") as ws:
        ws.send_text(token)
        with pytest.raises(WebSocketDisconnect):
            ws.receive_json()


def test_assignment_lifecycle(admin_client):
    client = admin_client
    admin = client.headers["Authorization"]
    doctor = signup(client, DOCTOR)
    assert client.post(BASE + "/users/login", json=DOCTOR).status_code == 403
    assert client.post(BASE + "/users/" + doctor["id"] + "/approve").status_code == 200
    signup(client, PATIENT)
    login(client, PATIENT)
    patient = client.get(BASE + "/patients").json()[0]
    path = BASE + "/patients/" + patient["display_id"]
    other = {**PATIENT, "username": "another"}
    signup(client, other)
    login(client, other)
    assert client.get(path).status_code == 404
    other_path = BASE + "/patients/" + client.get(BASE + "/patients").json()[0]["display_id"]
    token = login(client, DOCTOR)
    assert client.post(BASE + "/assignments", json={"username": "CASEY"}).status_code == 201
    assert client.get(path).status_code == 404
    assert client.get(BASE + "/patients").json() == []
    accept = BASE + "/assignments/" + doctor["id"] + "/accept"
    assert client.post(accept).status_code == 403
    login(client, other)
    assert client.post(accept).status_code == 404
    login(client, PATIENT)
    assert client.post(accept).status_code == 200
    login(client, DOCTOR)
    assert len(client.get(BASE + "/patients").json()) == 1
    assert client.get(path).status_code == 200
    with client.websocket_connect(BASE + "/ws/live") as ws:
        ws.send_text(token)
        assert ws.receive_json()["type"] == "connection_established"
        client.headers["Authorization"] = admin
        reading = {"event_timestamp": "2026-12-23T00:00:00Z", "heart_rate": 77, "spo2": 99}
        for url in (other_path, path):
            assert client.post(url + "/readings", json=reading).status_code == 201
        assert ws.receive_json()["patient_id"] == patient["display_id"]
        login(client, DOCTOR)
        assert client.delete(BASE + "/assignments/" + patient["id"]).status_code == 204
        for suffix in ["", "/readings", "/alerts", "/risk", "/predictions"]:
            assert client.get(path + suffix).status_code == 404
        client.headers["Authorization"] = admin
        assert client.post(path + "/readings", json=reading).status_code == 201
        ws.send_text("ping")
        assert ws.receive_text() == "pong"
    login(client, PATIENT)
    assert len(client.get(path + "/readings").json()) == 2


def test_smtp_override(admin_client):
    url = BASE + "/alerts/test-smtp"
    original = settings.SMTP_RECEIVER_EMAILS
    with patch("app.services.notification_service.NotificationService._dispatch_email",
               return_value=("delivered", "smtp")) as dispatch:
        for invalid in [[], ["bad"], ["a@example.org", "b@example.org"]]:
            assert admin_client.post(url, json={"recipients": invalid}).status_code == 422
        recipient = "manual@example.org"
        response = admin_client.post(url, json={"recipients": [recipient]})
        assert response.json()["results"] == [{"recipient": recipient, "status": "delivered"}]
        dispatch.assert_called_once()
        assert dispatch.call_args.kwargs["recipient_email"] == recipient
        assert settings.SMTP_RECEIVER_EMAILS == original


def test_admin_allocates_manually_added_patient(admin_client):
    client = admin_client
    admin = client.headers["Authorization"]
    doctor_id = signup(client, DOCTOR)["id"]
    pending_id = signup(client, {**DOCTOR, "username": "pending"})["id"]
    assert client.post(f"{BASE}/users/{doctor_id}/approve").status_code == 200
    response = client.post(BASE + "/patients", json={"display_id": "MANUAL-01", "display_name": "Test Patient"})
    assert response.status_code == 201
    patient = response.json()
    path = f"{BASE}/patients/{patient['display_id']}"
    allocation = f"{BASE}/assignments/admin/{patient['id']}/{doctor_id}"
    assert client.put(f"{BASE}/assignments/admin/{patient['id']}/{pending_id}").status_code == 404
    login(client, DOCTOR)
    assert client.put(allocation).status_code == 403
    assert client.get(path).status_code == 404
    client.headers["Authorization"] = admin
    assert client.put(allocation).status_code == 204
    assert client.put(allocation).status_code == 204
    assert len(client.get(BASE + "/assignments/admin").json()) == 1
    login(client, DOCTOR)
    assert client.get(path).status_code == 200
    assert client.get(BASE + "/assignments").json() == [
        {"id": patient["id"], "username": "Test Patient", "approved": True}
    ]
    assert client.delete(allocation).status_code == 403
    client.headers["Authorization"] = admin
    assert client.delete(allocation).status_code == 204
    assert client.get(path).status_code == 200
    login(client, DOCTOR)
    assert client.get(path).status_code == 404
