import Taro from "@tarojs/taro";
import { api } from "./request";
import {
	ensureBackendReady,
	getRequestErrorMessage,
	invalidateBackendConnection,
	ServerRequestError,
	withDeadline,
} from "./server-request";
import { storage } from "./storage";

export interface AccountUser {
	email: string;
	id: string;
	name: string;
}

export type LoginStage = "privacy" | "service" | "wechat" | "account";

export const LOGIN_STAGE_LABELS: Record<LoginStage, string> = {
	privacy: "正在确认隐私授权…",
	service: "正在连接服务，首次使用可能稍慢…",
	wechat: "正在获取微信登录凭证…",
	account: "正在确认账号…",
};

const STAGE_FAILURES: Record<LoginStage, string> = {
	privacy: "隐私授权未完成，可以同意后再登录",
	service: "连接服务失败",
	wechat: "获取微信登录凭证失败",
	account: "账号登录失败",
};

function isAccountUser(value: unknown): value is AccountUser {
	return (
		!!value &&
		typeof value === "object" &&
		"id" in value &&
		typeof value.id === "string" &&
		"name" in value &&
		typeof value.name === "string" &&
		"email" in value &&
		typeof value.email === "string"
	);
}

function authorizePrivacy(): Promise<void> {
	return new Promise((resolve, reject) => {
		if (typeof Taro.requirePrivacyAuthorize !== "function") {
			reject(new Error("当前微信版本不支持隐私确认，请升级微信后重试"));
			return;
		}
		// No custom listener: use WeChat's own privacy confirmation when required.
		Taro.requirePrivacyAuthorize({ success: () => resolve(), fail: reject });
	});
}

export async function loginWithWechat(
	onStage: (stage: LoginStage) => void
): Promise<AccountUser> {
	let stage: LoginStage = "privacy";
	const advance = (next: LoginStage) => {
		stage = next;
		onStage(next);
	};
	try {
		if (process.env.TARO_ENV !== "weapp") {
			throw new Error("请在微信小程序中登录");
		}
		advance("privacy");
		await authorizePrivacy();
		advance("service");
		await ensureBackendReady();
		// Fetch the single-use code after the cold start, not before it.
		advance("wechat");
		const loginResult = await withDeadline(
			Taro.login({ timeout: 10_000 }),
			12_000,
			"微信登录凭证获取超时，请重试"
		);
		if (!loginResult.code) {
			throw new Error("微信没有返回登录凭证，请重试");
		}
		advance("account");
		const result = await api.post<{ token: string; user: AccountUser }>(
			"/api/auth/wechat/miniprogram-login",
			{ code: loginResult.code },
			false
		);
		if (
			!result ||
			typeof result.token !== "string" ||
			!result.token ||
			!isAccountUser(result.user)
		) {
			throw new Error("服务返回的登录信息不完整，请稍后重试");
		}
		storage.setToken(result.token);
		storage.setUser(result.user);
		return result.user;
	} catch (error) {
		invalidateBackendConnection();
		if (stage === "privacy") {
			throw new Error(STAGE_FAILURES.privacy);
		}
		throw new Error(
			`${STAGE_FAILURES[stage]}：${getRequestErrorMessage(error)}`
		);
	}
}

// Validate the app's own session; wx.checkSession only validates WeChat's session_key.
export async function getCurrentAccount(): Promise<AccountUser | null> {
	if (!storage.getToken()) {
		storage.clearToken();
		return null;
	}
	await ensureBackendReady();
	let result: { user: AccountUser } | null;
	try {
		result = await api.get<{ user: AccountUser } | null>(
			"/api/auth/get-session"
		);
	} catch (error) {
		if (!(error instanceof ServerRequestError && error.statusCode === 401)) {
			throw error;
		}
		storage.clearToken();
		return null;
	}
	if (result === null) {
		storage.clearToken();
		return null;
	}
	if (!(result && isAccountUser(result.user))) {
		throw new Error("暂时无法确认登录状态，请重试");
	}
	storage.setUser(result.user);
	return result.user;
}
