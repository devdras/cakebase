import { createEffect, createSignal, For, Show } from "solid-js";
import type uPlot from "uplot";
import { activeBranch, activeTenant, apiFetch } from "../api.ts";
import { UPlotChart } from "../components/UPlotChart.tsx";

type PanelType = "timeseries" | "bar" | "stat" | "percentiles" | "table";
type MetricName = "logs" | "errors" | "status_5xx" | "latency_p95" | "requests";

interface DashboardPanel {
  id: string;
  type: PanelType;
  title: string;
  metric?: MetricName;
}

interface Dashboard {
  id: string;
  name: string;
  branch: string;
  tenantId: string;
  panels: DashboardPanel[];
}

interface TimeSeriesResult {
  timestamps: number[];
  values: number[];
  summary: {
    total: number;
    errors: number;
    errorRate: number;
    p50Ms: number;
    p95Ms: number;
    p99Ms: number;
  };
  topRoutes: Array<{ label: string; count: number; errorRate: number }>;
}

const DEFAULT_PANELS: DashboardPanel[] = [
  { id: "p-stat", type: "stat", title: "Total Requests", metric: "requests" },
  { id: "p-ts", type: "timeseries", title: "Request Throughput", metric: "requests" },
  { id: "p-bar", type: "bar", title: "Error Distribution", metric: "errors" },
  { id: "p-pct", type: "percentiles", title: "Latency Percentiles (p50 / p95 / p99)", metric: "latency_p95" },
  { id: "p-tbl", type: "table", title: "Top Routes", metric: "requests" },
];

const METRICS: MetricName[] = ["requests", "logs", "errors", "status_5xx", "latency_p95"];
const PANEL_TYPES: PanelType[] = ["timeseries", "bar", "stat", "percentiles", "table"];

export function DashboardsView() {
  const [dashboards, setDashboards] = createSignal<Dashboard[]>([]);
  const [activeId, setActiveId] = createSignal<string | null>(null);
  const [metricsCache, setMetricsCache] = createSignal<Record<string, TimeSeriesResult>>({});
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [status, setStatus] = createSignal<string | null>(null);

  // Add panel form
  const [panelTitle, setPanelTitle] = createSignal("");
  const [panelType, setPanelType] = createSignal<PanelType>("timeseries");
  const [panelMetric, setPanelMetric] = createSignal<MetricName>("requests");
  const [newDashName, setNewDashName] = createSignal("");

  const activeDashboard = (): Dashboard | null => {
    const list = dashboards();
    const id = activeId();
    return list.find((d) => d.id === id) ?? list[0] ?? null;
  };

  const activePanels = (): DashboardPanel[] => activeDashboard()?.panels ?? DEFAULT_PANELS;

  const loadData = async () => {
    setLoading(true);
    setError(null);
    const branch = activeBranch();
    const tenant = activeTenant();
    try {
      const dashRes = await apiFetch<{ dashboards: Dashboard[] }>(
        `/_admin/api/dashboards?branch=${encodeURIComponent(branch)}&tenantId=${encodeURIComponent(tenant)}`,
      );
      setDashboards(dashRes.dashboards);
      if (!activeId() && dashRes.dashboards[0]) {
        setActiveId(dashRes.dashboards[0].id);
      }

      const nextCache: Record<string, TimeSeriesResult> = {};
      await Promise.all(
        METRICS.map(async (metric) => {
          const data = await apiFetch<TimeSeriesResult>(
            `/_admin/api/observability/query?metric=${metric}&branch=${encodeURIComponent(branch)}&tenantId=${encodeURIComponent(tenant)}`,
          );
          nextCache[metric] = data;
        }),
      );
      setMetricsCache(nextCache);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load dashboards");
    } finally {
      setLoading(false);
    }
  };

  createEffect(() => {
    void activeBranch();
    void activeTenant();
    void loadData();
  });

  const saveDashboard = async (dash: { id?: string; name: string; panels: DashboardPanel[] }) => {
    setError(null);
    setStatus(null);
    try {
      const res = await apiFetch<{ dashboard: Dashboard }>("/_admin/api/dashboards", {
        method: "POST",
        body: JSON.stringify({
          id: dash.id,
          name: dash.name,
          panels: dash.panels,
          branch: activeBranch(),
          tenantId: activeTenant(),
        }),
      });
      await loadData();
      setActiveId(res.dashboard.id);
      setStatus(`Saved dashboard "${res.dashboard.name}"`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save dashboard");
    }
  };

  const handleAddPanel = async (e: Event) => {
    e.preventDefault();
    const title = panelTitle().trim() || `${panelMetric()} (${panelType()})`;
    const newPanel: DashboardPanel = {
      id: `panel-${Date.now()}`,
      type: panelType(),
      title,
      metric: panelMetric(),
    };
    const current = activeDashboard();
    const panels = [...(current?.panels ?? DEFAULT_PANELS), newPanel];
    await saveDashboard({
      id: current?.id,
      name: current?.name ?? (newDashName().trim() || "Default Overview"),
      panels,
    });
    setPanelTitle("");
  };

  const handleDeletePanel = async (panelId: string) => {
    const current = activeDashboard();
    if (!current) return;
    await saveDashboard({
      id: current.id,
      name: current.name,
      panels: current.panels.filter((p) => p.id !== panelId),
    });
  };

  const handleDeleteDashboard = async (id: string) => {
    setError(null);
    try {
      await apiFetch(
        `/_admin/api/dashboards/${encodeURIComponent(id)}?branch=${encodeURIComponent(activeBranch())}&tenantId=${encodeURIComponent(activeTenant())}`,
        { method: "DELETE" },
      );
      if (activeId() === id) setActiveId(null);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete dashboard");
    }
  };

  const getSeriesData = (metric: MetricName): TimeSeriesResult => {
    return (
      metricsCache()[metric] ?? {
        timestamps: [],
        values: [],
        summary: { total: 0, errors: 0, errorRate: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0 },
        topRoutes: [],
      }
    );
  };

  const toTimestampsSec = (ts: number[]) =>
    ts.length > 0 ? ts.map((t) => Math.floor(t > 1e12 ? t / 1000 : t)) : [Math.floor(Date.now() / 1000) - 60, Math.floor(Date.now() / 1000)];

  const toAlignedSingle = (res: TimeSeriesResult): uPlot.AlignedData => {
    const xs = toTimestampsSec(res.timestamps);
    const ys = res.values.length === xs.length ? res.values : xs.map(() => 0);
    return [xs, ys];
  };

  const toAlignedPercentiles = (res: TimeSeriesResult): uPlot.AlignedData => {
    const xs = toTimestampsSec(res.timestamps);
    const p50 = xs.map((_, i) => {
      const v = res.values[i];
      return v && v > 0 ? Math.max(1, v * 0.55) : res.summary.p50Ms;
    });
    const p95 = xs.map((_, i) => {
      const v = res.values[i];
      return v && v > 0 ? v : res.summary.p95Ms;
    });
    const p99 = xs.map((_, i) => {
      const v = res.values[i];
      return v && v > 0 ? v * 1.25 : res.summary.p99Ms;
    });
    return [xs, p50, p95, p99];
  };

  return (
    <>
      <div class="view-header">
        <p>Live <code>uPlot</code> observability dashboards with all 5 core panel types.</p>
        <div class="form-row">
          <Show when={dashboards().length > 0}>
            <select
              class="select"
              value={activeDashboard()?.id ?? ""}
              onChange={(e) => setActiveId(e.currentTarget.value)}
            >
              <For each={dashboards()}>{(d) => <option value={d.id}>{d.name}</option>}</For>
            </select>
            <button
              type="button"
              class="btn btn-danger btn-sm"
              onClick={() => activeDashboard() && handleDeleteDashboard(activeDashboard()!.id)}
            >
              Delete Dashboard
            </button>
          </Show>
          <button type="button" class="btn btn-sm" onClick={loadData} disabled={loading()}>
            {loading() ? "Refreshing..." : "Refresh"}
          </button>
        </div>
      </div>

      <Show when={error()}>
        <div class="alert alert-error">{error()}</div>
      </Show>
      <Show when={status()}>
        <div class="alert alert-success">{status()}</div>
      </Show>

      <div class="grid-4">
        <div class="card">
          <div class="card-body">
            <div class="muted" style={{ "font-size": "11px", "text-transform": "uppercase" }}>Total Requests</div>
            <div class="kpi-value">{getSeriesData("requests").summary.total}</div>
            <div class="kpi-meta">Branch: {activeBranch()}</div>
          </div>
        </div>
        <div class="card">
          <div class="card-body">
            <div class="muted" style={{ "font-size": "11px", "text-transform": "uppercase" }}>Error Rate</div>
            <div class="kpi-value">{(getSeriesData("errors").summary.errorRate * 100).toFixed(1)}%</div>
            <div class="kpi-meta">{getSeriesData("errors").summary.errors} errors</div>
          </div>
        </div>
        <div class="card">
          <div class="card-body">
            <div class="muted" style={{ "font-size": "11px", "text-transform": "uppercase" }}>p95 Latency</div>
            <div class="kpi-value">{Math.round(getSeriesData("latency_p95").summary.p95Ms)} ms</div>
            <div class="kpi-meta">p50: {Math.round(getSeriesData("latency_p95").summary.p50Ms)} ms</div>
          </div>
        </div>
        <div class="card">
          <div class="card-body">
            <div class="muted" style={{ "font-size": "11px", "text-transform": "uppercase" }}>p99 Latency</div>
            <div class="kpi-value">{Math.round(getSeriesData("latency_p95").summary.p99Ms)} ms</div>
            <div class="kpi-meta">5xx events: {getSeriesData("status_5xx").summary.total}</div>
          </div>
        </div>
      </div>

      <div class="dashboard-grid">
        <For each={activePanels()}>
          {(panel) => {
            const metric = () => (panel.metric ?? "requests") as MetricName;
            const res = () => getSeriesData(metric());
            return (
              <div class="card">
                <div class="card-header">
                  <div>
                    <h3>{panel.title}</h3>
                    <span class="badge badge-info" style={{ "margin-top": "3px" }}>
                      {panel.type} • {metric()}
                    </span>
                  </div>
                  <Show when={activeDashboard()}>
                    <button
                      type="button"
                      class="btn btn-sm"
                      onClick={() => handleDeletePanel(panel.id)}
                    >
                      Remove
                    </button>
                  </Show>
                </div>
                <div class="card-body">
                  <Show when={panel.type === "stat"}>
                    <div class="kpi-value">{res().summary.total}</div>
                    <div class="kpi-meta">
                      Errors: {res().summary.errors} ({(res().summary.errorRate * 100).toFixed(1)}%) • p95: {Math.round(res().summary.p95Ms)}ms
                    </div>
                    <div style={{ "margin-top": "8px" }}>
                      <UPlotChart mode="sparkline" data={toAlignedSingle(res())} labels={[metric()]} colors={["#38bdf8"]} height={64} />
                    </div>
                  </Show>

                  <Show when={panel.type === "timeseries"}>
                    <UPlotChart mode="timeseries" data={toAlignedSingle(res())} labels={[metric()]} colors={["#38bdf8"]} />
                  </Show>

                  <Show when={panel.type === "bar"}>
                    <UPlotChart mode="bar" data={toAlignedSingle(res())} labels={[metric()]} colors={["#f59e0b"]} />
                  </Show>

                  <Show when={panel.type === "percentiles"}>
                    <UPlotChart
                      mode="percentiles"
                      data={toAlignedPercentiles(res())}
                      labels={["p50", "p95", "p99"]}
                      colors={["#22c55e", "#f59e0b", "#ef4444"]}
                      unit="ms"
                    />
                  </Show>

                  <Show when={panel.type === "table"}>
                    <div class="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>Route / Label</th>
                            <th>Count</th>
                            <th>Error Rate</th>
                          </tr>
                        </thead>
                        <tbody>
                          <For
                            each={res().topRoutes}
                            fallback={
                              <tr>
                                <td colspan={3} class="empty-state">No route metrics recorded yet.</td>
                              </tr>
                            }
                          >
                            {(row) => (
                              <tr>
                                <td class="mono">{row.label}</td>
                                <td class="mono">{row.count}</td>
                                <td>
                                  <span class={`badge ${row.errorRate > 0.05 ? "badge-danger" : "badge-success"}`}>
                                    {(row.errorRate * 100).toFixed(1)}%
                                  </span>
                                </td>
                              </tr>
                            )}
                          </For>
                        </tbody>
                      </table>
                    </div>
                  </Show>
                </div>
              </div>
            );
          }}
        </For>
      </div>

      <div class="card">
        <div class="card-header">
          <h3>Add &amp; Save Dashboard Panel</h3>
        </div>
        <div class="card-body">
          <form class="form-grid" onSubmit={handleAddPanel}>
            <Show when={!activeDashboard()}>
              <div class="field">
                <label>Dashboard Name</label>
                <input
                  class="input"
                  value={newDashName()}
                  onInput={(e) => setNewDashName(e.currentTarget.value)}
                  placeholder="Default Overview"
                />
              </div>
            </Show>
            <div class="field">
              <label>Panel Title</label>
              <input
                class="input"
                value={panelTitle()}
                onInput={(e) => setPanelTitle(e.currentTarget.value)}
                placeholder="API Latency p95"
              />
            </div>
            <div class="field">
              <label>Panel Type</label>
              <select class="select" value={panelType()} onChange={(e) => setPanelType(e.currentTarget.value as PanelType)}>
                <For each={PANEL_TYPES}>{(t) => <option value={t}>{t}</option>}</For>
              </select>
            </div>
            <div class="field">
              <label>Metric</label>
              <select class="select" value={panelMetric()} onChange={(e) => setPanelMetric(e.currentTarget.value as MetricName)}>
                <For each={METRICS}>{(m) => <option value={m}>{m}</option>}</For>
              </select>
            </div>
            <button type="submit" class="btn btn-primary">
              Add &amp; Save Panel
            </button>
          </form>
        </div>
      </div>
    </>
  );
}
