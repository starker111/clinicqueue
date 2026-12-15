import os
import tempfile
from datetime import datetime

# Tests use a throwaway database, never your real clinic.db.
os.environ["CLINIC_DB"] = os.path.join(tempfile.mkdtemp(), "test.db")

import pytest
from fastapi.testclient import TestClient

import main

NOW = datetime(2026, 12, 18, 9, 0)  # the pretend "current time" in every test
DAY = "2026-12-20"                  # a day in the future


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr(main, "clinic_now", lambda: NOW)
    db = main.get_db()
    db.execute("DELETE FROM appointments")
    db.execute("DELETE FROM users")
    db.commit()
    db.close()
    main.failed_logins.clear()
    return TestClient(main.app)


def make_user(client, name, email, role="patient", doctor_id=None):
    db = main.get_db()
    db.execute(
        "INSERT INTO users (name, email, password_hash, role, doctor_id) VALUES (?, ?, ?, ?, ?)",
        (name, email, main.password_hash.hash("StrongPass1"), role, doctor_id),
    )
    db.commit()
    db.close()
    token = client.post("/login", json={"email": email, "password": "StrongPass1"}).json()["token"]
    return {"Authorization": "Bearer " + token}


@pytest.fixture
def patient(client):
    return make_user(client, "Anil", "anil@test.com")


@pytest.fixture
def patient2(client):
    return make_user(client, "Bina", "bina@test.com")


@pytest.fixture
def receptionist(client):
    return make_user(client, "Desk", "desk@test.com", "receptionist")


@pytest.fixture
def doctor1(client):
    return make_user(client, "Dr Asha", "asha@test.com", "doctor", 1)


@pytest.fixture
def doctor2(client):
    return make_user(client, "Dr Ravi", "ravi@test.com", "doctor", 2)


def book(client, headers, slot, doctor_id=1, day=DAY):
    return client.post(
        "/appointments",
        headers=headers,
        json={"doctor_id": doctor_id, "appointment_date": day, "slot": slot, "patient_name": "Test"},
    )


def set_status(client, headers, appointment_id, status):
    return client.patch(
        f"/appointments/{appointment_id}/status", headers=headers, json={"status": status}
    )