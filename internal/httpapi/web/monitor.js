(() => {
  const ptBadge = document.getElementById("pt-badge");
  const monActive = document.getElementById("mon-active");
  const monTotal = document.getElementById("mon-total");
  const monSent = document.getElementById("mon-sent");
  const monQueue = document.getElementById("mon-queue");
  const monFile = document.getElementById("mon-file");
  const feedList = document.getElementById("monitor-feed");
  const floorSummary = document.getElementById("floor-summary");

  let sentCount = 0;

  function formatTime(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  }

  function updateHeader(pkt) {
    const conn = Boolean(pkt.pt_connected);
    ptBadge.textContent = conn ? "Cisco Bridge Online" : "Bridge Offline";
    ptBadge.className = "pill " + (conn ? "pill-online" : "pill-offline");
    if (typeof pkt.active_slots === "number") monActive.textContent = String(pkt.active_slots);
    if (typeof pkt.total_slots === "number") monTotal.textContent = String(pkt.total_slots);
    if (typeof pkt.queue_depth === "number") monQueue.textContent = String(pkt.queue_depth);
    if (pkt.pt_info && pkt.pt_info.file_name) {
      monFile.textContent = pkt.pt_info.file_name;
    } else if (conn) {
      monFile.textContent = "AoL-Final-Tracer.pkt";
    }
  }

  function addFeed(ev, prepend = true) {
    if (ev.kind === "mail_sent") {
      sentCount += 1;
      monSent.textContent = String(sentCount);
    }
    const li = document.createElement("li");
    li.className = "feed-item " + (ev.kind || "");

    const msg = document.createElement("span");
    msg.textContent = ev.message || "";

    const tm = document.createElement("span");
    tm.className = "feed-time";
    tm.textContent = formatTime(ev.timestamp);

    li.append(msg, tm);
    if (prepend) {
      feedList.prepend(li);
    } else {
      feedList.appendChild(li);
    }
    while (feedList.children.length > 40) {
      feedList.removeChild(feedList.lastElementChild);
    }
  }

  async function refreshSummary() {
    try {
      const resp = await fetch("/api/slots");
      if (!resp.ok) return;
      const data = await resp.json();
      const slots = data.slots || [];
      const byFloor = new Map();
      for (const s of slots) {
        if (!byFloor.has(s.floor)) {
          byFloor.set(s.floor, { floor: s.floor, total: 0, claimed: 0, holders: [] });
        }
        const st = byFloor.get(s.floor);
        st.total += 1;
        if (s.status === "claimed") {
          st.claimed += 1;
          st.holders.push(s.id + " (" + (s.email || s.holder_name) + ")");
        }
      }

      floorSummary.replaceChildren();
      for (const item of byFloor.values()) {
        const box = document.createElement("div");
        box.className = "floor-row";

        const title = document.createElement("strong");
        title.textContent = item.floor + ": " + item.claimed + " / " + item.total + " PC aktif";

        const sub = document.createElement("div");
        sub.className = "muted";
        sub.textContent = item.holders.length > 0 ? item.holders.join(", ") : "Belum ada slot aktif";

        box.append(title, sub);
        floorSummary.appendChild(box);
      }
    } catch (_) {
      // Ignore polling error
    }
  }

  function connectWS() {
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(proto + "//" + location.host + "/ws/events");
    ws.onmessage = (e) => {
      try {
        const pkt = JSON.parse(e.data);
        updateHeader(pkt);
        if (pkt.type === "snapshot" && Array.isArray(pkt.events)) {
          sentCount = 0;
          feedList.replaceChildren();
          const ordered = pkt.events.slice().reverse();
          for (const ev of ordered) {
            addFeed(ev, false);
          }
          monSent.textContent = String(sentCount);
        } else if (pkt.type === "event" && pkt.event) {
          addFeed(pkt.event, true);
          if (pkt.event.kind === "slot_claimed" || pkt.event.kind === "slot_released") {
            refreshSummary();
          }
        }
      } catch (_) {
        // Ignore malformed frame
      }
    };
    ws.onclose = () => {
      setTimeout(connectWS, 2500);
    };
  }

  refreshSummary();
  connectWS();
  setInterval(refreshSummary, 8000);
})();
