export const INVITATION_SHARE_WIDTH = 1000;
export const INVITATION_SHARE_HEIGHT = 800;
const TYPE_SUFFIX_PATTERN = /\s*\([DISC]{1,2}\)$/;
const TYPE_PATTERN = /^[DISC]{1,2}$/;
const BLUE = "#0058BE";

export interface InvitationShareArt {
	dominantType?: string;
	typeLabel?: string;
}

function roundRect(
	ctx: CanvasRenderingContext2D,
	x: number,
	y: number,
	width: number,
	height: number,
	radius: number
): void {
	ctx.beginPath();
	ctx.moveTo(x + radius, y);
	ctx.lineTo(x + width - radius, y);
	ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
	ctx.lineTo(x + width, y + height - radius);
	ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
	ctx.lineTo(x + radius, y + height);
	ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
	ctx.lineTo(x, y + radius);
	ctx.quadraticCurveTo(x, y, x + radius, y);
	ctx.closePath();
}

function text(
	ctx: CanvasRenderingContext2D,
	value: string,
	x: number,
	y: number,
	size: number,
	color: string,
	bold = false
): void {
	ctx.font = `${bold ? "bold " : ""}${size}px sans-serif`;
	ctx.fillStyle = color;
	ctx.fillText(value, x, y);
}

function fitText(
	ctx: CanvasRenderingContext2D,
	value: string,
	x: number,
	y: number,
	width: number
): void {
	let size = 32;
	ctx.font = `bold ${size}px sans-serif`;
	while (ctx.measureText(value).width > width && size > 22) {
		size -= 1;
		ctx.font = `bold ${size}px sans-serif`;
	}
	ctx.fillStyle = "#FFFFFF";
	ctx.fillText(value, x, y, width);
}

function drawBrand(ctx: CanvasRenderingContext2D): void {
	const colors = ["#EF4444", "#F3B432", "#24B58A", "#2677DC"];
	for (const [index, color] of colors.entries()) {
		ctx.fillStyle = color;
		roundRect(
			ctx,
			56 + (index % 2) * 16,
			50 + Math.floor(index / 2) * 16,
			12,
			12,
			4
		);
		ctx.fill();
	}
	text(ctx, "DISC", 100, 74, 30, "#17345C", true);
	text(ctx, "性格自画像", 187, 74, 26, "#6C7E98");
	ctx.textAlign = "right";
	text(ctx, "好友性格对比", 944, 74, 24, "#6C7E98");
	ctx.textAlign = "left";
}

function drawTypePair(
	ctx: CanvasRenderingContext2D,
	input: InvitationShareArt
): void {
	const type = input.dominantType?.toUpperCase() ?? "";
	const personal = TYPE_PATTERN.test(type);
	ctx.save();
	ctx.shadowColor = "rgba(35, 77, 142, 0.10)";
	ctx.shadowBlur = 28;
	ctx.shadowOffsetY = 10;
	ctx.fillStyle = BLUE;
	roundRect(ctx, 56, 298, 410, 302, 28);
	ctx.fill();
	ctx.fillStyle = "#FFFFFF";
	roundRect(ctx, 534, 298, 410, 302, 28);
	ctx.fill();
	ctx.restore();
	ctx.strokeStyle = "#DBE7FA";
	ctx.lineWidth = 2;
	roundRect(ctx, 534, 298, 410, 302, 28);
	ctx.stroke();
	text(ctx, personal ? "我的性格" : "性格自画像", 88, 348, 25, "#C4DEFF");
	text(ctx, "好友的性格", 566, 348, 25, "#7185A5");
	ctx.textAlign = "center";
	text(
		ctx,
		personal ? type : "DISC",
		261,
		487,
		personal ? 130 : 102,
		"#FFFFFF",
		true
	);
	fitText(
		ctx,
		personal
			? (input.typeLabel || "我的 DISC 性格").replace(TYPE_SUFFIX_PATTERN, "")
			: "每个人，都有自己的节奏",
		261,
		552,
		340
	);
	text(ctx, "?", 739, 489, 142, "#9CB7DD", true);
	text(ctx, "你的呢？", 739, 551, 34, "#264B7E", true);
	ctx.beginPath();
	ctx.arc(500, 450, 43, 0, Math.PI * 2);
	ctx.fillStyle = "#FFFFFF";
	ctx.fill();
	ctx.strokeStyle = "#DCE7F8";
	ctx.lineWidth = 2;
	ctx.stroke();
	ctx.strokeStyle = BLUE;
	ctx.lineWidth = 5;
	ctx.lineCap = "round";
	ctx.beginPath();
	ctx.moveTo(488, 438);
	ctx.lineTo(512, 462);
	ctx.moveTo(512, 438);
	ctx.lineTo(488, 462);
	ctx.stroke();
	ctx.textAlign = "left";
}

function drawFooter(ctx: CanvasRenderingContext2D): void {
	text(ctx, "性格不同，也可能很合拍", 56, 670, 32, "#25466F", true);
	text(ctx, "一起测测 DISC，发现彼此的相处方式", 56, 717, 25, "#7384A0");
	ctx.fillStyle = BLUE;
	roundRect(ctx, 680, 652, 264, 84, 42);
	ctx.fill();
	text(ctx, "一起测测", 719, 706, 30, "#FFFFFF", true);
	ctx.strokeStyle = "#FFFFFF";
	ctx.lineWidth = 3;
	ctx.beginPath();
	ctx.moveTo(865, 694);
	ctx.lineTo(901, 694);
	ctx.moveTo(890, 683);
	ctx.lineTo(901, 694);
	ctx.lineTo(890, 705);
	ctx.stroke();
}

export function drawInvitationShareArt(
	ctx: CanvasRenderingContext2D,
	input: InvitationShareArt = {}
): void {
	ctx.save();
	ctx.fillStyle = "#F3F7FE";
	ctx.fillRect(0, 0, INVITATION_SHARE_WIDTH, INVITATION_SHARE_HEIGHT);
	ctx.textAlign = "left";
	ctx.textBaseline = "alphabetic";
	drawBrand(ctx);
	text(ctx, "你和我，", 56, 171, 66, "#102F58", true);
	text(ctx, "有多合拍？", 56, 252, 66, BLUE, true);
	// A small pairing motif balances the title without competing with the result.
	ctx.strokeStyle = "#CCDDF6";
	ctx.lineWidth = 3;
	ctx.beginPath();
	ctx.arc(825, 187, 44, 0, Math.PI * 2);
	ctx.moveTo(926, 187);
	ctx.arc(882, 187, 44, 0, Math.PI * 2);
	ctx.stroke();
	drawTypePair(ctx, input);
	drawFooter(ctx);
	ctx.restore();
}
