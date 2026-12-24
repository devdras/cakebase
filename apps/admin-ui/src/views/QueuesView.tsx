import { createEffect, createSignal, For, Show } from "solid-js";
import { activeBranch, activeTenant, apiFetch, formatTime } from "../api.ts";

interface DlqJob {
  id: string;
  queue?: string;
  name?: string;
  attempts?: number;
  lastError?: string;
  failedAt?: string;
}

interface WorkflowRun {
  id: string;
  workflowName: string;
  status: string;
  branch: string;
  tenantId: string;
  createdAt?: string;
}

interface WorkflowStep {
  stepKey: string;
  status?: string;
  output?: unknown;
  updatedAt?: string;
}

export function QueuesView() {
  const [stats, setStats] = createSignal<Record<string, unknown>>({});
  const [dlq, setDlq] = createSignal<DlqJob[]>([]);
  const [runs, setRuns] = createSignal<WorkflowRun[]>([]);
  const [expandedRunId, setExpandedRunId] = createSignal<string | null>(null);
  const [runDetail, setRunDetail] = createSignal<{ run: WorkflowRun; steps: WorkflowStep[] } | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const [status, setStatus] = createSignal<string | null>(null);

  const loadAll = async () => {
    setError(null);
    const branch = activeBranch();
    const tenant = activeTenant();
    try {
      const [sRes, dRes, rRes] = await Promise.all([
        apiFetch<{ stats: Record<string, unknown> }>(`/_admin/api/queues/stats?branch=${encodeURIComponent(branch)}`),
        apiFetch<{ jobs: DlqJob[] }>(`/_admin/api/queues/dlq?branch=${encodeURIComponent(branch)}`),
        apiFetch<{ runs: WorkflowRun[] }>(
          `/_admin/api/workflows/runs?branch=${encodeURIComponent(branch)}&tenantId=${encodeURIComponent(tenant)}`,
        ),
      ]);
      setStats(sRes.stats ?? {});
      setDlq(dRes.jobs ?? []);
      setRuns(rRes.runs ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load queue/workflow data");
    }
  };

  createEffect(() => {
    void activeBranch();
    void activeTenant();
    void loadAll();
  });

  const handleReplay = async (jobId: string) => {
    setError(null);
    setStatus(null);
    try {
      await apiFetch(`/_admin/api/queues/dlq/${encodeURIComponent(jobId)}/replay`, { method: "POST" });
      setStatus(`Replayed DLQ job ${jobId}`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Replay failed");
    }
  };

  const toggleRun = async (runId: string) => {
    if (expandedRunId() === runId) {
      setExpandedRunId(null);
      setRunDetail(null);
      return;
    }
    setExpandedRunId(runId);
    try {
      const detail = await apiFetch<{ run: WorkflowRun; steps: WorkflowStep[] }>(
        `/_admin/api/workflows/runs/${encodeURIComponent(runId)}`,
      );
      setRunDetail(detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load workflow steps");
    }
  };

  return (
    <>
      <div class="view-header">
        <p>Background queue statistics, Dead-Letter Queue 1-click replay, and durable workflow step memoization.</p>
        <button type="button" class="btn btn-sm" onClick={loadAll}>Refresh</button>
      </div>

      <Show when={error()}><div class="alert alert-error">{error()}</div></Show>
      <Show when={status()}><div class="alert alert-success">{status()}</div></Show>

      <div class="card">
        <div class="card-header"><h3>Queue Stats</h3></div>
        <div class="card-body">
          <pre class="pre-json">{JSON.stringify(stats(), null, 2)}</pre>
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h3>Dead-Letter Queue ({dlq().length})</h3></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Job ID</th><th>Queue / Name</th><th>Attempts</th><th>Last Error</th><th>Action</th></tr></thead>
            <tbody>
              <For each={dlq()} fallback={<tr><td colspan={5} class="empty-state">DLQ is empty.</td></tr>}>
                {(job) => (
                  <tr>
                    <td class="mono">{job.id}</td>
                    <td class="mono">{job.queue ?? job.name ?? "default"}</td>
                    <td class="mono">{job.attempts ?? "—"}</td>
                    <td class="mono" style={{ color: "#fca5a5" }}>{job.lastError ?? "—"}</td>
                    <td>
                      <button type="button" class="btn btn-warning btn-sm" onClick={() => handleReplay(job.id)}>
                        Replay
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
        <div class="card-header"><h3>Workflow Runs ({runs().length})</h3></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Run ID</th><th>Workflow</th><th>Status</th><th>Created</th><th>Steps</th></tr></thead>
            <tbody>
              <For each={runs()} fallback={<tr><td colspan={5} class="empty-state">No workflow runs recorded.</td></tr>}>
                {(run) => (
                  <>
                    <tr>
                      <td class="mono">{run.id}</td>
                      <td class="mono">{run.workflowName}</td>
                      <td>
                        <span class={`badge ${run.status === "completed" ? "badge-success" : run.status === "failed" ? "badge-danger" : "badge-info"}`}>
                          {run.status}
                        </span>
                      </td>
                      <td class="mono muted">{formatTime(run.createdAt)}</td>
                      <td>
                        <button type="button" class="btn btn-sm" onClick={() => toggleRun(run.id)}>
                          {expandedRunId() === run.id ? "Hide Steps" : "Inspect Steps"}
                        </button>
                      </td>
                    </tr>
                    <Show when={expandedRunId() === run.id && runDetail()}>
                      <tr>
                        <td colspan={5} style={{ background: "var(--bg-canvas)" }}>
                          <pre class="pre-json">{JSON.stringify(runDetail()?.steps ?? [], null, 2)}</pre>
                        </td>
                      </tr>
                    </Show>
                  </>
                )}
              </For>
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
