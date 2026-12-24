export function renderArenaHtml(): string {
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Neon Orb Arena — Cakebase Realtime Multiplayer</title>
<style>
  :root {
    --bg: #070914;
    --panel: rgba(14, 19, 38, 0.88);
    --border: rgba(0, 245, 212, 0.22);
    --text: #eef2ff;
    --muted: #8b98be;
    --cyan: #00f5d4;
    --pink: #ff4d9d;
    --gold: #ffd166;
    --violet: #7b61ff;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    min-height: 100%;
    background:
      radial-gradient(circle at 18% 12%, rgba(123, 97, 255, 0.16), transparent 42%),
      radial-gradient(circle at 82% 18%, rgba(0, 245, 212, 0.12), transparent 45%),
      radial-gradient(circle at 50% 90%, rgba(255, 77, 157, 0.11), transparent 45%),
      var(--bg);
    color: var(--text);
    font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  }
  .shell {
    max-width: 1220px;
    margin: 0 auto;
    padding: 20px;
  }
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    margin-bottom: 16px;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .brand-dot {
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: var(--cyan);
    box-shadow: 0 0 18px var(--cyan), 0 0 36px rgba(0, 245, 212, 0.45);
  }
  h1 {
    margin: 0;
    font-size: 1.35rem;
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }
  .subtitle {
    margin: 2px 0 0;
    font-size: 0.78rem;
    color: var(--muted);
  }
  .controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  input[type="text"] {
    background: rgba(10, 14, 28, 0.9);
    border: 1px solid var(--border);
    color: var(--text);
    padding: 8px 11px;
    border-radius: 8px;
    font-size: 0.85rem;
    width: 132px;
  }
  input[type="text"]:focus {
    outline: none;
    border-color: var(--cyan);
    box-shadow: 0 0 0 2px rgba(0, 245, 212, 0.16);
  }
  button {
    background: rgba(20, 28, 56, 0.95);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 8px 12px;
    font-size: 0.82rem;
    font-weight: 600;
    cursor: pointer;
    transition: transform 0.08s ease, border-color 0.15s ease, box-shadow 0.15s ease;
  }
  button:hover {
    border-color: var(--cyan);
    box-shadow: 0 0 14px rgba(0, 245, 212, 0.18);
  }
  button:active { transform: translateY(1px); }
  button.primary {
    background: linear-gradient(135deg, rgba(0, 245, 212, 0.24), rgba(123, 97, 255, 0.28));
    border-color: var(--cyan);
  }
  button.danger {
    border-color: rgba(255, 77, 157, 0.55);
    color: #ffd3e6;
  }
  .toggle {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 0.8rem;
    color: var(--muted);
    padding: 0 6px;
  }
  .grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 320px;
    gap: 16px;
    align-items: start;
  }
  @media (max-width: 980px) {
    .grid { grid-template-columns: 1fr; }
  }
  .arena-card, .panel {
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 14px;
    box-shadow: 0 18px 40px rgba(0, 0, 0, 0.42);
    backdrop-filter: blur(8px);
  }
  .arena-card {
    padding: 12px;
  }
  .hud {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    font-size: 0.78rem;
    color: var(--muted);
    padding: 2px 4px 10px;
  }
  .pills {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .pill {
    background: rgba(7, 10, 22, 0.8);
    border: 1px solid rgba(139, 152, 190, 0.22);
    border-radius: 999px;
    padding: 4px 10px;
    color: var(--text);
    font-variant-numeric: tabular-nums;
  }
  .pill span { color: var(--cyan); font-weight: 700; }
  .pill.status-ok span { color: var(--cyan); }
  .pill.status-off span { color: var(--pink); }
  canvas {
    width: 100%;
    height: auto;
    display: block;
    border-radius: 10px;
    border: 1px solid rgba(0, 245, 212, 0.28);
    background: #060916;
  }
  .hint {
    margin-top: 8px;
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 8px;
    font-size: 0.76rem;
    color: var(--muted);
  }
  kbd {
    background: rgba(255, 255, 255, 0.08);
    border: 1px solid rgba(255, 255, 255, 0.16);
    border-radius: 4px;
    padding: 1px 5px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    color: var(--text);
  }
  .sidebar {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .panel {
    padding: 14px;
  }
  .panel h2 {
    margin: 0 0 10px;
    font-size: 0.8rem;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--cyan);
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .list {
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: 0.82rem;
  }
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 8px;
    border-radius: 8px;
    background: rgba(8, 12, 26, 0.65);
    border: 1px solid rgba(255, 255, 255, 0.05);
  }
  .swatch {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    display: inline-block;
    margin-right: 6px;
  }
  .mono {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-variant-numeric: tabular-nums;
  }
  .badge {
    font-size: 0.7rem;
    padding: 2px 7px;
    border-radius: 999px;
    border: 1px solid rgba(255, 255, 255, 0.15);
    color: var(--gold);
  }
  .empty {
    color: var(--muted);
    font-size: 0.78rem;
    font-style: italic;
    padding: 4px 0;
  }
  .balance-grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 8px;
    text-align: center;
  }
  .metric {
    background: rgba(8, 12, 26, 0.7);
    border: 1px solid rgba(255, 255, 255, 0.06);
    border-radius: 8px;
    padding: 8px 6px;
  }
  .metric .label {
    font-size: 0.68rem;
    color: var(--muted);
    text-transform: uppercase;
  }
  .metric .value {
    margin-top: 2px;
    font-size: 0.98rem;
    font-weight: 700;
    color: var(--cyan);
  }
  .banner {
    margin-top: 10px;
    padding: 10px 12px;
    border-radius: 10px;
    background: rgba(123, 97, 255, 0.16);
    border: 1px solid rgba(123, 97, 255, 0.45);
    font-size: 0.82rem;
    display: none;
  }
  .banner.visible { display: block; }
  a.admin-link {
    color: var(--cyan);
    text-decoration: none;
    font-size: 0.76rem;
  }
  a.admin-link:hover { text-decoration: underline; }
</style>
</head>
<body>
<div class="shell">
  <header>
    <div class="brand">
      <div class="brand-dot"></div>
      <div>
        <h1>Neon Orb Arena</h1>
        <p class="subtitle">Server-authoritative 30Hz Bun WebSockets · Live OpenFeature tuning · Durable XP workflow</p>
      </div>
    </div>
    <div class="controls">
      <input id="playerName" type="text" maxlength="24" placeholder="Pilot name" />
      <input id="roomId" type="text" maxlength="24" value="arena-1" placeholder="Room ID" />
      <label class="toggle"><input id="spectateToggle" type="checkbox" /> Spectate</label>
      <button id="joinBtn" class="primary">Connect</button>
      <button id="endMatchBtn" class="danger">End Match</button>
    </div>
  </header>

  <div class="grid">
    <section class="arena-card">
      <div class="hud">
        <div class="pills">
          <div id="connPill" class="pill status-off">WS: <span id="connStatus">Offline</span></div>
          <div class="pill">Room: <span id="hudRoom">arena-1</span></div>
          <div class="pill">Tick: <span id="hudTick">0</span></div>
          <div class="pill">Ping: <span id="hudPing">-- ms</span></div>
          <div class="pill">Spectators: <span id="hudSpecs">0</span></div>
        </div>
        <a class="admin-link" href="/_admin" target="_blank" rel="noreferrer">Open /_admin Flags ↗</a>
      </div>
      <canvas id="arena" width="800" height="500"></canvas>
      <div id="matchBanner" class="banner"></div>
      <div class="hint">
        <span>Move: <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> or <kbd>Arrow Keys</kbd> · Dash: <kbd>Space</kbd></span>
        <span>Flip <code>orb_points</code> in <code>/_admin/api/flags</code> to change points live mid-match!</span>
      </div>
    </section>

    <aside class="sidebar">
      <div class="panel">
        <h2>Live Balance Flags</h2>
        <div class="balance-grid">
          <div class="metric">
            <div class="label">Speed</div>
            <div id="balSpeed" class="value">220</div>
          </div>
          <div class="metric">
            <div class="label">Orb Pts</div>
            <div id="balPoints" class="value">10</div>
          </div>
          <div class="metric">
            <div class="label">Dash CD</div>
            <div id="balDash" class="value">1500</div>
          </div>
        </div>
      </div>

      <div class="panel">
        <h2>Live Scoreboard</h2>
        <div id="scoreboard" class="list"><div class="empty">Waiting for pilots…</div></div>
      </div>

      <div class="panel">
        <h2>Leaderboard <button id="refreshMeta" style="padding:2px 8px;font-size:0.7rem;">Refresh</button></h2>
        <div id="leaderboard" class="list"><div class="empty">Finish a match to award XP.</div></div>
      </div>

      <div class="panel">
        <h2>Recent Matches</h2>
        <div id="matches" class="list"><div class="empty">No matches recorded yet.</div></div>
      </div>
    </aside>
  </div>
</div>

<script>
(() => {
  const canvas = document.getElementById("arena");
  const ctx = canvas.getContext("2d");
  const nameInput = document.getElementById("playerName");
  const roomInput = document.getElementById("roomId");
  const spectateToggle = document.getElementById("spectateToggle");
  const joinBtn = document.getElementById("joinBtn");
  const endMatchBtn = document.getElementById("endMatchBtn");
  const refreshMetaBtn = document.getElementById("refreshMeta");
  const connPill = document.getElementById("connPill");
  const connStatus = document.getElementById("connStatus");
  const hudRoom = document.getElementById("hudRoom");
  const hudTick = document.getElementById("hudTick");
  const hudPing = document.getElementById("hudPing");
  const hudSpecs = document.getElementById("hudSpecs");
  const balSpeed = document.getElementById("balSpeed");
  const balPoints = document.getElementById("balPoints");
  const balDash = document.getElementById("balDash");
  const scoreboardEl = document.getElementById("scoreboard");
  const leaderboardEl = document.getElementById("leaderboard");
  const matchesEl = document.getElementById("matches");
  const matchBanner = document.getElementById("matchBanner");

  nameInput.value = localStorage.getItem("neon_arena_name") || ("Pilot-" + Math.floor(100 + Math.random() * 899));

  let ws = null;
  let myPlayerId = null;
  let latestState = null;
  let pingTimer = null;
  let lastRttMs = null;
  const keys = new Set();
  let dashPending = false;
  let lastInputSig = "";

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => (
      ch === "&" ? "&amp;" :
      ch === "<" ? "&lt;" :
      ch === ">" ? "&gt;" :
      ch === '"' ? "&quot;" : "&#39;"
    ));
  }

  function sendBeaconMetric(metric, value, roomId) {
    try {
      if (!navigator.sendBeacon) return;
      const payload = JSON.stringify({
        events: [{
          level: "info",
          service: "neon-orb-arena",
          message: "client_latency",
          data: { metric, value, roomId, playerId: myPlayerId },
          ts: Date.now()
        }]
      });
      const blob = new Blob([payload], { type: "application/json" });
      navigator.sendBeacon("/v1/telemetry/beacon", blob);
    } catch {
      // ignore beacon failures
    }
  }

  function setConnected(online) {
    connStatus.textContent = online ? "Live" : "Offline";
    connPill.classList.toggle("status-ok", online);
    connPill.classList.toggle("status-off", !online);
  }

  function connect() {
    if (ws) {
      try { ws.close(); } catch {}
      ws = null;
    }
    if (pingTimer) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
    matchBanner.classList.remove("visible");

    const name = nameInput.value.trim() || "Pilot";
    const roomId = roomInput.value.trim() || "arena-1";
    const spectate = spectateToggle.checked;
    localStorage.setItem("neon_arena_name", name);
    hudRoom.textContent = roomId;

    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const url = proto + "//" + location.host + "/ws/game/" + encodeURIComponent(roomId);
    ws = new WebSocket(url);

    ws.addEventListener("open", () => {
      setConnected(true);
      ws.send(JSON.stringify({ type: "join", name, spectate }));
      lastInputSig = "";
      pingTimer = setInterval(() => {
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "ping", clientTs: performance.now() }));
        }
      }, 2000);
      ws.send(JSON.stringify({ type: "ping", clientTs: performance.now() }));
    });

    ws.addEventListener("message", (event) => {
      let msg;
      try { msg = JSON.parse(event.data); } catch { return; }

      if (msg.type === "welcome") {
        myPlayerId = msg.playerId;
        if (msg.balance) updateBalanceHud(msg.balance);
      } else if (msg.type === "state") {
        latestState = msg;
        hudTick.textContent = String(msg.tick);
        hudSpecs.textContent = String(msg.spectatorCount ?? 0);
        if (msg.balance) updateBalanceHud(msg.balance);
        renderScoreboard(msg.scoreboard || []);
      } else if (msg.type === "pong") {
        const rtt = Math.max(0, Math.round(performance.now() - Number(msg.clientTs)));
        lastRttMs = rtt;
        hudPing.textContent = rtt + " ms";
        sendBeaconMetric("ws_rtt_ms", rtt, roomId);
      } else if (msg.type === "match_ended") {
        const winner = msg.summary ? msg.summary.winnerName : "None";
        const score = msg.summary ? msg.summary.winnerScore : 0;
        matchBanner.textContent = "Match ended! Winner: " + winner + " (" + score + " pts). Durable XP workflow queued (runId: " + msg.runId + ").";
        matchBanner.classList.add("visible");
        setTimeout(loadMeta, 350);
      }
    });

    ws.addEventListener("close", () => {
      setConnected(false);
      if (pingTimer) {
        clearInterval(pingTimer);
        pingTimer = null;
      }
    });
  }

  function updateBalanceHud(balance) {
    balSpeed.textContent = String(balance.playerSpeed);
    balPoints.textContent = String(balance.orbPoints);
    balDash.textContent = String(balance.dashCooldownMs) + "ms";
  }

  function renderScoreboard(entries) {
    if (!entries.length) {
      scoreboardEl.innerHTML = '<div class="empty">Waiting for pilots…</div>';
      return;
    }
    scoreboardEl.innerHTML = entries.map((e, i) => (
      '<div class="row">' +
        '<span><span class="swatch" style="background:' + escapeHtml(e.color) + ';box-shadow:0 0 8px ' + escapeHtml(e.color) + '"></span>' +
        '<strong>#' + (i + 1) + '</strong> ' + escapeHtml(e.name) + (e.id === myPlayerId ? ' <span class="badge">YOU</span>' : '') + '</span>' +
        '<span class="mono">' + escapeHtml(e.score) + ' pts</span>' +
      '</div>'
    )).join("");
  }

  async function loadMeta() {
    try {
      const [lbRes, mRes] = await Promise.all([
        fetch("/api/leaderboard"),
        fetch("/api/matches"),
      ]);
      if (lbRes.ok) {
        const data = await lbRes.json();
        const rows = data.leaderboard || [];
        leaderboardEl.innerHTML = rows.length
          ? rows.map((r) => (
              '<div class="row">' +
                '<span>' + escapeHtml(r.player_name) + ' <span class="badge">' + escapeHtml(r.rank) + '</span></span>' +
                '<span class="mono">' + escapeHtml(r.xp) + ' XP · ' + escapeHtml(r.wins) + 'W</span>' +
              '</div>'
            )).join("")
          : '<div class="empty">Finish a match to award XP.</div>';
      }
      if (mRes.ok) {
        const data = await mRes.json();
        const rows = data.matches || [];
        matchesEl.innerHTML = rows.length
          ? rows.slice(0, 6).map((m) => (
              '<div class="row">' +
                '<span>' + escapeHtml(m.winner_name) + ' <small style="color:var(--muted)">(' + escapeHtml(m.room_id) + ')</small></span>' +
                '<span class="mono">' + escapeHtml(m.winner_score) + ' pts</span>' +
              '</div>'
            )).join("")
          : '<div class="empty">No matches recorded yet.</div>';
      }
    } catch {
      // ignore fetch errors
    }
  }

  function emitInput() {
    if (!ws || ws.readyState !== WebSocket.OPEN || spectateToggle.checked) return;
    let dx = 0;
    let dy = 0;
    if (keys.has("KeyA") || keys.has("ArrowLeft")) dx -= 1;
    if (keys.has("KeyD") || keys.has("ArrowRight")) dx += 1;
    if (keys.has("KeyW") || keys.has("ArrowUp")) dy -= 1;
    if (keys.has("KeyS") || keys.has("ArrowDown")) dy += 1;
    const dash = dashPending;
    dashPending = false;
    const sig = dx + "," + dy + "," + (dash ? 1 : 0);
    if (sig !== lastInputSig || dash) {
      lastInputSig = dx + "," + dy + ",0";
      ws.send(JSON.stringify({ type: "input", dx, dy, dash }));
    }
  }

  window.addEventListener("keydown", (e) => {
    if (document.activeElement && document.activeElement.tagName === "INPUT") return;
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(e.code)) {
      e.preventDefault();
    }
    if (e.code === "Space" && !e.repeat) {
      dashPending = true;
    }
    keys.add(e.code);
    emitInput();
  });

  window.addEventListener("keyup", (e) => {
    keys.delete(e.code);
    emitInput();
  });

  joinBtn.addEventListener("click", connect);
  spectateToggle.addEventListener("change", () => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({
        type: "join",
        name: nameInput.value.trim() || "Pilot",
        spectate: spectateToggle.checked
      }));
    }
  });
  endMatchBtn.addEventListener("click", () => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "end_match" }));
    }
  });
  refreshMetaBtn.addEventListener("click", loadMeta);

  function draw() {
    const w = canvas.width;
    const h = canvas.height;
    ctx.fillStyle = "#060916";
    ctx.fillRect(0, 0, w, h);

    // Subtle neon grid
    ctx.strokeStyle = "rgba(0, 245, 212, 0.08)";
    ctx.lineWidth = 1;
    for (let x = 0; x <= w; x += 40) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 0; y <= h; y += 40) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    // Center reticle
    ctx.strokeStyle = "rgba(123, 97, 255, 0.25)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, 58, 0, Math.PI * 2);
    ctx.stroke();

    if (latestState) {
      // Orbs
      for (const orb of latestState.orbs || []) {
        const glow = ctx.createRadialGradient(orb.x, orb.y, 1, orb.x, orb.y, 20);
        glow.addColorStop(0, orb.color);
        glow.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(orb.x, orb.y, 20, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = orb.color;
        ctx.beginPath();
        ctx.arc(orb.x, orb.y, 8, 0, Math.PI * 2);
        ctx.fill();
      }

      // Players
      for (const p of latestState.players || []) {
        const isMe = p.id === myPlayerId;
        ctx.save();
        ctx.shadowColor = p.color;
        ctx.shadowBlur = p.dashRemainingMs > 0 ? 28 : 14;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 18, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        if (isMe) {
          ctx.strokeStyle = "#ffffff";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(p.x, p.y, 22, 0, Math.PI * 2);
          ctx.stroke();
        }

        ctx.font = "600 12px ui-sans-serif, system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.fillStyle = "#eef2ff";
        ctx.fillText(p.name + " (" + p.score + ")", p.x, p.y - 27);
      }
    } else {
      ctx.fillStyle = "rgba(139, 152, 190, 0.75)";
      ctx.font = "600 16px ui-sans-serif, system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("Connecting to Neon Orb Arena…", w / 2, h / 2);
    }

    if (lastRttMs !== null) {
      ctx.font = "500 11px ui-monospace, monospace";
      ctx.textAlign = "right";
      ctx.fillStyle = "rgba(139, 152, 190, 0.7)";
      ctx.fillText("RTT " + lastRttMs + "ms", w - 12, h - 10);
    }

    requestAnimationFrame(draw);
  }

  loadMeta();
  connect();
  requestAnimationFrame(draw);
})();
</script>
</body>
</html>`;
}
