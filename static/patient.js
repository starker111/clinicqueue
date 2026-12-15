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
  const listMessage = document.getElementById("list-message");
  const upcomingBox = document.getElementById("upcoming");
  const pastBox = document.getElementById("past");
  const pastTitle = document.getElementById("past-title");

  let doctors = [];
  let selectedSlot = null;
  let slotsRequest = 0; // lets us ignore an old answer if the person changed their choice
  let confirmingId = null; // the appointment whose "Are you sure?" is open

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

  // ---------- booking ----------

  async function loadSlots() {
    selectedSlot = null;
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

      let slots = data.slots;
      if (date === todayString()) {
        const now = nowHHMM();
        slots = slots.filter(function (slot) {
          return slot > now;
        });
      }

      if (slots.length === 0) {
        slotsBox.replaceChildren(el("p", "muted", "No free times on this day. Try another date."));
        return;
      }

      const chips = slots.map(function (slot) {
        const wrapper = el("div", "slot");
        const input = el("input");
        input.type = "radio";
        input.name = "slot";
        input.value = slot;
        input.id = "slot-" + slot.replace(":", "");
        input.addEventListener("change", function () {
          selectedSlot = slot;
          updateBookButton();
        });
        const label = el("label", "", formatTime(slot));
        label.htmlFor = input.id;
        wrapper.append(input, label);
        return wrapper;
      });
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
        bookMessage,
        "Booked for " + formatDate(result.appointment_date) + " at " + formatTime(result.slot) + ".",
        "success"
      );
      await Promise.all([loadSlots(), loadAppointments()]);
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
    loadSlots();
  });

  dateInput.addEventListener("change", function () {
    hideMessage(bookMessage);
    loadSlots();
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
      el("div", "appt-title", doctor ? doctor.name : "Doctor"),
      el(
        "p",
        "muted",
        formatDate(appointment.appointment_date) + " · " + formatTime(appointment.slot)
      ),
      el("p", "muted", "For " + appointment.patient_name)
    );

    const badgeClass = "badge " + appointment.status.toLowerCase().replace(/\s+/g, "-");
    top.append(info, el("span", badgeClass, appointment.status));
    card.append(top);

    if (appointment.status === "Checked-in") {
      const text = queueText(position);
      if (text) {
        card.append(el("p", "queue-note", text));
      }
    }
    if (appointment.status === "With doctor") {
      card.append(el("p", "queue-note", "You're with the doctor now."));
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
    } catch (error) {
      if (error.status === 401) {
        goToLogin();
        return;
      }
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
      doctorSelect.replaceChildren(
        ...doctors.map(function (d) {
          const option = el("option", "", d.name + " · " + d.specialty);
          option.value = String(d.id);
          return option;
        })
      );

      dateInput.min = todayString();
      dateInput.value = todayString();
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