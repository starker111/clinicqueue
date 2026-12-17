# ClinicQueue

Appointment booking and queue system for a fictional clinic (Sunrise Family Clinic).
Sample data only. Please don't enter real personal or medical information.

## What it does
- Patients book and cancel appointments and see how many people are ahead of them
- Receptionists check patients in, mark no-shows, and add walk-ins
- Doctors call patients in and mark visits done
- Rules enforced by the backend: no double booking, no booking in the past,
  no cancelling within an hour, late arrivals go to the back of the queue,
  one patient at a time per doctor, and login limits

## Built with
Python, FastAPI, SQLite, plain HTML/CSS/JavaScript, pytest

## Run it locally
    pip install -r requirements.txt
    fastapi dev main.py
Then open http://127.0.0.1:8000/app/

Create staff accounts after the server has initialized its database. Doctor IDs
match the doctor list in the app: Asha is `1`, Ravi is `2`, and Meera is `3`.

```powershell
python create_staff.py "Front Desk" desk@example.com YourPassword receptionist
python create_staff.py "Dr. Asha" asha@example.com YourPassword doctor 1
```

## Try the complete visit flow

1. Create a patient account from the login page and book an available visit.
2. Sign in as the receptionist and select the appointment date. The new visit
   appears under **Arriving later** until reception checks the patient in.
3. After check-in, the patient page shows the live token and queue position.
   Queue position updates automatically while the page is open.
4. Reception can call the next patient, or the assigned doctor can call them
   from the doctor page. The patient page changes to **Please go in**.
5. The doctor marks the visit done. It moves to the patient's past visits.

Tokens use the doctor's letter and the appointment's 15-minute slot (`A-01` is
Dr. Asha's 10:00 AM slot).

Reception walk-ins take the first free slot after the current queue. A booked
patient becomes late at 10:11 for a 10:00 slot; check-in then moves that visit
to the first free slot after the queue and releases the original slot. If no
later slot is free, the visit stays booked so reception can decide what to do.

Google and Microsoft sign-in are not enabled because this project has no OAuth
provider credentials or callback configuration. Use email and password sign-in.

## Run the tests
    pytest
