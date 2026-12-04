"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");
const { test } = require("node:test");

const root = path.resolve(__dirname, "..");
const ts = require(path.join(root, "node_modules/typescript"));
const record = {
	id: "assessment-123",
	date: "2026-12-03",
	dominantType: "DI",
	scores: { D: 40, I: 30, S: 20, C: 10 },
	note: "",
	theme: "professional",
};
const SAVED_PATTERN = /已保存/;
const ALBUM_PATTERN = /相册查看/;
const BOTH_FAILED_PATTERN = /保存和预览均失败/;
const SYNC_FAILED_PATTERN = /同步失败/;
const SAMPLE_PATTERN = /示例报告/;
const INVALID_RESPONSE_PATTERN = /返回的数据不完整/;
const session = { user: { id: "user-1" } };

function loader(stubs = {}, globals = {}) {
	const cache = new Map();
	function load(relative) {
		const filename = path.resolve(root, relative);
		if (cache.has(filename)) {
			return cache.get(filename).exports;
		}
		const module = { exports: {} };
		cache.set(filename, module);
		const code = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
			fileName: filename,
			compilerOptions: {
				module: ts.ModuleKind.CommonJS,
				target: ts.ScriptTarget.ES2022,
				esModuleInterop: true,
			},
		}).outputText;
		vm.runInNewContext(
			code,
			{
				module,
				exports: module.exports,
				Error,
				process,
				fetch,
				setTimeout,
				clearTimeout,
				...globals,
				console: {
					error() {
						/* Expected test failures stay out of output. */
					},
				},
				require(specifier) {
					if (Object.hasOwn(stubs, specifier)) {
						return stubs[specifier];
					}
					if (specifier.startsWith(".")) {
						const target = path.resolve(path.dirname(filename), specifier);
						return load(path.extname(target) ? target : `${target}.ts`);
					}
					return createRequire(filename)(specifier);
				},
			},
			{ filename }
		);
		return module.exports;
	}
	return load;
}

function presentation(options = {}) {
	const calls = [];
	const load = loader({
		"@tarojs/taro": {
			saveImageToPhotosAlbum: async (input) => {
				await Promise.resolve();
				calls.push(["save", input.filePath]);
				if (options.denyAlbum) {
					throw new Error("denied");
				}
			},
			previewImage: async (input) => {
				await Promise.resolve();
				calls.push(["preview", input.current, input.urls[0]]);
				if (options.noPreview) {
					throw new Error("viewer unavailable");
				}
			},
		},
	});
	return {
		calls,
		...load("apps/miniprogram/src/utils/share-card-presentation.ts"),
	};
}

test("生成卡片后保存并展示同一张图片", async () => {
	const api = presentation();
	const result = await api.saveAndPreviewCardFile("wxfile://card.png");
	assert.deepEqual(api.calls, [
		["save", "wxfile://card.png"],
		["preview", "wxfile://card.png", "wxfile://card.png"],
	]);
	assert.equal(result.saved, true);
	assert.equal(result.previewed, true);
});

test("拒绝相册权限仍打开卡片预览，提示不能冒称已保存", async () => {
	const api = presentation({ denyAlbum: true });
	const result = await api.saveAndPreviewCardFile("wxfile://card.png");
	assert.equal(result.saved, false);
	assert.equal(result.previewed, true);
	assert.equal(api.calls.length, 2);
	assert.doesNotMatch(api.getShareCardMessage(result), SAVED_PATTERN);
});

test("预览失败仍保留已保存结果；两项都失败才报错", async () => {
	const api = presentation({ noPreview: true });
	const result = await api.saveAndPreviewCardFile("wxfile://card.png");
	assert.equal(result.saved, true);
	assert.equal(result.previewed, false);
	assert.match(api.getShareCardMessage(result), ALBUM_PATTERN);
	await assert.rejects(
		presentation({ noPreview: true, denyAlbum: true }).saveAndPreviewCardFile(
			"card"
		),
		BOTH_FAILED_PATTERN
	);
});

function invitationClient(mutate, options = {}) {
	return loader({
		"./trpc": {
			trpc: { mutate, query: options.query },
			TrpcRequestError: options.TrpcRequestError || class extends Error {},
		},
		"@tarojs/taro": {
			getStorageSync: (key) => options.mappings?.get(key),
			setStorageSync: (key, value) => {
				options.mappings?.set(key, value);
			},
		},
		"./storage": { storage: { getUser: () => ({ id: "user-1" }) } },
		"./server-request": {
			getRequestErrorMessage: (error) =>
				error instanceof Error ? error.message : "请求失败",
		},
	})("apps/miniprogram/src/utils/invitation.ts");
}

test("邀请等待当前测评同步完成，不能和后台同步抢跑", async () => {
	const calls = [];
	let release;
	const pending = new Promise((resolve) => {
		release = resolve;
	});
	const api = invitationClient((procedure, input) => {
		calls.push({ procedure, input });
		if (procedure === "assessments.syncHistory") {
			return pending;
		}
		return { invitationId: "invite-1", inviterResultId: record.id };
	});
	const request = api.createInvitationForResult(record);
	assert.equal(calls.length, 1);
	assert.equal(calls[0].input.length, 1);
	assert.equal(calls[0].input[0].id, record.id);
	release({ synced: 1 });
	assert.equal((await request).invitationId, "invite-1");
	assert.equal(calls[1].procedure, "invitation.createInvitation");
});

test("同步失败或使用示例报告时不能继续创建邀请", async () => {
	const calls = [];
	const api = invitationClient((procedure) => {
		calls.push(procedure);
		throw new Error("同步失败");
	});
	await assert.rejects(
		api.createInvitationForResult(record),
		SYNC_FAILED_PATTERN
	);
	assert.deepEqual(calls, ["assessments.syncHistory"]);
	await assert.rejects(
		api.createInvitationForResult({ ...record, id: "debug-balanced" }),
		SAMPLE_PATTERN
	);
	assert.equal(calls.length, 1);
});

function transport(reply) {
	let cleared = false;
	const calls = [];
	const api = loader({
		"./storage": {
			storage: {
				getToken: () => "existing-token",
				getHistory: () => [record],
				clearToken: () => {
					cleared = true;
				},
			},
		},
		"./server-request": {
			serverRequest: (input) => {
				calls.push(input);
				return reply(input);
			},
		},
	})("apps/miniprogram/src/utils/trpc.ts");
	return { ...api, calls, cleared: () => cleared };
}

test("tRPC 先解析错误正文，保留具体业务原因和身份信息", async () => {
	const api = transport(() => ({
		statusCode: 404,
		data: [
			{
				error: {
					message: "测评记录尚未同步，请重新生成邀请",
					data: { code: "NOT_FOUND", httpStatus: 404 },
				},
			},
		],
	}));
	await assert.rejects(
		api.trpc.mutate("invitation.createInvitation", { resultId: record.id }),
		(error) =>
			error.code === "NOT_FOUND" &&
			error.statusCode === 404 &&
			error.message.includes("尚未同步")
	);
	assert.equal(api.calls[0].header.Authorization, "Bearer existing-token");
	assert.equal(api.calls[0].data[0].resultId, record.id);
	assert.equal(api.cleared(), false);
});

test("异常响应不能当成功；500 隐藏 SQL，412 保留可处理原因", async () => {
	for (const body of [
		null,
		[],
		"bad gateway",
		[{ result: {} }],
		[{ result: "invalid" }],
	]) {
		const api = transport(() => ({ statusCode: 200, data: body }));
		await assert.rejects(
			api.trpc.query("getSettings"),
			INVALID_RESPONSE_PATTERN
		);
	}
	for (const [status, code, text] of [
		[500, "INTERNAL_SERVER_ERROR", "SELECT secret FROM users"],
		[412, "PRECONDITION_FAILED", "服务数据表尚未更新，请联系管理员处理"],
	]) {
		const api = transport(() => ({
			statusCode: status,
			data: [{ error: { message: text, data: { code, httpStatus: status } } }],
		}));
		await assert.rejects(api.trpc.mutate("test", {}), (error) =>
			status === 500
				? !error.message.includes("SELECT")
				: error.message === text
		);
		await api.syncLocalHistoryToServer();
		assert.equal(api.cleared(), false);
	}
});

test("只有确认会话过期才清理 token，207 中的认证错误也能识别", async () => {
	const api = transport(() => ({
		statusCode: 207,
		data: [
			{
				error: {
					message: "Authentication required",
					data: { code: "UNAUTHORIZED", httpStatus: 401 },
				},
			},
		],
	}));
	await api.syncLocalHistoryToServer();
	assert.equal(api.cleared(), true);
});

const tables = { assessments: "assessments", invitations: "invitations" };
const columns = (names) =>
	Object.fromEntries(names.map((name) => [name, name]));
const assessmentColumns = columns(["id", "userId", "isUnlocked", "date"]);
const invitationColumns = columns([
	"id",
	"inviterId",
	"inviterResultId",
	"status",
	"inviteeId",
]);

async function insertDatabaseRows(
	tableRows,
	input,
	allowDuplicate,
	failure,
	onWrite
) {
	await Promise.resolve();
	if (failure) {
		throw failure;
	}
	const values = Array.isArray(input) ? input : [input];
	for (const value of values) {
		const exists = tableRows.some((row) => row.id === value.id);
		if (exists && !allowDuplicate) {
			throw Object.assign(new Error("duplicate key"), { code: "ER_DUP_ENTRY" });
		}
		if (exists) {
			continue;
		}
		tableRows.push({ ...value });
		onWrite();
	}
}

function backend(options = {}) {
	const rows = { assessments: [...(options.rows || [])], invitations: [] };
	let writes = 0;
	const database = {
		select: (shape) => ({
			from: (table) => ({
				where: (predicate) => {
					if (options.selectError) {
						return Promise.reject(options.selectError);
					}
					const selected = rows[table]
						.filter(predicate)
						.map((row) =>
							shape
								? Object.fromEntries(
										Object.entries(shape).map(([key, column]) => [
											key,
											row[column],
										])
									)
								: row
						);
					const query = Promise.resolve(selected);
					query.orderBy = () => query;
					return query;
				},
			}),
		}),
		insert: (table) => ({
			values: (input) => {
				const insert = (allowDuplicate) =>
					insertDatabaseRows(
						rows[table],
						input,
						allowDuplicate,
						options.insertError,
						() => {
							writes++;
						}
					);
				return {
					// biome-ignore lint/suspicious/noThenProperty: Model Drizzle’s awaitable query builder.
					then: (resolve, reject) => insert(false).then(resolve, reject),
					onDuplicateKeyUpdate: () => insert(true),
				};
			},
		}),
	};
	const load = loader({
		"@PersonalityTest/db": { createDb: () => database },
		"@PersonalityTest/db/schema/assessments": {
			assessments: assessmentColumns,
		},
		"@PersonalityTest/db/schema/invitations": {
			invitations: invitationColumns,
		},
		"@PersonalityTest/db/schema/auth": {
			user: columns(["id", "wechatOpenId"]),
		},
		"@PersonalityTest/env/server": { env: {} },
		"../utils/wechat": {},
		"drizzle-orm": {
			desc: (column) => column,
			eq: (key, value) => (row) => row[key] === value,
			and:
				(...predicates) =>
				(row) =>
					predicates.every((predicate) => predicate(row)),
			inArray: (key, values) => (row) => values.includes(row[key]),
			sql: () => "id",
		},
	});
	// Use table objects as keys without depending on a real database or network.
	assessmentColumns.toString = () => tables.assessments;
	invitationColumns.toString = () => tables.invitations;
	const invitation = load(
		"packages/api/src/routers/invitation.ts"
	).invitationRouter;
	const assessments = load(
		"packages/api/src/routers/assessments.ts"
	).assessmentsRouter;
	return {
		rows,
		writes: () => writes,
		invitation,
		assessments,
		router: load("packages/api/src/index.ts").router({
			invitation,
			assessments,
		}),
	};
}

test("后端缺少当前用户测评时返回 NOT_FOUND，不再抛普通错误变成 500", async () => {
	for (const rows of [[], [{ id: record.id, userId: "other-user" }]]) {
		const api = backend({ rows });
		await assert.rejects(
			api.invitation
				.createCaller({ session })
				.createInvitation({ resultId: record.id }),
			(error) => error.code === "NOT_FOUND"
		);
		assert.equal(api.writes(), 0);
	}
});

test("并发同步同一份双类型测评是幂等的，不会因主键重复而 500", async () => {
	const api = backend();
	const caller = api.assessments.createCaller({ session });
	await Promise.all([
		caller.syncHistory([record]),
		caller.syncHistory([record]),
	]);
	assert.equal(api.rows.assessments.length, 1);
	assert.equal(api.rows.assessments[0].dominantType, "DI");
	assert.equal(api.rows.assessments[0].userId, session.user.id);
	assert.equal(api.writes(), 1);
	assert.equal(
		(
			await api.invitation
				.createCaller({ session })
				.createInvitation({ resultId: record.id })
		).inviterResultId,
		record.id
	);
});

test("已有付费或解锁报告不被同步覆盖，其他账号不能抢占记录", async () => {
	const existing = {
		id: record.id,
		userId: session.user.id,
		isPaid: true,
		isUnlocked: true,
		scoreD: 99,
	};
	const api = backend({ rows: [existing] });
	await api.assessments.createCaller({ session }).syncHistory([record]);
	assert.deepEqual(api.rows.assessments[0], existing);
	assert.equal(api.writes(), 0);
	await assert.rejects(
		api.assessments
			.createCaller({ session: { user: { id: "other" } } })
			.syncHistory([record]),
		(error) => error.code === "CONFLICT"
	);
});

test("旧字段和缺表错误保留可处理提示，不泄露 SQL", async () => {
	for (const failure of [
		{
			code: "ER_DATA_TOO_LONG",
			message: "Data too long for column 'dominant_type' at row 1",
		},
		{
			code: "ER_NO_SUCH_TABLE",
			message: "table invitations missing; SQL secret",
		},
	]) {
		const api = backend({
			insertError: new Error("Failed query", { cause: failure }),
		});
		await assert.rejects(
			api.assessments.createCaller({ session }).syncHistory([record]),
			(error) =>
				error.code === "PRECONDITION_FAILED" &&
				error.message.includes("管理员") &&
				!error.message.includes("secret")
		);
	}
});

test("真实 tRPC HTTP 协议：同步当前报告再创建邀请可端到端成功", async () => {
	const api = backend();
	const requestRequire = createRequire(
		path.join(root, "packages/api/src/index.ts")
	);
	const { fetchRequestHandler } = requestRequire("@trpc/server/adapters/fetch");
	const client = transport(async (input) => {
		const response = await fetchRequestHandler({
			endpoint: "/trpc",
			router: api.router,
			createContext: () => ({ session }),
			req: new Request(`http://localhost${input.path}`, {
				method: input.method,
				headers: input.header,
				body: input.method === "POST" ? JSON.stringify(input.data) : undefined,
			}),
		});
		return { statusCode: response.status, data: await response.json() };
	});
	const invite = invitationClient(client.trpc.mutate, {
		query: client.trpc.query,
		TrpcRequestError: client.TrpcRequestError,
	});
	const result = await invite.createInvitationForResult(record);
	assert.ok(result.invitationId);
	assert.equal(result.inviterResultId, record.id);
	assert.equal(api.rows.invitations.length, 1);
	assert.equal(api.rows.assessments.length, 1);
});

test("邀请报错明确区分同步与创建阶段，并保留原始异常用于定位", async () => {
	for (const phase of ["sync", "create"]) {
		const failure = new Error("服务暂不可用，请稍后重试");
		const client = invitationClient((procedure) => {
			if ((phase === "sync") === (procedure === "assessments.syncHistory")) {
				throw failure;
			}
			return Promise.resolve({ synced: 1 });
		});
		await assert.rejects(client.createInvitationForResult(record), (error) => {
			assert.equal(error.phase, phase);
			assert.equal(error.cause, failure);
			assert.ok(
				error.message.startsWith(
					phase === "sync" ? "测评同步失败" : "创建邀请失败"
				)
			);
			return true;
		});
	}
});

test("错误详情使用完整弹窗，不被 toast 截断；登录过期可以直接去登录", () => {
	const modals = [];
	const navigations = [];
	class TrpcRequestError extends Error {
		constructor(statusCode) {
			super("登录已过期");
			this.statusCode = statusCode;
		}
	}
	const api = loader({
		"@tarojs/taro": {
			showModal: (input) => modals.push(input),
			switchTab: (input) => navigations.push(input.url),
		},
		"./trpc": { TrpcRequestError },
		"./invitation-assessment": {},
		"./server-request": { getRequestErrorMessage: (error) => error.message },
	})("apps/miniprogram/src/utils/invitation.ts");
	const content = "测评同步失败：服务数据表尚未更新，请联系管理员处理";
	api.showInvitationError(new Error(content));
	assert.equal(modals[0].content, content);
	assert.equal(modals[0].showCancel, false);
	api.showInvitationError(
		new api.InvitationRequestError("sync", new TrpcRequestError(401))
	);
	assert.equal(modals[1].confirmText, "去登录");
	modals[1].success({ confirm: true });
	assert.deepEqual(navigations, ["/pages/auth/index"]);
});

test("复现旧云端：同步跳过其他账号记录时，为当前账号另存一份后邀请", async () => {
	const mappings = new Map();
	const owned = new Set();
	const copies = [];
	const original = JSON.stringify(record);
	const client = invitationClient(
		(procedure, input) => {
			if (procedure === "assessments.syncHistory") {
				const item = input[0];
				if (item.id === record.id || owned.has(item.id)) {
					return { synced: 0 };
				}
				owned.add(item.id);
				copies.push(item);
				return { synced: 1 };
			}
			assert.ok(
				owned.has(input.resultId),
				"Invitation must reference an owned report"
			);
			return { invitationId: "invite-1", inviterResultId: input.resultId };
		},
		{ mappings, query: () => [...owned].map((id) => ({ id })) }
	);
	const first = await client.createInvitationForResult(record);
	assert.notEqual(first.inviterResultId, record.id);
	assert.equal(copies.length, 1);
	assert.equal(copies[0].dominantType, "DI");
	assert.equal(copies[0].isPaid, undefined);
	assert.equal(copies[0].isUnlocked, undefined);
	assert.equal(JSON.stringify(record), original);
	const second = await client.createInvitationForResult(record);
	assert.equal(second.inviterResultId, first.inviterResultId);
	assert.equal(copies.length, 1);
});

test("复制写入后超时，重试复用同一记录，不重复生成测评", async () => {
	const mappings = new Map();
	const owned = new Set();
	let failOnce = true;
	const client = invitationClient(
		(procedure, input) => {
			if (procedure === "assessments.syncHistory") {
				const id = input[0].id;
				if (id === record.id || owned.has(id)) {
					return { synced: 0 };
				}
				owned.add(id);
				if (failOnce) {
					failOnce = false;
					throw new Error("timeout");
				}
			}
			return { invitationId: "invite", inviterResultId: input.resultId };
		},
		{ mappings, query: () => [...owned].map((id) => ({ id })) }
	);
	await assert.rejects(
		client.createInvitationForResult(record),
		(error) => error.phase === "sync"
	);
	const result = await client.createInvitationForResult(record);
	assert.ok(owned.has(result.inviterResultId));
	assert.equal(owned.size, 1);
	assert.equal(mappings.size, 1);
});

test("账号间的测评ID映射互不混用，退出登录时不读取他人映射", () => {
	let user = { id: "user-a" };
	const mappings = new Map();
	const api = loader({
		"@tarojs/taro": {
			getStorageSync: (key) => mappings.get(key),
			setStorageSync: (key, value) => mappings.set(key, value),
		},
		"./storage": { storage: { getUser: () => user } },
	})("apps/miniprogram/src/utils/account-assessment.ts");
	const copyId = api.createAccountResultId(record.id);
	assert.equal(api.getAccountResultId(record.id), copyId);
	user = { id: "user-b" };
	assert.equal(api.getAccountResultId(record.id), record.id);
	user = null;
	assert.equal(api.getAccountResultId(record.id), record.id);
});

test("已属于当前账号的旧测评不复制，真正的500不会触发复制重试", async () => {
	const mappings = new Map();
	const client = invitationClient(
		(procedure, input) =>
			procedure === "assessments.syncHistory"
				? { synced: 0 }
				: { invitationId: "invite", inviterResultId: input.resultId },
		{ mappings, query: () => [{ id: record.id }] }
	);
	assert.equal(
		(await client.createInvitationForResult(record)).inviterResultId,
		record.id
	);
	assert.equal(mappings.size, 0);
	const failure = invitationClient(
		() => {
			throw new Error("database unavailable");
		},
		{ mappings }
	);
	await assert.rejects(
		failure.createInvitationForResult(record),
		(error) => error.phase === "sync"
	);
	assert.equal(mappings.size, 0);
});

test("新版后端 CONFLICT：跨账号复制后可真实 HTTP 邀请，原报告和权益不变", async () => {
	const original = {
		id: record.id,
		userId: "original-account",
		isPaid: true,
		isUnlocked: true,
	};
	const api = backend({ rows: [original] });
	const { fetchRequestHandler } = createRequire(
		path.join(root, "packages/api/src/index.ts")
	)("@trpc/server/adapters/fetch");
	const client = transport(async (input) => {
		const response = await fetchRequestHandler({
			endpoint: "/trpc",
			router: api.router,
			createContext: () => ({ session }),
			req: new Request(`http://localhost${input.path}`, {
				method: input.method,
				headers: input.header,
				body: input.method === "POST" ? JSON.stringify(input.data) : undefined,
			}),
		});
		return { statusCode: response.status, data: await response.json() };
	});
	const invite = invitationClient(client.trpc.mutate, {
		query: client.trpc.query,
		TrpcRequestError: client.TrpcRequestError,
		mappings: new Map(),
	});
	const first = await invite.createInvitationForResult(record);
	const second = await invite.createInvitationForResult(record);
	assert.equal(second.inviterResultId, first.inviterResultId);
	assert.notEqual(first.inviterResultId, record.id);
	assert.equal(api.rows.assessments.length, 2);
	assert.equal(api.rows.invitations.length, 2);
	assert.deepEqual(api.rows.assessments[0], original);
	assert.equal(api.rows.assessments[1].userId, session.user.id);
	assert.notEqual(api.rows.assessments[1].isPaid, true);
	assert.notEqual(api.rows.assessments[1].isUnlocked, true);
});

function thumbnailRuntime(options = {}) {
	let exports = 0;
	const canvas = {
		getContext: () => ({}),
		toTempFilePath: ({ success, fail }) => {
			exports++;
			if (options.hang) {
				return;
			}
			if (options.canvasFail) {
				fail(new Error("native export failed"));
				return;
			}
			queueMicrotask(() =>
				success({ tempFilePath: "wxfile://personalized.png" })
			);
		},
	};
	const api = loader(
		{
			"../assets/images/invitation-share-default.png": "packaged-default.png",
			"../data/disc-colors": { getDominantLabel: (type) => `类型${type}` },
			"./invitation-share-art": {
				INVITATION_SHARE_WIDTH: 1000,
				INVITATION_SHARE_HEIGHT: 800,
				drawInvitationShareArt: () => undefined,
			},
		},
		{
			wx: {
				createOffscreenCanvas: () => canvas,
				canvasToTempFilePath: ({ success, fail }) =>
					options.allFail
						? fail(new Error("fallback failed"))
						: success({ tempFilePath: "wxfile://fallback-export.png" }),
			},
			setTimeout: options.hang
				? (callback) => {
						queueMicrotask(callback);
						return 1;
					}
				: setTimeout,
			clearTimeout: options.hang ? () => undefined : clearTimeout,
		}
	)("apps/miniprogram/src/utils/invitation-share-image.ts");
	return { ...api, exports: () => exports };
}

test("邀请缩略图并发请求复用同一张个性化图片", async () => {
	const api = thumbnailRuntime();
	const first = api.createInvitationShareImage("CI");
	const second = api.createInvitationShareImage("ci");
	assert.equal(first, second);
	assert.equal(await first, "wxfile://personalized.png");
	assert.equal(api.exports(), 1);
});

test("原生导出失败时改用微信兼容导出；两种导出都失败时返回打包图片", async () => {
	assert.equal(
		await thumbnailRuntime({ canvasFail: true }).createInvitationShareImage(
			"DI"
		),
		"wxfile://fallback-export.png"
	);
	const failed = thumbnailRuntime({ canvasFail: true, allFail: true });
	assert.equal(
		await failed.createInvitationShareImage("DI"),
		"packaged-default.png"
	);
	assert.equal(
		await failed.createInvitationShareImage("DI"),
		"packaged-default.png"
	);
	assert.equal(failed.exports(), 2, "A failed export must remain retryable");
});

test("图片导出没有回调也会结束等待并返回可分享的默认图", async () => {
	const api = thumbnailRuntime({ hang: true });
	assert.equal(
		await api.createInvitationShareImage("SC"),
		"packaged-default.png"
	);
});
