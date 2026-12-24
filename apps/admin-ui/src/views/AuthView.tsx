import { createEffect, createSignal, For, Show } from "solid-js";
import { activeBranch, activeTenant, apiFetch, formatTime } from "../api.ts";

interface AuthUser {
  id: string;
  email: string;
  role: string;
  createdAt?: string;
}

interface OrgRow {
  id: string;
  name: string;
  role?: string;
}

interface ApiKeyRow {
  id: string;
  name: string;
  prefix?: string;
  environment?: string;
  scopes?: string[];
  revokedAt?: string | null;
}

interface SinkRecord {
  id: string;
  kind: string;
  destination?: string;
  to?: string;
  subject?: string;
  payload?: unknown;
  createdAt?: string;
}

export function AuthView() {
  const [users, setUsers] = createSignal<AuthUser[]>([]);
  const [orgs, setOrgs] = createSignal<OrgRow[]>([]);
  const [apiKeys, setApiKeys] = createSignal<ApiKeyRow[]>([]);
  const [sink, setSink] = createSignal<SinkRecord[]>([]);
  const [notes, setNotes] = createSignal<string[]>([]);

  const loadAll = async () => {
    const branch = activeBranch();
    const tenant = activeTenant();
    const nextNotes: string[] = [];

    try {
      const r = await apiFetch<{ users: AuthUser[] }>(
        `/_admin/api/auth/users?branch=${encodeURIComponent(branch)}&tenantId=${encodeURIComponent(tenant)}`,
      );
      setUsers(r.users ?? []);
    } catch (err) {
      nextNotes.push(`Users: ${err instanceof Error ? err.message : "unavailable"}`);
      setUsers([]);
    }

    try {
      const r = await apiFetch<{ orgs: OrgRow[] }>("/v1/auth/orgs");
      setOrgs(r.orgs ?? []);
    } catch (err) {
      nextNotes.push(`Orgs (requires auth token): ${err instanceof Error ? err.message : "unavailable"}`);
      setOrgs([]);
    }

    try {
      const r = await apiFetch<{ apiKeys: ApiKeyRow[] }>("/v1/auth/api-keys");
      setApiKeys(r.apiKeys ?? []);
    } catch (err) {
      nextNotes.push(`API Keys (requires auth token): ${err instanceof Error ? err.message : "unavailable"}`);
      setApiKeys([]);
    }

    try {
      const r = await apiFetch<{ records: SinkRecord[] }>(
        `/_admin/api/sink?branch=${encodeURIComponent(branch)}&tenantId=${encodeURIComponent(tenant)}`,
      );
      setSink(r.records ?? []);
    } catch (err) {
      nextNotes.push(`Sink: ${err instanceof Error ? err.message : "unavailable"}`);
      setSink([]);
    }

    setNotes(nextNotes);
  };

  createEffect(() => {
    void activeBranch();
    void activeTenant();
    void loadAll();
  });

  return (
    <>
      <div class="view-header">
        <p>Users, organizations, scoped API keys, and trapped branch outbound email/webhook sink.</p>
        <button type="button" class="btn btn-sm" onClick={loadAll}>Refresh</button>
      </div>

      <Show when={notes().length > 0}>
        <div class="alert alert-warning">{notes().join(" • ")}</div>
      </Show>

      <div class="card">
        <div class="card-header">
          <h3>Users ({users().length})</h3>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>ID</th><th>Email</th><th>Role</th><th>Created</th></tr>
            </thead>
            <tbody>
              <For each={users()} fallback={<tr><td colspan={4} class="empty-state">No users found on branch {activeBranch()}.</td></tr>}>
                {(u) => (
                  <tr>
                    <td class="mono">{u.id}</td>
                    <td>{u.email}</td>
                    <td><span class="badge badge-info">{u.role}</span></td>
                    <td class="mono muted">{formatTime(u.createdAt)}</td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-header"><h3>Organizations ({orgs().length})</h3></div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>ID</th><th>Name</th><th>Role</th></tr></thead>
              <tbody>
                <For each={orgs()} fallback={<tr><td colspan={3} class="empty-state">No orgs loaded.</td></tr>}>
                  {(o) => (
                    <tr>
                      <td class="mono">{o.id}</td>
                      <td>{o.name}</td>
                      <td><span class="badge badge-purple">{o.role ?? "member"}</span></td>
                    </tr>
                  )}
                </For>
              </tbody>
            </table>
          </div>
        </div>

        <div class="card">
          <div class="card-header"><h3>API Keys ({apiKeys().length})</h3></div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Name</th><th>Env</th><th>Scopes</th><th>Status</th></tr></thead>
              <tbody>
                <For each={apiKeys()} fallback={<tr><td colspan={4} class="empty-state">No API keys loaded.</td></tr>}>
                  {(k) => (
                    <tr>
                      <td>{k.name}</td>
                      <td><span class="badge badge-muted">{k.environment ?? "test"}</span></td>
                      <td class="mono">{(k.scopes ?? []).join(", ") || "—"}</td>
                      <td>
                        <span class={`badge ${k.revokedAt ? "badge-danger" : "badge-success"}`}>
                          {k.revokedAt ? "revoked" : "active"}
                        </span>
                      </td>
                    </tr>
                  )}
                </For>
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h3>Trapped Branch Email / Webhook Sink ({sink().length})</h3>
          <span class={`badge ${activeBranch() === "main" ? "badge-muted" : "badge-warning"}`}>
            {activeBranch()}
          </span>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Kind</th><th>Destination / Subject</th><th>Payload</th><th>Time</th></tr></thead>
            <tbody>
              <For each={sink()} fallback={<tr><td colspan={4} class="empty-state">No trapped outbound messages on this branch.</td></tr>}>
                {(r) => (
                  <tr>
                    <td><span class="badge badge-warning">{r.kind}</span></td>
                    <td class="mono">{r.destination ?? r.to ?? r.subject ?? "—"}</td>
                    <td><pre class="pre-json">{JSON.stringify(r.payload ?? r, null, 2)}</pre></td>
                    <td class="mono muted">{formatTime(r.createdAt)}</td>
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
