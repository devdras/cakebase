import { createEffect, createSignal, For, Show } from "solid-js";
import { activeBranch, activeTenant, apiFetch } from "../api.ts";

interface MissingKeyRow {
  locale: string;
  namespace: string;
  key: string;
  count?: number;
}

export function I18nView() {
  const [namespaces, setNamespaces] = createSignal<string[]>([]);
  const [missing, setMissing] = createSignal<MissingKeyRow[]>([]);
  const [locale, setLocale] = createSignal("en");
  const [namespace, setNamespace] = createSignal("common");
  const [entriesJson, setEntriesJson] = createSignal('{\n  "welcome": "Welcome to Cakebase"\n}');
  const [error, setError] = createSignal<string | null>(null);
  const [status, setStatus] = createSignal<string | null>(null);

  const loadAll = async () => {
    setError(null);
    const branch = activeBranch();
    const tenant = activeTenant();
    try {
      const [nsRes, mRes] = await Promise.all([
        apiFetch<{ namespaces: string[] }>(`/_admin/api/i18n/namespaces?branch=${encodeURIComponent(branch)}&tenantId=${encodeURIComponent(tenant)}`),
        apiFetch<{ missing: MissingKeyRow[] }>(`/_admin/api/i18n/missing?branch=${encodeURIComponent(branch)}&tenantId=${encodeURIComponent(tenant)}`),
      ]);
      setNamespaces(nsRes.namespaces ?? []);
      setMissing(mRes.missing ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load i18n data");
    }
  };

  createEffect(() => {
    void activeBranch();
    void activeTenant();
    void loadAll();
  });

  const handleSaveBundle = async (e: Event) => {
    e.preventDefault();
    setError(null);
    setStatus(null);
    try {
      const entries = JSON.parse(entriesJson()) as Record<string, string>;
      await apiFetch(`/_admin/api/i18n/${encodeURIComponent(locale().trim())}/${encodeURIComponent(namespace().trim())}`, {
        method: "POST",
        body: JSON.stringify({
          branch: activeBranch(),
          tenantId: activeTenant(),
          entries,
        }),
      });
      setStatus(`Saved bundle ${locale()}/${namespace()}`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save bundle");
    }
  };

  return (
    <>
      <div class="view-header">
        <p>Edit localization bundles per locale/namespace and triage dev missing-key reports.</p>
        <button type="button" class="btn btn-sm" onClick={loadAll}>Refresh</button>
      </div>

      <Show when={error()}><div class="alert alert-error">{error()}</div></Show>
      <Show when={status()}><div class="alert alert-success">{status()}</div></Show>

      <div class="grid-2">
        <div class="card">
          <div class="card-header"><h3>Namespaces ({namespaces().length})</h3></div>
          <div class="card-body">
            <Show when={namespaces().length > 0} fallback={<div class="empty-state">No namespaces yet.</div>}>
              <div class="form-row">
                <For each={namespaces()}>
                  {(ns) => (
                    <button type="button" class="btn btn-sm" onClick={() => setNamespace(ns)}>
                      {ns}
                    </button>
                  )}
                </For>
              </div>
            </Show>
          </div>
        </div>

        <div class="card">
          <div class="card-header"><h3>Save Locale Bundle</h3></div>
          <div class="card-body">
            <form onSubmit={handleSaveBundle}>
              <div class="form-grid" style={{ "margin-bottom": "10px" }}>
                <div class="field">
                  <label>Locale</label>
                  <input class="input mono" value={locale()} onInput={(e) => setLocale(e.currentTarget.value)} required />
                </div>
                <div class="field">
                  <label>Namespace</label>
                  <input class="input mono" value={namespace()} onInput={(e) => setNamespace(e.currentTarget.value)} required />
                </div>
              </div>
              <div class="field" style={{ "margin-bottom": "10px" }}>
                <label>Entries (JSON)</label>
                <textarea class="textarea" value={entriesJson()} onInput={(e) => setEntriesJson(e.currentTarget.value)} />
              </div>
              <button type="submit" class="btn btn-primary btn-sm">Save Bundle</button>
            </form>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h3>Dev Missing-Key Inbox ({missing().length})</h3></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Locale</th><th>Namespace</th><th>Key</th><th>Reports</th></tr></thead>
            <tbody>
              <For each={missing()} fallback={<tr><td colspan={4} class="empty-state">No missing keys reported.</td></tr>}>
                {(row) => (
                  <tr>
                    <td class="mono">{row.locale}</td>
                    <td class="mono">{row.namespace}</td>
                    <td class="mono" style={{ color: "#fcd34d" }}>{row.key}</td>
                    <td class="mono">{row.count ?? 1}</td>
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
