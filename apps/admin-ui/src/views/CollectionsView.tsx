import { createEffect, createSignal, For, Show } from "solid-js";
import { activeBranch, activeTenant, apiFetch } from "../api.ts";

interface CollectionSchema {
  name: string;
  fields?: Record<string, unknown>;
}

interface CollectionRecord {
  id: string;
  [key: string]: unknown;
}

export function CollectionsView() {
  const [collections, setCollections] = createSignal<CollectionSchema[]>([]);
  const [selected, setSelected] = createSignal<string>("");
  const [records, setRecords] = createSignal<CollectionRecord[]>([]);
  const [insertJson, setInsertJson] = createSignal('{\n  "title": "Sample item"\n}');
  const [error, setError] = createSignal<string | null>(null);
  const [status, setStatus] = createSignal<string | null>(null);

  const loadCollections = async () => {
    setError(null);
    try {
      const res = await apiFetch<{ collections: CollectionSchema[] }>("/v1/collections");
      setCollections(res.collections);
      if (!selected() && res.collections[0]) {
        setSelected(res.collections[0].name);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load collections");
    }
  };

  const loadRecords = async (name: string) => {
    if (!name) return;
    setError(null);
    try {
      const res = await apiFetch<{ data: CollectionRecord[] }>(`/v1/collections/${encodeURIComponent(name)}?limit=100`);
      setRecords(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to load records for ${name}`);
      setRecords([]);
    }
  };

  createEffect(() => {
    void activeBranch();
    void activeTenant();
    void loadCollections();
  });

  createEffect(() => {
    const name = selected();
    void activeBranch();
    void activeTenant();
    if (name) void loadRecords(name);
  });

  const handleInsert = async (e: Event) => {
    e.preventDefault();
    const name = selected();
    if (!name) return;
    setError(null);
    setStatus(null);
    try {
      const parsed = JSON.parse(insertJson()) as Record<string, unknown>;
      await apiFetch(`/v1/collections/${encodeURIComponent(name)}`, {
        method: "POST",
        body: JSON.stringify(parsed),
      });
      setStatus(`Inserted record into "${name}"`);
      await loadRecords(name);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Insert failed");
    }
  };

  const handleDelete = async (id: string) => {
    const name = selected();
    if (!name) return;
    setError(null);
    try {
      await apiFetch(`/v1/collections/${encodeURIComponent(name)}/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      await loadRecords(name);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed");
    }
  };

  return (
    <>
      <div class="view-header">
        <p>Browse collection schemas, query tenant-scoped records, insert JSON, and delete rows.</p>
        <div class="form-row">
          <select class="select" value={selected()} onChange={(e) => setSelected(e.currentTarget.value)}>
            <For each={collections()} fallback={<option value="">No collections</option>}>
              {(col) => <option value={col.name}>{col.name}</option>}
            </For>
          </select>
          <button type="button" class="btn btn-sm" onClick={() => loadRecords(selected())} disabled={!selected()}>
            Refresh
          </button>
        </div>
      </div>

      <Show when={error()}><div class="alert alert-error">{error()}</div></Show>
      <Show when={status()}><div class="alert alert-success">{status()}</div></Show>

      <div class="grid-2">
        <div class="card">
          <div class="card-header">
            <h3>Schemas ({collections().length})</h3>
          </div>
          <div class="card-body">
            <Show when={collections().length > 0} fallback={<div class="empty-state">No collections registered on this server.</div>}>
              <div class="form-row">
                <For each={collections()}>
                  {(col) => (
                    <button
                      type="button"
                      class={`btn btn-sm ${selected() === col.name ? "btn-primary" : ""}`}
                      onClick={() => setSelected(col.name)}
                    >
                      {col.name}
                    </button>
                  )}
                </For>
              </div>
            </Show>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h3>Insert Record ({selected() || "none"})</h3>
          </div>
          <div class="card-body">
            <form onSubmit={handleInsert}>
              <textarea
                class="textarea"
                value={insertJson()}
                onInput={(e) => setInsertJson(e.currentTarget.value)}
              />
              <div style={{ "margin-top": "8px" }}>
                <button type="submit" class="btn btn-primary btn-sm" disabled={!selected()}>
                  Insert JSON Record
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h3>Records ({records().length})</h3>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>ID</th>
                <th>Document</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              <For
                each={records()}
                fallback={<tr><td colspan={3} class="empty-state">No records found.</td></tr>}
              >
                {(rec) => (
                  <tr>
                    <td class="mono">{String(rec.id ?? "")}</td>
                    <td><pre class="pre-json">{JSON.stringify(rec, null, 2)}</pre></td>
                    <td>
                      <button type="button" class="btn btn-danger btn-sm" onClick={() => handleDelete(String(rec.id))}>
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
    </>
  );
}
