import { BrowserWindow } from "electrobun/bun";
import { createBunDesktopApp } from "./app.ts";

const app = await createBunDesktopApp({ port: 0 });
const addr = await app.start();

const win = new BrowserWindow({
	title: "Cakebase QuickDesk",
	url: addr.url,
	frame: {
		width: 1080,
		height: 720,
		x: 120,
		y: 80,
	},
});

win.on("close", () => {
	void app.stop();
});
