(() => {
  const SESSION_KEY = "pkt_mail_session";
  const state = {
    slots: [],
    ptConnected: false,
    mailDomain: "binus.ac.id",
    floorFilter: "ALL",
    search: "",
    sessionToken: localStorage.getItem(SESSION_KEY) || "",
    activeSlot: null,
    selectedDevice: null,
    mails: [],
    currentMail: null,
    openGroups: new Set(),
  };

  const statAvail = document.getElementById("stat-available");
  const statTotal = document.getElementById("stat-total");
  const statQueue = document.getElementById("stat-queue");
  const statFile = document.getElementById("stat-file");

  const workspaceSec = document.getElementById("workspace-section");
  const activePcTitle = document.getElementById("active-pc-title");
  const activePcMeta = document.getElementById("active-pc-meta");
  const logoutBtn = document.getElementById("logout-btn");

  const composeForm = document.getElementById("compose-form");
  const composeTo = document.getElementById("compose-to");
  const composeSubject = document.getElementById("compose-subject");
  const composeBody = document.getElementById("compose-body");
  const sendBtn = document.getElementById("send-btn");
  const composeStatus = document.getElementById("compose-status");

  const inboxCount = document.getElementById("inbox-count");
  const inboxStatus = document.getElementById("inbox-status");
  const inboxList = document.getElementById("inbox-list");
  const refreshInboxBtn = document.getElementById("refresh-inbox-btn");

  const searchForm = document.getElementById("search-form");
  const slotSearch = document.getElementById("slot-search");
  const floorTabBtns = document.querySelectorAll(".tab-btn");
  const roomsContainer = document.getElementById("rooms-container");
  const activeSlotNotice = document.getElementById("active-slot-notice");
  const liveFeed = document.getElementById("live-feed");

  const loginDialog = document.getElementById("login-dialog");
  const modalDevId = document.getElementById("modal-device-id");
  const modalDevMeta = document.getElementById("modal-device-meta");
  const loginForm = document.getElementById("login-form");
  const loginEmail = document.getElementById("login-email");
  const loginName = document.getElementById("login-name");
  const loginPassword = document.getElementById("login-password");
  const togglePwdBtn = document.getElementById("toggle-password");
  const derivedUsername = document.getElementById("derived-username");
  const loginError = document.getElementById("login-error");
  const cancelLoginBtn = document.getElementById("cancel-login-btn");
  const submitLoginBtn = document.getElementById("submit-login-btn");

  const readDialog = document.getElementById("read-dialog");
  const readTitle = document.getElementById("read-title");
  const readFrom = document.getElementById("read-from");
  const readTo = document.getElementById("read-to");
  const readTime = document.getElementById("read-time");
  const readBody = document.getElementById("read-body");
  const replyMailBtn = document.getElementById("reply-mail-btn");
  const closeReadBtn = document.getElementById("close-read-btn");

  // Pointer light-dismiss fallback for browsers lacking <dialog closedby="any">
  if (!("closedBy" in HTMLDialogElement.prototype)) {
    const outside = (e, dlg) => {
      const r = dlg.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    for (const dlg of document.querySelectorAll('dialog[closedby="any"]')) {
      let pressedOutside = false;
      dlg.addEventListener("pointerdown", (e) => {
        pressedOutside = outside(e, dlg);
      });
      dlg.addEventListener("pointerup", (e) => {
        if (pressedOutside && outside(e, dlg)) {
          dlg.close();
        }
      });
    }
  }

  function deriveUser(email) {
    const clean = (email || "").trim().toLowerCase();
    const idx = clean.indexOf("@");
    return idx > 0 ? clean.slice(0, idx) : "-";
  }

  function formatTime(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  }

  async function api(path, opts = {}) {
    const headers = Object.assign({ "Content-Type": "application/json" }, opts.headers || {});
    if (state.sessionToken) {
      headers["X-Session-Token"] = state.sessionToken;
    }
    const resp = await fetch(path, Object.assign({}, opts, { headers }));
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const err = new Error(data.error || "Permintaan gagal");
      err.status = resp.status;
      throw err;
    }
    return data;
  }

  function setBridgeUI(connected, info, queueDepth) {
    state.ptConnected = Boolean(connected);
    if (typeof queueDepth === "number") {
      statQueue.textContent = String(queueDepth);
    }
    if (info && info.file_name) {
      statFile.textContent = info.file_name;
    } else if (connected) {
      statFile.textContent = "Terhubung ke PT";
    } else {
      statFile.textContent = "Menunggu PT Bridge...";
    }
  }

  function renderSlots() {
    const avail = state.slots.filter((s) => s.status === "available").length;
    statAvail.textContent = String(avail);
    statTotal.textContent = String(state.slots.length);

    const q = state.search.trim().toLowerCase();
    const filtered = state.slots.filter((s) => {
      if (state.floorFilter !== "ALL" && s.floor !== state.floorFilter) return false;
      if (!q) return true;
      return (
        s.id.toLowerCase().includes(q) ||
        s.room.toLowerCase().includes(q) ||
        s.floor.toLowerCase().includes(q) ||
        s.subnet.toLowerCase().includes(q) ||
        (s.email && s.email.toLowerCase().includes(q))
      );
    });

    roomsContainer.replaceChildren();
    if (filtered.length === 0) {
      const empty = document.createElement("p");
      empty.className = "muted";
      empty.textContent = "Tidak ada PC yang cocok dengan pencarian.";
      roomsContainer.appendChild(empty);
      return;
    }

    const groups = new Map();
    for (const slot of filtered) {
      const key = slot.floor + " - " + slot.room;
      if (!groups.has(key)) {
        groups.set(key, { title: key, subnet: slot.subnet, items: [] });
      }
      groups.get(key).items.push(slot);
    }

    for (const grp of groups.values()) {
      const readyCount = grp.items.filter((s) => s.status === "available").length;
      const totalCount = grp.items.length;

      const det = document.createElement("details");
      det.className = "room-group";
      if (q.length > 0 || state.openGroups.has(grp.title)) {
        det.open = true;
      }
      det.addEventListener("toggle", () => {
        if (q.length > 0) return;
        if (det.open) {
          state.openGroups.add(grp.title);
        } else {
          state.openGroups.delete(grp.title);
        }
      });

      const summary = document.createElement("summary");
      summary.className = "room-summary";

      const left = document.createElement("div");
      left.className = "room-summary-left";

      const titleWrap = document.createElement("div");
      titleWrap.className = "room-title-wrap";

      const titleSpan = document.createElement("span");
      titleSpan.className = "room-title";
      titleSpan.textContent = grp.title;

      const sub = document.createElement("span");
      sub.className = "room-subnet";
      sub.textContent = "Subnet " + grp.subnet;

      titleWrap.append(titleSpan, sub);
      left.appendChild(titleWrap);

      const readyPill = document.createElement("span");
      readyPill.className = "room-ready-pill " + (readyCount > 0 ? "has-ready" : "full");
      readyPill.textContent = readyCount + " / " + totalCount + " Ready";

      summary.append(left, readyPill);
      det.appendChild(summary);

      const grid = document.createElement("div");
      grid.className = "slot-grid";

      for (const slot of grp.items) {
        const isMine = state.activeSlot && state.activeSlot.id === slot.id;
        const lockedByOtherPc = Boolean(state.activeSlot && !isMine && slot.status === "available");
        const isLaptop = slot.type === "Laptop";

        const btn = document.createElement("button");
        btn.type = "button";
        btn.className =
          "pc-card " +
          (isLaptop ? "is-laptop " : "") +
          (isMine ? "mine" : slot.status) +
          (lockedByOtherPc ? " locked-other" : "");
        btn.disabled = (slot.status === "claimed" && !isMine) || lockedByOtherPc;
        if (lockedByOtherPc) {
          btn.title = "Kamu sudah terhubung ke " + state.activeSlot.id + ". Logout slot aktif dulu untuk pindah PC.";
        }

        const bezel = document.createElement("div");
        bezel.className = "pc-bezel";

        const screen = document.createElement("div");
        screen.className = "pc-screen";

        const idSpan = document.createElement("span");
        idSpan.className = "slot-id";
        idSpan.textContent = slot.id;

        const badge = document.createElement("span");
        badge.className =
          "slot-badge " + (slot.status === "available" ? "badge-free" : "badge-busy");
        badge.textContent = isMine ? "PC Saya" : slot.status === "available" ? "Ready" : "Dipakai";

        screen.append(idSpan, badge);

        const led = document.createElement("div");
        led.className = "pc-led";
        led.setAttribute("aria-hidden", "true");

        bezel.append(screen, led);
        btn.appendChild(bezel);

        if (isLaptop) {
          const lapBase = document.createElement("div");
          lapBase.className = "laptop-base";
          lapBase.setAttribute("aria-hidden", "true");
          btn.appendChild(lapBase);
        } else {
          const neck = document.createElement("div");
          neck.className = "pc-neck";
          neck.setAttribute("aria-hidden", "true");
          const base = document.createElement("div");
          base.className = "pc-base";
          base.setAttribute("aria-hidden", "true");
          btn.append(neck, base);
        }

        const cap = document.createElement("span");
        cap.className = "pc-caption";
        if (slot.status === "claimed") {
          cap.textContent = slot.email || slot.holder_name || "Aktif";
        } else {
          cap.textContent = slot.note || slot.type;
        }
        btn.appendChild(cap);

        if (slot.status === "available" && !state.activeSlot) {
          btn.addEventListener("click", () => openLoginModal(slot));
        }
        grid.appendChild(btn);
      }
      det.appendChild(grid);
      roomsContainer.appendChild(det);
    }
  }

  function renderWorkspace() {
    if (!state.activeSlot) {
      workspaceSec.hidden = true;
      if (activeSlotNotice) {
        activeSlotNotice.hidden = true;
        activeSlotNotice.textContent = "";
      }
      return;
    }
    workspaceSec.hidden = false;
    activePcTitle.textContent = state.activeSlot.id + " (" + state.activeSlot.email + ")";
    const ipPart = state.activeSlot.device_ip ? " | IP " + state.activeSlot.device_ip : "";
    activePcMeta.textContent =
      state.activeSlot.floor + " - " + state.activeSlot.room + " | " + state.activeSlot.subnet + ipPart;
    if (activeSlotNotice) {
      activeSlotNotice.hidden = false;
      activeSlotNotice.textContent =
        "Kamu aktif di " +
        state.activeSlot.id +
        " (" +
        state.activeSlot.email +
        "). Aturan 1 orang = 1 PC: klik 'Logout / Lepas PC' jika ingin pindah ke PC lain.";
    }
    renderInbox();
  }

  function renderInbox() {
    inboxCount.textContent = String(state.mails.length);
    inboxList.replaceChildren();
    if (state.mails.length === 0) {
      const li = document.createElement("li");
      li.className = "muted";
      li.textContent = "Inbox kosong. Klik 'Tarik Inbox POP3' untuk mengecek email masuk dari SRV-MAIL.";
      inboxList.appendChild(li);
      return;
    }
    for (const mail of state.mails) {
      const li = document.createElement("li");
      li.className = "inbox-item";

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "inbox-btn";

      const top = document.createElement("div");
      top.className = "inbox-top";
      const fromEl = document.createElement("span");
      fromEl.textContent = mail.from || "-";
      const dtEl = document.createElement("span");
      dtEl.textContent = [mail.date, mail.time].filter(Boolean).join(" ");
      top.append(fromEl, dtEl);

      const subj = document.createElement("div");
      subj.className = "inbox-subject";
      subj.textContent = mail.subject || "(Tanpa Subjek)";

      btn.append(top, subj);
      btn.addEventListener("click", () => openReadDialog(mail));
      li.appendChild(btn);
      inboxList.appendChild(li);
    }
  }

  function openLoginModal(slot) {
    state.selectedDevice = slot;
    modalDevId.textContent = slot.id;
    modalDevMeta.textContent = slot.floor + " - " + slot.room + " (" + slot.subnet + ")";
    loginError.textContent = "";
    derivedUsername.textContent = deriveUser(loginEmail.value);
    loginDialog.showModal();
    loginEmail.focus();
  }

  function openReadDialog(mail) {
    state.currentMail = mail;
    readTitle.textContent = mail.subject || "(Tanpa Subjek)";
    readFrom.textContent = mail.from || "-";
    readTo.textContent = mail.to || "-";
    readTime.textContent = [mail.date, mail.time].filter(Boolean).join(" ") || "-";
    readBody.textContent = mail.body || "";
    readDialog.showModal();
  }

  function appendFeedItem(ev, prepend = true) {
    const li = document.createElement("li");
    li.className = "feed-item " + (ev.kind || "");

    const msg = document.createElement("span");
    msg.textContent = ev.message || "";

    const tm = document.createElement("span");
    tm.className = "feed-time";
    tm.textContent = formatTime(ev.timestamp);

    li.append(msg, tm);
    if (prepend) {
      liveFeed.prepend(li);
    } else {
      liveFeed.appendChild(li);
    }
    while (liveFeed.children.length > 25) {
      liveFeed.removeChild(liveFeed.lastElementChild);
    }
  }

  async function refreshSlots() {
    try {
      const data = await api("/api/slots");
      state.slots = data.slots || [];
      state.mailDomain = data.mail_domain || "binus.ac.id";
      setBridgeUI(data.pt_connected, data.pt_info, null);
      renderSlots();
    } catch (_) {
      // Ignored during background refresh
    }
  }

  async function restoreSession() {
    try {
      const data = await api("/api/session");
      if (data.session_token) {
        state.sessionToken = data.session_token;
        localStorage.setItem(SESSION_KEY, state.sessionToken);
      }
      state.activeSlot = data.slot;
      renderWorkspace();
      renderSlots();
      if (state.ptConnected) {
        await pullInbox(true);
      }
    } catch (_) {
      state.sessionToken = "";
      state.activeSlot = null;
      localStorage.removeItem(SESSION_KEY);
      renderWorkspace();
      renderSlots();
    }
  }

  async function pullInbox(quiet = false) {
    if (!state.sessionToken) return;
    refreshInboxBtn.disabled = true;
    if (!quiet) inboxStatus.textContent = "Menarik inbox POP3 via Cisco...";
    try {
      const data = await api("/api/mail/receive", { method: "POST", body: "{}" });
      state.mails = data.mails || [];
      if (data.device_ip && state.activeSlot) {
        state.activeSlot.device_ip = data.device_ip;
      }
      renderWorkspace();
      inboxStatus.textContent = "Inbox terbaru dimuat (" + state.mails.length + " pesan).";
    } catch (err) {
      if (err.status === 401) {
        clearLocalSession();
      }
      if (!quiet) inboxStatus.textContent = err.message;
    } finally {
      refreshInboxBtn.disabled = false;
    }
  }

  function clearLocalSession() {
    state.sessionToken = "";
    state.activeSlot = null;
    state.mails = [];
    localStorage.removeItem(SESSION_KEY);
    renderWorkspace();
    renderSlots();
  }

  function connectEventsWS() {
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(proto + "//" + location.host + "/ws/events");
    ws.onmessage = (e) => {
      try {
        const pkt = JSON.parse(e.data);
        setBridgeUI(pkt.pt_connected, pkt.pt_info, pkt.queue_depth);
        if (pkt.type === "snapshot" && Array.isArray(pkt.events)) {
          liveFeed.replaceChildren();
          const recent = pkt.events.slice(-20).reverse();
          for (const ev of recent) {
            appendFeedItem(ev, false);
          }
        } else if (pkt.type === "event" && pkt.event) {
          appendFeedItem(pkt.event, true);
          if (pkt.event.kind === "slot_claimed" || pkt.event.kind === "slot_released") {
            refreshSlots();
          }
        }
      } catch (_) {
        // Ignore malformed frame
      }
    };
    ws.onclose = () => {
      setTimeout(connectEventsWS, 2500);
    };
  }

  // Event listeners
  loginEmail.addEventListener("input", () => {
    derivedUsername.textContent = deriveUser(loginEmail.value);
  });

  togglePwdBtn.addEventListener("click", () => {
    const show = loginPassword.type === "password";
    loginPassword.type = show ? "text" : "password";
    togglePwdBtn.setAttribute("aria-pressed", show ? "true" : "false");
    togglePwdBtn.textContent = show ? "Tutup" : "Lihat";
  });

  cancelLoginBtn.addEventListener("click", () => loginDialog.close());
  closeReadBtn.addEventListener("click", () => readDialog.close());

  replyMailBtn.addEventListener("click", () => {
    if (state.currentMail && state.currentMail.from) {
      composeTo.value = state.currentMail.from;
      const subj = state.currentMail.subject || "";
      composeSubject.value = subj.startsWith("Re:") ? subj : "Re: " + subj;
      readDialog.close();
      composeBody.focus();
    }
  });

  loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.selectedDevice) return;
    loginError.textContent = "";
    submitLoginBtn.disabled = true;
    submitLoginBtn.textContent = "Menghubungkan ke Cisco...";
    try {
      const data = await api("/api/slots/claim", {
        method: "POST",
        body: JSON.stringify({
          device_id: state.selectedDevice.id,
          email: loginEmail.value.trim(),
          name: loginName.value.trim(),
          password: loginPassword.value,
        }),
      });
      state.sessionToken = data.session_token;
      state.activeSlot = data.slot;
      state.mails = data.mails || [];
      localStorage.setItem(SESSION_KEY, state.sessionToken);
      loginDialog.close();
      loginPassword.value = "";
      renderWorkspace();
      await refreshSlots();
      workspaceSec.scrollIntoView({ behavior: "smooth" });
    } catch (err) {
      loginError.textContent = err.message;
      if (err.status === 409) {
        await restoreSession();
        await refreshSlots();
      }
    } finally {
      submitLoginBtn.disabled = false;
      submitLoginBtn.textContent = "Konek ke Cisco & Login";
    }
  });

  composeForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    composeStatus.textContent = "Mengirim email lewat Cisco SMTP...";
    sendBtn.disabled = true;
    try {
      await api("/api/mail/send", {
        method: "POST",
        body: JSON.stringify({
          to: composeTo.value.trim(),
          subject: composeSubject.value.trim(),
          body: composeBody.value,
        }),
      });
      composeStatus.textContent = "Email berhasil dikirim via SRV-MAIL (10.10.11.131).";
      composeSubject.value = "";
      composeBody.value = "";
    } catch (err) {
      if (err.status === 401) clearLocalSession();
      composeStatus.textContent = err.message;
    } finally {
      sendBtn.disabled = false;
    }
  });

  refreshInboxBtn.addEventListener("click", () => pullInbox(false));

  logoutBtn.addEventListener("click", async () => {
    logoutBtn.disabled = true;
    try {
      await api("/api/slots/release", { method: "POST", body: "{}" });
    } catch (_) {
      // Clear local session regardless
    } finally {
      logoutBtn.disabled = false;
      clearLocalSession();
    }
  });

  searchForm.addEventListener("submit", (e) => e.preventDefault());
  slotSearch.addEventListener("input", () => {
    state.search = slotSearch.value;
    renderSlots();
  });

  for (const btn of floorTabBtns) {
    btn.addEventListener("click", () => {
      state.floorFilter = btn.dataset.floor || "ALL";
      for (const b of floorTabBtns) {
        const active = b === btn;
        b.classList.toggle("active", active);
        b.setAttribute("aria-selected", active ? "true" : "false");
      }
      renderSlots();
    });
  }

  (async () => {
    await refreshSlots();
    await restoreSession();
    connectEventsWS();
    setInterval(refreshSlots, 10000);
  })();
})();
