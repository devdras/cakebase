import { describe, expect, it } from "bun:test";
import { compileRlsExpression, evaluateRls, type RlsContext } from "../src/index.ts";

describe("rls sandboxed expression engine", () => {
  const ctx: RlsContext = {
    auth: {
      userId: "u_1",
      role: "editor",
      orgIds: ["org_a", "org_b"],
      tenantId: "t_1",
      branch: "main",
      claims: { department: "eng", level: 3 },
    },
    row: {
      owner_id: "u_1",
      org_id: "org_a",
      is_public: false,
      score: 42,
      tags: ["internal", "roadmap"],
      note: "hello world",
      deleted_at: null,
    },
    input: {
      status: "draft",
    },
  };

  it("evaluates equality, relational, logical, and 'in' expressions", () => {
    expect(evaluateRls("row.owner_id == auth.userId", ctx)).toBe(true);
    expect(evaluateRls("row.owner_id != 'other'", ctx)).toBe(true);
    expect(evaluateRls("row.org_id in auth.orgIds", ctx)).toBe(true);
    expect(evaluateRls("'org_z' in auth.orgIds", ctx)).toBe(false);
    expect(evaluateRls("row.score >= 42 && auth.claims.level > 2", ctx)).toBe(true);
    expect(evaluateRls("row.is_public == true || row.owner_id == auth.userId", ctx)).toBe(true);
    expect(evaluateRls("!row.is_public && row.deleted_at == null", ctx)).toBe(true);
    expect(evaluateRls("input.status == 'draft'", ctx)).toBe(true);
  });

  it("supports hasRole() and contains()", () => {
    expect(evaluateRls("hasRole('editor')", ctx)).toBe(true);
    expect(evaluateRls("hasRole('admin') || row.org_id in auth.orgIds", ctx)).toBe(true);
    expect(evaluateRls("contains(row.tags, 'roadmap')", ctx)).toBe(true);
    expect(evaluateRls("contains(row.note, 'world')", ctx)).toBe(true);
    expect(evaluateRls("contains(row.tags, 'secret')", ctx)).toBe(false);
  });

  it("blocks prototype pollution and disallowed roots/functions", () => {
    expect(() => compileRlsExpression("row.__proto__.polluted == true")).toThrow(/forbidden/i);
    expect(() => compileRlsExpression("auth.constructor == null")).toThrow(/forbidden/i);
    expect(() => compileRlsExpression("row.prototype == null")).toThrow(/forbidden/i);
    expect(() => compileRlsExpression("process.env.SECRET == 'x'")).toThrow(/disallowed/i);
    expect(() => compileRlsExpression("eval('1+1')")).toThrow(/disallowed/i);
  });
});
