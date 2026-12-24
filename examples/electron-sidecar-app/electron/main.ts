import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BrowserWindow, app, ipcMain, safeStorage } from "electron";
import { CakebaseSidecarManager } from "./sidecar.ts";

interface ProxyRequestPayload {
	path: string;
	method?: string;
	headers?: Record<string, string>;
	body?: string;
}

interface SwitchTargetPayload {
	url: string;
	secret?: string;
}

const currentDir = dirname(fileURLToPath(import.meta.url));

function resolveOrCreateMasterKey(dataDir: string): string {
	mkdirSync(dataDir, { recursive: true });
	const encryptedPath = join(dataDir, "master-key.enc");
	const fallbackPath = join(dataDir, "master-key.hex");

	if (safeStorage.isEncryptionAvailable()) {
		if (existsSync(encryptedPath)) {
			const cipher = readFileSync(encryptedPath);
			return safeStorage.decryptString(cipher);
		}
		const key = randomBytes(32).toString("hex");
		writeFileSync(encryptedPath, safeStorage.encryptString(key), { mode: 0o600 });
		return key;
	}

	// Headless / CI environments without an OS keychain fall back to chmod 0600 file.
	if (existsSync(fallbackPath)) {
		return readFileSync(fallbackPath, "utf8").trim();
	}
	const key = randomBytes(32).toString("hex");
	writeFileSync(fallbackPath, key, { mode: 0o600 });
	return key;
}

let sidecar: CakebaseSidecarManager | null = null;

async function createWindow(): Promise<void> {
	const win = new BrowserWindow({
		width: 1120,
		height: 760,
		minWidth: 800,
		minHeight: 560,
		title: "Cakebase Desktop Notes",
		backgroundColor: "#14100d",
		autoHideMenuBar: true,
		webPreferences: {
			preload: join(currentDir, "preload.ts"),
			contextIsolation: true,
			nodeIntegration: false,
			sandbox: true,
		},
	});

	await win.loadFile(join(currentDir, "renderer.html"));
}

async function bootstrap(): Promise<void> {
	const dataDir = join(app.getPath("userData"), "cakebase-data");
	const masterKey = resolveOrCreateMasterKey(dataDir);

	const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
	const binaryName = process.platform === "win32" ? "cakebase-sidecar.exe" : "cakebase-sidecar";
	const packagedBinary =
		app.isPackaged && resourcesPath ? join(resourcesPath, binaryName) : undefined;

	sidecar = new CakebaseSidecarManager({
		binaryPath: packagedBinary,
		devMode: !packagedBinary,
		cwd: resolve(currentDir, ".."),
		dataDir,
		masterKey,
		port: 0,
		accessMode: "proxy_only",
	});

	const ready = await sidecar.start();
	console.log(`[electron] Cakebase sidecar ready at ${ready.url}`);

	ipcMain.handle("cakebase:request", async (_event, rawPayload: unknown) => {
		if (!sidecar) {
			throw new Error("Cakebase sidecar is not initialized");
		}
		const payload = rawPayload as ProxyRequestPayload;
		const res = await sidecar.proxyFetch(payload.path, {
			method: payload.method ?? "GET",
			headers: payload.headers,
			body: payload.body,
		});
		const text = await res.text();
		return {
			ok: res.ok,
			status: res.status,
			statusText: res.statusText,
			contentType: res.headers.get("content-type") ?? "text/plain",
			body: text,
		};
	});

	ipcMain.handle("cakebase:switchTarget", (_event, rawPayload: unknown) => {
		if (!sidecar) {
			throw new Error("Cakebase sidecar is not initialized");
		}
		const payload = rawPayload as SwitchTargetPayload;
		return sidecar.setTarget(payload.url, payload.secret);
	});

	ipcMain.handle("cakebase:getTarget", () => {
		if (!sidecar) {
			return null;
		}
		return sidecar.target;
	});

	await createWindow();
}

app.whenReady().then(() => {
	void bootstrap();
});

app.on("before-quit", () => {
	if (sidecar) {
		void sidecar.stop();
		sidecar = null;
	}
});

app.on("window-all-closed", () => {
	if (process.platform !== "darwin") {
		app.quit();
	}
});
