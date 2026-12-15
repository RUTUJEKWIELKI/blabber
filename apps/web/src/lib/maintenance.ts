export const maintenanceKey = ["service-maintenance"] as const;

export async function readMaintenance(response: Response) {
  if (response.status !== 503) return null;
  const body = await response.clone().json().catch(() => null);
  if (body?.error !== "maintenance") return null;
  return { message: typeof body.message === "string" ? body.message.trim() : "" };
}
