import { createSignal, Match, onMount, Switch } from "solid-js";
import { apiFetch } from "./api.ts";
import { type BranchInfo, Shell, type ViewId } from "./components/Shell.tsx";
import { AiMcpView } from "./views/AiMcpView.tsx";
import { AuthView } from "./views/AuthView.tsx";
import { CollectionsView } from "./views/CollectionsView.tsx";
import { DashboardsView } from "./views/DashboardsView.tsx";
import { FlagsView } from "./views/FlagsView.tsx";
import { I18nView } from "./views/I18nView.tsx";
import { LogsView } from "./views/LogsView.tsx";
import { QueuesView } from "./views/QueuesView.tsx";
import { SecretsView } from "./views/SecretsView.tsx";
import { StorageView } from "./views/StorageView.tsx";
import { ToursView } from "./views/ToursView.tsx";

export function App() {
	const [activeView, setActiveView] = createSignal<ViewId>("dashboards");
	const [branches, setBranches] = createSignal<BranchInfo[]>([{ name: "main" }]);

	const refreshBranches = async () => {
		try {
			const res = await apiFetch<{ branches: Array<BranchInfo | string> }>("/_admin/api/branches");
			const normalized = (res.branches ?? []).map((b) => (typeof b === "string" ? { name: b } : b));
			setBranches(normalized.length > 0 ? normalized : [{ name: "main" }]);
		} catch {
			setBranches([{ name: "main" }]);
		}
	};

	onMount(() => {
		void refreshBranches();
	});

	return (
		<Shell
			activeView={activeView()}
			onSelectView={setActiveView}
			branches={branches()}
			onRefreshBranches={refreshBranches}
		>
			<Switch fallback={<DashboardsView />}>
				<Match when={activeView() === "dashboards"}>
					<DashboardsView />
				</Match>
				<Match when={activeView() === "collections"}>
					<CollectionsView />
				</Match>
				<Match when={activeView() === "auth"}>
					<AuthView />
				</Match>
				<Match when={activeView() === "queues"}>
					<QueuesView />
				</Match>
				<Match when={activeView() === "storage"}>
					<StorageView />
				</Match>
				<Match when={activeView() === "secrets"}>
					<SecretsView />
				</Match>
				<Match when={activeView() === "logs"}>
					<LogsView />
				</Match>
				<Match when={activeView() === "flags"}>
					<FlagsView />
				</Match>
				<Match when={activeView() === "tours"}>
					<ToursView />
				</Match>
				<Match when={activeView() === "i18n"}>
					<I18nView />
				</Match>
				<Match when={activeView() === "ai"}>
					<AiMcpView />
				</Match>
			</Switch>
		</Shell>
	);
}
