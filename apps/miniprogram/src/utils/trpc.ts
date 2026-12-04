import { serverRequest } from "./server-request";
import { storage } from "./storage";

interface RpcEnvelope<T> {
	error?: { data?: { code?: string; httpStatus?: number }; message?: string };
	result?: { data: T };
}

export class TrpcRequestError extends Error {
	readonly path?: string;
	readonly code?: string;
	readonly statusCode: number;
	constructor(
		message: string,
		statusCode: number,
		code?: string,
		path?: string
	) {
		super(message);
		this.name = "TrpcRequestError";
		this.statusCode = statusCode;
		this.code = code;
		this.path = path;
	}
}

function parseRpcResponse<T>(
	data: unknown,
	statusCode: number,
	path: string
): T {
	const envelope = (Array.isArray(data) ? data[0] : data) as
		| RpcEnvelope<T>
		| undefined;
	if (envelope && typeof envelope === "object" && envelope.error) {
		const code = envelope.error.data?.code;
		const status = envelope.error.data?.httpStatus ?? statusCode;
		let message = envelope.error.message || `请求失败（${status}）`;
		if (code === "UNAUTHORIZED" || status === 401) {
			message = "登录已过期，请重新登录";
		} else if (code === "INTERNAL_SERVER_ERROR" || status >= 500) {
			message = "服务暂不可用，请稍后重试";
		}
		throw new TrpcRequestError(message, status, code, path);
	}
	if (statusCode >= 400) {
		throw new TrpcRequestError(
			`请求失败（${statusCode}）`,
			statusCode,
			undefined,
			path
		);
	}
	if (
		!(
			envelope &&
			typeof envelope === "object" &&
			envelope.result &&
			typeof envelope.result === "object" &&
			"data" in envelope.result
		)
	) {
		throw new TrpcRequestError(
			"服务返回的数据不完整，请稍后重试",
			502,
			undefined,
			path
		);
	}
	return envelope.result.data;
}

async function rpcRequest<T>(
	method: "GET" | "POST",
	path: string,
	input?: unknown
): Promise<T> {
	const token = storage.getToken();
	const header: Record<string, string> = { "Content-Type": "application/json" };
	if (token) {
		header.Authorization = `Bearer ${token}`;
	}
	const queryInput =
		method === "GET" && input !== undefined
			? `&input=${encodeURIComponent(JSON.stringify({ 0: input }))}`
			: "";
	const response = await serverRequest<unknown>({
		path: `/trpc/${path}?batch=1${queryInput}`,
		method,
		header,
		data: method === "POST" ? { 0: input } : undefined,
	});
	try {
		return parseRpcResponse<T>(response.data, response.statusCode, path);
	} catch (error) {
		if (error instanceof TrpcRequestError) {
			// Keep diagnosis useful without logging tokens, user data, or server SQL.
			console.error("[trpc-request]", {
				path: error.path,
				statusCode: error.statusCode,
				code: error.code,
			});
		}
		throw error;
	}
}

export const trpc = {
	query: <T>(path: string, input?: unknown) =>
		rpcRequest<T>("GET", path, input),
	mutate: <T>(path: string, input?: unknown) =>
		rpcRequest<T>("POST", path, input),
};

export async function syncLocalHistoryToServer(): Promise<void> {
	if (!storage.getToken()) {
		return;
	}
	const local = storage.getHistory();
	if (local.length === 0) {
		return;
	}
	try {
		await trpc.mutate("assessments.syncHistory", local);
	} catch (error) {
		console.error("Failed to sync history to server:", error);
		if (
			error instanceof TrpcRequestError &&
			(error.code === "UNAUTHORIZED" || error.statusCode === 401)
		) {
			storage.clearToken();
		}
	}
}
