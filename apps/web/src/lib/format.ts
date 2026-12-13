const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;

export function formatRelativeTime(isoDate: string): string {
  const timestamp = new Date(isoDate).getTime();
  if (Number.isNaN(timestamp)) return "";

  const diff = timestamp - Date.now();
  const absolute = Math.abs(diff);

  if (absolute < minute) return "just now";

  const formatter = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

  if (absolute < hour) return formatter.format(Math.round(diff / minute), "minute");
  if (absolute < day) return formatter.format(Math.round(diff / hour), "hour");
  if (absolute < 7 * day) return formatter.format(Math.round(diff / day), "day");

  return new Date(timestamp).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function formatJoinedDate(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-GB", { month: "long", year: "numeric" });
}
