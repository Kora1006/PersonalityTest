import Taro from "@tarojs/taro";
import { syncInvitationAssessment } from "./invitation-assessment";
import type { QuizResult } from "./quiz-store";
import { getRequestErrorMessage } from "./server-request";
import { TrpcRequestError, trpc } from "./trpc";

export interface CreatedInvitation {
	invitationId: string;
	inviterId: string;
	inviterResultId: string;
}

export class InvitationRequestError extends Error {
	readonly phase: "sync" | "create";
	readonly cause: unknown;
	constructor(phase: "sync" | "create", cause: unknown) {
		const step = phase === "sync" ? "测评同步失败" : "创建邀请失败";
		super(`${step}：${getRequestErrorMessage(cause)}`);
		this.name = "InvitationRequestError";
		this.phase = phase;
		this.cause = cause;
	}
}

export function showInvitationError(error: unknown): void {
	const requestError =
		error instanceof InvitationRequestError ? error.cause : error;
	if (
		requestError instanceof TrpcRequestError &&
		requestError.statusCode === 401
	) {
		Taro.showModal({
			title: "需要重新登录",
			content: "登录已过期，重新登录后即可继续邀请。",
			confirmText: "去登录",
			success: (response) => {
				if (response.confirm) {
					Taro.switchTab({ url: "/pages/auth/index" });
				}
			},
		});
		return;
	}
	Taro.showModal({
		title: "暂时无法生成邀请",
		content: getRequestErrorMessage(error),
		showCancel: false,
		confirmText: "知道了",
	});
}

export async function createInvitationForResult(
	result: QuizResult
): Promise<CreatedInvitation> {
	if (result.id === "debug-balanced") {
		throw new Error("示例报告不能邀请好友，请先完成一次测评");
	}

	let resultId: string;
	try {
		resultId = await syncInvitationAssessment(result);
	} catch (error) {
		throw new InvitationRequestError("sync", error);
	}
	try {
		return await trpc.mutate<CreatedInvitation>("invitation.createInvitation", {
			resultId,
		});
	} catch (error) {
		throw new InvitationRequestError("create", error);
	}
}
