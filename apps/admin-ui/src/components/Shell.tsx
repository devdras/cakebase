import { createSignal, For, Show, type JSX } from "solid-js";
import { activeBranch, activeTenant, apiFetch, setActiveBranch, setActiveTenant } from "../api.ts";

export type ViewId =
  | "dashboards"
  | "collections"
  | "auth"
  | "queues"
  | "storage"
  | "secrets"
  | "logs"
  | "flags"
  | "tours"
  | "i18n"
  | "ai";

export interface NavItem {
  id: ViewId;
  label: string;
  section: string;
}

export const NAV_ITEMS: NavItem[] = [
  { id: "dashboards", label: "Dashboards", section: "Observability" },
  { id: "logs", label: "Live Logs (SSE)", section: "Observability" },
  { id: "collections", label: "Collections", section: "Platform" },
  { id: "auth", label: "Auth & Orgs", section: "Platform" },
  { id: "queues", label: "Queues & Workflows", section: "Platform" },
  { id: "storage", label: "Storage", section: "Platform" },
  { id: "secrets", label: "Secrets Vault", section: "Security" },
  { id: "flags", label: "Feature Flags", section: "Product" },
  { id: "tours", label: "Tours", section: "Product" },
  { id: "i18n", label: "i18n", section: "Product" },
  { id: "ai", label: "AI & MCP", section: "Intelligence" },
];

export interface BranchInfo {
  name: string;
  parentBranch?: string | null;
}

export interface ShellProps {
  activeView: ViewId;
  onSelectView: (view: ViewId) => void;
  branches: BranchInfo[];
  onRefreshBranches: () => Promise<void>;
  children: JSX.Element;
}

export function Shell(props: ShellProps) {
  const [newBranchOpen, setNewBranchOpen] = createSignal(false);
  const [newBranchName, setNewBranchName] = createSignal("");
  const [branchError, setBranchError] = createSignal<string | null>(null);
  const [branchBusy, setBranchBusy] = createSignal(false);

  const sections = () => {
    const order: string[] = [];
    for (const item of NAV_ITEMS) {
      if (!order.includes(item.section)) order.push(item.section);
    }
    return order;
  };

  const currentTitle = () => NAV_ITEMS.find((i) => i.id === props.activeView)?.label ?? "Cakebase Admin";

  const handleCreateBranch = async (e: Event) => {
    e.preventDefault();
    const name = newBranchName().trim();
    if (!name) return;
    setBranchBusy(true);
    setBranchError(null);
    try {
      await apiFetch("/_admin/api/branches", {
        method: "POST",
        body: JSON.stringify({ name, parentBranch: activeBranch() }),
      });
      setNewBranchName("");
      setNewBranchOpen(false);
      await props.onRefreshBranches();
      setActiveBranch(name);
    } catch (err) {
      setBranchError(err instanceof Error ? err.message : "Failed to create branch");
    } finally {
      setBranchBusy(false);
    }
  };

  const handleDeleteBranch = async () => {
    const target = activeBranch();
    if (target === "main") return;
    setBranchBusy(true);
    setBranchError(null);
    try {
      await apiFetch(`/_admin/api/branches/${encodeURIComponent(target)}`, { method: "DELETE" });
      setActiveBranch("main");
      await props.onRefreshBranches();
    } catch (err) {
      setBranchError(err instanceof Error ? err.message : "Failed to delete branch");
    } finally {
      setBranchBusy(false);
    }
  };

  return (
    <div class="app-shell">
      <aside class="sidebar">
        <div class="sidebar-brand">
          <div class="brand-mark">CB</div>
          <div class="brand-text">
            <strong>Cakebase Admin</strong>
            <span>Embedded Console</span>
          </div>
        </div>
        <nav class="sidebar-nav" aria-label="Primary navigation">
          <For each={sections()}>
            {(section) => (
              <>
                <div class="nav-section-label">{section}</div>
                <For each={NAV_ITEMS.filter((i) => i.section === section)}>
                  {(item) => (
                    <button
                      type="button"
                      class={`nav-item ${props.activeView === item.id ? "active" : ""}`}
                      onClick={() => props.onSelectView(item.id)}
                    >
                      <span class="nav-dot" />
                      <span>{item.label}</span>
                    </button>
                  )}
                </For>
              </>
            )}
          </For>
        </nav>
      </aside>

      <div class="main-area">
        <header class="topbar">
          <div class="topbar-title">
            <h1>{currentTitle()}</h1>
            <span class={`badge ${activeBranch() === "main" ? "badge-success" : "badge-warning"}`}>
              {activeBranch()}
            </span>
          </div>

          <div class="topbar-controls">
            <div class="control-group">
              <span class="control-label">Branch</span>
              <select
                aria-label="Active branch"
                value={activeBranch()}
                onChange={(e) => setActiveBranch(e.currentTarget.value)}
              >
                <For each={props.branches.length > 0 ? props.branches : [{ name: "main" }]}>
                  {(b) => <option value={b.name}>{b.name}</option>}
                </For>
              </select>
            </div>

            <button
              type="button"
              class="btn btn-sm"
              onClick={() => {
                setBranchError(null);
                setNewBranchOpen((v) => !v);
              }}
            >
              + Branch
            </button>

            <Show when={activeBranch() !== "main"}>
              <button
                type="button"
                class="btn btn-danger btn-sm"
                disabled={branchBusy()}
                onClick={handleDeleteBranch}
              >
                Delete
              </button>
            </Show>

            <div class="control-group">
              <span class="control-label">Tenant</span>
              <input
                aria-label="Active tenant"
                value={activeTenant()}
                onInput={(e) => setActiveTenant(e.currentTarget.value.trim() || "default")}
                placeholder="default"
              />
            </div>
          </div>
        </header>

        <Show when={newBranchOpen()}>
          <div class="branch-banner" style={{ background: "var(--bg-elevated)", "border-color": "var(--border)" }}>
            <form class="form-row" onSubmit={handleCreateBranch}>
              <span class="mono muted">Fork from {activeBranch()}:</span>
              <input
                class="input"
                placeholder="feat/my-branch"
                value={newBranchName()}
                onInput={(e) => setNewBranchName(e.currentTarget.value)}
                required
              />
              <button type="submit" class="btn btn-primary btn-sm" disabled={branchBusy()}>
                Create
              </button>
              <button type="button" class="btn btn-sm" onClick={() => setNewBranchOpen(false)}>
                Cancel
              </button>
              <Show when={branchError()}>
                <span style={{ color: "#fca5a5" }}>{branchError()}</span>
              </Show>
            </form>
          </div>
        </Show>

        <Show when={activeBranch() !== "main"}>
          <div class="branch-banner" role="status">
            <div>
              Branch <strong>{activeBranch()}</strong> active — Emails &amp; webhooks trapped in branch sink • Recurring cron disabled by default
            </div>
            <button type="button" class="btn btn-warning btn-sm" onClick={() => setActiveBranch("main")}>
              Switch to main
            </button>
          </div>
        </Show>

        <main class="content-scroll">
          <div class="view-stack">{props.children}</div>
        </main>
      </div>
    </div>
  );
}
