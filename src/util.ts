// Small helpers shared by the modules.

/** A plain object (not null, not an array), for narrowing data from outside (JSON, messages). */
export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** The message of a thrown value: its `message` if it has one, else the value as text. */
export function errorMessage(e: unknown): string {
  if (typeof e === "object" && e !== null && "message" in e && typeof e.message === "string" && e.message) return e.message;
  return String(e);
}
