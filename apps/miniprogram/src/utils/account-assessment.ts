import Taro from "@tarojs/taro";
import { storage } from "./storage";

function mappingKey(resultId: string): string | null {
	const account = storage.getUser();
	return account
		? `disc_cloud_result:${JSON.stringify([account.id, resultId])}`
		: null;
}

export function getAccountResultId(resultId: string): string {
	const key = mappingKey(resultId);
	if (!key) {
		return resultId;
	}
	const mapped: unknown = Taro.getStorageSync(key);
	return typeof mapped === "string" && mapped ? mapped : resultId;
}

export function createAccountResultId(resultId: string): string {
	const key = mappingKey(resultId);
	if (!key) {
		throw new Error("请先登录后再邀请");
	}
	const copyId = `${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
	// Persist before the write: a timeout must reuse the same copy on the next attempt.
	Taro.setStorageSync(key, copyId);
	return copyId;
}
