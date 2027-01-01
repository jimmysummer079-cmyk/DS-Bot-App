import type { Message } from "@ds-bot/mobile-sdk";

const groupEvents = {
  working: "{name} started on it",
  approval: "{name} paused for your approval",
  resumed: "{name} was cut off by a restart and picked its work back up",
  cut: "{name} was cut off by a restart again and stopped",
  stopped: "You stopped {name}'s work",
};

// Typed sources projected by the host (G4). The SDK type lands with the
// projection change; this structural shape keeps the presentation ready.
export type TypedSystemEvent = Message["systemEvent"] | { kind: "schedule"; text?: string } | { kind: "handoff" };

export function systemEventLabel(event: TypedSystemEvent, translate: (key: string, params?: Record<string, string | number>) => string) {
  if (!event) return undefined;
  if (event.kind === "schedule") {
    const text = "text" in event && typeof event.text === "string" ? event.text.trim().slice(0, 80) : "";
    return text ? translate("Scheduled task: {text}", { text }) : translate("Routine started");
  }
  if (event.kind === "handoff") return translate("Continued from the earlier part");
  if (event.kind === "retry") return translate("Asked to make the tool call it wrote as text");
  if (event.kind === "resumed" && !event.name) return translate("Picked up its work after a restart");
  if (!Object.hasOwn(groupEvents, event.kind) || typeof event.name !== "string") return undefined;
  return translate(groupEvents[event.kind as keyof typeof groupEvents], { name: event.name });
}

// Group reply duration, e.g. "12.3s" under a minute, "2m 05s" above it.
// Returns undefined for missing or implausible values so nothing renders.
export function durationLabel(durationMs: number | undefined, translate: (key: string, params?: Record<string, string | number>) => string) {
  if (typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs < 0) return undefined;
  const seconds = durationMs / 1000;
  if (seconds < 60) return translate("{seconds}s", { seconds: seconds.toFixed(1) });
  const minutes = Math.floor(seconds / 60);
  const rest = Math.floor(seconds % 60);
  return translate("{minutes}m {seconds}s", { minutes, seconds: String(rest).padStart(2, "0") });
}
