import os
import sqlite3
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo
import secrets
import jwt
from fastapi import Depends, FastAPI, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from fastapi.staticfiles import StaticFiles
from pwdlib import PasswordHash
from pydantic import BaseModel

app = FastAPI()

password_hash = PasswordHash.recommended()
def load_secret_key(value):
    if value:
        return value
    print("WARNING: SECRET_KEY is not set. Using a temporary key, so logins reset on every restart.")
    return secrets.token_urlsafe(32)


SECRET_KEY = load_secret_key(os.environ.get("SECRET_KEY"))
ALGORITHM = "HS256"
bearer = HTTPBearer()

# The clinic runs on Indian time, whatever time zone the server computer is set to.
CLINIC_TZ = ZoneInfo("Asia/Kolkata")


def to_clinic_time(moment):
    return moment.astimezone(CLINIC_TZ).replace(tzinfo=None)


def clinic_now():
    return to_clinic_time(datetime.now(timezone.utc))

doctors = [
    {"id": 1, "name": "Dr. Asha", "specialty": "General Medicine"},
    {"id": 2, "name": "Dr. Ravi", "specialty": "Pediatrics"},
    {"id": 3, "name": "Dr. Meera", "specialty": "Dentistry"},
]


def appointment_token(doctor_id, slot):
    """Return the clinic display token for a doctor's 15-minute slot."""
    doctor_letter = chr(64 + doctor_id) if 1 <= doctor_id <= 26 else "Q"
    hour, minute = (int(part) for part in slot.split(":"))
    slot_number = ((hour - 10) * 60 + minute) // 15 + 1
    return f"{doctor_letter}-{slot_number:02d}"


@app.get("/doctors")
def list_doctors():
    return doctors


@app.get("/")
def home():
    return {"message": "Welcome to Sunrise Family Clinic"}


@app.get("/doctors/{doctor_id}")
def get_doctor(doctor_id: int):
    for doctor in doctors:
        if doctor["id"] == doctor_id:
            return doctor
    raise HTTPException(status_code=404, detail="Doctor not found")


def make_slots():
    slots = []
    time = datetime(2000, 1, 1, 10, 0)  # only the time matters here
    end = datetime(2000, 1, 1, 18, 0)
    while time < end:
        slots.append(time.strftime("%H:%M"))
        time += timedelta(minutes=15)
    return slots

MAX_FAILED_LOGINS = 5
LOGIN_WINDOW = timedelta(minutes=15)
failed_logins = {}  # email -> times of recent failed logins (kept in memory)


def recent_failures(times, now):
    return [t for t in times if now - t < LOGIN_WINDOW]


def is_locked_out(times, now):
    return len(recent_failures(times, now)) >= MAX_FAILED_LOGINS
class Booking(BaseModel):
    doctor_id: int
    appointment_date: date
    slot: str
    patient_name: str


def get_db():
    return sqlite3.connect(os.environ.get("CLINIC_DB", "clinic.db"))


db = get_db()
db.execute("""
CREATE TABLE IF NOT EXISTS appointments (
    id INTEGER PRIMARY KEY,
    doctor_id INTEGER,
    appointment_date TEXT,
    slot TEXT,
    patient_name TEXT,
    status TEXT DEFAULT 'Booked',
    is_late INTEGER DEFAULT 0,
    queue_priority INTEGER DEFAULT 0,
    user_id INTEGER,
    UNIQUE (doctor_id, appointment_date, slot)
)
""")
appointment_columns = {row[1] for row in db.execute("PRAGMA table_info(appointments)")}
if "queue_priority" not in appointment_columns:
    db.execute("ALTER TABLE appointments ADD COLUMN queue_priority INTEGER DEFAULT 0")
db.execute("""
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    name TEXT,
    email TEXT UNIQUE,
    password_hash TEXT,
    role TEXT DEFAULT 'patient',
    doctor_id INTEGER
)
""")
db.commit()
db.close()


@app.get("/doctors/{doctor_id}/slots")
def get_slots(doctor_id: int, appointment_date: date):
    get_doctor(doctor_id)
    db = get_db()
    rows = db.execute(
        "SELECT slot FROM appointments WHERE doctor_id = ? AND appointment_date = ?",
        (doctor_id, str(appointment_date)),
    ).fetchall()
    db.close()

    booked = [row[0] for row in rows]
    free = [slot for slot in make_slots() if slot not in booked]
    return {"doctor_id": doctor_id, "slots": free}


def current_user(creds: HTTPAuthorizationCredentials = Depends(bearer)):
    try:
        payload = jwt.decode(creds.credentials, SECRET_KEY, algorithms=[ALGORITHM])
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="Invalid or expired token")
    db = get_db()
    row = db.execute(
        "SELECT id, role, doctor_id FROM users WHERE id = ?",
        (int(payload["sub"]),),
    ).fetchone()
    db.close()
    if row is None:
        raise HTTPException(status_code=401, detail="Invalid or expired token")
    return {"id": row[0], "role": row[1], "doctor_id": row[2]}


def require_role(*roles):
    def checker(user=Depends(current_user)):
        if user["role"] not in roles:
            raise HTTPException(status_code=403, detail="Not allowed for your role")
        return user
    return checker


@app.post("/appointments", status_code=201)
def book_appointment(booking: Booking, user=Depends(require_role("patient"))):
    get_doctor(booking.doctor_id)
    if booking.slot not in make_slots():
        raise HTTPException(status_code=400, detail="Invalid slot")

    slot_time = datetime.strptime(f"{booking.appointment_date} {booking.slot}", "%Y-%m-%d %H:%M")
    if slot_time <= clinic_now():
        raise HTTPException(status_code=400, detail="Cannot book a time in the past")

    db = get_db()
    try:
        cursor = db.execute(
            "INSERT INTO appointments (doctor_id, appointment_date, slot, patient_name, user_id) "
            "VALUES (?, ?, ?, ?, ?)",
            (booking.doctor_id, str(booking.appointment_date), booking.slot,
             booking.patient_name, user["id"]),
        )
        new_id = cursor.lastrowid
        db.commit()
    except sqlite3.IntegrityError:
        raise HTTPException(status_code=409, detail="Slot already booked")
    finally:
        db.close()
    return {
        "id": new_id,
        **booking.model_dump(),
        "token": appointment_token(booking.doctor_id, booking.slot),
    }


@app.get("/appointments")
def list_appointments(user=Depends(current_user)):
    query = "SELECT id, doctor_id, appointment_date, slot, patient_name, status FROM appointments"
    params = ()
    if user["role"] == "patient":
        query += " WHERE user_id = ?"
        params = (user["id"],)
    elif user["role"] == "doctor":
        query += " WHERE doctor_id = ?"
        params = (user["doctor_id"],)

    db = get_db()
    rows = db.execute(query, params).fetchall()
    db.close()
    return [
        {"id": r[0], "doctor_id": r[1], "appointment_date": r[2],
         "slot": r[3], "patient_name": r[4], "status": r[5],
         "token": appointment_token(r[1], r[3])}
        for r in rows
    ]


@app.delete("/appointments/{appointment_id}")
def cancel_appointment(appointment_id: int, user=Depends(require_role("patient", "receptionist"))):
    db = get_db()
    row = db.execute(
        "SELECT appointment_date, slot, status, user_id FROM appointments WHERE id = ?",
        (appointment_id,),
    ).fetchone()

    if row is None or (user["role"] == "patient" and row[3] != user["id"]):
        db.close()
        raise HTTPException(status_code=404, detail="Appointment not found")

    if row[2] != "Booked":
        db.close()
        raise HTTPException(status_code=400, detail="Only booked appointments can be cancelled")

    appointment_time = datetime.strptime(f"{row[0]} {row[1]}", "%Y-%m-%d %H:%M")
    if appointment_time - clinic_now() < timedelta(hours=1):
        db.close()
        raise HTTPException(status_code=400, detail="Too late to cancel (less than 1 hour left)")

    db.execute("DELETE FROM appointments WHERE id = ?", (appointment_id,))
    db.commit()
    db.close()
    return {"message": "Appointment cancelled"}


STATUSES = ["Booked", "Checked-in", "With doctor", "Done", "No-show"]

ALLOWED_MOVES = {
    "Booked": ["Checked-in", "No-show"],
    "Checked-in": ["With doctor"],
    "With doctor": ["Done"],
    "Done": [],
    "No-show": [],
}


class StatusUpdate(BaseModel):
    status: str


LATE_AFTER = timedelta(minutes=11)


def is_late(appointment_date, slot, now):
    slot_time = datetime.strptime(f"{appointment_date} {slot}", "%Y-%m-%d %H:%M")
    return now >= slot_time + LATE_AFTER


def queue_tail_slot(db, doctor_id, appointment_date, exclude_appointment_id=None):
    query = (
        "SELECT slot FROM appointments "
        "WHERE doctor_id = ? AND appointment_date = ? "
        "AND status IN ('Checked-in', 'With doctor')"
    )
    params = [doctor_id, appointment_date]
    if exclude_appointment_id is not None:
        query += " AND id != ?"
        params.append(exclude_appointment_id)
    query += " ORDER BY queue_priority, CASE WHEN queue_priority = 0 THEN is_late ELSE 0 END, slot"
    rows = db.execute(query, params).fetchall()
    return rows[-1][0] if rows else None


@app.patch("/appointments/{appointment_id}/status")
def update_status(appointment_id: int, update: StatusUpdate,
                  user=Depends(require_role("receptionist", "doctor"))):
    if update.status not in STATUSES:
        raise HTTPException(status_code=400, detail="Invalid status")
    if user["role"] == "doctor" and update.status not in ("With doctor", "Done"):
        raise HTTPException(status_code=403, detail="Doctors can only set With doctor or Done")

    db = get_db()
    row = db.execute(
        "SELECT appointment_date, slot, status, doctor_id FROM appointments WHERE id = ?",
        (appointment_id,),
    ).fetchone()
    if row is None or (user["role"] == "doctor" and row[3] != user["doctor_id"]):
        db.close()
        raise HTTPException(status_code=404, detail="Appointment not found")

    if update.status not in ALLOWED_MOVES[row[2]]:
        db.close()
        raise HTTPException(status_code=400, detail=f"Cannot change from {row[2]} to {update.status}")

    if update.status == "With doctor":
        busy = db.execute(
            "SELECT 1 FROM appointments "
            "WHERE doctor_id = ? AND appointment_date = ? AND status = 'With doctor'",
            (row[3], row[0]),
        ).fetchone()
        if busy:
            db.close()
            raise HTTPException(
                status_code=409,
                detail="This doctor already has a patient. Finish that visit first.",
            )

    now = clinic_now()
    today = str(now.date())
    if update.status == "Checked-in" and row[0] < today:
        db.close()
        raise HTTPException(
            status_code=400,
            detail="This appointment date has passed. Mark it as no-show or book a new visit.",
        )

    if update.status == "Checked-in" and row[0] == today and is_late(row[0], row[1], now):
        # Move a late arrival to a free slot after everyone already in the queue.
        # The transaction prevents another check-in or walk-in taking the same slot.
        db.execute("BEGIN IMMEDIATE")
        current = db.execute(
            "SELECT appointment_date, slot, status, doctor_id FROM appointments WHERE id = ?",
            (appointment_id,),
        ).fetchone()
        if current is None or current[2] != "Booked":
            db.rollback()
            db.close()
            raise HTTPException(status_code=409, detail="This appointment has already changed.")
        booked_rows = db.execute(
            "SELECT slot FROM appointments WHERE doctor_id = ? AND appointment_date = ?",
            (current[3], current[0]),
        ).fetchall()
        tail_slot = queue_tail_slot(db, current[3], current[0], appointment_id)
        new_slot = next_free_slot(
            [booked[0] for booked in booked_rows], now, after_slot=tail_slot
        )
        if new_slot is None:
            has_slot_today = next_free_slot([booked[0] for booked in booked_rows], now)
            db.rollback()
            db.close()
            if has_slot_today is None:
                detail = "No free appointment slots remain today."
            else:
                detail = "No later free slot remains today. Keep this visit booked or mark it as no-show."
            raise HTTPException(
                status_code=409,
                detail=detail,
            )
        db.execute(
            "UPDATE appointments SET slot = ?, status = 'Checked-in', is_late = 1, "
            "queue_priority = 1 WHERE id = ?",
            (new_slot, appointment_id),
        )
        db.commit()
        db.close()
        return {
            "id": appointment_id,
            "status": "Checked-in",
            "late": True,
            "rescheduled": True,
            "previous_slot": current[1],
            "slot": new_slot,
            "token": appointment_token(current[3], new_slot),
        }

    late = 0
    queue_priority = 0
    if update.status == "Checked-in" and row[0] == today and is_late(row[0], row[1], now):
        late = 1
        queue_priority = 1

    db.execute(
        "UPDATE appointments SET status = ?, is_late = ?, queue_priority = ? WHERE id = ?",
        (update.status, late, queue_priority, appointment_id),
    )
    db.commit()
    db.close()
    return {"id": appointment_id, "status": update.status, "late": bool(late)}


def queue_ids(db, doctor_id, appointment_date):
    rows = db.execute(
        "SELECT id FROM appointments "
        "WHERE doctor_id = ? AND appointment_date = ? AND status = 'Checked-in' "
        "ORDER BY queue_priority, CASE WHEN queue_priority = 0 THEN is_late ELSE 0 END, slot",
        (doctor_id, appointment_date),
    ).fetchall()
    return [r[0] for r in rows]


def people_ahead(ids, appointment_id):
    if appointment_id not in ids:
        return None
    return ids.index(appointment_id)


@app.get("/queue")
def get_queue(doctor_id: int, appointment_date: date,
              user=Depends(require_role("receptionist", "doctor"))):
    if user["role"] == "doctor" and doctor_id != user["doctor_id"]:
        raise HTTPException(status_code=403, detail="Not your queue")
    get_doctor(doctor_id)
    db = get_db()
    rows = db.execute(
        "SELECT id, slot, patient_name, is_late FROM appointments "
        "WHERE doctor_id = ? AND appointment_date = ? AND status = 'Checked-in' "
        "ORDER BY queue_priority, CASE WHEN queue_priority = 0 THEN is_late ELSE 0 END, slot",
        (doctor_id, str(appointment_date)),
    ).fetchall()
    db.close()
    return [
        {"position": i + 1, "id": r[0], "slot": r[1], "patient_name": r[2],
         "late": bool(r[3]), "token": appointment_token(doctor_id, r[1])}
        for i, r in enumerate(rows)
    ]


class WalkIn(BaseModel):
    doctor_id: int
    patient_name: str


def next_free_slot(booked, now, after_slot=None):
    today = now.strftime("%Y-%m-%d")
    for slot in make_slots():
        slot_time = datetime.strptime(f"{today} {slot}", "%Y-%m-%d %H:%M")
        if slot_time >= now and slot not in booked and (after_slot is None or slot > after_slot):
            return slot
    return None


@app.post("/walk-ins", status_code=201)
def add_walk_in(walk_in: WalkIn, user=Depends(require_role("receptionist"))):
    get_doctor(walk_in.doctor_id)
    now = clinic_now()
    today = str(now.date())

    db = get_db()
    db.execute("BEGIN IMMEDIATE")
    rows = db.execute(
        "SELECT slot FROM appointments WHERE doctor_id = ? AND appointment_date = ?",
        (walk_in.doctor_id, today),
    ).fetchall()
    tail_slot = queue_tail_slot(db, walk_in.doctor_id, today)
    booked = [r[0] for r in rows]
    slot = next_free_slot(booked, now, after_slot=tail_slot)
    if slot is None:
        has_slot_today = next_free_slot(booked, now)
        db.rollback()
        db.close()
        if has_slot_today is None:
            detail = "No free appointment slots remain today."
        else:
            detail = "No free slot remains after today's current queue for this doctor."
        raise HTTPException(
            status_code=409,
            detail=detail,
        )

    cursor = db.execute(
        "INSERT INTO appointments (doctor_id, appointment_date, slot, patient_name, status, queue_priority) "
        "VALUES (?, ?, ?, ?, 'Checked-in', 1)",
        (walk_in.doctor_id, today, slot, walk_in.patient_name),
    )
    db.commit()
    new_id = cursor.lastrowid
    db.close()
    return {
        "id": new_id,
        "slot": slot,
        "status": "Checked-in",
        "token": appointment_token(walk_in.doctor_id, slot),
    }


@app.get("/appointments/{appointment_id}/position")
def my_position(appointment_id: int, user=Depends(require_role("patient"))):
    db = get_db()
    row = db.execute(
        "SELECT doctor_id, appointment_date, status, user_id, slot FROM appointments WHERE id = ?",
        (appointment_id,),
    ).fetchone()
    if row is None or row[3] != user["id"]:
        db.close()
        raise HTTPException(status_code=404, detail="Appointment not found")

    token = appointment_token(row[0], row[4])
    serving = db.execute(
        "SELECT slot FROM appointments WHERE doctor_id = ? AND appointment_date = ? "
        "AND status = 'With doctor' ORDER BY slot LIMIT 1",
        (row[0], row[1]),
    ).fetchone()
    now_serving = appointment_token(row[0], serving[0]) if serving else None
    if row[2] != "Checked-in":
        db.close()
        return {
            "status": row[2],
            "ahead": None,
            "token": token,
            "now_serving": now_serving,
            "message": "You are not in the queue",
        }

    ids = queue_ids(db, row[0], row[1])
    db.close()
    ahead = people_ahead(ids, appointment_id)
    return {
        "status": row[2],
        "position": ahead + 1,
        "ahead": ahead,
        "token": token,
        "now_serving": now_serving,
    }


class Register(BaseModel):
    name: str
    email: str
    password: str


class Login(BaseModel):
    email: str
    password: str


@app.post("/register", status_code=201)
def register(data: Register):
    if len(data.password) < 8:
        raise HTTPException(status_code=400, detail="Password must be at least 8 characters")
    db = get_db()
    try:
        db.execute(
            "INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)",
            (data.name, data.email.lower(), password_hash.hash(data.password)),
        )
        db.commit()
    except sqlite3.IntegrityError:
        raise HTTPException(status_code=409, detail="Email already registered")
    finally:
        db.close()
    return {"message": "Registered"}


def create_token(user_id, role):
    payload = {
        "sub": str(user_id),
        "role": role,
        "exp": datetime.now(timezone.utc) + timedelta(hours=8),
    }
    return jwt.encode(payload, SECRET_KEY, algorithm=ALGORITHM)


@app.post("/login")
def login(data: Login):
    email = data.email.lower()
    now = datetime.now(timezone.utc)
    failures = recent_failures(failed_logins.get(email, []), now)
    if is_locked_out(failures, now):
        raise HTTPException(status_code=429, detail="Too many attempts. Try again in a few minutes.")

    db = get_db()
    row = db.execute(
        "SELECT id, password_hash, role FROM users WHERE email = ?",
        (email,),
    ).fetchone()
    db.close()
    if row is None or not password_hash.verify(data.password, row[1]):
        failures.append(now)
        failed_logins[email] = failures
        raise HTTPException(status_code=401, detail="Wrong email or password")

    failed_logins.pop(email, None)
    return {"token": create_token(row[0], row[2])}


@app.get("/me")
def me(user=Depends(current_user)):
    return user


app.mount("/app", StaticFiles(directory="static", html=True), name="app")
