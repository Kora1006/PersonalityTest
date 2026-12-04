import { TRPCError } from "@trpc/server";

// Drizzle wraps the driver's error in `cause`; inspect it without exposing SQL.
export function getDatabaseFailure(
	error: unknown
): { code: string; message: string } | null {
	let current = error;
	for (let depth = 0; depth < 5; depth++) {
		if (!current || typeof current !== "object") {
			return null;
		}
		if ("code" in current && typeof current.code === "string") {
			const message =
				"message" in current && typeof current.message === "string"
					? current.message
					: "";
			return { code: current.code, message };
		}
		current = "cause" in current ? current.cause : undefined;
	}
	return null;
}

export function rethrowDatabaseError(error: unknown): never {
	const failure = getDatabaseFailure(error);
	if (
		failure?.code === "ER_DATA_TOO_LONG" &&
		failure.message.includes("dominant_type")
	) {
		throw new TRPCError({
			code: "PRECONDITION_FAILED",
			message: "测评数据表版本过旧，请联系管理员更新后重试",
			cause: error,
		});
	}
	if (
		failure?.code === "ER_NO_SUCH_TABLE" ||
		failure?.code === "ER_BAD_FIELD_ERROR"
	) {
		throw new TRPCError({
			code: "PRECONDITION_FAILED",
			message: "服务数据表尚未更新，请联系管理员处理",
			cause: error,
		});
	}
	throw error;
}
