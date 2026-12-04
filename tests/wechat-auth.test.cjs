"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");

const root = process.env.AUTH_TEST_ROOT || path.resolve(__dirname, "..");
const ts = require(path.join(root, "node_modules/typescript"));
const AUTH_PATTERN_1 = /\.(png|jpg)$/;
const AUTH_PATTERN_2 = /隐私授权未完成/;
const AUTH_PATTERN_3 = /连接服务失败.*超时/;
const AUTH_PATTERN_4 = /获取微信登录凭证失败/;
const AUTH_PATTERN_5 = /账号登录失败.*超时/;
const AUTH_PATTERN_6 = /登录信息不完整/;
const AUTH_PATTERN_7 = /超时/;
const AUTH_PATTERN_8 = /403/;
const AUTH_PATTERN_9 = /bounded timeout/;
const AUTH_PATTERN_10 = /elapsedMs/;
const AUTH_PATTERN_11 = /同意协议并微信登录/;
const AUTH_PATTERN_12 = /隐私政策/;
const AUTH_PATTERN_13 = /暂不登录/;
const AUTH_PATTERN_14 =
	/<input|请输入邮箱|请输入密码|tab-bar|login-card|benefit-row|account-symbol|我的测评空间/;
const account = { id: "user-1", name: "微信用户", email: "wx@example.test" };

function runtime(options = {}) {
	const calls = [];
	const trace = [];
	const logs = [];
	const values = new Map(Object.entries(options.storage || {}));
	const cache = new Map();
	const taro = {
		getStorageSync: (key) => values.get(key),
		setStorageSync: (key, value) => values.set(key, value),
		removeStorageSync: (key) => values.delete(key),
		requirePrivacyAuthorize: ({ success, fail }) => {
			trace.push("privacy");
			if (options.denyPrivacy) {
				fail({ errMsg: "privacy denied" });
			} else {
				success({ errMsg: "ok" });
			}
		},
		login: async (input) => {
			await Promise.resolve();
			trace.push("wx.login");
			assert.equal(input.timeout, 10_000);
			if (options.loginError) {
				throw options.loginError;
			}
			return { code: options.noCode ? "" : "single-use-code" };
		},
		cloud: {
			init: (input) => {
				trace.push("cloud.init");
				assert.equal(input.env, "prod-d1gj2nkrx05fb1c16");
			},
			callContainer: async (input) => {
				await Promise.resolve();
				calls.push(input);
				trace.push(`${input.method} ${input.path}`);
				assert.equal(input.header["X-WX-SERVICE"], "disc-server");
				if (options.reply) {
					return options.reply(input, calls);
				}
				if (input.path === "/") {
					return { statusCode: 200, data: "OK" };
				}
				return { statusCode: 200, data: { token: "new-token", user: account } };
			},
		},
		request: async (input) => {
			await Promise.resolve();
			trace.push("http");
			calls.push(input);
			return { statusCode: 200, data: "HTTP" };
		},
		useLoad: () => undefined,
		useDidShow: () => undefined,
	};
	function load(name) {
		if (cache.has(name)) {
			return cache.get(name).exports;
		}
		const module = { exports: {} };
		cache.set(name, module);
		const code = ts.transpileModule(fs.readFileSync(name, "utf8"), {
			fileName: name,
			compilerOptions: {
				module: ts.ModuleKind.CommonJS,
				target: ts.ScriptTarget.ES2020,
				esModuleInterop: true,
				jsx: ts.JsxEmit.ReactJSX,
			},
		}).outputText;
		const context = {
			module,
			exports: module.exports,
			Error,
			URL,
			Response,
			AbortSignal,
			setTimeout,
			clearTimeout,
			console: { ...console, error: (...args) => logs.push(args) },
			process: {
				env: {
					TARO_ENV: options.target || "weapp",
					TARO_APP_SERVER_URL: "https://example.test/",
				},
			},
			// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: The isolated VM explicitly resolves app, React, asset, and local modules.
			require(specifier) {
				if (specifier === "@tarojs/taro") {
					return {
						__esModule: true,
						default: taro,
						useLoad: taro.useLoad,
						useDidShow: taro.useDidShow,
					};
				}
				if (specifier.endsWith(".scss")) {
					return {};
				}
				if (AUTH_PATTERN_1.test(specifier)) {
					return "image";
				}
				if (specifier === "@PersonalityTest/api/data/themes/index") {
					return { COMPOSITE_PROFILES: {} };
				}
				if (specifier === "react" || specifier.startsWith("react/")) {
					return require(
						path.join(root, "apps/miniprogram/node_modules", specifier)
					);
				}
				if (specifier === "@tarojs/components") {
					const React = require(
						path.join(root, "apps/miniprogram/node_modules/react")
					);
					const wrapper =
						(tag) =>
						({ children, className, disabled }) =>
							React.createElement(tag, { className, disabled }, children);
					return {
						View: wrapper("div"),
						ScrollView: wrapper("div"),
						Text: wrapper("span"),
						Button: wrapper("button"),
						Input: wrapper("input"),
					};
				}
				if (specifier.startsWith(".")) {
					let resolved = path.resolve(path.dirname(name), specifier);
					if (!path.extname(resolved)) {
						resolved += fs.existsSync(`${resolved}.ts`) ? ".ts" : ".tsx";
					}
					return load(resolved);
				}
				throw new Error(`Unexpected import: ${specifier}`);
			},
		};
		vm.runInNewContext(code, context, { filename: name });
		return module.exports;
	}
	return {
		calls,
		trace,
		logs,
		values,
		load: (name) => load(path.join(root, "apps/miniprogram/src", `${name}.ts`)),
		loadPage: () =>
			load(path.join(root, "apps/miniprogram/src/pages/auth/index.tsx")),
	};
}

test("用户同意后才联网；服务就绪后才获取单次微信凭证", async () => {
	const r = runtime();
	const stages = [];
	await r
		.load("utils/wechat-auth")
		.loginWithWechat((stage) => stages.push(stage));
	assert.deepEqual(stages, ["privacy", "service", "wechat", "account"]);
	assert.ok(r.trace.indexOf("privacy") < r.trace.indexOf("GET /"));
	assert.ok(r.trace.indexOf("GET /") < r.trace.indexOf("wx.login"));
	assert.ok(
		r.trace.indexOf("wx.login") <
			r.trace.indexOf("POST /api/auth/wechat/miniprogram-login")
	);
	assert.equal(r.values.get("auth_token"), "new-token");
	const login = r.calls.find((input) => input.method === "POST");
	assert.equal(login.data.code, "single-use-code");
	assert.equal(login.header.Authorization, undefined);
});

test("拒绝隐私授权不会获取 code、联网或创建账号", async () => {
	const r = runtime({ denyPrivacy: true });
	await assert.rejects(
		r.load("utils/wechat-auth").loginWithWechat(() => undefined),
		AUTH_PATTERN_2
	);
	assert.equal(r.calls.length, 0);
	assert.equal(r.trace.includes("wx.login"), false);
	assert.equal(r.values.has("auth_token"), false);
});

test("冷启动只重试健康 GET，登录 POST 不重放", async () => {
	let healthAttempts = 0;
	const r = runtime({
		reply: (input) => {
			if (input.path === "/") {
				if (++healthAttempts === 1) {
					// biome-ignore lint/style/useThrowOnlyError: WeChat SDK rejects with a plain errMsg object; preserve this regression case.
					throw { errMsg: "cloud.callContainer:fail timeout" };
				}
				return { statusCode: 200, data: "OK" };
			}
			return { statusCode: 200, data: { token: "token", user: account } };
		},
	});
	await r.load("utils/wechat-auth").loginWithWechat(() => undefined);
	assert.equal(healthAttempts, 2);
	assert.equal(r.calls.filter((input) => input.method === "POST").length, 1);
	assert.ok(r.trace.lastIndexOf("GET /") < r.trace.indexOf("wx.login"));
});

test("服务始终超时会有限结束，且不会提前消费登录凭证", async () => {
	const r = runtime({
		reply: () => {
			throw new Error("timeout");
		},
	});
	await assert.rejects(
		r.load("utils/wechat-auth").loginWithWechat(() => undefined),
		AUTH_PATTERN_3
	);
	assert.equal(r.calls.length, 2);
	assert.equal(r.trace.includes("wx.login"), false);
});

test("微信登录超时能与后端超时区分", async () => {
	const r = runtime({ loginError: new Error("timeout") });
	await assert.rejects(
		r.load("utils/wechat-auth").loginWithWechat(() => undefined),
		AUTH_PATTERN_4
	);
	assert.equal(r.calls.filter((input) => input.method === "POST").length, 0);
});

test("登录 POST 超时不重放，且不保存无效会话", async () => {
	const r = runtime({
		reply: (input) => {
			if (input.path === "/") {
				return { statusCode: 200, data: "OK" };
			}
			// biome-ignore lint/style/useThrowOnlyError: Real WeChat SDK errors use a plain errMsg object.
			throw { errMsg: "timeout" };
		},
	});
	await assert.rejects(
		r.load("utils/wechat-auth").loginWithWechat(() => undefined),
		AUTH_PATTERN_5
	);
	assert.equal(r.calls.filter((input) => input.method === "POST").length, 1);
	assert.equal(r.values.has("auth_token"), false);
});

test("错误的登录响应不会被当成登录成功", async () => {
	const r = runtime({
		reply: (input) => ({
			statusCode: 200,
			data: input.path === "/" ? "OK" : "not JSON",
		}),
	});
	await assert.rejects(
		r.load("utils/wechat-auth").loginWithWechat(() => undefined),
		AUTH_PATTERN_6
	);
	assert.equal(r.values.has("auth_token"), false);
});

test("已有账号通过后端会话校验，保留 Bearer token，不强制重新微信登录", async () => {
	const r = runtime({
		storage: { auth_token: "existing-token" },
		reply: (input) => ({
			statusCode: 200,
			data: input.path === "/" ? "OK" : { user: account },
		}),
	});
	assert.equal(
		(await r.load("utils/wechat-auth").getCurrentAccount()).id,
		account.id
	);
	assert.equal(r.calls[1].path, "/api/auth/get-session");
	assert.equal(r.calls[1].header.Authorization, "Bearer existing-token");
	assert.equal(r.trace.includes("wx.login"), false);
});

test("会话确认过期时清理凭证但保留本地测评", async () => {
	for (const status of [200, 401]) {
		const r = runtime({
			storage: {
				auth_token: "old",
				auth_user: account,
				disc_history: ["local"],
			},
			reply: (input) => ({
				statusCode: input.path === "/" ? 200 : status,
				data: input.path === "/" ? "OK" : null,
			}),
		});
		assert.equal(await r.load("utils/wechat-auth").getCurrentAccount(), null);
		assert.equal(r.values.has("auth_token"), false);
		assert.deepEqual(r.values.get("disc_history"), ["local"]);
	}
});

test("网络故障不是账号过期，不删除现有 token 或测评", async () => {
	const r = runtime({
		storage: {
			auth_token: "existing",
			auth_user: account,
			disc_history: ["local"],
		},
		reply: (input) => {
			if (input.path === "/") {
				return { statusCode: 200, data: "OK" };
			}
			throw new Error("timeout");
		},
	});
	await assert.rejects(
		r.load("utils/wechat-auth").getCurrentAccount(),
		AUTH_PATTERN_7
	);
	assert.equal(r.values.get("auth_token"), "existing");
	assert.deepEqual(r.values.get("disc_history"), ["local"]);
});

test("健康检查合并并发请求，权限拒绝不重复请求", async () => {
	const r = runtime();
	const transport = r.load("utils/server-request");
	await Promise.all([
		transport.ensureBackendReady(),
		transport.ensureBackendReady(),
	]);
	assert.equal(r.calls.length, 1);
	const denied = runtime({
		reply: () => ({ statusCode: 403, data: "forbidden" }),
	});
	await assert.rejects(
		denied.load("utils/server-request").ensureBackendReady(),
		AUTH_PATTERN_8
	);
	assert.equal(denied.calls.length, 1);
});

test("独立截止时间能结束没有 SDK 回调的等待", async () => {
	const r = runtime();
	await assert.rejects(
		r
			.load("utils/server-request")
			.withDeadline(new Promise(() => undefined), 2, "bounded timeout"),
		AUTH_PATTERN_9
	);
});

test("H5 请求保持 HTTP，错误诊断不输出 code 或 token", async () => {
	const r = runtime({ target: "h5" });
	await r.load("utils/server-request").serverRequest({
		path: "/test",
		method: "POST",
		data: { code: "secret-code" },
		header: { Authorization: "Bearer secret-token" },
	});
	assert.equal(r.calls[0].url, "https://example.test/test");
	assert.equal(JSON.stringify(r.logs).includes("secret-code"), false);
	const failed = runtime({
		storage: { auth_token: "secret-token" },
		reply: () => {
			throw new Error("timeout");
		},
	});
	await assert.rejects(
		failed.load("utils/request").api.post("/test", { code: "secret-code" }),
		AUTH_PATTERN_7
	);
	const diagnostics = JSON.stringify(failed.logs);
	assert.match(diagnostics, AUTH_PATTERN_10);
	assert.equal(diagnostics.includes("secret-code"), false);
	assert.equal(diagnostics.includes("secret-token"), false);
});

test("「我的」页只有微信入口和协议链接，无邮箱密码或登录注册切换", () => {
	const r = runtime();
	const React = require(path.join(root, "apps/miniprogram/node_modules/react"));
	const server = require(
		path.join(root, "apps/miniprogram/node_modules/react-dom/server")
	);
	const html = server.renderToStaticMarkup(
		React.createElement(r.loadPage().default)
	);
	assert.match(html, AUTH_PATTERN_11);
	assert.match(html, AUTH_PATTERN_12);
	assert.match(html, AUTH_PATTERN_13);
	assert.doesNotMatch(html, AUTH_PATTERN_14);
	assert.equal(r.calls.length, 0);
	if (process.env.AUTH_PREVIEW_OUTPUT) {
		fs.writeFileSync(process.env.AUTH_PREVIEW_OUTPUT, html);
	}
});

function loadServerModule(name, customRequire, globals = {}) {
	const module = { exports: {} };
	const filename = path.join(root, name);
	const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
		fileName: filename,
		compilerOptions: {
			module: ts.ModuleKind.CommonJS,
			target: ts.ScriptTarget.ES2020,
			esModuleInterop: true,
		},
	}).outputText;
	vm.runInNewContext(
		source,
		{
			module,
			exports: module.exports,
			Error,
			URL,
			Response,
			AbortSignal,
			console,
			require: customRequire,
			...globals,
		},
		{ filename }
	);
	return module.exports;
}

test("后端微信凭证缺失时拒绝假登录", async () => {
	let fetches = 0;
	const api = loadServerModule(
		"apps/server/src/wechat-login.ts",
		() => undefined,
		{
			fetch: () => {
				fetches++;
			},
		}
	);
	await assert.rejects(
		api.exchangeWechatCode("code", {}),
		(error) => error.status === 503
	);
	assert.equal(fetches, 0);
});

test("微信身份交换正常、超时和非法响应均有明确结果", async () => {
	const config = { appId: "test-id", appSecret: "secret" };
	const good = loadServerModule(
		"apps/server/src/wechat-login.ts",
		() => undefined,
		{
			fetch: async (_url, input) => {
				await Promise.resolve();
				assert.ok(input.signal);
				return Response.json({ openid: "open-id" });
			},
		}
	);
	assert.equal(
		(await good.exchangeWechatCode("code", config)).openid,
		"open-id"
	);
	for (const [reply, status] of [
		[
			async () => {
				await Promise.resolve();
				const error = new Error("upstream secret");
				error.name = "TimeoutError";
				throw error;
			},
			504,
		],
		[() => new Response("not-json"), 502],
		[() => Response.json({ errcode: 40_029 }), 401],
	]) {
		const api = loadServerModule(
			"apps/server/src/wechat-login.ts",
			() => undefined,
			{
				fetch: reply,
			}
		);
		await assert.rejects(
			api.exchangeWechatCode("code", config),
			(error) => error.status === status && !error.message.includes("secret")
		);
	}
});

test("微信连接失败保留底层网络码，但不携带密钥、登录凭证或原始错误", async () => {
	const privateUrl =
		"https://api.weixin.qq.com/sns/jscode2session?secret=private-secret&js_code=private-code";
	const upstream = new Error(privateUrl);
	upstream.code = "UNABLE_TO_VERIFY_LEAF_SIGNATURE";
	const aggregate = new AggregateError(
		[upstream, Object.assign(new Error(privateUrl), { code: "ENETUNREACH" })],
		privateUrl
	);
	const failure = new TypeError(privateUrl, { cause: aggregate });
	const api = loadServerModule(
		"apps/server/src/wechat-login.ts",
		() => undefined,
		{
			fetch: async () => {
				await Promise.resolve();
				throw failure;
			},
		}
	);
	await assert.rejects(
		api.exchangeWechatCode("private-code", {
			appId: "app",
			appSecret: "private-secret",
		}),
		(error) => {
			assert.equal(error.status, 502);
			assert.deepEqual(Array.from(error.networkCodes), [
				"ENETUNREACH",
				"UNABLE_TO_VERIFY_LEAF_SIGNATURE",
			]);
			assert.equal(error.cause, undefined);
			const exposed = JSON.stringify(error) + error.message + error.stack;
			assert.equal(exposed.includes("private-secret"), false);
			assert.equal(exposed.includes("private-code"), false);
			assert.equal(exposed.includes("api.weixin.qq.com"), false);
			return true;
		}
	);
});

test("未知错误码不会泄露到日志，循环 cause 不会阻塞登录响应", async () => {
	const failure = new Error("private-secret");
	failure.code = "private-secret";
	failure.cause = failure;
	const api = loadServerModule(
		"apps/server/src/wechat-login.ts",
		() => undefined,
		{
			fetch: async () => {
				await Promise.resolve();
				throw failure;
			},
		}
	);
	await assert.rejects(
		api.exchangeWechatCode("code", { appId: "app", appSecret: "secret" }),
		(error) => {
			assert.deepEqual(Array.from(error.networkCodes), [
				"UNKNOWN_NETWORK_ERROR",
			]);
			return true;
		}
	);
});

test("数据库连接池在重复登录间复用，保留代理兼容的 query 行为", () => {
	let pools = 0;
	const pool = { query: () => undefined, execute: () => undefined };
	const database = {};
	const api = loadServerModule("packages/db/src/index.ts", (specifier) => {
		if (specifier === "@PersonalityTest/env/server") {
			return { env: { DATABASE_URL: "mysql://test" } };
		}
		if (specifier === "mysql2/promise") {
			return {
				createPool: (options) => {
					pools++;
					assert.equal(options.connectTimeout, 5000);
					return pool;
				},
			};
		}
		if (specifier === "drizzle-orm/mysql2") {
			return { drizzle: () => database };
		}
		if (specifier === "./schema") {
			return {};
		}
		throw new Error(specifier);
	});
	assert.equal(api.createDb(), api.createDb());
	assert.equal(api.createDb(), api.db);
	assert.equal(pools, 1);
	assert.equal(pool.execute, pool.query);
});

function loginRouter(existingUser = null) {
	let user = existingUser;
	let inserts = 0;
	const sessionUsers = [];
	const database = {
		select: () => ({
			from: () => ({ where: () => Promise.resolve(user ? [user] : []) }),
		}),
		insert: () => ({
			values: (values) => ({
				onDuplicateKeyUpdate: async () => {
					await Promise.resolve();
					inserts++;
					user = values;
				},
			}),
		}),
	};
	const router = loadServerModule(
		"apps/server/src/wechat.ts",
		// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Explicit dependency routing keeps the Hono login test isolated from live services.
		(specifier) => {
			if (specifier === "hono") {
				return require(path.join(root, "node_modules/hono"));
			}
			if (specifier === "hono/cookie") {
				return { setCookie: () => undefined };
			}
			if (specifier === "crypto" || specifier === "node:crypto") {
				return require("node:crypto");
			}
			if (specifier === "drizzle-orm") {
				return { eq: (column, value) => ({ column, value }) };
			}
			if (specifier === "@PersonalityTest/api/utils/wechat") {
				return {};
			}
			if (specifier === "@PersonalityTest/auth") {
				return {
					auth: {
						$context: Promise.resolve({
							internalAdapter: {
								createSession: async (id) => {
									await Promise.resolve();
									sessionUsers.push(id);
									return { token: "server-session" };
								},
							},
						}),
					},
				};
			}
			if (specifier === "@PersonalityTest/db") {
				return { createDb: () => database };
			}
			if (specifier === "@PersonalityTest/db/schema/auth") {
				return { user: { wechatOpenId: "openid" } };
			}
			if (specifier === "@PersonalityTest/env/server") {
				return { env: { WECHAT_APP_ID: "app", WECHAT_APP_SECRET: "secret" } };
			}
			if (specifier === "./wechat-login") {
				return {
					exchangeWechatCode: () => ({
						openid: "verified-openid",
						unionid: null,
					}),
					WechatLoginError: class extends Error {},
				};
			}
			throw new Error(specifier);
		},
		{ console: { error: () => undefined } }
	).wechatRouter;
	return { router, inserts: () => inserts, sessionUsers };
}

test("同一后端接口为首次微信用户创建账号，重复登录复用原账号", async () => {
	const r = loginRouter();
	const login = () =>
		r.router.request("/miniprogram-login", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ code: "valid-code" }),
		});
	const first = await login();
	assert.equal(first.status, 200);
	const user1 = (await first.json()).user;
	const second = await login();
	assert.equal(second.status, 200);
	assert.equal((await second.json()).user.id, user1.id);
	assert.equal(r.inserts(), 1);
	assert.deepEqual(r.sessionUsers, [user1.id, user1.id]);
});

test("已有微信账号直接登录，不重复创建账号", async () => {
	const r = loginRouter(account);
	const response = await r.router.request("/miniprogram-login", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ code: "valid-code" }),
	});
	assert.equal(response.status, 200);
	assert.equal((await response.json()).user.id, account.id);
	assert.equal(r.inserts(), 0);
});
