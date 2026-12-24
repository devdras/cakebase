declare module "electron" {
	export interface BrowserWindowWebPreferences {
		preload?: string;
		contextIsolation?: boolean;
		nodeIntegration?: boolean;
		sandbox?: boolean;
	}

	export interface BrowserWindowOptions {
		width?: number;
		height?: number;
		minWidth?: number;
		minHeight?: number;
		title?: string;
		backgroundColor?: string;
		autoHideMenuBar?: boolean;
		webPreferences?: BrowserWindowWebPreferences;
	}

	export class BrowserWindow {
		constructor(options?: BrowserWindowOptions);
		loadFile(filePath: string): Promise<void>;
		loadURL(url: string): Promise<void>;
		on(event: string, listener: (...args: unknown[]) => void): this;
		static getAllWindows(): BrowserWindow[];
	}

	export interface IpcMainInvokeEvent {
		sender: unknown;
	}

	export const app: {
		getPath(name: "userData" | "home" | "appData" | "temp"): string;
		whenReady(): Promise<void>;
		on(event: string, listener: (...args: unknown[]) => void): void;
		quit(): void;
		isPackaged: boolean;
	};

	export const ipcMain: {
		handle(
			channel: string,
			listener: (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<unknown> | unknown,
		): void;
	};

	export const ipcRenderer: {
		invoke(channel: string, ...args: unknown[]): Promise<unknown>;
	};

	export const contextBridge: {
		exposeInMainWorld(apiKey: string, api: Record<string, unknown>): void;
	};

	export const safeStorage: {
		isEncryptionAvailable(): boolean;
		encryptString(plainText: string): Buffer;
		decryptString(encrypted: Buffer): string;
	};
}
