interface WechatConfig {
	appId?: string;
	appSecret?: string;
}

interface WechatIdentity {
	openid: string;
	unionid: string | null;
}

export class WechatLoginError extends Error {
	readonly status: 401 | 502 | 503 | 504;
	constructor(message: string, status: 401 | 502 | 503 | 504) {
		super(message);
		this.name = "WechatLoginError";
		this.status = status;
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
			throw new WechatLoginError("微信身份校验超时，请重新登录", 504);
		}
		throw new WechatLoginError("暂时无法连接微信登录服务，请稍后重试", 502);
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
