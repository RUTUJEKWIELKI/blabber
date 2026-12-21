import type { Database } from "@blabber/db";
import { z } from "zod";

export const contentPreferencesInput = z.strictObject({
  display: z.enum(["blur", "hide"]),
  recommendations: z.enum(["less", "standard"]),
});
export type ContentPreferences = z.infer<typeof contentPreferencesInput>;
const defaults: Readonly<ContentPreferences> = Object.freeze({ display: "blur", recommendations: "less" });

export function presentContentPreferences(row: unknown) {
  const parsed = contentPreferencesInput.safeParse(row);
  const preference = row === null ? defaults : parsed.success ? parsed.data : { display: "hide", recommendations: "less" } as const;
  return { ...preference, canAutoShow: false as const };
}

export async function readContentPreferences(db: Pick<Database, "contentPreference">, userId: string) {
  try {
    const row = await db.contentPreference.findUnique({
      where: { userId }, select: { display: true, recommendations: true },
    });
    return presentContentPreferences(row);
  } catch (error) {
    // Older schemas may not yet have the preferences table. Other database
    // failures surface normally; they never expand recommendations.
    if ((error as { code?: string })?.code !== "P2021") throw error;
    return presentContentPreferences(undefined);
  }
}
