// What went wrong on this phone, for Settings → Feedback and the report it
// builds. Same bounds as Android (apps/mobile/src/logic/client-errors.ts):
// memory only, never persisted, and only where + message + optional code —
// no request bodies, secrets, pairing data or conversation content.
export interface ClientErrorEntry {
  time: number;
  level: string;
  text: string;
  code?: string;
  count?: number;
}

const MAX: number = 30;
// The same failure again within this window bumps a count instead of a new line.
const REPEAT_MS: number = 5 * 60 * 1000;
const entries: ClientErrorEntry[] = [];

export function noteClientError(where: string, message: string, code?: string, now?: number): void {
  const at: number = now ?? Date.now();
  const text: string = where + ': ' + message.slice(0, 300);
  // Any identical line inside the window merges, not just the last one:
  // interleaved repeats (A, B, A) are still the same failure recurring.
  for (let index = entries.length - 1; index >= 0; index--) {
    const entry: ClientErrorEntry = entries[index];
    if (entry.text === text && at - entry.time < REPEAT_MS) {
      entry.time = at;
      entry.count = (entry.count ?? 1) + 1;
      entries.splice(index, 1);
      entries.push(entry);
      return;
    }
  }
  const entry: ClientErrorEntry = { time: at, level: 'error', text: text };
  if (code) entry.code = code.slice(0, 64);
  entries.push(entry);
  if (entries.length > MAX) entries.splice(0, entries.length - MAX);
}

export function clearClientErrors(): void {
  entries.length = 0;
}

export function clientErrors(): ClientErrorEntry[] {
  return entries.map((entry: ClientErrorEntry): ClientErrorEntry => {
    const copy: ClientErrorEntry = { time: entry.time, level: entry.level, text: entry.text };
    if (entry.code) copy.code = entry.code;
    if ((entry.count ?? 1) > 1) copy.text = entry.text + ' (×' + String(entry.count) + ')';
    return copy;
  });
}
