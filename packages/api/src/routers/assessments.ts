import { createDb } from "@PersonalityTest/db";
import { assessments } from "@PersonalityTest/db/schema/assessments";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";

import { protectedProcedure, router } from "../index";
import { rethrowDatabaseError } from "../utils/database-errors";

const DOMINANT_TYPE_REGEX = /^[DISC]{1,2}$/;

const historyRecordSchema = z.object({
	id: z
		.any()
		.transform((v) =>
			typeof v === "string" && v
				? v
				: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
		),
	date: z
		.any()
		.transform((v) =>
			typeof v === "string" && v ? v : new Date().toISOString().slice(0, 10)
		),
	dominantType: z.any().transform((v) => {
		const s = String(v).toUpperCase();
		if (DOMINANT_TYPE_REGEX.test(s)) {
			return s;
		}
		return "D";
	}),
	scores: z.any().transform((v) => {
		const obj = v && typeof v === "object" ? v : {};
		return {
			D: Number(obj.D) || 0,
			I: Number(obj.I) || 0,
			S: Number(obj.S) || 0,
			C: Number(obj.C) || 0,
		};
	}),
	note: z
		.any()
		.optional()
		.transform((v) => (typeof v === "string" ? v : "")),
	theme: z
		.any()
		.optional()
		.transform((v) => {
			if (v === "professional" || v === "relationship" || v === "leadership") {
				return v;
			}
			return "professional";
		}),
});

export const assessmentsRouter = router({
	syncHistory: protectedProcedure
		.input(z.array(historyRecordSchema))
		.mutation(async ({ ctx, input }) => {
			if (input.length === 0) {
				return { synced: 0 };
			}

			const db = createDb();
			const userId = ctx.session.user.id;

			// Deduplicate input records by ID first
			const uniqueInput: typeof input = [];
			const seenInputIds = new Set<string>();
			for (const r of input) {
				if (!seenInputIds.has(r.id)) {
					seenInputIds.add(r.id);
					uniqueInput.push(r);
				}
			}

			try {
				const inputIds = uniqueInput.map((record) => record.id);
				const readOwners = () =>
					db
						.select({ id: assessments.id, userId: assessments.userId })
						.from(assessments)
						.where(inArray(assessments.id, inputIds));
				const existing = await readOwners();
				if (existing.some((record) => record.userId !== userId)) {
					throw new TRPCError({
						code: "CONFLICT",
						message: "测评记录属于其他账号，请使用原账号登录",
					});
				}
				const existingIds = new Set(existing.map((record) => record.id));
				const newRecords = uniqueInput.filter(
					(record) => !existingIds.has(record.id)
				);
				if (newRecords.length > 0) {
					await db
						.insert(assessments)
						.values(
							newRecords.map((record) => ({
								date: new Date(record.date),
								dominantType: record.dominantType,
								id: record.id,
								note: record.note,
								scoreC: record.scores.C,
								scoreD: record.scores.D,
								scoreI: record.scores.I,
								scoreS: record.scores.S,
								theme: record.theme,
								userId,
							}))
						)
						.onDuplicateKeyUpdate({ set: { id: sql`${assessments.id}` } });
					// Background sync and invitation sync may overlap; never overwrite an existing report.
					const owners = await readOwners();
					if (owners.some((record) => record.userId !== userId)) {
						throw new TRPCError({
							code: "CONFLICT",
							message: "测评记录属于其他账号，请使用原账号登录",
						});
					}
				}
				return { synced: newRecords.length };
			} catch (error) {
				rethrowDatabaseError(error);
			}
		}),

	getHistory: protectedProcedure.query(async ({ ctx }) => {
		const db = createDb();
		const userId = ctx.session.user.id;

		const rows = await db
			.select()
			.from(assessments)
			.where(and(eq(assessments.userId, userId)))
			.orderBy(desc(assessments.date));

		return rows.map((r) => ({
			date:
				r.date instanceof Date
					? r.date.toISOString().slice(0, 10)
					: String(r.date),
			dominantType: r.dominantType as string,
			id: r.id,
			scores: {
				D: r.scoreD,
				I: r.scoreI,
				S: r.scoreS,
				C: r.scoreC,
			},
			note: r.note ?? "",
			isPaid: r.isPaid ?? false,
			theme: (r.theme ?? "professional") as
				| "professional"
				| "relationship"
				| "leadership",
		}));
	}),
});
