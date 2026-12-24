import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import { activeBranch, activeTenant, apiFetch } from "../api.ts";

type FieldType = "text" | "integer" | "real" | "boolean" | "json" | "timestamp";

interface FieldDef {
	name: string;
	type: FieldType;
	required?: boolean;
	unique?: boolean;
	defaultValue?: string | number | boolean | null;
}

interface CollectionRls {
	read?: string;
	write?: string;
	delete?: string;
}

interface CollectionSchema {
	name: string;
	fields: FieldDef[];
	rls?: CollectionRls;
	mcpExpose?: boolean;
}

interface CollectionRecord {
	id: string;
	[key: string]: unknown;
}

const FIELD_TYPES: FieldType[] = ["text", "integer", "real", "boolean", "json", "timestamp"];

function sampleValueForField(field: FieldDef): unknown {
	if (field.defaultValue !== undefined) return field.defaultValue;
	switch (field.type) {
		case "text":
			return field.name === "title" ? "Sample item" : `Sample ${field.name}`;
		case "integer":
			return 0;
		case "real":
			return 0.0;
		case "boolean":
			return false;
		case "json":
			return {};
		case "timestamp":
			return new Date().toISOString();
	}
}

function buildSampleJson(col: CollectionSchema | undefined): string {
	if (!col || !Array.isArray(col.fields) || col.fields.length === 0) {
		return '{\n  "title": "Sample item"\n}';
	}
	const sample: Record<string, unknown> = {};
	for (const f of col.fields) {
		sample[f.name] = sampleValueForField(f);
	}
	return JSON.stringify(sample, null, 2);
}

function emptyField(): FieldDef {
	return { name: "", type: "text", required: false, unique: false };
}

export function CollectionsView() {
	const [collections, setCollections] = createSignal<CollectionSchema[]>([]);
	const [collectionsBranch, setCollectionsBranch] = createSignal<string>("");
	const [selected, setSelected] = createSignal<string>("");
	const [records, setRecords] = createSignal<CollectionRecord[]>([]);
	const [insertJson, setInsertJson] = createSignal('{\n  "title": "Sample item"\n}');
	const [error, setError] = createSignal<string | null>(null);
	const [status, setStatus] = createSignal<string | null>(null);

	// New collection builder state
	const [showNew, setShowNew] = createSignal(false);
	const [newName, setNewName] = createSignal("");
	const [newFields, setNewFields] = createSignal<FieldDef[]>([
		{ name: "title", type: "text", required: true, unique: false },
	]);
	const [newRlsRead, setNewRlsRead] = createSignal("");
	const [newRlsWrite, setNewRlsWrite] = createSignal("");
	const [newRlsDelete, setNewRlsDelete] = createSignal("");
	const [newMcpExpose, setNewMcpExpose] = createSignal(false);

	// Edit existing collection state (Add Field / Edit RLS)
	const [showEdit, setShowEdit] = createSignal(false);
	const [addFieldName, setAddFieldName] = createSignal("");
	const [addFieldType, setAddFieldType] = createSignal<FieldType>("text");
	const [addFieldRequired, setAddFieldRequired] = createSignal(false);
	const [editRlsRead, setEditRlsRead] = createSignal("");
	const [editRlsWrite, setEditRlsWrite] = createSignal("");
	const [editRlsDelete, setEditRlsDelete] = createSignal("");
	const [editMcpExpose, setEditMcpExpose] = createSignal(false);

	const selectedSchema = createMemo(() => collections().find((c) => c.name === selected()));

	const syncEditFromSchema = (col: CollectionSchema | undefined) => {
		setEditRlsRead(col?.rls?.read ?? "");
		setEditRlsWrite(col?.rls?.write ?? "");
		setEditRlsDelete(col?.rls?.delete ?? "");
		setEditMcpExpose(Boolean(col?.mcpExpose));
	};

	const loadCollections = async (preferName?: string) => {
		const branch = activeBranch();
		setError(null);
		try {
			const res = await apiFetch<{ collections: CollectionSchema[] }>("/_admin/api/collections", {
				branchOverride: branch,
			});
			setCollections(res.collections);
			setCollectionsBranch(branch);
			const nextName =
				preferName && res.collections.some((c) => c.name === preferName)
					? preferName
					: res.collections.some((c) => c.name === selected())
						? selected()
						: (res.collections[0]?.name ?? "");
			setSelected(nextName);
			const nextCol = res.collections.find((c) => c.name === nextName);
			setInsertJson(buildSampleJson(nextCol));
			syncEditFromSchema(nextCol);
			if (!nextName) setRecords([]);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Failed to load collections");
		}
	};

	const loadRecords = async (name: string) => {
		if (!name) {
			setRecords([]);
			return;
		}
		setError(null);
		try {
			const res = await apiFetch<{ data: CollectionRecord[] }>(
				`/v1/collections/${encodeURIComponent(name)}?limit=100`,
			);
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
		const branch = activeBranch();
		void activeTenant();
		if (collectionsBranch() !== branch) return;
		const col = collections().find((c) => c.name === name);
		if (!col) {
			setRecords([]);
			return;
		}
		setInsertJson(buildSampleJson(col));
		syncEditFromSchema(col);
		void loadRecords(name);
	});

	const updateNewField = (index: number, patch: Partial<FieldDef>) => {
		setNewFields((prev) => prev.map((f, i) => (i === index ? { ...f, ...patch } : f)));
	};

	const removeNewField = (index: number) => {
		setNewFields((prev) => prev.filter((_, i) => i !== index));
	};

	const handleCreateCollection = async (e: Event) => {
		e.preventDefault();
		setError(null);
		setStatus(null);
		const name = newName().trim();
		const fields = newFields()
			.map((f) => ({
				name: f.name.trim(),
				type: f.type,
				required: Boolean(f.required),
				unique: Boolean(f.unique),
			}))
			.filter((f) => f.name.length > 0);
		const rls: CollectionRls = {};
		if (newRlsRead().trim()) rls.read = newRlsRead().trim();
		if (newRlsWrite().trim()) rls.write = newRlsWrite().trim();
		if (newRlsDelete().trim()) rls.delete = newRlsDelete().trim();

		try {
			await apiFetch("/_admin/api/collections", {
				method: "POST",
				body: JSON.stringify({
					name,
					fields,
					...(Object.keys(rls).length > 0 ? { rls } : {}),
					mcpExpose: newMcpExpose(),
				}),
			});
			setStatus(`Created collection "${name}" on branch "${activeBranch()}"`);
			setNewName("");
			setNewFields([emptyField()]);
			setNewRlsRead("");
			setNewRlsWrite("");
			setNewRlsDelete("");
			setNewMcpExpose(false);
			setShowNew(false);
			await loadCollections(name);
			await loadRecords(name);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Failed to create collection");
		}
	};

	const handlePatchCollection = async (e: Event) => {
		e.preventDefault();
		const name = selected();
		if (!name) return;
		setError(null);
		setStatus(null);
		const rls: CollectionRls = {};
		if (editRlsRead().trim()) rls.read = editRlsRead().trim();
		if (editRlsWrite().trim()) rls.write = editRlsWrite().trim();
		if (editRlsDelete().trim()) rls.delete = editRlsDelete().trim();

		const fields: FieldDef[] = [];
		if (addFieldName().trim()) {
			fields.push({
				name: addFieldName().trim(),
				type: addFieldType(),
				required: addFieldRequired(),
			});
		}

		try {
			await apiFetch(`/_admin/api/collections/${encodeURIComponent(name)}`, {
				method: "PATCH",
				body: JSON.stringify({
					...(fields.length > 0 ? { fields } : {}),
					rls,
					mcpExpose: editMcpExpose(),
				}),
			});
			setStatus(`Updated collection "${name}"`);
			setAddFieldName("");
			setAddFieldRequired(false);
			setShowEdit(false);
			await loadCollections(name);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Failed to update collection");
		}
	};

	const handleDeleteCollection = async () => {
		const name = selected();
		if (!name) return;
		setError(null);
		setStatus(null);
		try {
			await apiFetch(`/_admin/api/collections/${encodeURIComponent(name)}`, {
				method: "DELETE",
			});
			setStatus(`Deleted collection "${name}"`);
			setSelected("");
			setShowEdit(false);
			await loadCollections();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Failed to delete collection");
		}
	};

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

	const handleDeleteRecord = async (id: string) => {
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
				<p>Create, edit, and delete branch-scoped collections, RLS policies, and records.</p>
				<div class="form-row">
					<button
						type="button"
						class={`btn btn-sm ${showNew() ? "" : "btn-primary"}`}
						onClick={() => setShowNew((v) => !v)}
					>
						{showNew() ? "Cancel" : "+ New Collection"}
					</button>
					<select
						class="select"
						value={selected()}
						onChange={(e) => setSelected(e.currentTarget.value)}
					>
						<For each={collections()} fallback={<option value="">No collections</option>}>
							{(col) => <option value={col.name}>{col.name}</option>}
						</For>
					</select>
					<button
						type="button"
						class="btn btn-sm"
						onClick={() => loadRecords(selected())}
						disabled={!selected()}
					>
						Refresh
					</button>
				</div>
			</div>

			<Show when={error()}>
				<div class="alert alert-error">{error()}</div>
			</Show>
			<Show when={status()}>
				<div class="alert alert-success">{status()}</div>
			</Show>

			<Show when={showNew()}>
				<div class="card">
					<div class="card-header">
						<h3>New Collection (branch: {activeBranch()})</h3>
					</div>
					<div class="card-body">
						<form onSubmit={handleCreateCollection} class="view-stack">
							<div class="form-row">
								<div class="field" style={{ flex: "1", "min-width": "200px" }}>
									<label for="new-col-name">Collection name</label>
									<input
										id="new-col-name"
										class="input mono"
										placeholder="todos"
										required
										value={newName()}
										onInput={(e) => setNewName(e.currentTarget.value)}
									/>
								</div>
								<label class="form-row" style={{ "margin-top": "18px", cursor: "pointer" }}>
									<input
										type="checkbox"
										checked={newMcpExpose()}
										onChange={(e) => setNewMcpExpose(e.currentTarget.checked)}
									/>
									<span>Expose to Prod MCP</span>
								</label>
							</div>

							<div class="field">
								<div class="form-row" style={{ "justify-content": "space-between" }}>
									<label>Fields</label>
									<button
										type="button"
										class="btn btn-sm"
										onClick={() => setNewFields((prev) => [...prev, emptyField()])}
									>
										+ Add Field
									</button>
								</div>
								<div style={{ display: "flex", "flex-direction": "column", gap: "8px" }}>
									<For each={newFields()}>
										{(field, idx) => (
											<div class="form-row">
												<input
													class="input mono"
													placeholder="field_name"
													value={field.name}
													onInput={(e) => updateNewField(idx(), { name: e.currentTarget.value })}
												/>
												<select
													class="select"
													value={field.type}
													onChange={(e) =>
														updateNewField(idx(), {
															type: e.currentTarget.value as FieldType,
														})
													}
												>
													<For each={FIELD_TYPES}>{(t) => <option value={t}>{t}</option>}</For>
												</select>
												<label class="form-row" style={{ cursor: "pointer" }}>
													<input
														type="checkbox"
														checked={Boolean(field.required)}
														onChange={(e) =>
															updateNewField(idx(), { required: e.currentTarget.checked })
														}
													/>
													<span>required</span>
												</label>
												<label class="form-row" style={{ cursor: "pointer" }}>
													<input
														type="checkbox"
														checked={Boolean(field.unique)}
														onChange={(e) =>
															updateNewField(idx(), { unique: e.currentTarget.checked })
														}
													/>
													<span>unique</span>
												</label>
												<button
													type="button"
													class="btn btn-danger btn-sm"
													onClick={() => removeNewField(idx())}
												>
													Remove
												</button>
											</div>
										)}
									</For>
								</div>
							</div>

							<div class="form-grid">
								<div class="field">
									<label for="new-rls-read">RLS read (optional)</label>
									<input
										id="new-rls-read"
										class="input mono"
										placeholder="auth.userId != null"
										value={newRlsRead()}
										onInput={(e) => setNewRlsRead(e.currentTarget.value)}
									/>
								</div>
								<div class="field">
									<label for="new-rls-write">RLS write (optional)</label>
									<input
										id="new-rls-write"
										class="input mono"
										placeholder="auth.role == 'admin'"
										value={newRlsWrite()}
										onInput={(e) => setNewRlsWrite(e.currentTarget.value)}
									/>
								</div>
								<div class="field">
									<label for="new-rls-delete">RLS delete (optional)</label>
									<input
										id="new-rls-delete"
										class="input mono"
										placeholder="auth.role == 'admin'"
										value={newRlsDelete()}
										onInput={(e) => setNewRlsDelete(e.currentTarget.value)}
									/>
								</div>
							</div>

							<div class="form-row">
								<button type="submit" class="btn btn-primary btn-sm">
									Create Collection
								</button>
								<button type="button" class="btn btn-sm" onClick={() => setShowNew(false)}>
									Cancel
								</button>
							</div>
						</form>
					</div>
				</div>
			</Show>

			<div class="grid-2">
				<div class="card">
					<div class="card-header">
						<h3>Schemas ({collections().length})</h3>
						<Show when={selectedSchema()}>
							<div class="form-row">
								<button
									type="button"
									class="btn btn-sm"
									onClick={() => {
										syncEditFromSchema(selectedSchema());
										setShowEdit((v) => !v);
									}}
								>
									{showEdit() ? "Close Editor" : "Add Field / Edit RLS"}
								</button>
								<button
									type="button"
									class="btn btn-danger btn-sm"
									onClick={handleDeleteCollection}
								>
									Delete Collection
								</button>
							</div>
						</Show>
					</div>
					<div class="card-body">
						<Show
							when={collections().length > 0}
							fallback={
								<div class="empty-state">
									No collections yet. Click <strong>+ New Collection</strong> to create one.
								</div>
							}
						>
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

							<Show when={selectedSchema()}>
								{(col) => (
									<div style={{ "margin-top": "12px" }}>
										<div class="form-row" style={{ "margin-bottom": "8px" }}>
											<For each={col().fields}>
												{(f) => (
													<span class="badge badge-info">
														{f.name}: {f.type}
														{f.required ? "*" : ""}
														{f.unique ? "!" : ""}
													</span>
												)}
											</For>
											<Show when={col().mcpExpose}>
												<span class="badge badge-purple">mcp</span>
											</Show>
										</div>
										<Show when={col().rls && Object.keys(col().rls!).length > 0}>
											<div class="mono muted" style={{ "font-size": "11.5px" }}>
												RLS: {JSON.stringify(col().rls)}
											</div>
										</Show>
									</div>
								)}
							</Show>

							<Show when={showEdit() && selectedSchema()}>
								<form
									onSubmit={handlePatchCollection}
									style={{
										"margin-top": "14px",
										"padding-top": "12px",
										"border-top": "1px solid var(--border)",
										display: "flex",
										"flex-direction": "column",
										gap: "10px",
									}}
								>
									<div class="form-row">
										<input
											class="input mono"
											placeholder="new_field (optional)"
											value={addFieldName()}
											onInput={(e) => setAddFieldName(e.currentTarget.value)}
										/>
										<select
											class="select"
											value={addFieldType()}
											onChange={(e) => setAddFieldType(e.currentTarget.value as FieldType)}
										>
											<For each={FIELD_TYPES}>{(t) => <option value={t}>{t}</option>}</For>
										</select>
										<label class="form-row" style={{ cursor: "pointer" }}>
											<input
												type="checkbox"
												checked={addFieldRequired()}
												onChange={(e) => setAddFieldRequired(e.currentTarget.checked)}
											/>
											<span>required</span>
										</label>
									</div>
									<div class="form-grid">
										<div class="field">
											<label for="edit-rls-read">RLS read</label>
											<input
												id="edit-rls-read"
												class="input mono"
												value={editRlsRead()}
												onInput={(e) => setEditRlsRead(e.currentTarget.value)}
											/>
										</div>
										<div class="field">
											<label for="edit-rls-write">RLS write</label>
											<input
												id="edit-rls-write"
												class="input mono"
												value={editRlsWrite()}
												onInput={(e) => setEditRlsWrite(e.currentTarget.value)}
											/>
										</div>
										<div class="field">
											<label for="edit-rls-delete">RLS delete</label>
											<input
												id="edit-rls-delete"
												class="input mono"
												value={editRlsDelete()}
												onInput={(e) => setEditRlsDelete(e.currentTarget.value)}
											/>
										</div>
									</div>
									<label class="form-row" style={{ cursor: "pointer" }}>
										<input
											type="checkbox"
											checked={editMcpExpose()}
											onChange={(e) => setEditMcpExpose(e.currentTarget.checked)}
										/>
										<span>Expose to Prod MCP</span>
									</label>
									<div class="form-row">
										<button type="submit" class="btn btn-primary btn-sm">
											Save Changes
										</button>
									</div>
								</form>
							</Show>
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
								fallback={
									<tr>
										<td colspan={3} class="empty-state">
											No records found.
										</td>
									</tr>
								}
							>
								{(rec) => (
									<tr>
										<td class="mono">{String(rec.id ?? "")}</td>
										<td>
											<pre class="pre-json">{JSON.stringify(rec, null, 2)}</pre>
										</td>
										<td>
											<button
												type="button"
												class="btn btn-danger btn-sm"
												onClick={() => handleDeleteRecord(String(rec.id))}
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
