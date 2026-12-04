import { ServerRequestError, serverRequest } from "./server-request";
import { storage } from "./storage";

interface RequestOptions {
	auth?: boolean;
	data?: unknown;
	method?: "GET" | "POST" | "PUT" | "DELETE";
	url: string;
}

export async function request<T>({
	url,
	method = "GET",
	data,
	auth = true,
}: RequestOptions): Promise<T> {
	const headers: Record<string, string> = {
		"Content-Type": "application/json",
	};

	if (auth) {
		const token = storage.getToken();
		if (token) {
			headers.Authorization = `Bearer ${token}`;
		}
	}

	const res = await serverRequest<unknown>({
		path: url,
		method,
		data,
		header: headers,
	});

	if (res.statusCode >= 400) {
		let message = `请求失败（${res.statusCode}）`;
		if (res.data && typeof res.data === "object") {
			if ("error" in res.data && typeof res.data.error === "string") {
				message = res.data.error;
			} else if (
				"message" in res.data &&
				typeof res.data.message === "string"
			) {
				message = res.data.message;
			}
		}
		throw new ServerRequestError(message, url, "http", res.statusCode);
	}

	return res.data as T;
}

export const api = {
	post: <T>(url: string, data: unknown, auth = true) =>
		request<T>({ url, method: "POST", data, auth }),
	get: <T>(url: string, auth = true) =>
		request<T>({ url, method: "GET", auth }),
};
