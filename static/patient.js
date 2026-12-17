// Behaviour of the patient page: book, see my appointments, cancel, see my place in the queue.
// Every rule (past dates, double booking, cancel limits) is enforced by main.py.
// This page only shows data and sends requests.
(function () {
  const NAME_KEY = "clinicqueue_patient_name";
  const UPCOMING = ["Booked", "Checked-in", "With doctor"];
  const REFRESH_MS = 10000;

  const content = document.getElementById("content");
  const pageMessage = document.getElementById("page-message");
  const logoutButton = document.getElementById("logout");
  const bookForm = document.getElementById("book-form");
  const doctorSelect = document.getElementById("doctor");
  const dateInput = document.getElementById("date");
  const slotsBox = document.getElementById("slots");
  const nameInput = document.getElementById("patient-name");
  const bookMessage = document.getElementById("book-message");
  const bookButton = document.getElementById("book-submit");
  const doctorOptions = document.getElementById("doctor-options");
  const dayOptions = document.getElementById("day-options");
  const summaryDoctor = document.getElementById("summary-doctor");
  const summaryDay = document.getElementById("summary-day");
  const summaryTime = document.getElementById("summary-time");
  const bookingDisclosure = document.querySelector(".booking-disclosure");
  const bookingToggleLabel = document.getElementById("booking-toggle-label");
  const listMessage = document.getElementById("list-message");
  const upcomingBox = document.getElementById("upcoming");
  const pastBox = document.getElementById("past");
  const pastTitle = document.getElementById("past-title");
  const queuePeople = document.getElementById("queue-people");
  const queueWait = document.getElementById("queue-wait");
  const queueUpdated = document.getElementById("queue-updated");
  const queueVisual = document.querySelector(".queue-visual");
  const queueHero = document.getElementById("queue-hero");
  const queueEyebrow = document.getElementById("queue-eyebrow");
  const queueTitle = document.getElementById("queue-title");
  const nowServingDisplay = document.getElementById("now-serving-display");
  const nowServingToken = document.getElementById("now-serving-token");
  const yourToken = document.getElementById("your-token");
  const calledDetails = document.getElementById("called-details");
  const calledDoctor = document.getElementById("called-doctor");
  const queueAnnouncement = document.getElementById("queue-announcement");

  let doctors = [];
  let selectedSlot = null;
  let slotsRequest = 0; // lets us ignore an old answer if the person changed their choice
  let confirmingId = null; // the appointment whose "Are you sure?" is open
  let announcedCallId = null;
  let initialAppointmentsLoaded = false;

  // ---------- small helpers ----------

  function goToLogin() {
    clearToken();
    window.location.href = "index.html";
  }

  function readableError(error) {
    return error.status ? error.message : "Can't reach the server. Is it running?";
  }

  function showMessage(node, text, kind) {
    node.textContent = text;
    node.className = "message" + (kind === "success" ? " success" : "");
    node.hidden = false;
  }

  function hideMessage(node) {
    node.textContent = "";
    node.hidden = true;
  }

  function ordinal(n) {
    const rest = n % 100;
    if (rest >= 11 && rest <= 13) {
      return n + "th";
    }
    const suffixes = { 1: "st", 2: "nd", 3: "rd" };
    return n + (suffixes[n % 10] || "th");
  }

  function nowHHMM() {
    const now = new Date();
    return pad(now.getHours()) + ":" + pad(now.getMinutes());
  }

  function updateBookButton() {
    bookButton.disabled = !selectedSlot;
  }

  function localDateString(value) {
    return value.getFullYear() + "-" + pad(value.getMonth() + 1) + "-" + pad(value.getDate());
  }

  function dateLabel(value) {
    if (!value) return "Choose a day";
    const parts = value.split("-").map(Number);
    return new Date(parts[0], parts[1] - 1, parts[2]).toLocaleDateString("en-IN", {
      weekday: "short",
      day: "numeric",
      month: "short",
    }).replace(",", "");
  }

  function updateDoctorSelection() {
    const selected = doctors.find(function (doctor) {
      return String(doctor.id) === doctorSelect.value;
    });
    summaryDoctor.textContent = selected
      ? selected.name + (selected.specialty ? ", " + selected.specialty : "")
      : "Choose a doctor";
    doctorOptions.querySelectorAll(".doctor-chip").forEach(function (button) {
      const active = button.dataset.doctorId === doctorSelect.value;
      button.setAttribute("aria-pressed", String(active));
      button.classList.toggle("is-selected", active);
    });
  }

  function renderDoctorOptions() {
    doctorOptions.replaceChildren();
    doctors.forEach(function (doctor) {
      const button = el("button", "doctor-chip");
      button.type = "button";
      button.dataset.doctorId = String(doctor.id);
      button.setAttribute("aria-pressed", "false");

      const initials = doctor.name
        .replace(/^Dr\.?\s*/i, "")
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map(function (part) { return part[0]; })
        .join("")
        .toUpperCase();
      const avatar = el("span", "doctor-avatar", initials || "MD");
      const copy = el("span", "doctor-chip-copy");
      copy.append(el("strong", "doctor-chip-name", doctor.name));
      copy.append(el("span", "doctor-chip-specialty", doctor.specialty));
      const check = el("span", "doctor-chip-check", "✓");
      check.setAttribute("aria-hidden", "true");
      button.append(avatar, copy, check);
      button.addEventListener("click", function () {
        doctorSelect.value = String(doctor.id);
        doctorSelect.dispatchEvent(new Event("change", { bubbles: true }));
      });
      doctorOptions.append(button);
    });
    updateDoctorSelection();
  }

  function updateDaySelection() {
    const value = dateInput.value;
    summaryDay.textContent = dateLabel(value);
    dayOptions.querySelectorAll(".day-chip").forEach(function (button) {
      const active = button.dataset.date === value;
      button.setAttribute("aria-pressed", String(active));
      button.classList.toggle("is-selected", active);
    });
  }

  function renderDayOptions() {
    dayOptions.replaceChildren();
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    for (let offset = 0; offset < 7; offset += 1) {
      const day = new Date(today);
      day.setDate(today.getDate() + offset);
      const value = localDateString(day);
      const button = el("button", "day-chip");
      button.type = "button";
      button.dataset.date = value;
      button.setAttribute("aria-pressed", "false");
      button.setAttribute("aria-label", day.toLocaleDateString("en-IN", {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
      }));
      button.append(
        el("span", "day-name", offset === 0 ? "Today" : day.toLocaleDateString("en-IN", { weekday: "short" })),
        el("span", "day-number", String(day.getDate()).padStart(2, "0")),
        el("span", "day-month", day.toLocaleDateString("en-IN", { month: "short" }))
      );
      button.addEventListener("click", function () {
        dateInput.value = value;
        dateInput.dispatchEvent(new Event("change", { bubbles: true }));
      });
      dayOptions.append(button);
    }
    updateDaySelection();
  }

  function clinicSlots() {
    const slots = [];
    for (let minute = 10 * 60; minute < 18 * 60; minute += 15) {
      slots.push(pad(Math.floor(minute / 60)) + ":" + pad(minute % 60));
    }
    return slots;
  }

  function unavailableSlot(slot) {
    const ticket = el("div", "slot slot-unavailable");
    ticket.setAttribute("role", "img");
    ticket.setAttribute("aria-label", formatTime(slot) + ", unavailable");
    const lock = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    lock.setAttribute("viewBox", "0 0 16 16");
    lock.setAttribute("aria-hidden", "true");
    const shackle = document.createElementNS("http://www.w3.org/2000/svg", "path");
    shackle.setAttribute("d", "M4.5 7V5a3.5 3.5 0 0 1 7 0v2");
    const body = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    body.setAttribute("x", "3");
    body.setAttribute("y", "7");
    body.setAttribute("width", "10");
    body.setAttribute("height", "7");
    body.setAttribute("rx", "1.5");
    lock.append(shackle, body);
    ticket.append(lock, el("span", "slot-time", formatTime(slot)));
    return ticket;
  }

  // Keep the progress markers in step with the queue position already returned
  // for the patient's appointment. Extra people collapse into a +N marker.
  function updateSeatVisual(ahead) {
    const yourSeat = queueVisual.querySelector(".your-seat");
    const sampleSeat = queueVisual.querySelector(".ahead-seat");
    const seats = Array.from(queueVisual.querySelectorAll(".ahead-seat"));
    const shownSeats = Math.min(ahead, 2);

    while (seats.length < shownSeats && sampleSeat) {
      const seat = sampleSeat.cloneNode(true);
      queueVisual.insertBefore(seat, yourSeat);
      seats.push(seat);
    }
    seats.forEach(function (seat, index) {
      seat.hidden = index >= shownSeats;
    });

    const more = queueVisual.querySelector(".seat-more");
    if (ahead > 2) {
      const marker = more || el("span", "seat-more");
      marker.textContent = "+" + (ahead - 2);
      marker.setAttribute("aria-label", (ahead - 2) + " more people ahead");
      queueVisual.insertBefore(marker, yourSeat);
    } else if (more) {
      more.remove();
    }

    queueVisual.setAttribute(
      "aria-label",
      ahead + (ahead === 1 ? " person ahead of you" : " people ahead of you") + ", followed by your place"
    );
  }

  function updateQueueHero(upcoming, positions) {
    const called = upcoming.find(function (appointment) {
      return appointment.status === "With doctor";
    });

    if (called) {
      const doctor = doctors.find(function (item) {
        return item.id === called.doctor_id;
      });
      const doctorName = doctor ? doctor.name : "Your doctor";
      queueHero.hidden = false;
      queueHero.classList.add("is-called");
      queueEyebrow.textContent = "Your turn";
      queueTitle.textContent = "Please go in";
      calledDoctor.textContent = doctorName + ", Room 1";
      yourToken.textContent = called.token || clinicToken(called.doctor_id, called.slot);
      calledDetails.hidden = false;
      nowServingDisplay.hidden = true;
      queuePeople.hidden = true;
      queueWait.hidden = true;
      document.querySelector(".queue-count").hidden = true;
      document.querySelector(".wait-explainer").hidden = true;
      queueVisual.setAttribute("aria-label", "Your place is highlighted. The earlier queue markers have passed.");

      // The appointments endpoint is scoped to this signed-in patient, so
      // this polite announcement updates only this person's own screen.
      if (announcedCallId !== called.id) {
        queueAnnouncement.textContent = "Your turn has arrived. Please go in to Room 1 to see " + doctorName + ".";
        announcedCallId = called.id;
      }
      return;
    }

    announcedCallId = null;
    queueAnnouncement.textContent = "";
    queueHero.classList.remove("is-called");
    queueEyebrow.textContent = "Your visit";
    queueTitle.textContent = "Your place in the queue";
    calledDetails.hidden = true;
    nowServingDisplay.hidden = false;
    queuePeople.hidden = false;
    queueWait.hidden = false;
    document.querySelector(".queue-count").hidden = false;
    document.querySelector(".wait-explainer").hidden = false;

    const checkedIn = upcoming.find(function (appointment) {
      return appointment.status === "Checked-in";
    });
    queueHero.hidden = !checkedIn;
    const checkedInPosition = checkedIn ? positions[checkedIn.id] : null;
    if (checkedIn) {
      yourToken.textContent = (checkedInPosition && checkedInPosition.token) ||
        checkedIn.token || clinicToken(checkedIn.doctor_id, checkedIn.slot);
      nowServingToken.textContent = (checkedInPosition && checkedInPosition.now_serving) || "—";
    }
    if (checkedInPosition && typeof checkedInPosition.ahead === "number") {
      const ahead = checkedInPosition.ahead;
      updateSeatVisual(ahead);
      queuePeople.textContent = ahead === 0
        ? "You're next in line"
        : ahead + " " + (ahead === 1 ? "person" : "people") + " ahead";
      queueWait.textContent = ahead === 0
        ? "Please be ready"
        : "about " + (ahead * 15) + " min";
    } else {
      queuePeople.textContent = "Check in to see your place";
      queueWait.textContent = "Your place appears after check-in";
    }
  }

  // ---------- booking ----------

  async function loadSlots() {
    selectedSlot = null;
    summaryTime.textContent = "Choose a time";
    updateBookButton();

    const doctorId = doctorSelect.value;
    const date = dateInput.value;

    if (!doctorId || !date) {
      slotsBox.replaceChildren(el("p", "muted", "Choose a doctor and date."));
      return;
    }
    if (date < todayString()) {
      slotsBox.replaceChildren(el("p", "muted", "Choose today or a later date."));
      return;
    }

    const mine = ++slotsRequest;
    slotsBox.replaceChildren(el("p", "muted", "Loading times…"));

    try {
      const data = await api(
        "/doctors/" + doctorId + "/slots?appointment_date=" + encodeURIComponent(date)
      );
      if (mine !== slotsRequest) {
        return;
      }

      const availableSlots = new Set(data.slots);
      let slots = data.slots;
      if (date === todayString()) {
        const now = nowHHMM();
        slots = slots.filter(function (slot) {
          return slot > now;
        });
      }

      const chips = clinicSlots().map(function (slot) {
        if (!availableSlots.has(slot) || (date === todayString() && slot <= nowHHMM())) {
          return unavailableSlot(slot);
        }
        const wrapper = el("div", "slot");
        const input = el("input");
        input.type = "radio";
        input.name = "slot";
        input.value = slot;
        input.id = "slot-" + slot.replace(":", "");
        input.addEventListener("change", function () {
          selectedSlot = slot;
          summaryTime.textContent = formatTime(slot);
          updateBookButton();
        });
        const label = el("label", "", formatTime(slot));
        label.htmlFor = input.id;
        wrapper.append(input, label);
        return wrapper;
      });
      if (slots.length === 0) {
        chips.push(el("p", "slot-notice", "No available times on this day. Choose another day."));
      }
      slotsBox.replaceChildren(...chips);
    } catch (error) {
      if (mine !== slotsRequest) {
        return;
      }
      if (error.status === 401) {
        goToLogin();
        return;
      }
      slotsBox.replaceChildren(el("p", "muted", readableError(error)));
    }
  }

  bookForm.addEventListener("submit", async function (event) {
    event.preventDefault();
    if (!selectedSlot) {
      return;
    }
    hideMessage(bookMessage);
    bookButton.disabled = true;
    bookButton.textContent = "Booking…";

    try {
      const result = await api("/appointments", {
        method: "POST",
        body: JSON.stringify({
          doctor_id: Number(doctorSelect.value),
          appointment_date: dateInput.value,
          slot: selectedSlot,
          patient_name: nameInput.value.trim(),
        }),
      });
      try {
        localStorage.setItem(NAME_KEY, nameInput.value.trim());
      } catch (e) {
        /* remembering the name is only a convenience */
      }
      showMessage(
        listMessage,
        "Booked for " + formatDate(result.appointment_date) + " at " + formatTime(result.slot) + ".",
        "success"
      );
      await Promise.all([loadSlots(), loadAppointments()]);
      bookingDisclosure.open = false;
    } catch (error) {
      if (error.status === 401) {
        goToLogin();
        return;
      }
      showMessage(bookMessage, readableError(error));
      if (error.status === 409) {
        loadSlots(); // someone else just took it: show the fresh list
      }
    } finally {
      bookButton.textContent = "Book appointment";
      updateBookButton();
    }
  });

  doctorSelect.addEventListener("change", function () {
    hideMessage(bookMessage);
    updateDoctorSelection();
    loadSlots();
  });

  dateInput.addEventListener("change", function () {
    hideMessage(bookMessage);
    updateDaySelection();
    loadSlots();
  });

  bookingDisclosure.addEventListener("toggle", function () {
    const isOpen = bookingDisclosure.open;
    document.body.classList.toggle("booking-open", isOpen);
    bookingToggleLabel.textContent = isOpen ? "Close booking" : "Book another visit";
    [
      document.querySelector(".topbar"),
      pageMessage,
      queueHero,
      document.getElementById("queue-announcement"),
      document.querySelector(".appointments-section"),
    ].forEach(function (node) {
      node.inert = isOpen;
    });
    if (isOpen) {
      document.getElementById("book-title").focus();
    } else {
      bookingDisclosure.querySelector("summary").focus();
    }
  });

  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape" && bookingDisclosure.open) {
      bookingDisclosure.open = false;
    }
  });

  // ---------- my appointments ----------

  function queueText(position) {
    if (!position || position.ahead === null || position.ahead === undefined) {
      return null;
    }
    if (position.ahead === 0) {
      return "You're next in line.";
    }
    const people = position.ahead === 1 ? "person" : "people";
    return "You're " + ordinal(position.position) + " in line · " + position.ahead + " " + people + " ahead.";
  }

  function renderAppointment(appointment, position) {
    const doctor = doctors.find(function (d) {
      return d.id === appointment.doctor_id;
    });

    const card = el("article", "appt");
    const top = el("div", "appt-top");

    const info = el("div");
    info.append(
      el(
        "div",
        "appt-title",
        doctor
          ? doctor.name + (doctor.specialty ? ", " + doctor.specialty : "")
          : "Doctor"
      ),
      el(
        "p",
        "muted",
        formatDate(appointment.appointment_date).replace(",", "") + ", " + formatTime(appointment.slot)
      )
    );

    const badgeClass = "badge " + appointment.status.toLowerCase().replace(/\s+/g, "-");
    const badge = el("span", badgeClass);
    if (appointment.status === "Checked-in") {
      const clock = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      clock.setAttribute("viewBox", "0 0 16 16");
      clock.setAttribute("aria-hidden", "true");
      const face = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      face.setAttribute("cx", "8");
      face.setAttribute("cy", "8");
      face.setAttribute("r", "6");
      const hands = document.createElementNS("http://www.w3.org/2000/svg", "path");
      hands.setAttribute("d", "M8 4.5v3.8l2.5 1.4");
      clock.append(face, hands);
      badge.append(clock, document.createTextNode("Checked in"));
    } else {
      badge.textContent = appointment.status;
    }
    top.append(info, badge);
    card.append(top);

    if (appointment.status === "With doctor") {
      card.append(el("p", "queue-note", "You're with the doctor now."));
    }

    if (appointment.status === "Booked") {
      card.append(el("p", "queue-note", "Check in at reception when you arrive to join the queue."));
    }

    if (appointment.status === "Booked") {
      const actions = el("div", "appt-actions");
      const cancelButton = el("button", "secondary small", "Cancel appointment");
      cancelButton.type = "button";

      cancelButton.addEventListener("click", function () {
        confirmingId = appointment.id;
        const yes = el("button", "danger small", "Yes, cancel");
        yes.type = "button";
        const keep = el("button", "secondary small", "Keep it");
        keep.type = "button";

        keep.addEventListener("click", function () {
          confirmingId = null;
          actions.replaceChildren(cancelButton);
        });

        yes.addEventListener("click", async function () {
          yes.disabled = true;
          yes.textContent = "Cancelling…";
          hideMessage(listMessage);
          try {
            await api("/appointments/" + appointment.id, { method: "DELETE" });
            confirmingId = null;
            showMessage(listMessage, "Appointment cancelled.", "success");
          } catch (error) {
            confirmingId = null;
            if (error.status === 401) {
              goToLogin();
              return;
            }
            showMessage(listMessage, readableError(error));
          }
          await Promise.all([loadAppointments(), loadSlots()]);
        });

        actions.replaceChildren(el("span", "muted", "Cancel this appointment?"), yes, keep);
      });

      actions.append(cancelButton);
      card.append(actions);
    }
    return card;
  }

  async function loadAppointments() {
    try {
      const list = await api("/appointments");
      list.sort(function (a, b) {
        return (a.appointment_date + a.slot).localeCompare(b.appointment_date + b.slot);
      });

      const upcoming = list.filter(function (a) {
        return UPCOMING.includes(a.status);
      });
      const past = list
        .filter(function (a) {
          return !UPCOMING.includes(a.status);
        })
        .reverse();

      const positions = {};
      await Promise.all(
        upcoming
          .filter(function (a) {
            return a.status === "Checked-in";
          })
          .map(async function (a) {
            try {
              positions[a.id] = await api("/appointments/" + a.id + "/position");
            } catch (e) {
              /* no position to show right now */
            }
          })
      );

      updateQueueHero(upcoming, positions);
      queueUpdated.textContent = "Updated just now · refreshes every 10 sec";

      if (upcoming.length === 0) {
        upcomingBox.replaceChildren(el("p", "muted", "No upcoming appointments. Book one above."));
      } else {
        upcomingBox.replaceChildren(
          ...upcoming.map(function (a) {
            return renderAppointment(a, positions[a.id]);
          })
        );
      }

      pastTitle.hidden = past.length === 0;
      pastBox.replaceChildren(
        ...past.map(function (a) {
          return renderAppointment(a, null);
        })
      );

      if (!initialAppointmentsLoaded) {
        initialAppointmentsLoaded = true;
        if (upcoming.length === 0) {
          bookingDisclosure.open = true;
        }
      }
    } catch (error) {
      if (error.status === 401) {
        goToLogin();
        return;
      }
      queueUpdated.textContent = "Couldn't refresh just now · retrying";
      showMessage(listMessage, readableError(error));
    }
  }

  // Refresh the list every few seconds so "people ahead" stays current,
  // but never while the person is answering "Cancel this appointment?".
  function startRefresh() {
    setInterval(function () {
      if (!document.hidden && confirmingId === null) {
        loadAppointments();
      }
    }, REFRESH_MS);

    document.addEventListener("visibilitychange", function () {
      if (!document.hidden && confirmingId === null) {
        loadAppointments();
      }
    });
  }

  logoutButton.addEventListener("click", goToLogin);

  // ---------- start ----------

  async function init() {
    if (!getToken()) {
      goToLogin();
      return;
    }
    try {
      const me = await api("/me");
      if (me.role !== "patient") {
        window.location.href = "index.html";
        return;
      }

      doctors = await api("/doctors");
      const doctorPlaceholder = el("option", "", "Choose a doctor");
      doctorPlaceholder.value = "";
      doctorSelect.replaceChildren(
        doctorPlaceholder,
        ...doctors.map(function (d) {
          const option = el("option", "", d.name + " · " + d.specialty);
          option.value = String(d.id);
          return option;
        })
      );
      renderDoctorOptions();

      dateInput.min = todayString();
      dateInput.value = todayString();
      renderDayOptions();
      try {
        nameInput.value = localStorage.getItem(NAME_KEY) || "";
      } catch (e) {
        nameInput.value = "";
      }

      content.hidden = false;
      await Promise.all([loadSlots(), loadAppointments()]);
      startRefresh();
    } catch (error) {
      if (error.status === 401) {
        goToLogin();
        return;
      }
      showMessage(pageMessage, readableError(error));
    }
  }

  init();
})();
