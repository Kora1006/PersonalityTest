interface WechatConfig {
	appId?: string;
	appSecret?: string;
}

interface WechatIdentity {
	openid: string;
	unionid: string | null;
}

// Only known transport codes are logged. Error messages/URLs may contain the
// AppSecret or one-time login code and must never be copied into diagnostics.
const NETWORK_ERROR_CODES = new Set([
	"ENOTFOUND",
	"EAI_AGAIN",
	"ECONNREFUSED",
	"ECONNRESET",
	"ENETUNREACH",
	"EHOSTUNREACH",
	"ETIMEDOUT",
	"UND_ERR_CONNECT_TIMEOUT",
	"UND_ERR_HEADERS_TIMEOUT",
	"UND_ERR_SOCKET",
	"CERT_HAS_EXPIRED",
	"CERT_NOT_YET_VALID",
	"DEPTH_ZERO_SELF_SIGNED_CERT",
	"SELF_SIGNED_CERT_IN_CHAIN",
	"UNABLE_TO_VERIFY_LEAF_SIGNATURE",
	"UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
	"ERR_TLS_CERT_ALTNAME_INVALID",
	"ERR_SSL_WRONG_VERSION_NUMBER",
	"ERR_SSL_SSLV3_ALERT_HANDSHAKE_FAILURE",
	"ERR_TLS_HANDSHAKE_TIMEOUT",
]);

function getNetworkErrorCodes(error: unknown): string[] {
	const pending: unknown[] = [error];
	const codes = new Set<string>();
	// Bound traversal, including cyclic causes and Node's AggregateError.errors.
	for (let index = 0; index < pending.length && index < 16; index++) {
		const current = pending[index];
		if (!current || typeof current !== "object") {
			continue;
		}
		if (
			"code" in current &&
			typeof current.code === "string" &&
			NETWORK_ERROR_CODES.has(current.code)
		) {
			codes.add(current.code);
		}
		pending.push("cause" in current ? current.cause : undefined);
		if ("errors" in current && Array.isArray(current.errors)) {
			pending.push(...current.errors.slice(0, 8));
		}
	}
	return codes.size > 0 ? [...codes].sort() : ["UNKNOWN_NETWORK_ERROR"];
}

export class WechatLoginError extends Error {
	readonly status: 401 | 502 | 503 | 504;
	readonly networkCodes?: readonly string[];
	constructor(
		message: string,
		status: 401 | 502 | 503 | 504,
		networkCodes?: readonly string[]
	) {
		super(message);
		this.name = "WechatLoginError";
		this.status = status;
		this.networkCodes = networkCodes;
	}
}

export async function exchangeWechatCode(
	code: string,
	config: WechatConfig
): Promise<WechatIdentity> {
	if (!(config.appId && config.appSecret)) {
		throw new WechatLoginError("微信登录配置缺失，请联系管理员", 503);
	}
	const endpoint = new URL("https://api.weixin.qq.com/sns/jscode2session");
	endpoint.searchParams.set("appid", config.appId);
	endpoint.searchParams.set("secret", config.appSecret);
	endpoint.searchParams.set("js_code", code);
	endpoint.searchParams.set("grant_type", "authorization_code");
	let response: Response;
	try {
		response = await fetch(endpoint, { signal: AbortSignal.timeout(8000) });
	} catch (error) {
		if (
			error instanceof Error &&
			(error.name === "TimeoutError" || error.name === "AbortError")
		) {
			throw new WechatLoginError(
				"微信身份校验超时，请重新登录",
				504,
				getNetworkErrorCodes(error)
			);
		}
		throw new WechatLoginError(
			"暂时无法连接微信登录服务，请稍后重试",
			502,
			getNetworkErrorCodes(error)
		);
	}
	if (!response.ok) {
		throw new WechatLoginError("微信登录服务暂不可用，请稍后重试", 502);
	}
	let data: unknown;
	try {
		data = await response.json();
	} catch {
		throw new WechatLoginError("微信登录服务返回异常，请稍后重试", 502);
	}
	if (
		!data ||
		typeof data !== "object" ||
		!("openid" in data) ||
		typeof data.openid !== "string" ||
		!data.openid
	) {
		throw new WechatLoginError(
			"微信登录凭证已失效或配置不匹配，请重新登录",
			401
		);
	}
	return {
		openid: data.openid,
		unionid:
			"unionid" in data && typeof data.unionid === "string"
				? data.unionid
				: null,
	};
}
