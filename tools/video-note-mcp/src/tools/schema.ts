import { z } from "zod";

export const segmentSchema = z.object({
  startMs: z.number().int().nonnegative(),
  endMs: z.number().int().nonnegative(),
  text: z.string(),
}).refine(segment => segment.endMs >= segment.startMs, "结束时间不能早于开始时间");

export const windowSchema = z.object({
  startMs: z.number().int().nonnegative(),
  endMs: z.number().int().nonnegative().optional(),
}).refine(window => window.endMs === undefined || window.endMs >= window.startMs, "结束时间不能早于开始时间");

export const transcriptOutputSchema = z.object({
  segments: z.array(segmentSchema),
  count: z.number().int().nonnegative(),
});
