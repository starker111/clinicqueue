import sys
from main import get_db, password_hash

name, email, password, role = sys.argv[1:5]
doctor_id = int(sys.argv[5]) if len(sys.argv) > 5 else None

if role not in ("receptionist", "doctor"):
    sys.exit("Role must be receptionist or doctor")
if role == "doctor" and doctor_id is None:
    sys.exit("Doctors need a doctor id as the last value")

db = get_db()
db.execute(
    "INSERT INTO users (name, email, password_hash, role, doctor_id) VALUES (?, ?, ?, ?, ?)",
    (name, email.lower(), password_hash.hash(password), role, doctor_id),
)
db.commit()
db.close()
print("Created", role)