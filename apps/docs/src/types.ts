export interface DocHeading {
	level: 2 | 3;
	id: string;
	text: string;
}

export interface DocPage {
	slug: string;
	title: string;
	section: string;
	summary: string;
	order: number;
	html: string;
	headings: DocHeading[];
	plainText: string;
	sourceFile: string;
}

export interface SearchResult {
	page: DocPage;
	score: number;
	snippet: string;
	matchedHeading?: string;
}
