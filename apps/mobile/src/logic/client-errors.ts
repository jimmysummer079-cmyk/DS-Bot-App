// What went wrong on this phone, for Settings → Feedback and the report it
// builds. Same bounds as the desktop client (ds-bot/src/client/diagnostics.js):
// memory only, never persisted, and only where + message + optional code —
// no request bodies, secrets, pairing data or conversation content.
export interface ClientErrorEntry {
  time: number;
  level: "error";
  text: string;
  code?: string;
  count?: number;
}

const MAX = 30;
// The same failure again within this window bumps a count instead of a new line.
const REPEAT_MS = 5 * 60 * 1000;
const entries: ClientErrorEntry[] = [];
// A failure is noted where it happens; the panel that shows it must not add it again.
const noted = new WeakSet<object>();

export function noteClientError(
  where: string,
  error: unknown,
  now: number = Date.now(),
): void {
  if (error !== null && typeof error === "object") {
    if (noted.has(error)) return;
    noted.add(error);
  }
  const raw =
    error !== null && typeof error === "object" && "message" in error
      ? (error as { message?: unknown }).message
      : error;
  const message = String(raw ?? "error").slice(0, 300);
  const code =
    error !== null &&
    typeof error === "object" &&
    typeof (error as { code?: unknown }).code === "string"
      ? (error as { code: string }).code.slice(0, 64)
      : undefined;
  const text = `${where}: ${message}`;
  // Any identical line inside the window merges, not just the last one:
  // interleaved repeats (A, B, A) are still the same failure recurring.
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry.text === text && now - entry.time < REPEAT_MS) {
      entry.time = now;
      entry.count = (entry.count ?? 1) + 1;
      entries.splice(index, 1);
      entries.push(entry);
      return;
    }
  }
  entries.push({ time: now, level: "error", text, ...(code ? { code } : {}) });
  if (entries.length > MAX) entries.splice(0, entries.length - MAX);
}

export function clearClientErrors(): void {
  entries.length = 0;
}

export function clientErrors(): ClientErrorEntry[] {
  return entries.map((entry) =>
    (entry.count ?? 1) > 1
      ? { ...entry, text: `${entry.text} (×${entry.count})` }
      : { ...entry },
  );
}
