import { createNextProxy } from "@cakebase/sdk/proxy";

export interface SlackBffOptions {
	backendUrl: string;
	proxySecret: string;
	port?: number;
	hostname?: string;
}

export interface SlackBffInstance {
	url: string;
	port: number;
	hostname: string;
	stop(): void;
}

function renderSlackHtml(backendWsBase: string): string {
	const safeWsBase = backendWsBase.replace(/"/g, "&quot;");
	return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Cakebase Slack Clone</title>
  <style>
    :root {
      --bg: #111318;
      --sidebar: #181b22;
      --panel: #1f242d;
      --border: #2a313d;
      --text: #e6edf3;
      --muted: #8b949e;
      --accent: #58a6ff;
      --accent-hover: #79b8ff;
      --green: #3fb950;
      --danger: #f85149;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      height: 100vh;
      display: flex;
      overflow: hidden;
    }
    aside {
      width: 260px;
      background: var(--sidebar);
      border-right: 1px solid var(--border);
      display: flex;
      flex-direction: column;
      padding: 16px;
      gap: 14px;
    }
    .brand {
      font-size: 16px;
      font-weight: 700;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .badge {
      font-size: 11px;
      padding: 2px 8px;
      border-radius: 999px;
      background: #1f3326;
      color: var(--green);
      border: 1px solid #2b4c35;
    }
    .section-label {
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: var(--muted);
      margin-top: 4px;
    }
    .list {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .item {
      background: transparent;
      border: 1px solid transparent;
      color: var(--text);
      text-align: left;
      padding: 8px 10px;
      border-radius: 8px;
      cursor: pointer;
      font-size: 14px;
    }
    .item:hover { background: var(--panel); }
    .item.active {
      background: #1e2d44;
      border-color: #2f4b73;
      color: #fff;
      font-weight: 600;
    }
    main {
      flex: 1;
      display: flex;
      flex-direction: column;
      min-width: 0;
    }
    header {
      padding: 14px 20px;
      border-bottom: 1px solid var(--border);
      background: var(--sidebar);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    #messages {
      flex: 1;
      overflow-y: auto;
      padding: 20px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .msg {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 10px 14px;
    }
    .msg-head {
      display: flex;
      align-items: baseline;
      gap: 8px;
      margin-bottom: 4px;
    }
    .msg-author { font-weight: 600; font-size: 13px; color: var(--accent); }
    .msg-time { font-size: 11px; color: var(--muted); }
    .msg-body { font-size: 14px; line-height: 1.45; }
    .presence-line {
      font-size: 12px;
      color: var(--muted);
      font-style: italic;
    }
    #typing {
      min-height: 20px;
      padding: 0 20px 6px;
      font-size: 12px;
      color: var(--muted);
    }
    form#composer {
      display: flex;
      gap: 10px;
      padding: 14px 20px 18px;
      border-top: 1px solid var(--border);
      background: var(--sidebar);
    }
    input, button {
      font: inherit;
      border-radius: 8px;
      border: 1px solid var(--border);
    }
    input {
      background: var(--bg);
      color: var(--text);
      padding: 10px 12px;
      outline: none;
    }
    input:focus { border-color: var(--accent); }
    #composer input { flex: 1; }
    button {
      background: var(--accent);
      color: #0d1117;
      font-weight: 600;
      padding: 10px 16px;
      cursor: pointer;
      border: none;
    }
    button:hover { background: var(--accent-hover); }
    button.secondary {
      background: var(--panel);
      color: var(--text);
      border: 1px solid var(--border);
    }
    .modal-backdrop {
      position: fixed;
      inset: 0;
      background: rgba(0, 0, 0, 0.72);
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 20;
    }
    .modal-backdrop.hidden { display: none; }
    .modal {
      width: 380px;
      max-width: calc(100vw - 32px);
      background: var(--sidebar);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 24px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .modal h2 { margin: 0 0 4px; font-size: 18px; }
    .modal p { margin: 0; font-size: 13px; color: var(--muted); }
    .row { display: flex; gap: 8px; }
    .row > * { flex: 1; }
    .error { color: var(--danger); font-size: 12px; min-height: 16px; }
    .status-dot {
      display: inline-block;
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: var(--green);
      margin-right: 6px;
    }
  </style>
</head>
<body>
  <aside>
    <div class="brand">
      <span>Cakebase Slack</span>
      <span class="badge">proxy_only</span>
    </div>
    <div>
      <div class="section-label">Workspace</div>
      <div id="orgInfo" style="font-size:13px;color:var(--muted);padding:6px 2px;">Not signed in</div>
    </div>
    <div>
      <div class="section-label">Channels</div>
      <div class="list" id="channelList">
        <button class="item active" data-channel="general"># general</button>
        <button class="item" data-channel="engineering"># engineering</button>
        <button class="item" data-channel="random"># random</button>
      </div>
    </div>
    <div style="margin-top:auto;display:flex;flex-direction:column;gap:8px;">
      <button class="secondary" id="openAuthBtn">Switch / Sign In</button>
    </div>
  </aside>

  <main>
    <header>
      <div>
        <strong id="activeChannelTitle"># general</strong>
        <div style="font-size:12px;color:var(--muted);" id="wsStatus">
          <span class="status-dot"></span>WebSocket disconnected
        </div>
      </div>
      <div style="font-size:12px;color:var(--muted);" id="userEmailLabel">Guest</div>
    </header>
    <div id="messages"></div>
    <div id="typing"></div>
    <form id="composer">
      <input id="messageInput" type="text" placeholder="Message #general (sent with Idempotency-Key)" autocomplete="off" />
      <button type="submit">Send</button>
    </form>
  </main>

  <div class="modal-backdrop" id="authModal">
    <div class="modal">
      <h2>Sign in to Workspace</h2>
      <p>Requests go through <code>@cakebase/sdk/proxy</code> at <code>/api/cakebase/*</code>. The browser never sees <code>x-cakebase-proxy-secret</code>.</p>
      <input id="emailInput" type="email" placeholder="alice@acme.dev" value="alice@acme.dev" />
      <input id="passwordInput" type="password" placeholder="Password (min 8 chars)" value="SuperSecret123!" />
      <input id="orgInput" type="text" placeholder="Workspace / Org name" value="Acme HQ" />
      <div class="error" id="authError"></div>
      <div class="row">
        <button id="loginBtn" type="button">Login</button>
        <button id="registerBtn" type="button" class="secondary">Register</button>
      </div>
    </div>
  </div>

  <script>
    const WS_BASE = "${safeWsBase}";
    const state = {
      token: null,
      user: null,
      orgId: "default-org",
      orgName: "Acme HQ",
      channel: "general",
      ws: null,
      typingTimer: null,
    };

    const $ = (id) => document.getElementById(id);

    async function api(path, opts = {}) {
      const headers = Object.assign({ "content-type": "application/json" }, opts.headers || {});
      if (state.token) headers["authorization"] = "Bearer " + state.token;
      const res = await fetch("/api/cakebase" + path, { ...opts, headers });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || ("HTTP " + res.status));
      return data;
    }

    function appendMessage(msg) {
      const el = document.createElement("div");
      if (msg.type === "presence") {
        el.className = "presence-line";
        el.textContent = (msg.authorEmail || "Someone") + " " + (msg.status || "updated") + " #" + msg.channelId;
      } else {
        el.className = "msg";
        el.innerHTML =
          '<div class="msg-head">' +
          '<span class="msg-author"></span>' +
          '<span class="msg-time"></span>' +
          '</div>' +
          '<div class="msg-body"></div>';
        el.querySelector(".msg-author").textContent = msg.authorEmail || msg.author_email || "user";
        el.querySelector(".msg-time").textContent = new Date(msg.timestamp || msg.created_at || Date.now()).toLocaleTimeString();
        el.querySelector(".msg-body").textContent = msg.body || "";
      }
      $("messages").appendChild(el);
      $("messages").scrollTop = $("messages").scrollHeight;
    }

    async function loadMessages() {
      $("messages").innerHTML = "";
      if (!state.token) return;
      try {
        const res = await api("/v1/collections/messages");
        const rows = (res.data || []).filter((r) => r.channel_id === state.channel);
        rows.forEach(appendMessage);
      } catch (err) {
        appendMessage({ type: "presence", authorEmail: "RLS notice: " + err.message, status: "", channelId: state.channel });
      }
    }

    function connectWs() {
      if (state.ws) {
        state.ws.close();
        state.ws = null;
      }
      const email = encodeURIComponent(state.user ? state.user.email : "guest");
      const userId = encodeURIComponent(state.user ? state.user.id : "guest");
      const ws = new WebSocket(WS_BASE + "/ws/chat/" + encodeURIComponent(state.channel) + "?email=" + email + "&userId=" + userId);
      ws.onopen = () => {
        $("wsStatus").innerHTML = '<span class="status-dot"></span>Live on /ws/chat/' + state.channel;
      };
      ws.onclose = () => {
        $("wsStatus").textContent = "WebSocket disconnected";
      };
      ws.onmessage = (ev) => {
        try {
          const data = JSON.parse(ev.data);
          if (data.type === "typing") {
            $("typing").textContent = data.typing ? (data.authorEmail + " is typing...") : "";
            return;
          }
          appendMessage(data);
        } catch {}
      };
      state.ws = ws;
    }

    async function authenticate(mode) {
      $("authError").textContent = "";
      const email = $("emailInput").value.trim();
      const password = $("passwordInput").value;
      const orgName = $("orgInput").value.trim() || "Acme HQ";
      try {
        const auth = await api("/v1/auth/" + mode, {
          method: "POST",
          body: JSON.stringify({ email, password }),
        });
        state.token = auth.accessToken;
        state.user = auth.user;
        $("userEmailLabel").textContent = auth.user.email;

        const orgsRes = await api("/v1/auth/orgs");
        if (orgsRes.orgs && orgsRes.orgs.length > 0) {
          state.orgId = orgsRes.orgs[0].id;
          state.orgName = orgsRes.orgs[0].name;
        } else {
          const created = await api("/v1/auth/orgs", {
            method: "POST",
            body: JSON.stringify({ name: orgName }),
          });
          state.orgId = created.org.id;
          state.orgName = created.org.name;
          const refreshed = await api("/v1/auth/refresh", {
            method: "POST",
            body: JSON.stringify({ refreshToken: auth.refreshToken }),
          });
          state.token = refreshed.accessToken;
        }
        $("orgInfo").textContent = state.orgName + " (" + state.orgId.slice(0, 8) + ")";
        $("authModal").classList.add("hidden");
        await loadMessages();
        connectWs();
      } catch (err) {
        $("authError").textContent = err.message;
      }
    }

    $("loginBtn").onclick = () => authenticate("login");
    $("registerBtn").onclick = () => authenticate("register");
    $("openAuthBtn").onclick = () => $("authModal").classList.remove("hidden");

    document.querySelectorAll("#channelList .item").forEach((btn) => {
      btn.onclick = () => {
        document.querySelectorAll("#channelList .item").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.channel = btn.dataset.channel;
        $("activeChannelTitle").textContent = "# " + state.channel;
        $("messageInput").placeholder = "Message #" + state.channel + " (sent with Idempotency-Key)";
        loadMessages();
        connectWs();
      };
    });

    $("messageInput").addEventListener("input", () => {
      if (!state.ws || state.ws.readyState !== 1) return;
      state.ws.send(JSON.stringify({ type: "typing", typing: true }));
      clearTimeout(state.typingTimer);
      state.typingTimer = setTimeout(() => {
        if (state.ws && state.ws.readyState === 1) {
          state.ws.send(JSON.stringify({ type: "typing", typing: false }));
        }
      }, 1200);
    });

    $("composer").addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const body = $("messageInput").value.trim();
      if (!body) return;
      $("messageInput").value = "";
      const idempotencyKey = crypto.randomUUID();
      if (state.token) {
        try {
          await api("/v1/collections/messages", {
            method: "POST",
            headers: { "idempotency-key": idempotencyKey },
            body: JSON.stringify({
              channel_id: state.channel,
              org_id: state.orgId,
              author_id: state.user ? state.user.id : "anon",
              author_email: state.user ? state.user.email : "guest",
              body,
            }),
          });
        } catch (err) {
          appendMessage({ type: "presence", authorEmail: "Send error: " + err.message, status: "", channelId: state.channel });
          return;
        }
      }
      if (state.ws && state.ws.readyState === 1) {
        state.ws.send(JSON.stringify({ type: "chat", body }));
        state.ws.send(JSON.stringify({ type: "typing", typing: false }));
      }
    });
  </script>
</body>
</html>`;
}

export function createSlackBff(opts: SlackBffOptions): SlackBffInstance {
	const proxyHandler = createNextProxy({
		targetUrl: opts.backendUrl,
		pathPrefix: "/api/cakebase",
		proxySecret: opts.proxySecret,
	});

	const backendWsBase = opts.backendUrl.replace(/^http/i, "ws").replace(/\/+$/, "");
	const html = renderSlackHtml(backendWsBase);

	const server = Bun.serve({
		hostname: opts.hostname ?? "127.0.0.1",
		port: opts.port ?? 3003,
		fetch: async (req) => {
			const proxied = await proxyHandler(req);
			if (proxied) {
				return proxied;
			}

			const url = new URL(req.url);
			if (url.pathname === "/" || url.pathname === "/index.html") {
				return new Response(html, {
					status: 200,
					headers: { "content-type": "text/html; charset=utf-8" },
				});
			}

			if (url.pathname === "/healthz") {
				return Response.json({ status: "ok", role: "bff" });
			}

			return Response.json({ error: "Not Found" }, { status: 404 });
		},
	});

	const hostname = server.hostname ?? "127.0.0.1";
	const port = server.port ?? opts.port ?? 3003;

	return {
		url: `http://${hostname}:${port}`,
		port,
		hostname,
		stop: () => server.stop(true),
	};
}
