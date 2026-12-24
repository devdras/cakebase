import { createEffect, createSignal, For, Show } from "solid-js";
import { activeBranch, activeTenant, apiFetch, buildHeaders, formatBytes, formatTime } from "../api.ts";

interface StorageObjectMeta {
  bucket: string;
  path: string;
  mimeType: string;
  sizeBytes?: number;
  size?: number;
  scanStatus: "pending" | "clean" | "infected" | string;
  createdAt?: string;
}

export function StorageView() {
  const [objects, setObjects] = createSignal<StorageObjectMeta[]>([]);
  const [bucket, setBucket] = createSignal("uploads");
  const [uploadPath, setUploadPath] = createSignal("");
  const [selectedFile, setSelectedFile] = createSignal<File | null>(null);
  const [previewWidth, setPreviewWidth] = createSignal("320");
  const [previewFmt, setPreviewFmt] = createSignal("webp");
  const [previewUrl, setPreviewUrl] = createSignal<string | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const [status, setStatus] = createSignal<string | null>(null);

  const loadObjects = async () => {
    setError(null);
    try {
      const res = await apiFetch<{ objects: StorageObjectMeta[] }>(
        `/_admin/api/storage/objects?tenantId=${encodeURIComponent(activeTenant())}`,
      );
      setObjects(res.objects ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load storage objects");
    }
  };

  createEffect(() => {
    void activeBranch();
    void activeTenant();
    void loadObjects();
  });

  const handleUpload = async (e: Event) => {
    e.preventDefault();
    const file = selectedFile();
    const b = bucket().trim();
    const p = uploadPath().trim() || file?.name || "";
    if (!file || !b || !p) return;
    setError(null);
    setStatus(null);
    try {
      const headers = buildHeaders({ "Content-Type": file.type || "application/octet-stream" });
      const res = await fetch(`/v1/storage/upload/${encodeURIComponent(b)}/${p}`, {
        method: "POST",
        headers,
        body: file,
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error ?? `Upload failed (${res.status})`);
      }
      setStatus(`Uploaded ${b}/${p} (queued for ClamAV scan)`);
      setUploadPath("");
      await loadObjects();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed");
    }
  };

  const handleScan = async (b: string, p: string) => {
    setError(null);
    setStatus(null);
    try {
      const res = await apiFetch<{ scanStatus?: string }>(
        `/v1/storage/scan/${encodeURIComponent(b)}/${p}`,
        { method: "POST" },
      );
      setStatus(`Scanned ${b}/${p}: ${res.scanStatus ?? "done"}`);
      await loadObjects();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Scan failed");
    }
  };

  const buildRenderUrl = (b: string, p: string) =>
    `/v1/storage/render/${encodeURIComponent(b)}/${p}?w=${encodeURIComponent(previewWidth())}&fmt=${encodeURIComponent(previewFmt())}`;

  const scanBadgeClass = (s: string) =>
    s === "clean" ? "badge-success" : s === "infected" ? "badge-danger" : "badge-warning";

  return (
    <>
      <div class="view-header">
        <p>Branch-isolated object storage, ClamAV quarantine scan status, and <code>Bun.Image</code> render preview.</p>
        <button type="button" class="btn btn-sm" onClick={loadObjects}>Refresh</button>
      </div>

      <Show when={error()}><div class="alert alert-error">{error()}</div></Show>
      <Show when={status()}><div class="alert alert-success">{status()}</div></Show>

      <div class="card">
        <div class="card-header"><h3>Upload Raw Object</h3></div>
        <div class="card-body">
          <form class="form-grid" onSubmit={handleUpload}>
            <div class="field">
              <label>Bucket</label>
              <input class="input" value={bucket()} onInput={(e) => setBucket(e.currentTarget.value)} required />
            </div>
            <div class="field">
              <label>Object Path (optional)</label>
              <input class="input" value={uploadPath()} onInput={(e) => setUploadPath(e.currentTarget.value)} placeholder="avatars/pic.png" />
            </div>
            <div class="field">
              <label>File</label>
              <input class="input" type="file" onChange={(e) => setSelectedFile(e.currentTarget.files?.[0] ?? null)} required />
            </div>
            <button type="submit" class="btn btn-primary">Upload</button>
          </form>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h3>Objects ({objects().length})</h3>
          <div class="form-row">
            <span class="muted" style={{ "font-size": "11.5px" }}>Render width:</span>
            <input class="input" style={{ width: "68px" }} value={previewWidth()} onInput={(e) => setPreviewWidth(e.currentTarget.value)} />
            <select class="select" value={previewFmt()} onChange={(e) => setPreviewFmt(e.currentTarget.value)}>
              <option value="webp">webp</option>
              <option value="jpeg">jpeg</option>
              <option value="png">png</option>
            </select>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Bucket / Path</th><th>MIME</th><th>Size</th><th>Scan Status</th><th>Updated</th><th>Actions</th></tr></thead>
            <tbody>
              <For each={objects()} fallback={<tr><td colspan={6} class="empty-state">No objects stored on this branch.</td></tr>}>
                {(obj) => (
                  <tr>
                    <td class="mono">{obj.bucket}/{obj.path}</td>
                    <td class="mono muted">{obj.mimeType}</td>
                    <td class="mono">{formatBytes(obj.sizeBytes ?? obj.size ?? 0)}</td>
                    <td><span class={`badge ${scanBadgeClass(obj.scanStatus)}`}>{obj.scanStatus}</span></td>
                    <td class="mono muted">{formatTime(obj.createdAt)}</td>
                    <td>
                      <div class="form-row">
                        <button type="button" class="btn btn-warning btn-sm" onClick={() => handleScan(obj.bucket, obj.path)}>
                          Scan
                        </button>
                        <Show when={obj.mimeType.startsWith("image/")}>
                          <button
                            type="button"
                            class="btn btn-sm"
                            onClick={() => setPreviewUrl(buildRenderUrl(obj.bucket, obj.path))}
                          >
                            Render Preview
                          </button>
                        </Show>
                      </div>
                    </td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </div>
      </div>

      <Show when={previewUrl()}>
        <div class="card">
          <div class="card-header">
            <h3>Bun.Image Render Preview</h3>
            <button type="button" class="btn btn-sm" onClick={() => setPreviewUrl(null)}>Close</button>
          </div>
          <div class="card-body">
            <div class="mono muted" style={{ "margin-bottom": "8px" }}>{previewUrl()}</div>
            <img src={previewUrl()!} alt="Rendered preview" style={{ "max-width": "100%", "border-radius": "6px", border: "1px solid var(--border)" }} />
          </div>
        </div>
      </Show>
    </>
  );
}
