import { createEffect, createSignal, For, Show } from "solid-js";
import { activeBranch, activeTenant, apiFetch } from "../api.ts";

interface TourRecord {
	id: string;
	name: string;
	active?: boolean;
	steps?: unknown[];
}

export function ToursView() {
	const [tours, setTours] = createSignal<TourRecord[]>([]);
	const [name, setName] = createSignal("");
	const [stepsJson, setStepsJson] = createSignal(
		'[\n  { "target": "#welcome", "title": "Welcome", "content": "Start here." }\n]',
	);
	const [error, setError] = createSignal<string | null>(null);
	const [status, setStatus] = createSignal<string | null>(null);

	const loadTours = async () => {
		setError(null);
		try {
			const res = await apiFetch<{ tours: TourRecord[] }>(
				`/_admin/api/tours?branch=${encodeURIComponent(activeBranch())}&tenantId=${encodeURIComponent(activeTenant())}`,
			);
			setTours(res.tours ?? []);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Failed to load tours");
		}
	};

	createEffect(() => {
		void activeBranch();
		void activeTenant();
		void loadTours();
	});

	const handleCreate = async (e: Event) => {
		e.preventDefault();
		const n = name().trim();
		if (!n) return;
		setError(null);
		setStatus(null);
		try {
			const steps = JSON.parse(stepsJson()) as unknown[];
			await apiFetch("/_admin/api/tours", {
				method: "POST",
				body: JSON.stringify({
					name: n,
					active: true,
					steps,
					branch: activeBranch(),
					tenantId: activeTenant(),
				}),
			});
			setName("");
			setStatus(`Saved tour "${n}"`);
			await loadTours();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Failed to save tour");
		}
	};

	const handleDelete = async (id: string) => {
		setError(null);
		try {
			await apiFetch(
				`/_admin/api/tours/${encodeURIComponent(id)}?branch=${encodeURIComponent(activeBranch())}&tenantId=${encodeURIComponent(activeTenant())}`,
				{ method: "DELETE" },
			);
			await loadTours();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Delete failed");
		}
	};

	return (
		<>
			<div class="view-header">
				<p>Manage interactive product onboarding tours scoped by branch and tenant.</p>
				<button type="button" class="btn btn-sm" onClick={loadTours}>
					Refresh
				</button>
			</div>

			<Show when={error()}>
				<div class="alert alert-error">{error()}</div>
			</Show>
			<Show when={status()}>
				<div class="alert alert-success">{status()}</div>
			</Show>

			<div class="card">
				<div class="card-header">
					<h3>Create / Update Tour</h3>
				</div>
				<div class="card-body">
					<form onSubmit={handleCreate}>
						<div class="field" style={{ "margin-bottom": "10px" }}>
							<label>Tour Name</label>
							<input
								class="input"
								value={name()}
								onInput={(e) => setName(e.currentTarget.value)}
								placeholder="Getting Started"
								required
							/>
						</div>
						<div class="field" style={{ "margin-bottom": "10px" }}>
							<label>Steps (JSON Array)</label>
							<textarea
								class="textarea"
								value={stepsJson()}
								onInput={(e) => setStepsJson(e.currentTarget.value)}
							/>
						</div>
						<button type="submit" class="btn btn-primary btn-sm">
							Save Tour
						</button>
					</form>
				</div>
			</div>

			<div class="card">
				<div class="card-header">
					<h3>Tours ({tours().length})</h3>
				</div>
				<div class="table-wrap">
					<table>
						<thead>
							<tr>
								<th>Name</th>
								<th>ID</th>
								<th>Steps</th>
								<th>Status</th>
								<th>Action</th>
							</tr>
						</thead>
						<tbody>
							<For
								each={tours()}
								fallback={
									<tr>
										<td colspan={5} class="empty-state">
											No tours configured.
										</td>
									</tr>
								}
							>
								{(tour) => (
									<tr>
										<td>{tour.name}</td>
										<td class="mono muted">{tour.id}</td>
										<td class="mono">{tour.steps?.length ?? 0}</td>
										<td>
											<span
												class={`badge ${tour.active !== false ? "badge-success" : "badge-muted"}`}
											>
												{tour.active !== false ? "active" : "inactive"}
											</span>
										</td>
										<td>
											<button
												type="button"
												class="btn btn-danger btn-sm"
												onClick={() => handleDelete(tour.id)}
											>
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
