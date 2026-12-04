import fallbackImage from "../assets/images/invitation-share-default.png";
import { getDominantLabel } from "../data/disc-colors";
import {
	drawInvitationShareArt,
	INVITATION_SHARE_HEIGHT,
	INVITATION_SHARE_WIDTH,
} from "./invitation-share-art";

interface ExportOptions {
	fail: (error: unknown) => void;
	fileType: "png";
	success: (result: { tempFilePath: string }) => void;
}

interface ShareCanvas {
	getContext: (type: "2d") => CanvasRenderingContext2D | null;
	toTempFilePath?: (options: ExportOptions) => void;
}

declare const wx: {
	canvasToTempFilePath: (
		options: ExportOptions & { canvas: ShareCanvas }
	) => void;
	createOffscreenCanvas: (options: {
		height: number;
		type: "2d";
		width: number;
	}) => ShareCanvas;
};

export const INVITATION_SHARE_FALLBACK = fallbackImage;
const IMAGE_TIMEOUT_MS = 2500;
const CACHE_LIMIT = 8;
const pendingImages = new Map<string, Promise<string>>();

function renderInvitationImage(dominantType: string): Promise<string> {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(
			() => reject(new Error("Share image export timed out")),
			IMAGE_TIMEOUT_MS
		);
		const success = (result: { tempFilePath: string }) => {
			clearTimeout(timer);
			if (result.tempFilePath) {
				resolve(result.tempFilePath);
			} else {
				reject(new Error("Share image path is empty"));
			}
		};
		const fail = (error: unknown) => {
			clearTimeout(timer);
			reject(error);
		};
		try {
			const canvas = wx.createOffscreenCanvas({
				type: "2d",
				width: INVITATION_SHARE_WIDTH,
				height: INVITATION_SHARE_HEIGHT,
			});
			const ctx = canvas.getContext("2d");
			if (!ctx) {
				throw new Error("Canvas 2D is unavailable");
			}
			drawInvitationShareArt(ctx, {
				dominantType,
				typeLabel: getDominantLabel(dominantType),
			});
			const options: ExportOptions = { fileType: "png", success, fail };
			const exportViaWechat = () => {
				try {
					wx.canvasToTempFilePath({ ...options, canvas });
				} catch (error) {
					fail(error);
				}
			};
			if (typeof canvas.toTempFilePath === "function") {
				canvas.toTempFilePath({ ...options, fail: exportViaWechat });
			} else {
				exportViaWechat();
			}
		} catch (error) {
			fail(error);
		}
	});
}

export function createInvitationShareImage(
	dominantType?: string
): Promise<string> {
	const key = dominantType?.toUpperCase() ?? "";
	const cached = pendingImages.get(key);
	if (cached) {
		return cached;
	}
	if (pendingImages.size >= CACHE_LIMIT) {
		const oldest = pendingImages.keys().next().value;
		if (oldest !== undefined) {
			pendingImages.delete(oldest);
		}
	}
	const task = renderInvitationImage(key).catch(() => {
		pendingImages.delete(key);
		// A packaged 5:4 design stays readable even if native canvas export fails.
		return INVITATION_SHARE_FALLBACK;
	});
	pendingImages.set(key, task);
	return task;
}
