import Taro from "@tarojs/taro";

const CLOUD_ENV = process.env.TARO_APP_CLOUD_ENV ?? "prod-d1gj2nkrx05fb1c16";
const CLOUD_SERVICE = process.env.TARO_APP_CLOUD_SERVICE ?? "disc-server";
const SERVER_URL = process.env.TARO_APP_SERVER_URL ?? "http://127.0.0.1:3000";
const BASE_URL = SERVER_URL.endsWith("/")
	? SERVER_URL.slice(0, -1)
	: SERVER_URL;
const TIMEOUT_PATTERN = /timeout|timed out|超时|102002/i;

interface ServerRequestOptions {
	data?: unknown;
	dataType?: "json" | "text";
	header?: Record<string, string>;
	method?: "GET" | "POST" | "PUT" | "DELETE";
	path: string;
	timeout?: number;
}

interface ServerResponse<T> {
	data: T;
	statusCode: number;
}

export class ServerRequestError extends Error {
	readonly kind: "timeout" | "network" | "http";
	readonly path: string;
	readonly statusCode?: number;

	constructor(
		message: string,
		path: string,
		kind: "timeout" | "network" | "http",
		statusCode?: number
	) {
		super(message);
		this.name = "ServerRequestError";
		this.path = path;
		this.kind = kind;
		this.statusCode = statusCode;
	}
}

let cloudInitialized = false;

export function initializeCloud(): void {
	if (process.env.TARO_ENV !== "weapp" || cloudInitialized) {
		return;
	}
	if (typeof Taro.cloud?.callContainer !== "function") {
		throw new Error("当前微信版本不支持云托管，请升级微信后重试");
	}
	Taro.cloud.init({ env: CLOUD_ENV, traceUser: true });
	cloudInitialized = true;
}

export function getRequestErrorMessage(error: unknown): string {
	if (error instanceof Error && error.message) {
		return error.message;
	}
	if (error && typeof error === "object") {
		if ("errMsg" in error && typeof error.errMsg === "string" && error.errMsg) {
			return error.errMsg;
		}
		if (
			"message" in error &&
			typeof error.message === "string" &&
			error.message
		) {
			return error.message;
		}
	}
	return typeof error === "string" && error
		? error
		: "网络请求失败，请稍后重试";
}

// Bound UI waiting independently of SDK callbacks.
// This deadline stops the UI waiting; it does not replay or cancel a write request.
export async function withDeadline<T>(
	task: Promise<T>,
	timeout: number,
	message: string
): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			task,
			new Promise<never>((_resolve, reject) => {
				timer = setTimeout(() => reject(new Error(message)), timeout);
			}),
		]);
	} finally {
		if (timer) {
			clearTimeout(timer);
		}
	}
}

export async function serverRequest<T>({
	path,
	method = "GET",
	data,
	dataType = "json",
	header,
	timeout = 15_000,
}: ServerRequestOptions): Promise<ServerResponse<T>> {
	const headers = { "Content-Type": "application/json", ...header };
	const startedAt = Date.now();
	try {
		let task: Promise<ServerResponse<T>>;
		if (process.env.TARO_ENV === "weapp") {
			initializeCloud();
			const options = {
				config: { env: CLOUD_ENV },
				path,
				method,
				data,
				dataType,
				header: { ...headers, "X-WX-SERVICE": CLOUD_SERVICE },
				timeout,
			};
			// Taro 4.2 types dataType as an interface instead of its string keys.
			task = Taro.cloud.callContainer<T>(
				options as unknown as Taro.cloud.CallContainerParam
			);
		} else {
			task = Taro.request<T>({
				url: `${BASE_URL}${path}`,
				method,
				data,
				dataType,
				header: headers,
				timeout,
			});
		}
		return await withDeadline(task, timeout + 1000, "服务响应 timeout");
	} catch (error) {
		const detail = getRequestErrorMessage(error);
		const kind = TIMEOUT_PATTERN.test(detail) ? "timeout" : "network";
		console.error("[server-request]", {
			path,
			method,
			kind,
			elapsedMs: Date.now() - startedAt,
			detail,
		});
		const message = kind === "timeout" ? "服务响应超时，请稍后重试" : detail;
		throw new ServerRequestError(message, path, kind);
	}
}

let backendReadyUntil = 0;
let pendingWarmup: Promise<void> | undefined;

async function warmupBackend(): Promise<void> {
	for (let attempt = 0; attempt < 2; attempt++) {
		try {
			const result = await serverRequest<string>({
				path: "/",
				dataType: "text",
			});
			if (result.statusCode < 200 || result.statusCode >= 300) {
				throw new ServerRequestError(
					`服务暂不可用（${result.statusCode}）`,
					"/",
					"http",
					result.statusCode
				);
			}
			backendReadyUntil = Date.now() + 30_000;
			return;
		} catch (error) {
			const retryable =
				error instanceof ServerRequestError &&
				(error.kind === "timeout" ||
					error.kind === "network" ||
					[502, 503, 504].includes(error.statusCode ?? 0));
			if (attempt === 1 || !retryable) {
				throw error;
			}
		}
	}
}

// Only this idempotent health GET may retry. Login POSTs never auto-retry.
export async function ensureBackendReady(): Promise<void> {
	if (Date.now() < backendReadyUntil) {
		return;
	}
	if (!pendingWarmup) {
		pendingWarmup = warmupBackend().finally(() => {
			pendingWarmup = undefined;
		});
	}
	await pendingWarmup;
}

export function invalidateBackendConnection(): void {
	backendReadyUntil = 0;
}
