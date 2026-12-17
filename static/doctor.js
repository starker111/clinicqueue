// Behaviour of the doctor page: my waiting patients, who is with me now,
// and the two things a doctor may do: call a patient in, and mark a visit done.
// Which patients a doctor may see, and which moves are allowed, are decided in main.py.
(function () {
  const REFRESH_MS = 10000;

  // A doctor can only do these two things. The backend refuses anything else.
  const ACTIONS = {
    "Checked-in": { label: "Call in", status: "With doctor", primary: true },
    "With doctor": { label: "Mark done", status: "Done", primary: true, confirm: "Finish this visit?" },
  };

  const content = document.getElementById("content");
  const pageMessage = document.getElementById("page-message");
  const logoutButton = document.getElementById("logout");
  const doctorName = document.getElementById("doctor-name");
  const doctorSpecialty = document.getElementById("doctor-specialty");
  const dayInput = document.getElementById("day");
  const summary = document.getElementById("summary");
  const listMessage = document.getElementById("list-message");
  const nowBox = document.getElementById("now");
  const nextBox = document.getElementById("next");
  const waitingBox = document.getElementById("waiting");
  const arrivingBox = document.getElementById("arriving");
  const finishedBox = document.getElementById("finished");
  const waitingTitle = document.getElementById("waiting-title");
  const arrivingTitle = document.getElementById("arriving-title");
  const finishedTitle = document.getElementById("finished-title");

  let doctorId = null;
  let loadRequest = 0; // ignore an old answer if the date changed meanwhile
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
    try {
      await api("/appointments/" + appointmentId + "/status", {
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
  }

  function renderAction(appointment) {
    const action = ACTIONS[appointment.status];
    const side = el("div", "row-side");
    if (!action) {
      return side;
    }

    function showButton() {
      const button = el("button", (action.primary ? "primary" : "secondary") + " small", action.label);
      button.type = "button";
      button.addEventListener("click", function () {
        if (action.confirm) {
          askToConfirm();
        } else {
          button.disabled = true;
          setStatus(appointment.id, action.status);
        }
      });
      side.replaceChildren(button);
    }

    function askToConfirm() {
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
        showButton();
      });
      side.replaceChildren(el("span", "muted", action.confirm), yes, keep);
    }

    showButton();
    return side;
  }

  // ---------- drawing the page ----------

  function renderRow(appointment, options) {
    options = options || {};
    const row = el("div", "row" + (options.next ? " next-up" : ""));

    const main = el("div", "row-main");
    const name = el("div", "row-name");
    if (options.position) {
      name.append(el("span", "position", String(options.position)));
    }
    name.append(document.createTextNode(appointment.patient_name));
    if (options.next) {
      name.append(el("span", "tag-next", "Next"));
    }
    if (options.late) {
      name.append(el("span", "tag-late", "Late"));
    }
    main.append(name, el("div", "muted", formatTime(appointment.slot)));

    const side = el("div", "row-side");
    side.append(el("span", badgeClass(appointment.status), appointment.status));
    row.append(main, side);

    if (ACTIONS[appointment.status]) {
      row.append(renderAction(appointment));
    }
    return row;
  }

  function fill(box, rows, emptyText) {
    if (rows.length === 0) {
      box.replaceChildren(el("p", "muted", emptyText));
    } else {
      box.replaceChildren(...rows);
    }
  }

  function countStatus(list, status) {
    return list.filter(function (a) {
      return a.status === status;
    }).length;
  }

  function bySlot(a, b) {
    return a.slot.localeCompare(b.slot);
  }

  function firstName(name) {
    return String(name || "Patient").trim().split(/\s+/)[0];
  }

  function tokenLabel(item) {
    return item.token || clinicToken(doctorId, item.slot);
  }

  function renderWaitingItem(item, index) {
    const row = el("div", "doctor-queue-item" + (index === 0 ? " is-next" : ""));
    row.append(el("span", "doctor-token-small", tokenLabel(item)));
    const details = el("div", "doctor-queue-details");
    details.append(el("strong", "", firstName(item.patient_name)), el("span", "", formatTime(item.slot)));
    row.append(details);
    if (index === 0) row.append(el("span", "doctor-next-mark", "Next"));
    if (item.late) row.append(el("span", "tag-late", "Late"));
    return row;
  }

  function renderNext(item) {
    if (!item) {
      fill(nextBox, [], "No patients waiting right now.");
      return;
    }
    const card = el("div", "next-patient-content");
    card.append(el("span", "next-token", tokenLabel(item)));
    card.append(el("h3", "next-patient-name", firstName(item.patient_name)));
    card.append(el("p", "next-appointment-time", "Appointment " + formatTime(item.slot)));
    const appointment = {
      id: item.id,
      slot: item.slot,
      patient_name: item.patient_name,
      status: "Checked-in",
    };
    const action = renderAction(appointment);
    action.classList.add("next-patient-action");
    card.append(action);
    nextBox.replaceChildren(card);
  }

  async function load() {
    const date = dayInput.value;
    if (!date || doctorId === null) {
      return;
    }
    const mine = ++loadRequest;

    try {
      const results = await Promise.all([
        api("/appointments"),
        api("/queue?doctor_id=" + doctorId + "&appointment_date=" + encodeURIComponent(date)),
      ]);
      if (mine !== loadRequest) {
        return;
      }

      const day = results[0]
        .filter(function (a) {
          return a.appointment_date === date;
        })
        .sort(bySlot);
      const queue = results[1];

      const withMe = day.filter(function (a) {
        return a.status === "With doctor";
      });
      const arriving = day.filter(function (a) {
        return a.status === "Booked";
      });
      const finished = day.filter(function (a) {
        return a.status === "Done" || a.status === "No-show";
      });

      summary.textContent =
        countStatus(day, "Checked-in") + " waiting · " +
        countStatus(day, "With doctor") + " with you · " +
        countStatus(day, "Booked") + " still to arrive · " +
        countStatus(day, "Done") + " done";

      fill(
        nowBox,
        withMe.map(function (a) {
          return renderRow(a);
        }),
        "No one is with you right now."
      );

      waitingTitle.textContent = "Waiting (" + queue.length + ")";
      renderNext(queue[0]);
      fill(
        waitingBox,
        queue.map(renderWaitingItem),
        "Nobody is waiting."
      );

      arrivingTitle.textContent = "Still to arrive (" + arriving.length + ")";
      fill(
        arrivingBox,
        arriving.map(function (a) {
          return renderRow(a);
        }),
        "Everyone booked has arrived."
      );

      finishedTitle.textContent = "Finished (" + finished.length + ")";
      fill(
        finishedBox,
        finished.map(function (a) {
          return renderRow(a);
        }),
        "No finished visits yet."
      );
    } catch (error) {
      if (error.status === 401) {
        goToLogin();
        return;
      }
      showMessage(listMessage, readableError(error));
    }
  }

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
      if (me.role !== "doctor") {
        window.location.href = "index.html";
        return;
      }
      if (me.doctor_id === null || me.doctor_id === undefined) {
        showMessage(pageMessage, "This account isn't linked to a doctor yet. Ask the clinic to set it up.");
        return;
      }
      doctorId = me.doctor_id;

      const doctors = await api("/doctors");
      const mine = doctors.find(function (d) {
        return d.id === doctorId;
      });
      doctorName.textContent = mine ? mine.name : "Doctor";
      doctorSpecialty.textContent = mine ? mine.specialty : "";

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
