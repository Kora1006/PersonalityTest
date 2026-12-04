import {
	createAccountResultId,
	getAccountResultId,
} from "./account-assessment";
import type { QuizResult } from "./quiz-store";
import { TrpcRequestError, trpc } from "./trpc";

async function syncOwnedAssessment(
	result: QuizResult,
	id: string
): Promise<boolean> {
	let response: { synced: number };
	try {
		response = await trpc.mutate<{ synced: number }>(
			"assessments.syncHistory",
			[
				{
					id,
					date: result.date,
					dominantType: result.dominantType,
					scores: result.scores,
					note: result.note,
					theme: result.theme,
				},
			]
		);
	} catch (error) {
		if (error instanceof TrpcRequestError && error.code === "CONFLICT") {
			return false;
		}
		throw error;
	}
	if (!response || typeof response.synced !== "number") {
		throw new Error("测评同步结果不完整，请重试");
	}
	if (response.synced > 0) {
		return true;
	}
	// Legacy servers silently skip IDs owned by another account. A zero count is
	// only a successful no-op when the current account actually owns the record.
	const owned = await trpc.query<Array<{ id: string }>>(
		"assessments.getHistory"
	);
	if (!Array.isArray(owned)) {
		throw new Error("云端测评记录返回异常，请重试");
	}
	return owned.some((record) => record.id === id);
}

export async function syncInvitationAssessment(
	result: QuizResult
): Promise<string> {
	const id = getAccountResultId(result.id);
	if (await syncOwnedAssessment(result, id)) {
		return id;
	}
	// Copy only the local quiz answers, never another account's server record or entitlements.
	const copyId = createAccountResultId(result.id);
	if (!(await syncOwnedAssessment(result, copyId))) {
		throw new Error("未能为当前账号保存测评，请重试");
	}
	return copyId;
}
