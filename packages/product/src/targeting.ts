import { createHash } from "node:crypto";

export type TargetingOperator =
	| "eq"
	| "neq"
	| "in"
	| "not_in"
	| "contains"
	| "starts_with"
	| "gt"
	| "lt";

export interface TargetingRule {
	attribute: string;
	operator: TargetingOperator;
	value: unknown;
}

export interface TargetingSegment {
	rules: TargetingRule[];
	rolloutPercent?: number;
	variant?: unknown;
	branch?: string;
}

/**
 * Deterministic 0..99 bucket assignment for gradual rollouts and experiments.
 * Uses SHA-256 over `${key}:${targetingKey}` so the same entity always lands
 * in the same bucket for a given flag/tour key.
 */
export function stableBucket(key: string, targetingKey: string): number {
	const digest = createHash("sha256").update(`${key}:${targetingKey}`).digest();
	const value = digest.readUInt32BE(0);
	return value % 100;
}

function getAttributeValue(context: Record<string, unknown>, attribute: string): unknown {
	if (Object.prototype.hasOwnProperty.call(context, attribute)) {
		return context[attribute];
	}
	if (!attribute.includes(".")) {
		return undefined;
	}
	const parts = attribute.split(".");
	let current: unknown = context;
	for (const part of parts) {
		if (current === null || typeof current !== "object" || Array.isArray(current)) {
			return undefined;
		}
		const record = current as Record<string, unknown>;
		if (!Object.prototype.hasOwnProperty.call(record, part)) {
			return undefined;
		}
		current = record[part];
	}
	return current;
}

export function matchesRule(rule: TargetingRule, context: Record<string, unknown>): boolean {
	const actual = getAttributeValue(context, rule.attribute);
	const expected = rule.value;

	switch (rule.operator) {
		case "eq":
			return actual === expected;
		case "neq":
			return actual !== expected;
		case "in":
			return Array.isArray(expected) && expected.includes(actual);
		case "not_in":
			return Array.isArray(expected) ? !expected.includes(actual) : true;
		case "contains":
			if (typeof actual === "string" && typeof expected === "string") {
				return actual.includes(expected);
			}
			if (Array.isArray(actual)) {
				return actual.includes(expected);
			}
			return false;
		case "starts_with":
			return typeof actual === "string" && typeof expected === "string"
				? actual.startsWith(expected)
				: false;
		case "gt":
			return typeof actual === "number" && typeof expected === "number"
				? actual > expected
				: false;
		case "lt":
			return typeof actual === "number" && typeof expected === "number"
				? actual < expected
				: false;
		default:
			return false;
	}
}

export function matchesRules(rules: TargetingRule[], context: Record<string, unknown>): boolean {
	if (rules.length === 0) {
		return true;
	}
	for (const rule of rules) {
		if (!matchesRule(rule, context)) {
			return false;
		}
	}
	return true;
}

export function evaluateSegment(
	segment: TargetingSegment,
	flagKey: string,
	context: Record<string, unknown>,
): boolean {
	if (!matchesRules(segment.rules, context)) {
		return false;
	}
	if (segment.rolloutPercent === undefined) {
		return true;
	}
	if (segment.rolloutPercent <= 0) {
		return false;
	}
	if (segment.rolloutPercent >= 100) {
		return true;
	}
	const rawTargetingKey =
		context.targetingKey ?? context.userId ?? context.user_id ?? context.id ?? "anonymous";
	const targetingKey = String(rawTargetingKey);
	return stableBucket(flagKey, targetingKey) < segment.rolloutPercent;
}
