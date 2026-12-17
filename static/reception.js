// Behaviour of the front desk page: see each doctor's waiting room and schedule,
// check people in, call them in, mark no-shows, and add walk-ins.
// The rules (who may move to which status, late arrivals, queue order) live in main.py.
(function () {
  const REFRESH_MS = 10000;

  // What the receptionist can do from each status. The backend decides if a move is allowed.
  const ACTIONS = {
    "Booked": [
      { label: "Check in", status: "Checked-in", primary: true },
      { label: "No-show", status: "No-show", confirm: "Mark as no-show?" },
    ],
    "Checked-in": [{ label: "Call in", status: "With doctor", primary: true }],
    "With doctor": [{ label: "Mark done", status: "Done", primary: true }],
  };

  const content = document.getElementById("content");
  const pageMessage = document.getElementById("page-message");
  const logoutButton = document.getElementById("logout");
  const walkinForm = document.getElementById("walkin-form");
  const walkinDoctor = document.getElementById("walkin-doctor");
  const walkinName = document.getElementById("walkin-name");
  const walkinMessage = document.getElementById("walkin-message");
  const walkinButton = document.getElementById("walkin-submit");
  const walkinToggle = document.getElementById("walkin-toggle");
  const walkinPanel = document.getElementById("walkin-panel");
  const walkinClose = document.getElementById("walkin-close");
  const dayInput = document.getElementById("day");
  const summary = document.getElementById("summary");
  const listMessage = document.getElementById("list-message");
  const doctorsBox = document.getElementById("doctors");

  let doctors = [];
  let loadRequest = 0; // lets us ignore an old answer if the date changed meanwhile
  let confirmingId = null; // the row whose "Are you sure?" is open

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

  function badgeClass(status) {
    return "badge " + status.toLowerCase().replace(/\s+/g, "-");
  }

  // ---------- changing a status ----------

  async function setStatus(appointmentId, status) {
    hideMessage(listMessage);
    let result = null;
    try {
      result = await api("/appointments/" + appointmentId + "/status", {
        method: "PATCH",
        body: JSON.stringify({ status: status }),
      });
    } catch (error) {
      if (error.status === 401) {
        goToLogin();
        return;
      }
      showMessage(listMessage, readableError(error));
    }
    confirmingId = null;
    await load();
    if (result && result.rescheduled) {
      showMessage(
        listMessage,
        "Late arrival moved from " + formatTime(result.previous_slot) + " to " +
          formatTime(result.slot) + " (" + result.token + ") and placed after the current queue.",
        "success"
      );
    }
  }

  function renderActions(appointment) {
    const side = el("div", "row-side");
    const list = ACTIONS[appointment.status] || [];

    function showButtons() {
      side.replaceChildren(
        ...list.map(function (action) {
          const button = el("button", (action.primary ? "primary" : "secondary") + " small", action.label);
          button.type = "button";
          button.addEventListener("click", function () {
            if (action.confirm) {
              askToConfirm(action);
            } else {
              button.disabled = true;
              setStatus(appointment.id, action.status);
            }
          });
          return button;
        })
      );
    }

    function askToConfirm(action) {
      confirmingId = appointment.id;
      const yes = el("button", "danger small", "Yes");
      yes.type = "button";
      const keep = el("button", "secondary small", "Keep");
      keep.type = "button";
      yes.addEventListener("click", function () {
        yes.disabled = true;
        setStatus(appointment.id, action.status);
      });
      keep.addEventListener("click", function () {
        confirmingId = null;
        showButtons();
      });
      side.replaceChildren(el("span", "muted", action.confirm), yes, keep);
    }

    showButtons();
    return side;
  }

  // ---------- drawing the page ----------

  function ticketToken(appointment) {
    return appointment.token || clinicToken(appointment.doctor_id, appointment.slot);
  }

  function renderTicket(appointment, late) {
    const ticket = el("article", "desk-ticket");
    const top = el("div", "ticket-top");
    top.append(
      el("strong", "ticket-token", ticketToken(appointment)),
      el("time", "ticket-time", formatTime(appointment.slot))
    );

    const patient = el("div", "ticket-patient");
    const firstName = (appointment.patient_name || "Patient").trim().split(/\s+/)[0] || "Patient";
    patient.append(el("strong", "ticket-first-name", firstName));
    if (late) {
      patient.append(el("span", "tag-late", "Late"));
    }
    ticket.append(top, patient);

    if ((ACTIONS[appointment.status] || []).length > 0) {
      ticket.append(renderActions(appointment));
    } else {
      ticket.append(el("span", badgeClass(appointment.status), appointment.status));
    }
    return ticket;
  }

  function renderLaneSection(title, items, renderItem, emptyText) {
    const section = el("section", "lane-section");
    const heading = el("div", "lane-section-heading");
    heading.append(el("h3", "sub-head", title), el("span", "lane-count", String(items.length)));
    section.append(heading);
    if (items.length === 0) {
      section.append(el("p", "lane-empty", emptyText));
    } else {
      items.forEach(function (item) {
        section.append(renderItem(item));
      });
    }
    return section;
  }

  function renderDoctor(doctor, appointments, queue) {
    const card = el("section", "doctor-lane");
    const heading = el("header", "doctor-lane-heading");
    heading.append(
      el("div", "doctor-lane-name", doctor.name),
      el("p", "doctor-lane-specialty", doctor.specialty)
    );
    card.append(heading);

    const waiting = queue.map(function (item) {
      const asAppointment = {
        id: item.id,
        doctor_id: doctor.id,
        slot: item.slot,
        patient_name: item.patient_name,
        status: "Checked-in",
        token: item.token,
      };
      return { appointment: asAppointment, late: item.late };
    });

    const withDoctor = appointments
      .filter(function (appointment) { return appointment.status === "With doctor"; })
      .sort(function (a, b) { return a.slot.localeCompare(b.slot); });
    const arriving = appointments
      .filter(function (appointment) { return appointment.status === "Booked"; })
      .sort(function (a, b) { return a.slot.localeCompare(b.slot); });
    const completed = appointments
      .filter(function (appointment) { return appointment.status === "Done" || appointment.status === "No-show"; })
      .sort(function (a, b) { return a.slot.localeCompare(b.slot); });

    card.append(
      renderLaneSection(
        "Waiting",
        waiting,
        function (item) { return renderTicket(item.appointment, item.late); },
        "No one waiting right now."
      ),
      renderLaneSection(
        "With doctor",
        withDoctor,
        function (appointment) { return renderTicket(appointment, false); },
        "No visits in progress."
      ),
      renderLaneSection(
        "Arriving later",
        arriving,
        function (appointment) { return renderTicket(appointment, false); },
        "No more arrivals scheduled."
      )
    );

    if (completed.length > 0) {
      const archive = el("details", "lane-completed");
      const archiveHeading = el("summary", "", "Completed / no-show (" + completed.length + ")");
      archive.append(archiveHeading);
      completed.forEach(function (appointment) {
        archive.append(renderTicket(appointment, false));
      });
      card.append(archive);
    }
    return card;
  }

  function countStatus(list, status) {
    return list.filter(function (a) {
      return a.status === status;
    }).length;
  }

  async function load() {
    const date = dayInput.value;
    if (!date) {
      return;
    }
    const mine = ++loadRequest;

    try {
      const results = await Promise.all(
        [api("/appointments")].concat(
          doctors.map(function (d) {
            return api(
              "/queue?doctor_id=" + d.id + "&appointment_date=" + encodeURIComponent(date)
            );
          })
        )
      );
      if (mine !== loadRequest) {
        return;
      }

      const day = results[0].filter(function (a) {
        return a.appointment_date === date;
      });

      summary.textContent =
        countStatus(day, "Booked") + " booked · " +
        countStatus(day, "Checked-in") + " waiting · " +
        countStatus(day, "With doctor") + " with doctor · " +
        countStatus(day, "Done") + " done · " +
        countStatus(day, "No-show") + " no-show";

      doctorsBox.replaceChildren(
        ...doctors.map(function (doctor, index) {
          const forDoctor = day.filter(function (a) {
            return a.doctor_id === doctor.id;
          });
          return renderDoctor(doctor, forDoctor, results[index + 1]);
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

  // ---------- walk-ins ----------

  walkinForm.addEventListener("submit", async function (event) {
    event.preventDefault();
    hideMessage(walkinMessage);
    walkinButton.disabled = true;
    walkinButton.textContent = "Adding…";

    try {
      const result = await api("/walk-ins", {
        method: "POST",
        body: JSON.stringify({
          doctor_id: Number(walkinDoctor.value),
          patient_name: walkinName.value.trim(),
        }),
      });
      showMessage(
        walkinMessage,
        walkinName.value.trim() + " added after the current queue at " +
          formatTime(result.slot) + " (" + result.token + ").",
        "success"
      );
      walkinName.value = "";
      dayInput.value = todayString(); // walk-ins always join today's queue
      await load();
    } catch (error) {
      if (error.status === 401) {
        goToLogin();
        return;
      }
      showMessage(walkinMessage, readableError(error));
    } finally {
      walkinButton.disabled = false;
      walkinButton.textContent = "Add to today's queue";
    }
  });

  walkinToggle.addEventListener("click", function () {
    const open = walkinPanel.hidden;
    walkinPanel.hidden = !open;
    walkinToggle.setAttribute("aria-expanded", String(open));
    if (open) {
      walkinDoctor.focus();
    }
  });

  walkinClose.addEventListener("click", function () {
    walkinPanel.hidden = true;
    walkinToggle.setAttribute("aria-expanded", "false");
    walkinToggle.focus();
  });

  dayInput.addEventListener("change", function () {
    hideMessage(listMessage);
    load();
  });

  // Refresh every few seconds, but not while a "Yes / Keep" question is open
  // and not while the tab is hidden.
  function startRefresh() {
    setInterval(function () {
      if (!document.hidden && confirmingId === null) {
        load();
      }
    }, REFRESH_MS);

    document.addEventListener("visibilitychange", function () {
      if (!document.hidden && confirmingId === null) {
        load();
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
      if (me.role !== "receptionist") {
        window.location.href = "index.html";
        return;
      }

      doctors = await api("/doctors");
      walkinDoctor.replaceChildren(
        ...doctors.map(function (d) {
          const option = el("option", "", d.name + " · " + d.specialty);
          option.value = String(d.id);
          return option;
        })
      );

      dayInput.value = todayString();
      content.hidden = false;
      await load();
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
