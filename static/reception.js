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

  function renderRow(appointment, position, late) {
    const row = el("div", "row");

    const main = el("div", "row-main");
    const name = el("div", "row-name");
    if (position) {
      name.append(el("span", "position", String(position)));
    }
    name.append(document.createTextNode(appointment.patient_name));
    if (late) {
      name.append(el("span", "tag-late", "Late"));
    }
    main.append(name, el("div", "muted", formatTime(appointment.slot)));

    const side = el("div", "row-side");
    side.append(el("span", badgeClass(appointment.status), appointment.status));
    row.append(main, side);

    if ((ACTIONS[appointment.status] || []).length > 0) {
      row.append(renderActions(appointment));
    }
    return row;
  }

  function renderDoctor(doctor, appointments, queue) {
    const card = el("section", "panel doctor-card");
    card.append(el("h2", "", doctor.name), el("p", "muted", doctor.specialty));

    card.append(el("h3", "sub-head", "Waiting (" + queue.length + ")"));
    if (queue.length === 0) {
      card.append(el("p", "muted", "Nobody is waiting."));
    }
    queue.forEach(function (item) {
      const asAppointment = {
        id: item.id,
        slot: item.slot,
        patient_name: item.patient_name,
        status: "Checked-in",
      };
      card.append(renderRow(asAppointment, item.position, item.late));
    });

    const others = appointments
      .filter(function (a) {
        return a.status !== "Checked-in";
      })
      .sort(function (a, b) {
        return a.slot.localeCompare(b.slot);
      });

    card.append(el("h3", "sub-head", "Schedule"));
    if (others.length === 0) {
      card.append(el("p", "muted", "Nothing else booked for this day."));
    }
    others.forEach(function (a) {
      card.append(renderRow(a, null, false));
    });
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
        walkinName.value.trim() + " added to the queue (slot " + formatTime(result.slot) + ").",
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