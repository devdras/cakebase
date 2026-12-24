import type { SqlExecutor, TrappedOutboundRecord } from "./types.ts";

export interface RecordTrappedOutboundInput {
  branch: string;
  tenantId: string;
  kind: "email" | "webhook";
  recipient: string;
  subject?: string;
  payload: Record<string, unknown>;
}

export interface TrappedOutboundFilter {
  branch?: string;
  tenantId?: string;
  kind?: "email" | "webhook";
  limit?: number;
}

interface SinkRow {
  id: string;
  branch: string;
  tenant_id: string;
  kind: "email" | "webhook";
  recipient: string;
  subject: string | null;
  payload_json: string;
  created_at: string;
}

export async function recordTrappedOutbound(
  conn: SqlExecutor,
  input: RecordTrappedOutboundInput,
): Promise<TrappedOutboundRecord> {
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const subject = input.subject ?? null;
  const payloadJson = JSON.stringify(input.payload);

  await conn.execute(
    `INSERT INTO _cakebase_branch_sink (id, branch, tenant_id, kind, recipient, subject, payload_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, input.branch, input.tenantId, input.kind, input.recipient, subject, payloadJson, createdAt],
  );

  return {
    id,
    branch: input.branch,
    tenantId: input.tenantId,
    kind: input.kind,
    recipient: input.recipient,
    subject,
    payload: input.payload,
    createdAt,
  };
}

export async function listTrappedOutbound(
  conn: SqlExecutor,
  filter?: TrappedOutboundFilter,
): Promise<TrappedOutboundRecord[]> {
  const where: string[] = [];
  const params: unknown[] = [];

  if (filter?.branch) {
    where.push("branch = ?");
    params.push(filter.branch);
  }
  if (filter?.tenantId) {
    where.push("tenant_id = ?");
    params.push(filter.tenantId);
  }
  if (filter?.kind) {
    where.push("kind = ?");
    params.push(filter.kind);
  }

  let sql = "SELECT id, branch, tenant_id, kind, recipient, subject, payload_json, created_at FROM _cakebase_branch_sink";
  if (where.length > 0) {
    sql += ` WHERE ${where.join(" AND ")}`;
  }
  sql += " ORDER BY created_at DESC";

  if (typeof filter?.limit === "number") {
    sql += " LIMIT ?";
    params.push(Math.max(0, Math.floor(filter.limit)));
  }

  const res = await conn.query<SinkRow>(sql, params);
  return res.rows.map((row) => ({
    id: row.id,
    branch: row.branch,
    tenantId: row.tenant_id,
    kind: row.kind,
    recipient: row.recipient,
    subject: row.subject,
    payload: JSON.parse(row.payload_json) as Record<string, unknown>,
    createdAt: row.created_at,
  }));
}
