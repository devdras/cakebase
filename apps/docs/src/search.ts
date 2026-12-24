import type { DocPage, SearchResult } from "./types.ts";

function buildSnippet(text: string, lowerQuery: string, tokens: string[]): string {
	const lower = text.toLowerCase();
	let pos = lower.indexOf(lowerQuery);
	if (pos === -1) {
		for (const token of tokens) {
			pos = lower.indexOf(token);
			if (pos !== -1) break;
		}
	}
	if (pos === -1) {
		return text.length > 140 ? `${text.slice(0, 140).trim()}…` : text;
	}
	const start = Math.max(0, pos - 48);
	const end = Math.min(text.length, pos + 112);
	const prefix = start > 0 ? "…" : "";
	const suffix = end < text.length ? "…" : "";
	return `${prefix}${text.slice(start, end).trim()}${suffix}`;
}

export function searchDocs(
	pages: readonly DocPage[],
	rawQuery: string,
	limit = 10,
): SearchResult[] {
	const trimmed = rawQuery.trim();
	if (!trimmed) {
		return pages.slice(0, limit).map((page) => ({
			page,
			score: 0,
			snippet: page.summary,
		}));
	}

	const lowerQuery = trimmed.toLowerCase();
	const tokens = lowerQuery.split(/\s+/).filter(Boolean);

	const results: SearchResult[] = [];

	for (const page of pages) {
		const titleLower = page.title.toLowerCase();
		const slugLower = page.slug.toLowerCase();
		const sectionLower = page.section.toLowerCase();
		const summaryLower = page.summary.toLowerCase();
		const bodyLower = page.plainText.toLowerCase();

		let score = 0;
		let matchedHeading: string | undefined;

		// Exact phrase boosts
		if (titleLower === lowerQuery || slugLower === lowerQuery) {
			score += 200;
		} else if (titleLower.includes(lowerQuery)) {
			score += 120;
		}
		if (summaryLower.includes(lowerQuery)) {
			score += 65;
		}
		if (sectionLower.includes(lowerQuery)) {
			score += 30;
		}
		if (bodyLower.includes(lowerQuery)) {
			score += 45;
		}

		for (const heading of page.headings) {
			const hLower = heading.text.toLowerCase();
			if (hLower.includes(lowerQuery)) {
				score += 55;
				if (!matchedHeading) matchedHeading = heading.text;
			}
		}

		// Per-token scoring
		let matchedTokenCount = 0;
		for (const token of tokens) {
			let tokenHit = false;
			if (titleLower.includes(token)) {
				score += 40;
				tokenHit = true;
			}
			if (slugLower.includes(token)) {
				score += 25;
				tokenHit = true;
			}
			if (summaryLower.includes(token)) {
				score += 20;
				tokenHit = true;
			}
			for (const heading of page.headings) {
				if (heading.text.toLowerCase().includes(token)) {
					score += 18;
					tokenHit = true;
					if (!matchedHeading) matchedHeading = heading.text;
					break;
				}
			}
			if (bodyLower.includes(token)) {
				score += 10;
				tokenHit = true;
				// Small frequency bonus capped at 5 occurrences
				let occurrences = 0;
				let idx = 0;
				while (occurrences < 5) {
					const found = bodyLower.indexOf(token, idx);
					if (found === -1) break;
					occurrences++;
					idx = found + token.length;
				}
				score += occurrences * 2;
			}
			if (tokenHit) {
				matchedTokenCount++;
			}
		}

		if (matchedTokenCount === 0 && score === 0) {
			continue;
		}

		// Require all tokens if multi-word query has at least one full match
		if (tokens.length > 1 && matchedTokenCount < tokens.length) {
			score = Math.floor(score * 0.45);
		}

		const snippetSource = bodyLower.includes(lowerQuery)
			? page.plainText
			: summaryLower.includes(lowerQuery)
				? page.summary
				: page.plainText;

		results.push({
			page,
			score,
			snippet: buildSnippet(snippetSource, lowerQuery, tokens),
			matchedHeading,
		});
	}

	results.sort((a, b) => {
		if (b.score !== a.score) return b.score - a.score;
		return a.page.order - b.page.order;
	});

	return results.slice(0, limit);
}

export function escapeHtml(input: string): string {
	return input
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;");
}

export function highlightMatches(text: string, rawQuery: string): string {
	const safe = escapeHtml(text);
	const tokens = rawQuery
		.trim()
		.toLowerCase()
		.split(/\s+/)
		.filter((t) => t.length >= 2)
		.sort((a, b) => b.length - a.length);

	if (tokens.length === 0) return safe;

	const escapedTokens = tokens.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
	const regex = new RegExp(`(${escapedTokens.join("|")})`, "gi");
	return safe.replace(regex, "<mark>$1</mark>");
}
