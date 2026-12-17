from datetime import datetime

import main
from conftest import DAY, book, set_status


# ---------- public pages ----------

def test_doctor_list_has_three_doctors(client):
    assert len(client.get("/doctors").json()) == 3


def test_unknown_doctor_is_404(client):
    assert client.get("/doctors/99").status_code == 404


def test_free_slots_need_a_date(client):
    assert client.get("/doctors/1/slots").status_code == 422


# ---------- register and login ----------

def test_short_password_is_refused(client):
    r = client.post("/register", json={"name": "A", "email": "a@test.com", "password": "short"})
    assert r.status_code == 400


def test_duplicate_email_is_refused(client):
    body = {"name": "A", "email": "a@test.com", "password": "StrongPass1"}
    assert client.post("/register", json=body).status_code == 201
    assert client.post("/register", json=body).status_code == 409


def test_wrong_password_is_401(client):
    client.post("/register", json={"name": "A", "email": "a@test.com", "password": "StrongPass1"})
    r = client.post("/login", json={"email": "a@test.com", "password": "wrong-pass"})
    assert r.status_code == 401


def test_new_accounts_are_always_patients(client):
    client.post("/register", json={"name": "A", "email": "a@test.com", "password": "StrongPass1"})
    token = client.post("/login", json={"email": "a@test.com", "password": "StrongPass1"}).json()["token"]
    me = client.get("/me", headers={"Authorization": "Bearer " + token}).json()
    assert me["role"] == "patient"


def test_fake_token_is_401(client):
    assert client.get("/me", headers={"Authorization": "Bearer abc"}).status_code == 401


def test_no_token_is_refused(client):
    assert client.get("/me").status_code in (401, 403)


def test_sixth_wrong_password_is_locked_out(client):
    client.post("/register", json={"name": "A", "email": "a@test.com", "password": "StrongPass1"})
    for _ in range(5):
        client.post("/login", json={"email": "a@test.com", "password": "wrong-pass"})
    r = client.post("/login", json={"email": "a@test.com", "password": "StrongPass1"})
    assert r.status_code == 429


# ---------- booking ----------

def test_patient_can_book(client, patient):
    assert book(client, patient, "10:00").status_code == 201


def test_same_slot_cannot_be_booked_twice(client, patient, patient2):
    assert book(client, patient, "10:00").status_code == 201
    assert book(client, patient2, "10:00").status_code == 409


def test_booked_slot_disappears_from_free_slots(client, patient):
    book(client, patient, "10:00")
    slots = client.get(f"/doctors/1/slots?appointment_date={DAY}").json()["slots"]
    assert "10:00" not in slots and "10:15" in slots


def test_cannot_book_in_the_past(client, patient):
    assert book(client, patient, "10:00", day="2026-12-17").status_code == 400


def test_cannot_book_a_slot_that_does_not_exist(client, patient):
    assert book(client, patient, "03:00").status_code == 400


def test_receptionist_cannot_book(client, receptionist):
    assert book(client, receptionist, "10:00").status_code == 403


# ---------- who can see what ----------

def test_patient_sees_only_own_appointments(client, patient, patient2):
    book(client, patient, "10:00")
    book(client, patient2, "10:15")
    mine = client.get("/appointments", headers=patient).json()
    assert [a["slot"] for a in mine] == ["10:00"]


def test_doctor_sees_only_own_patients(client, patient, patient2, doctor1):
    book(client, patient, "10:00", doctor_id=1)
    book(client, patient2, "10:15", doctor_id=2)
    seen = client.get("/appointments", headers=doctor1).json()
    assert [a["doctor_id"] for a in seen] == [1]


def test_doctor_cannot_see_another_doctors_queue(client, doctor1):
    r = client.get(f"/queue?doctor_id=2&appointment_date={DAY}", headers=doctor1)
    assert r.status_code == 403


def test_patient_cannot_see_the_queue(client, patient):
    r = client.get(f"/queue?doctor_id=1&appointment_date={DAY}", headers=patient)
    assert r.status_code == 403


# ---------- cancelling ----------

def test_patient_can_cancel_own_appointment(client, patient):
    appointment_id = book(client, patient, "10:00").json()["id"]
    assert client.delete(f"/appointments/{appointment_id}", headers=patient).status_code == 200


def test_patient_cannot_cancel_someone_elses(client, patient, patient2):
    appointment_id = book(client, patient, "10:00").json()["id"]
    assert client.delete(f"/appointments/{appointment_id}", headers=patient2).status_code == 404


def test_cannot_cancel_within_an_hour(client, patient, monkeypatch):
    appointment_id = book(client, patient, "10:00").json()["id"]
    monkeypatch.setattr(main, "clinic_now", lambda: datetime(2026, 12, 20, 9, 30))
    assert client.delete(f"/appointments/{appointment_id}", headers=patient).status_code == 400


def test_can_cancel_with_more_than_an_hour_left(client, patient, monkeypatch):
    appointment_id = book(client, patient, "10:00").json()["id"]
    monkeypatch.setattr(main, "clinic_now", lambda: datetime(2026, 12, 20, 8, 30))
    assert client.delete(f"/appointments/{appointment_id}", headers=patient).status_code == 200


def test_cannot_cancel_after_check_in(client, patient, receptionist):
    appointment_id = book(client, patient, "10:00").json()["id"]
    set_status(client, receptionist, appointment_id, "Checked-in")
    assert client.delete(f"/appointments/{appointment_id}", headers=patient).status_code == 400


# ---------- status rules ----------

def test_patient_cannot_change_status(client, patient):
    appointment_id = book(client, patient, "10:00").json()["id"]
    assert set_status(client, patient, appointment_id, "Checked-in").status_code == 403


def test_doctor_cannot_check_people_in(client, patient, doctor1):
    appointment_id = book(client, patient, "10:00").json()["id"]
    assert set_status(client, doctor1, appointment_id, "Checked-in").status_code == 403


def test_cannot_skip_from_booked_to_done(client, patient, receptionist):
    appointment_id = book(client, patient, "10:00").json()["id"]
    assert set_status(client, receptionist, appointment_id, "Done").status_code == 400


def test_unknown_status_is_refused(client, patient, receptionist):
    appointment_id = book(client, patient, "10:00").json()["id"]
    assert set_status(client, receptionist, appointment_id, "Banana").status_code == 400


# ---------- the queue ----------

def test_queue_follows_appointment_time_not_arrival_order(client, patient, patient2, receptionist):
    first = book(client, patient, "10:00").json()["id"]
    second = book(client, patient2, "10:15").json()["id"]
    set_status(client, receptionist, second, "Checked-in")
    set_status(client, receptionist, first, "Checked-in")
    queue = client.get(f"/queue?doctor_id=1&appointment_date={DAY}", headers=receptionist).json()
    assert [q["id"] for q in queue] == [first, second]


def test_late_patient_goes_to_the_back(client, patient, patient2, receptionist, monkeypatch):
    late_one = book(client, patient, "10:00").json()["id"]
    on_time = book(client, patient2, "10:15").json()["id"]
    monkeypatch.setattr(main, "clinic_now", lambda: datetime(2026, 12, 20, 10, 12))
    assert set_status(client, receptionist, late_one, "Checked-in").json()["late"] is True
    assert set_status(client, receptionist, on_time, "Checked-in").json()["late"] is False
    queue = client.get(f"/queue?doctor_id=1&appointment_date={DAY}", headers=receptionist).json()
    assert [q["id"] for q in queue] == [on_time, late_one]


def test_patient_sees_how_many_are_ahead(client, patient, patient2, receptionist):
    first = book(client, patient, "10:00").json()["id"]
    second = book(client, patient2, "10:15").json()["id"]
    set_status(client, receptionist, first, "Checked-in")
    set_status(client, receptionist, second, "Checked-in")
    assert client.get(f"/appointments/{second}/position", headers=patient2).json()["ahead"] == 1
    set_status(client, receptionist, first, "With doctor")
    assert client.get(f"/appointments/{second}/position", headers=patient2).json()["ahead"] == 0


def test_patient_cannot_see_someone_elses_position(client, patient, patient2):
    appointment_id = book(client, patient, "10:00").json()["id"]
    assert client.get(f"/appointments/{appointment_id}/position", headers=patient2).status_code == 404


# ---------- one patient at a time ----------

def test_doctor_cannot_have_two_patients_at_once(client, patient, patient2, receptionist):
    first = book(client, patient, "10:00").json()["id"]
    second = book(client, patient2, "10:15").json()["id"]
    set_status(client, receptionist, first, "Checked-in")
    set_status(client, receptionist, second, "Checked-in")
    assert set_status(client, receptionist, first, "With doctor").status_code == 200
    assert set_status(client, receptionist, second, "With doctor").status_code == 409
    set_status(client, receptionist, first, "Done")
    assert set_status(client, receptionist, second, "With doctor").status_code == 200


def test_different_doctors_can_each_have_a_patient(client, patient, patient2, receptionist):
    first = book(client, patient, "10:00", doctor_id=1).json()["id"]
    second = book(client, patient2, "10:00", doctor_id=2).json()["id"]
    set_status(client, receptionist, first, "Checked-in")
    set_status(client, receptionist, second, "Checked-in")
    assert set_status(client, receptionist, first, "With doctor").status_code == 200
    assert set_status(client, receptionist, second, "With doctor").status_code == 200


# ---------- walk-ins ----------

def test_walk_in_gets_the_next_free_slot(client, receptionist, monkeypatch):
    monkeypatch.setattr(main, "clinic_now", lambda: datetime(2026, 12, 18, 10, 7))
    r = client.post("/walk-ins", headers=receptionist, json={"doctor_id": 1, "patient_name": "Walker"})
    assert r.status_code == 201
    assert r.json()["slot"] == "10:15" and r.json()["status"] == "Checked-in"
    assert r.json()["token"] == "A-02"


def test_patient_cannot_add_a_walk_in(client, patient):
    r = client.post("/walk-ins", headers=patient, json={"doctor_id": 1, "patient_name": "X"})
    assert r.status_code == 403
