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

Staff accounts are created with:

    python create_staff.py "Front Desk" desk@example.com YourPassword receptionist

## Run the tests
    pytest

## Design notes
See decisions.md for why each choice was made.