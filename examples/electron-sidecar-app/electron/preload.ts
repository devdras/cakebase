import { contextBridge, ipcRenderer } from "electron";

export interface CakebaseProxyResponse {
	ok: boolean;
	status: number;
	statusText: string;
	contentType: string;
	body: string;
}

export interface CakebaseTargetState {
	url: string;
	isRemote: boolean;
}

contextBridge.exposeInMainWorld("cakebaseDesktop", {
	request(opts: {
		path: string;
		method?: string;
		headers?: Record<string, string>;
		body?: string;
	}): Promise<CakebaseProxyResponse> {
		return ipcRenderer.invoke("cakebase:request", opts) as Promise<CakebaseProxyResponse>;
	},
	switchTarget(opts: { url: string; secret?: string }): Promise<CakebaseTargetState> {
		return ipcRenderer.invoke("cakebase:switchTarget", opts) as Promise<CakebaseTargetState>;
	},
	getTarget(): Promise<CakebaseTargetState | null> {
		return ipcRenderer.invoke("cakebase:getTarget") as Promise<CakebaseTargetState | null>;
	},
});
