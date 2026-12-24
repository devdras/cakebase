import { createEffect, onCleanup } from "solid-js";
import uPlot from "uplot";

export type ChartMode = "timeseries" | "bar" | "sparkline" | "percentiles";

export interface UPlotChartProps {
  mode: ChartMode;
  data: uPlot.AlignedData;
  labels: string[];
  colors?: string[];
  height?: number;
  unit?: string;
}

const DEFAULT_COLORS = ["#38bdf8", "#a78bfa", "#f59e0b", "#22c55e", "#ef4444"];

export function UPlotChart(props: UPlotChartProps) {
  let containerRef: HTMLDivElement | undefined;
  let chart: uPlot | null = null;
  let resizeObserver: ResizeObserver | null = null;

  const destroyChart = () => {
    if (chart) {
      chart.destroy();
      chart = null;
    }
  };

  createEffect(() => {
    const mode = props.mode;
    const data = props.data;
    const labels = props.labels;
    const colors = props.colors ?? DEFAULT_COLORS;
    const height = props.height ?? (mode === "sparkline" ? 56 : 190);
    const unit = props.unit ?? "";

    if (!containerRef) return;
    destroyChart();

    const width = Math.max(containerRef.clientWidth || 320, 120);
    const isSpark = mode === "sparkline";
    const barPaths = mode === "bar" && uPlot.paths.bars ? uPlot.paths.bars({ size: [0.68, 42] }) : undefined;

    const series: uPlot.Series[] = [
      { label: "Time" },
      ...labels.map((label, idx) => {
        const stroke = colors[idx % colors.length] ?? "#38bdf8";
        if (mode === "bar") {
          return {
            label,
            stroke,
            fill: `${stroke}66`,
            width: 1,
            paths: barPaths,
            points: { show: false },
          };
        }
        return {
          label,
          stroke,
          fill: mode === "timeseries" || isSpark ? `${stroke}22` : undefined,
          width: isSpark ? 1.75 : 2,
          points: { show: !isSpark && (data[0]?.length ?? 0) <= 24, size: 4 },
        };
      }),
    ];

    const opts: uPlot.Options = {
      width,
      height,
      legend: { show: !isSpark },
      cursor: { show: !isSpark },
      scales: {
        x: { time: true },
      },
      axes: isSpark
        ? [{ show: false }, { show: false }]
        : [
            {
              stroke: "#94a3b8",
              grid: { stroke: "rgba(51, 65, 85, 0.45)", width: 1 },
              ticks: { stroke: "rgba(51, 65, 85, 0.65)", width: 1 },
              font: "11px ui-monospace, Menlo, monospace",
            },
            {
              stroke: "#94a3b8",
              grid: { stroke: "rgba(51, 65, 85, 0.45)", width: 1 },
              ticks: { stroke: "rgba(51, 65, 85, 0.65)", width: 1 },
              font: "11px ui-monospace, Menlo, monospace",
              size: 52,
              values: (_u, vals) => vals.map((v) => (unit ? `${Math.round(v * 10) / 10}${unit}` : `${Math.round(v * 10) / 10}`)),
            },
          ],
      series,
    };

    const safeData: uPlot.AlignedData =
      data.length > 0 && (data[0]?.length ?? 0) > 0
        ? data
        : [
            [Math.floor(Date.now() / 1000) - 60, Math.floor(Date.now() / 1000)],
            ...labels.map(() => [0, 0]),
          ];

    chart = new uPlot(opts, safeData, containerRef);

    if (!resizeObserver && typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry || !chart) return;
        const nextWidth = Math.max(Math.floor(entry.contentRect.width), 120);
        chart.setSize({ width: nextWidth, height });
      });
      resizeObserver.observe(containerRef);
    }
  });

  onCleanup(() => {
    resizeObserver?.disconnect();
    resizeObserver = null;
    destroyChart();
  });

  return <div class="uplot-container" ref={(el) => { containerRef = el; }} />;
}
