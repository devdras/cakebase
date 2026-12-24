import { createEffect, createSignal, For, Show } from "solid-js";
import { activeBranch, activeTenant, apiFetch, formatTime } from "../api.ts";

interface PromptRecord {
  name: string;
  version?: number;
  template: string;
  modelHint?: string | null;
}

interface McpStatus {
  devEnabled: boolean;
  prodEnabled: boolean;
  nodeEnv?: string;
  devBlockedReason?: string | null;
}

interface HitlApproval {
  id: string;
  toolName?: string;
  action?: string;
  status: string;
  reason?: string;
  createdAt?: string;
  payload?: unknown;
}

export function AiMcpView() {
  const [usage, setUsage] = createSignal<Record<string, unknown>>({});
  const [budgetTokens, setBudgetTokens] = createSignal("100000");
  const [prompts, setPrompts] = createSignal<PromptRecord[]>([]);
  const [promptName, setPromptName] = createSignal("");
  const [promptTemplate, setPromptTemplate] = createSignal("Summarize: {{input}}");
  const [mcpStatus, setMcpStatus] = createSignal<McpStatus | null>(null);
  const [approvals, setApprovals] = createSignal<HitlApproval[]>([]);
  const [error, setError] = createSignal<string | null>(null);
  const [status, setStatus] = createSignal<string | null>(null);

  const loadAll = async () => {
    setError(null);
    const branch = activeBranch();
    const tenant = activeTenant();
    try {
      const [uRes, pRes, mRes, aRes] = await Promise.all([
        apiFetch<{ usage: Record<string, unknown> }>(
          `/_admin/api/ai/usage?branch=${encodeURIComponent(branch)}&tenantId=${encodeURIComponent(tenant)}`,
        ),
        apiFetch<{ prompts: PromptRecord[] }>(`/v1/ai/prompts?branch=${encodeURIComponent(branch)}`),
        apiFetch<McpStatus>("/_admin/api/mcp/status"),
        apiFetch<{ approvals: HitlApproval[] }>(`/_admin/api/mcp/approvals?branch=${encodeURIComponent(branch)}`),
      ]);
      setUsage(uRes.usage ?? {});
      setPrompts(pRes.prompts ?? []);
      setMcpStatus(mRes);
      setApprovals(aRes.approvals ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load AI/MCP data");
    }
  };

  createEffect(() => {
    void activeBranch();
    void activeTenant();
    void loadAll();
  });

  const handleSetBudget = async (e: Event) => {
    e.preventDefault();
    const maxTokens = Number.parseInt(budgetTokens(), 10);
    if (!Number.isFinite(maxTokens)) return;
    setError(null);
    setStatus(null);
    try {
      await apiFetch("/_admin/api/ai/budgets", {
        method: "POST",
        body: JSON.stringify({
          branch: activeBranch(),
          tenantId: activeTenant(),
          maxTokens,
        }),
      });
      setStatus(`Updated AI token budget to ${maxTokens}`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Budget update failed");
    }
  };

  const handleSavePrompt = async (e: Event) => {
    e.preventDefault();
    const name = promptName().trim();
    if (!name) return;
    setError(null);
    setStatus(null);
    try {
      await apiFetch("/v1/ai/prompts", {
        method: "POST",
        body: JSON.stringify({
          name,
          template: promptTemplate(),
          branch: activeBranch(),
        }),
      });
      setPromptName("");
      setStatus(`Saved prompt "${name}"`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Prompt save failed");
    }
  };

  const handleDecision = async (id: string, action: "approve" | "reject") => {
    setError(null);
    setStatus(null);
    try {
      await apiFetch(`/_admin/api/mcp/approvals/${encodeURIComponent(id)}/${action}`, {
        method: "POST",
        body: JSON.stringify({ branch: activeBranch() }),
      });
      setStatus(`HITL request ${id} ${action === "approve" ? "approved" : "rejected"}`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to ${action} request`);
    }
  };

  return (
    <>
      <div class="view-header">
        <p>AI Gateway token budgets, versioned prompts, MCP kill-switches, and HITL approval inbox.</p>
        <button type="button" class="btn btn-sm" onClick={loadAll}>Refresh</button>
      </div>

      <Show when={error()}><div class="alert alert-error">{error()}</div></Show>
      <Show when={status()}><div class="alert alert-success">{status()}</div></Show>

      <div class="grid-2">
        <div class="card">
          <div class="card-header"><h3>MCP Kill-Switch Status</h3></div>
          <div class="card-body">
            <Show when={mcpStatus()} fallback={<div class="muted">Loading status...</div>}>
              {(s) => (
                <div style={{ display: "flex", "flex-direction": "column", gap: "10px" }}>
                  <div class="form-row">
                    <span>NODE_ENV:</span>
                    <span class={`badge ${s().nodeEnv === "production" ? "badge-danger" : "badge-info"}`}>
                      {s().nodeEnv ?? "development"}
                    </span>
                  </div>
                  <div class="form-row">
                    <span>Dev MCP (<code>/_mcp/dev</code>):</span>
                    <span class={`badge ${s().devEnabled ? "badge-success" : "badge-danger"}`}>
                      {s().devEnabled ? "ENABLED" : "BLOCKED"}
                    </span>
                  </div>
                  <div class="form-row">
                    <span>Prod MCP (<code>/_mcp/v1</code>):</span>
                    <span class={`badge ${s().prodEnabled ? "badge-success" : "badge-muted"}`}>
                      {s().prodEnabled ? "ENABLED" : "DISABLED"}
                    </span>
                  </div>
                  <Show when={s().nodeEnv === "production" || s().devBlockedReason}>
                    <div class="alert alert-warning">
                      Production hard-block active: {s().devBlockedReason ?? "Dev MCP is strictly disabled in production."}
                    </div>
                  </Show>
                </div>
              )}
            </Show>
          </div>
        </div>

        <div class="card">
          <div class="card-header"><h3>AI Token Usage &amp; Budget</h3></div>
          <div class="card-body">
            <pre class="pre-json" style={{ "margin-bottom": "10px" }}>{JSON.stringify(usage(), null, 2)}</pre>
            <form class="form-row" onSubmit={handleSetBudget}>
              <input class="input mono" value={budgetTokens()} onInput={(e) => setBudgetTokens(e.currentTarget.value)} />
              <button type="submit" class="btn btn-primary btn-sm">Set Max Tokens</button>
            </form>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h3>HITL Approval Inbox ({approvals().length})</h3></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>ID</th><th>Tool / Action</th><th>Status</th><th>Time</th><th>Decision</th></tr></thead>
            <tbody>
              <For each={approvals()} fallback={<tr><td colspan={5} class="empty-state">No pending HITL approvals.</td></tr>}>
                {(a) => (
                  <tr>
                    <td class="mono">{a.id}</td>
                    <td class="mono">{a.toolName ?? a.action ?? "—"}</td>
                    <td>
                      <span class={`badge ${a.status === "approved" ? "badge-success" : a.status === "rejected" ? "badge-danger" : "badge-warning"}`}>
                        {a.status}
                      </span>
                    </td>
                    <td class="mono muted">{formatTime(a.createdAt)}</td>
                    <td>
                      <div class="form-row">
                        <button type="button" class="btn btn-success btn-sm" onClick={() => handleDecision(a.id, "approve")}>
                          Approve
                        </button>
                        <button type="button" class="btn btn-danger btn-sm" onClick={() => handleDecision(a.id, "reject")}>
                          Reject
                        </button>
                      </div>
                    </td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h3>Versioned Prompts ({prompts().length})</h3></div>
        <div class="card-body">
          <form onSubmit={handleSavePrompt} style={{ "margin-bottom": "14px" }}>
            <div class="field" style={{ "margin-bottom": "8px" }}>
              <label>Prompt Name</label>
              <input class="input mono" value={promptName()} onInput={(e) => setPromptName(e.currentTarget.value)} placeholder="support-summary" required />
            </div>
            <div class="field" style={{ "margin-bottom": "8px" }}>
              <label>Template</label>
              <textarea class="textarea" value={promptTemplate()} onInput={(e) => setPromptTemplate(e.currentTarget.value)} />
            </div>
            <button type="submit" class="btn btn-primary btn-sm">Save Prompt</button>
          </form>

          <div class="table-wrap">
            <table>
              <thead><tr><th>Name</th><th>Version</th><th>Template</th></tr></thead>
              <tbody>
                <For each={prompts()} fallback={<tr><td colspan={3} class="empty-state">No prompts saved yet.</td></tr>}>
                  {(p) => (
                    <tr>
                      <td class="mono">{p.name}</td>
                      <td class="mono">v{p.version ?? 1}</td>
                      <td class="mono">{p.template}</td>
                    </tr>
                  )}
                </For>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </>
  );
}
