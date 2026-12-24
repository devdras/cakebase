import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import { activeBranch, activeTenant, apiFetch, formatTime } from "../api.ts";

interface LogEntry {
  id: string;
  service: string;
  level: string;
  statusCode: number | null;
  message: string;
  tsMs: number;
}

export function LogsView() {
  const [logs, setLogs] = createSignal<LogEntry[]>([]);
  const [levelFilter, setLevelFilter] = createSignal("all");
  const [search, setSearch] = createSignal("");
  const [paused, setPaused] = createSignal(false);
  const [connected, setConnected] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);

  let source: EventSource | null = null;

  const closeStream = () => {
    if (source) {
      source.close();
      source = null;
    }
    setConnected(false);
  };

  createEffect(() => {
    const branch = activeBranch();
    const tenant = activeTenant();
    closeStream();
    setError(null);

    void apiFetch<{ logs: LogEntry[] }>(
      `/_admin/api/observability/logs?branch=${encodeURIComponent(branch)}&tenantId=${encodeURIComponent(tenant)}&limit=100`,
    )
      .then((res) => setLogs(res.logs ?? []))
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load hot logs"));

    if (typeof EventSource !== "undefined") {
      const es = new EventSource(
        `/_admin/api/logs/stream?branch=${encodeURIComponent(branch)}&tenantId=${encodeURIComponent(tenant)}`,
      );
      es.onopen = () => setConnected(true);
      es.onmessage = (ev) => {
        if (paused()) return;
        try {
          const entry = JSON.parse(ev.data) as LogEntry;
          setLogs((prev) => [entry, ...prev].slice(0, 500));
        } catch {
          // ignore keepalive comments or malformed chunks
        }
      };
      es.onerror = () => setConnected(false);
      source = es;
    }
  });

  onCleanup(closeStream);

  const filteredLogs = createMemo(() => {
    const lvl = levelFilter();
    const q = search().trim().toLowerCase();
    return logs().filter((entry) => {
      if (lvl !== "all" && entry.level.toLowerCase() !== lvl) return false;
      if (q && !`${entry.service} ${entry.message} ${entry.level}`.toLowerCase().includes(q)) return false;
      return true;
    });
  });

  const levelBadge = (level: string) => {
    const l = level.toLowerCase();
    if (l === "error" || l === "fatal") return "badge-danger";
    if (l === "warn" || l === "warning") return "badge-warning";
    return "badge-info";
  };

  return (
    <>
      <div class="view-header">
        <div class="form-row">
          <span class={`badge ${connected() ? "badge-success" : "badge-muted"}`}>
            {connected() ? "SSE Live" : "Disconnected"}
          </span>
          <span class="muted">{filteredLogs().length} rows</span>
        </div>

        <div class="form-row">
          <select class="select" value={levelFilter()} onChange={(e) => setLevelFilter(e.currentTarget.value)}>
            <option value="all">All levels</option>
            <option value="info">info</option>
            <option value="warn">warn</option>
            <option value="error">error</option>
            <option value="debug">debug</option>
          </select>
          <input
            class="input"
            placeholder="Search logs..."
            value={search()}
            onInput={(e) => setSearch(e.currentTarget.value)}
          />
          <button type="button" class="btn btn-sm" onClick={() => setPaused((p) => !p)}>
            {paused() ? "Resume" : "Pause"}
          </button>
          <button type="button" class="btn btn-danger btn-sm" onClick={() => setLogs([])}>
            Clear
          </button>
        </div>
      </div>

      <Show when={error()}><div class="alert alert-error">{error()}</div></Show>

      <div class="log-stream-box">
        <For
          each={filteredLogs()}
          fallback={<div class="empty-state">Waiting for live SSE log events on branch {activeBranch()}...</div>}
        >
          {(entry) => (
            <div class="log-row">
              <span class="muted">{formatTime(entry.tsMs)}</span>
              <span><span class={`badge ${levelBadge(entry.level)}`}>{entry.level}</span></span>
              <span class="muted">{entry.service}</span>
              <span class={entry.statusCode && entry.statusCode >= 500 ? "badge badge-danger" : "muted"}>
                {entry.statusCode ?? "—"}
              </span>
              <span>{entry.message}</span>
            </div>
          )}
        </For>
      </div>
    </>
  );
}
