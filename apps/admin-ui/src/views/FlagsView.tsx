import { createEffect, createSignal, For, Show } from "solid-js";
import { activeBranch, activeTenant, apiFetch } from "../api.ts";

interface FeatureFlag {
  key: string;
  valueType?: string;
  defaultValue?: unknown;
  enabled?: boolean;
  description?: string | null;
  branchOverride?: unknown;
}

export function FlagsView() {
  const [flags, setFlags] = createSignal<FeatureFlag[]>([]);
  const [key, setKey] = createSignal("");
  const [valueStr, setValueStr] = createSignal("true");
  const [description, setDescription] = createSignal("");
  const [overrideVal, setOverrideVal] = createSignal("false");
  const [error, setError] = createSignal<string | null>(null);
  const [status, setStatus] = createSignal<string | null>(null);

  const loadFlags = async () => {
    setError(null);
    try {
      const res = await apiFetch<{ flags: FeatureFlag[] }>(
        `/_admin/api/flags?branch=${encodeURIComponent(activeBranch())}&tenantId=${encodeURIComponent(activeTenant())}`,
      );
      setFlags(res.flags ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load flags");
    }
  };

  createEffect(() => {
    void activeBranch();
    void activeTenant();
    void loadFlags();
  });

  const parseValue = (raw: string): unknown => {
    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  };

  const handleSave = async (e: Event) => {
    e.preventDefault();
    const k = key().trim();
    if (!k) return;
    setError(null);
    setStatus(null);
    const parsed = parseValue(valueStr());
    const valueType = typeof parsed === "boolean" ? "boolean" : typeof parsed === "number" ? "number" : "string";
    try {
      await apiFetch("/_admin/api/flags", {
        method: "POST",
        body: JSON.stringify({
          key: k,
          valueType,
          defaultValue: parsed,
          description: description().trim() || null,
          enabled: true,
          branch: activeBranch(),
          tenantId: activeTenant(),
        }),
      });
      setKey("");
      setDescription("");
      setStatus(`Saved flag "${k}"`);
      await loadFlags();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save flag");
    }
  };

  const handleOverride = async (flagKey: string) => {
    setError(null);
    setStatus(null);
    try {
      await apiFetch(`/_admin/api/flags/${encodeURIComponent(flagKey)}/override`, {
        method: "POST",
        body: JSON.stringify({
          branch: activeBranch(),
          tenantId: activeTenant(),
          value: parseValue(overrideVal()),
          enabled: true,
        }),
      });
      setStatus(`Applied override on "${flagKey}" for branch "${activeBranch()}"`);
      await loadFlags();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Override failed");
    }
  };

  const handleRollback = async (flagKey: string) => {
    setError(null);
    setStatus(null);
    try {
      await apiFetch(`/_admin/api/flags/${encodeURIComponent(flagKey)}/rollback`, {
        method: "POST",
        body: JSON.stringify({
          branch: activeBranch(),
          tenantId: activeTenant(),
          reason: "Admin UI 1-click rollback",
        }),
      });
      setStatus(`Rolled back "${flagKey}"`);
      await loadFlags();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Rollback failed");
    }
  };

  const handleDelete = async (flagKey: string) => {
    setError(null);
    try {
      await apiFetch(
        `/_admin/api/flags/${encodeURIComponent(flagKey)}?branch=${encodeURIComponent(activeBranch())}&tenantId=${encodeURIComponent(activeTenant())}`,
        { method: "DELETE" },
      );
      await loadFlags();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed");
    }
  };

  return (
    <>
      <div class="view-header">
        <p>OpenFeature (OFREP) feature flags with branch overrides and 1-click rollback.</p>
        <div class="form-row">
          <span class="muted" style={{ "font-size": "11.5px" }}>Override value:</span>
          <input class="input mono" style={{ width: "90px" }} value={overrideVal()} onInput={(e) => setOverrideVal(e.currentTarget.value)} />
          <button type="button" class="btn btn-sm" onClick={loadFlags}>Refresh</button>
        </div>
      </div>

      <Show when={error()}><div class="alert alert-error">{error()}</div></Show>
      <Show when={status()}><div class="alert alert-success">{status()}</div></Show>

      <div class="card">
        <div class="card-header"><h3>Create / Update Flag</h3></div>
        <div class="card-body">
          <form class="form-grid" onSubmit={handleSave}>
            <div class="field">
              <label>Key</label>
              <input class="input mono" value={key()} onInput={(e) => setKey(e.currentTarget.value)} placeholder="new-checkout-ui" required />
            </div>
            <div class="field">
              <label>Default Value (JSON)</label>
              <input class="input mono" value={valueStr()} onInput={(e) => setValueStr(e.currentTarget.value)} />
            </div>
            <div class="field">
              <label>Description</label>
              <input class="input" value={description()} onInput={(e) => setDescription(e.currentTarget.value)} placeholder="Optional description" />
            </div>
            <button type="submit" class="btn btn-primary">Save Flag</button>
          </form>
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h3>Flags ({flags().length})</h3></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Key</th><th>Default Value</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              <For each={flags()} fallback={<tr><td colspan={4} class="empty-state">No flags defined.</td></tr>}>
                {(flag) => (
                  <tr>
                    <td class="mono">{flag.key}</td>
                    <td class="mono">{JSON.stringify(flag.defaultValue)}</td>
                    <td>
                      <span class={`badge ${flag.enabled !== false ? "badge-success" : "badge-muted"}`}>
                        {flag.enabled !== false ? "enabled" : "disabled"}
                      </span>
                    </td>
                    <td>
                      <div class="form-row">
                        <button type="button" class="btn btn-sm" onClick={() => handleOverride(flag.key)}>Override</button>
                        <button type="button" class="btn btn-warning btn-sm" onClick={() => handleRollback(flag.key)}>Rollback</button>
                        <button type="button" class="btn btn-danger btn-sm" onClick={() => handleDelete(flag.key)}>Delete</button>
                      </div>
                    </td>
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
