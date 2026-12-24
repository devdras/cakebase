import type { ClamAvScanOptions, ClamAvScanResult } from "./types.ts";

const DEFAULT_CHUNK_SIZE = 64 * 1024;
const DEFAULT_TIMEOUT_MS = 10_000;
const ZINSTREAM_CMD = new TextEncoder().encode("zINSTREAM\0");
const ZERO_LEN = new Uint8Array([0, 0, 0, 0]);
const DEFAULT_EICAR_MARKER = "EICAR";

function parseClamdResponse(raw: string): ClamAvScanResult {
	const cleaned = raw.replace(/\0/g, "").trim();
	if (!cleaned) {
		return { status: "error", message: "Empty response from clamd" };
	}

	// Standard responses:
	//   "stream: OK"
	//   "stream: Eicar-Signature FOUND"
	//   "stream: <error> ERROR"
	if (/\bOK$/i.test(cleaned)) {
		return { status: "clean" };
	}

	const foundMatch = /^stream:\s+(.+?)\s+FOUND$/i.exec(cleaned);
	if (foundMatch) {
		return {
			status: "infected",
			signature: foundMatch[1] ?? "UNKNOWN",
		};
	}

	const genericFound = /:\s+(.+?)\s+FOUND$/i.exec(cleaned);
	if (genericFound) {
		return {
			status: "infected",
			signature: genericFound[1] ?? "UNKNOWN",
		};
	}

	return {
		status: "error",
		message: cleaned,
	};
}

function encodeChunkHeader(length: number): Uint8Array {
	const buf = new ArrayBuffer(4);
	new DataView(buf).setUint32(0, length, false);
	return new Uint8Array(buf);
}

function writeAll(socket: { write(data: Uint8Array): number }, data: Uint8Array): void {
	let offset = 0;
	while (offset < data.byteLength) {
		const written = socket.write(data.subarray(offset));
		if (written <= 0) break;
		offset += written;
	}
}

/**
 * Scan raw bytes against a ClamAV daemon using the `zINSTREAM\0` protocol
 * over TCP or Unix domain socket via `Bun.connect`.
 */
export async function scanWithClamAv(
	bytes: Uint8Array,
	opts: ClamAvScanOptions,
): Promise<ClamAvScanResult> {
	const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	const chunkSize = Math.max(1024, opts.chunkSize ?? DEFAULT_CHUNK_SIZE);

	if (!opts.unixSocket && (!opts.host || !opts.port)) {
		return {
			status: "error",
			message: "ClamAV scan requires either unixSocket or host + port",
		};
	}

	return new Promise<ClamAvScanResult>((resolve) => {
		let settled = false;
		const chunks: Uint8Array[] = [];

		const finish = (result: ClamAvScanResult) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			resolve(result);
		};

		const timer = setTimeout(() => {
			finish({ status: "error", message: `ClamAV scan timed out after ${timeoutMs}ms` });
		}, timeoutMs);

		const socketHandlers = {
			open(socket: { write(data: Uint8Array): number; end(): void }) {
				try {
					writeAll(socket, ZINSTREAM_CMD);
					for (let offset = 0; offset < bytes.byteLength; offset += chunkSize) {
						const slice = bytes.subarray(offset, Math.min(offset + chunkSize, bytes.byteLength));
						writeAll(socket, encodeChunkHeader(slice.byteLength));
						writeAll(socket, slice);
					}
					writeAll(socket, ZERO_LEN);
				} catch (err) {
					const msg = err instanceof Error ? err.message : String(err);
					finish({ status: "error", message: `ClamAV write error: ${msg}` });
					try {
						socket.end();
					} catch {
						// ignore
					}
				}
			},
			data(socket: { end(): void }, data: Buffer | Uint8Array) {
				chunks.push(new Uint8Array(data));
				const combined = concatBytes(chunks);
				if (combined.includes(0) || combined.byteLength >= 4096) {
					const text = new TextDecoder().decode(combined);
					finish(parseClamdResponse(text));
					try {
						socket.end();
					} catch {
						// ignore
					}
				}
			},
			close() {
				if (!settled) {
					if (chunks.length === 0) {
						finish({ status: "error", message: "ClamAV closed connection without response" });
					} else {
						const text = new TextDecoder().decode(concatBytes(chunks));
						finish(parseClamdResponse(text));
					}
				}
			},
			error(_socket: unknown, error: Error) {
				finish({ status: "error", message: `ClamAV socket error: ${error.message}` });
			},
			connectError(_socket: unknown, error: Error) {
				finish({ status: "error", message: `ClamAV connect error: ${error.message}` });
			},
		};

		const connectPromise = opts.unixSocket
			? Bun.connect({ unix: opts.unixSocket, socket: socketHandlers })
			: Bun.connect({
					hostname: opts.host as string,
					port: opts.port as number,
					socket: socketHandlers,
				});

		connectPromise.catch((err) => {
			const msg = err instanceof Error ? err.message : String(err);
			finish({ status: "error", message: `ClamAV connect failed: ${msg}` });
		});
	});
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
	let total = 0;
	for (const part of parts) total += part.byteLength;
	const out = new Uint8Array(total);
	let offset = 0;
	for (const part of parts) {
		out.set(part, offset);
		offset += part.byteLength;
	}
	return out;
}

export interface MockClamdServer {
	hostname: string;
	port: number;
	stop(): void;
}

interface MockConnState {
	buffer: Uint8Array;
	headerParsed: boolean;
	payloadChunks: Uint8Array[];
	done: boolean;
}

/**
 * In-process mock ClamAV daemon using `Bun.listen` implementing the real `zINSTREAM\0`
 * wire protocol for tests. Responds `stream: Eicar-Test-Signature FOUND\0` if the
 * streamed payload contains `EICAR` or `opts.virusMarker`, otherwise `stream: OK\0`.
 */
export function createMockClamdServer(opts?: {
	hostname?: string;
	port?: number;
	virusMarker?: string;
}): MockClamdServer {
	const hostname = opts?.hostname ?? "127.0.0.1";
	const port = opts?.port ?? 0;
	const markers = [DEFAULT_EICAR_MARKER];
	if (opts?.virusMarker && opts.virusMarker !== DEFAULT_EICAR_MARKER) {
		markers.push(opts.virusMarker);
	}

	const connStates = new WeakMap<object, MockConnState>();

	const server = Bun.listen({
		hostname,
		port,
		socket: {
			open(socket) {
				connStates.set(socket, {
					buffer: new Uint8Array(0),
					headerParsed: false,
					payloadChunks: [],
					done: false,
				});
			},
			data(socket, data) {
				const state = connStates.get(socket);
				if (!state || state.done) return;

				state.buffer = concatBytes([state.buffer, new Uint8Array(data)]);

				if (!state.headerParsed) {
					const nulIdx = state.buffer.indexOf(0);
					if (nulIdx === -1) return;
					const cmd = new TextDecoder().decode(state.buffer.subarray(0, nulIdx));
					if (cmd !== "zINSTREAM") {
						state.done = true;
						socket.write("stream: UNKNOWN COMMAND ERROR\0");
						socket.end();
						return;
					}
					state.headerParsed = true;
					state.buffer = state.buffer.subarray(nulIdx + 1);
				}

				while (state.buffer.byteLength >= 4) {
					const chunkLen = new DataView(
						state.buffer.buffer,
						state.buffer.byteOffset,
						4,
					).getUint32(0, false);

					if (chunkLen === 0) {
						state.done = true;
						const payload = concatBytes(state.payloadChunks);
						const text = new TextDecoder("latin1").decode(payload);
						const hit = markers.find((m) => text.includes(m));
						if (hit) {
							socket.write("stream: Eicar-Test-Signature FOUND\0");
						} else {
							socket.write("stream: OK\0");
						}
						socket.end();
						return;
					}

					if (state.buffer.byteLength < 4 + chunkLen) {
						return;
					}

					state.payloadChunks.push(state.buffer.slice(4, 4 + chunkLen));
					state.buffer = state.buffer.subarray(4 + chunkLen);
				}
			},
			close(socket) {
				connStates.delete(socket);
			},
		},
	});

	return {
		hostname: server.hostname,
		port: server.port,
		stop() {
			server.stop(true);
		},
	};
}
