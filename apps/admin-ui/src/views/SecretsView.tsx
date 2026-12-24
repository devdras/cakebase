import { createEffect, createSignal, For, Show } from "solid-js";
import { activeBranch, apiFetch, formatTime } from "../api.ts";

interface SecretMetadata {
  key: string;
  projectId?: string;
  branch?: string;
  scope: "build_public" | "runtime_secret";
  version?: number;
  updatedAt?: string;
}

interface SecretAuditEntry {
  id?: string;
  action?: string;
  key?: string;
  branch?: string;
  actorId?: string;
  createdAt?: string;
}

export function SecretsView() {
  const [secrets, setSecrets] = createSignal<SecretMetadata[]>([]);
  const [audit, setAudit] = createSignal<SecretAuditEntry[]>([]);
  const [key, setKey] = createSignal("");
  const [value, setValue] = createSignal("");
  const [scope, setScope] = createSignal<"runtime_secret" | "build_public">("runtime_secret");
  const [error, setError] = createSignal<string | null>(null);
  const [status, setStatus] = createSignal<string | null>(null);

  const loadAll = async () => {
    setError(null);
    const branch = activeBranch();
    try {
      const [sRes, aRes] = await Promise.all([
        apiFetch<{ secrets: SecretMetadata[] }>(`/_admin/api/secrets?branch=${encodeURIComponent(branch)}`),
        apiFetch<{ entries: SecretAuditEntry[] }>(`/_admin/api/secrets/audit?branch=${encodeURIComponent(branch)}&limit=50`),
      ]);
      setSecrets(sRes.secrets ?? []);
      setAudit(aRes.entries ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load secrets");
    }
  };

  createEffect(() => {
    void activeBranch();
    void loadAll();
  });

  const handleAdd = async (e: Event) => {
    e.preventDefault();
    const k = key().trim();
    if (!k) return;
    setError(null);
    setStatus(null);
    try {
      await apiFetch("/_admin/api/secrets", {
        method: "POST",
        body: JSON.stringify({
          key: k,
          value: value(),
          scope: scope(),
          branch: activeBranch(),
        }),
      });
      setKey("");
      setValue("");
      setStatus(`Saved secret metadata for "${k}" (${scope()})`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save secret");
    }
  };

  const handleDelete = async (secretKey: string) => {
    setError(null);
    try {
      await apiFetch(`/_admin/api/secrets/${encodeURIComponent(secretKey)}?branch=${encodeURIComponent(activeBranch())}`, {
        method: "DELETE",
      });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete secret");
    }
  };

  const handleRotate = async () => {
    setError(null);
    setStatus(null);
    try {
      await apiFetch("/_admin/api/secrets/rotate", {
        method: "POST",
        body: JSON.stringify({ projectId: "default" }),
      });
      setStatus("Rotated project DEK (AES-256-GCM envelope encryption).");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "DEK rotation failed");
    }
  };

  return (
    <>
      <div class="view-header">
        <p>Metadata-only AES-256-GCM secrets vault. Plaintext values are never returned to the browser.</p>
        <div class="form-row">
          <button type="button" class="btn btn-warning btn-sm" onClick={handleRotate}>Rotate DEK</button>
          <button type="button" class="btn btn-sm" onClick={loadAll}>Refresh</button>
        </div>
      </div>

      <Show when={error()}><div class="alert alert-error">{error()}</div></Show>
      <Show when={status()}><div class="alert alert-success">{status()}</div></Show>

      <div class="card">
        <div class="card-header"><h3>Add / Update Secret</h3></div>
        <div class="card-body">
          <form class="form-grid" onSubmit={handleAdd}>
            <div class="field">
              <label>Key</label>
              <input class="input mono" value={key()} onInput={(e) => setKey(e.currentTarget.value)} placeholder="STRIPE_SECRET_KEY" required />
            </div>
            <div class="field">
              <label>Value (write-only)</label>
              <input class="input mono" type="password" value={value()} onInput={(e) => setValue(e.currentTarget.value)} placeholder="••••••••" required />
            </div>
            <div class="field">
              <label>Scope</label>
              <select class="select" value={scope()} onChange={(e) => setScope(e.currentTarget.value as "runtime_secret" | "build_public")}>
                <option value="runtime_secret">runtime_secret</option>
                <option value="build_public">build_public</option>
              </select>
            </div>
            <button type="submit" class="btn btn-primary">Save Secret</button>
          </form>
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h3>Secrets Metadata ({secrets().length})</h3></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Key</th><th>Scope</th><th>Branch</th><th>Version</th><th>Updated</th><th>Action</th></tr></thead>
            <tbody>
              <For each={secrets()} fallback={<tr><td colspan={6} class="empty-state">No secrets configured on this branch.</td></tr>}>
                {(s) => (
                  <tr>
                    <td class="mono">{s.key}</td>
                    <td>
                      <span class={`badge ${s.scope === "build_public" ? "badge-info" : "badge-purple"}`}>
                        {s.scope}
                      </span>
                    </td>
                    <td class="mono muted">{s.branch ?? activeBranch()}</td>
                    <td class="mono">v{s.version ?? 1}</td>
                    <td class="mono muted">{formatTime(s.updatedAt)}</td>
                    <td>
                      <button type="button" class="btn btn-danger btn-sm" onClick={() => handleDelete(s.key)}>
                        Delete
                      </button>
                    </td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h3>Audit Log ({audit().length})</h3></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Action</th><th>Key</th><th>Actor</th><th>Time</th></tr></thead>
            <tbody>
              <For each={audit()} fallback={<tr><td colspan={4} class="empty-state">No audit log entries yet.</td></tr>}>
                {(entry) => (
                  <tr>
                    <td><span class="badge badge-muted">{entry.action ?? "event"}</span></td>
                    <td class="mono">{entry.key ?? "—"}</td>
                    <td class="mono muted">{entry.actorId ?? "system"}</td>
                    <td class="mono muted">{formatTime(entry.createdAt)}</td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
