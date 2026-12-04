import Taro from "@tarojs/taro";

export interface ShareCardPresentation {
	filePath: string;
	previewed: boolean;
	saved: boolean;
}

export async function saveAndPreviewCardFile(
	filePath: string
): Promise<ShareCardPresentation> {
	let saved = false;
	let previewed = false;
	try {
		await Taro.saveImageToPhotosAlbum({ filePath });
		saved = true;
	} catch {
		// A denied album permission must not prevent viewing the generated image.
	}
	try {
		await Taro.previewImage({
			current: filePath,
			urls: [filePath],
			showmenu: true,
		});
		previewed = true;
	} catch {
		// Saving can succeed even when the native image viewer cannot open.
	}
	if (!(saved || previewed)) {
		throw new Error("图片已生成，但保存和预览均失败，请检查相册权限后重试");
	}
	return { filePath, previewed, saved };
}

export function getShareCardMessage(result: ShareCardPresentation): string {
	if (!result.saved) {
		return "图片已生成，可在预览中保存";
	}
	if (!result.previewed) {
		return "已保存，请到相册查看";
	}
	return "已保存到相册";
}
