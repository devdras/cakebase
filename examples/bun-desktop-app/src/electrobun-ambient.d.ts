declare module "electrobun/bun" {
	export interface BrowserWindowFrame {
		width: number;
		height: number;
		x?: number;
		y?: number;
	}

	export interface BrowserWindowOptions {
		title: string;
		url: string;
		frame?: BrowserWindowFrame;
	}

	export class BrowserWindow {
		constructor(options: BrowserWindowOptions);
		on(event: "close", listener: () => void): void;
		close(): void;
	}
}
