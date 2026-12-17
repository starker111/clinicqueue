from datetime import datetime

import main
from conftest import book, set_status


def test_patient_reception_doctor_queue_handoff(
    client, patient, patient2, receptionist, doctor1
):
    first = book(client, patient, "11:30")
    second = book(client, patient2, "11:45")
    assert first.status_code == 201
    assert first.json()["token"] == "A-07"
    assert second.json()["token"] == "A-08"

    patient_appointments = client.get("/appointments", headers=patient).json()
    assert patient_appointments[0]["status"] == "Booked"
    assert patient_appointments[0]["token"] == "A-07"

    assert set_status(client, receptionist, first.json()["id"], "Checked-in").status_code == 200
    assert set_status(client, receptionist, second.json()["id"], "Checked-in").status_code == 200

    queue = client.get(
        "/queue?doctor_id=1&appointment_date=2026-12-20", headers=receptionist
    )
    assert [entry["token"] for entry in queue.json()] == ["A-07", "A-08"]

    first_position = client.get(
        f"/appointments/{first.json()['id']}/position", headers=patient
    ).json()
    second_position = client.get(
        f"/appointments/{second.json()['id']}/position", headers=patient2
    ).json()
    assert first_position["ahead"] == 0
    assert first_position["token"] == "A-07"
    assert second_position["ahead"] == 1

    assert set_status(client, doctor1, first.json()["id"], "With doctor").status_code == 200
    second_position = client.get(
        f"/appointments/{second.json()['id']}/position", headers=patient2
    ).json()
    assert second_position["now_serving"] == "A-07"

    assert set_status(client, doctor1, first.json()["id"], "Done").status_code == 200
    assert set_status(client, doctor1, second.json()["id"], "With doctor").status_code == 200
    second_appointment = client.get("/appointments", headers=patient2).json()[0]
    assert second_appointment["status"] == "With doctor"
    assert second_appointment["token"] == "A-08"

    assert set_status(client, doctor1, second.json()["id"], "Done").status_code == 200
    assert client.get("/appointments", headers=patient2).json()[0]["status"] == "Done"


def test_tokens_are_stable_across_doctors_and_surfaces(client, patient, receptionist):
    first = book(client, patient, "10:00", doctor_id=1)
    second = book(client, patient, "10:30", doctor_id=2)
    assert first.json()["token"] == "A-01"
    assert second.json()["token"] == "B-03"

    appointment_tokens = {
        item["doctor_id"]: item["token"]
        for item in client.get("/appointments", headers=patient).json()
    }
    assert appointment_tokens == {1: "A-01", 2: "B-03"}


def test_queue_tokens_do_not_expose_patients_to_other_patient(client, patient, patient2, receptionist):
    appointment = book(client, patient, "10:00")
    set_status(client, receptionist, appointment.json()["id"], "Checked-in")

    response = client.get(
        f"/appointments/{appointment.json()['id']}/position", headers=patient2
    )
    assert response.status_code == 404


def test_late_checkin_rebooks_after_waiting_queue_without_changing_its_order(
    client, patient, patient2, receptionist, monkeypatch
):
    late_visit = book(client, patient, "10:00").json()
    waiting_one = book(client, patient2, "10:15").json()
    waiting_two = book(client, patient, "10:45").json()
    set_status(client, receptionist, waiting_one["id"], "Checked-in")
    set_status(client, receptionist, waiting_two["id"], "Checked-in")
    monkeypatch.setattr(main, "clinic_now", lambda: datetime(2026, 12, 20, 10, 11))

    response = set_status(client, receptionist, late_visit["id"], "Checked-in")
    assert response.status_code == 200
    assert response.json()["rescheduled"] is True
    assert response.json()["previous_slot"] == "10:00"
    assert response.json()["slot"] == "11:00"
    assert response.json()["token"] == "A-05"

    refreshed = client.get("/appointments", headers=patient).json()
    moved = next(item for item in refreshed if item["id"] == late_visit["id"])
    assert moved["slot"] == "11:00"
    assert "10:00" in client.get(
        "/doctors/1/slots?appointment_date=2026-12-20"
    ).json()["slots"]
    queue = client.get(
        "/queue?doctor_id=1&appointment_date=2026-12-20", headers=receptionist
    ).json()
    assert [item["id"] for item in queue] == [waiting_one["id"], waiting_two["id"], late_visit["id"]]


def test_late_checkin_stays_booked_when_no_later_slot_exists(
    client, patient, receptionist, monkeypatch
):
    late_visit = book(client, patient, "10:00").json()
    last_slot = book(client, patient, "17:45").json()
    set_status(client, receptionist, last_slot["id"], "Checked-in")
    monkeypatch.setattr(main, "clinic_now", lambda: datetime(2026, 12, 20, 10, 11))

    response = set_status(client, receptionist, late_visit["id"], "Checked-in")
    assert response.status_code == 409
    appointments = client.get("/appointments", headers=patient).json()
    unchanged = next(item for item in appointments if item["id"] == late_visit["id"])
    assert unchanged["slot"] == "10:00"
    assert unchanged["status"] == "Booked"


def test_walk_in_uses_first_free_slot_after_existing_queue(
    client, patient, patient2, receptionist, monkeypatch
):
    first = book(client, patient, "10:15").json()
    second = book(client, patient2, "11:00").json()
    set_status(client, receptionist, first["id"], "Checked-in")
    set_status(client, receptionist, second["id"], "Checked-in")
    monkeypatch.setattr(main, "clinic_now", lambda: datetime(2026, 12, 20, 10, 7))

    walk_in = client.post(
        "/walk-ins",
        headers=receptionist,
        json={"doctor_id": 1, "patient_name": "Walk-in"},
    )
    assert walk_in.status_code == 201
    assert walk_in.json()["slot"] == "11:15"
    assert walk_in.json()["token"] == "A-06"
    queue = client.get(
        "/queue?doctor_id=1&appointment_date=2026-12-20", headers=receptionist
    ).json()
    assert [item["id"] for item in queue] == [first["id"], second["id"], walk_in.json()["id"]]


def test_walk_in_reports_when_no_slot_remains_after_current_queue(
    client, patient, receptionist, monkeypatch
):
    last = book(client, patient, "17:45").json()
    set_status(client, receptionist, last["id"], "Checked-in")
    monkeypatch.setattr(main, "clinic_now", lambda: datetime(2026, 12, 20, 10, 7))

    response = client.post(
        "/walk-ins",
        headers=receptionist,
        json={"doctor_id": 1, "patient_name": "Walk-in"},
    )
    assert response.status_code == 409
    assert "after today's current queue" in response.json()["detail"]
