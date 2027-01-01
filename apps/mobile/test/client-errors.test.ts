import test from "node:test";
import assert from "node:assert/strict";
import {
  clearClientErrors,
  clientErrors,
  noteClientError,
} from "../src/logic/client-errors.ts";

test("client error queue merges repeats, truncates and keeps code", () => {
  clearClientErrors();
  noteClientError("memory", new Error("boom"), 1000);
  noteClientError("memory", new Error("boom"), 2000);
  noteClientError("usage", { message: "x".repeat(400), code: "TIMEOUT" }, 3000);
  const entries = clientErrors();
  assert.equal(entries.length, 2);
  assert.equal(entries[0].text, "memory: boom (×2)");
  assert.equal(entries[0].time, 2000);
  assert.equal(entries[1].text.length, "usage: ".length + 300);
  assert.equal(entries[1].code, "TIMEOUT");
});

test("same Error object is noted once and queue is bounded at 30", () => {
  clearClientErrors();
  const failure = new Error("once");
  noteClientError("panel", failure, 1000);
  noteClientError("panel", failure, 2000);
  assert.equal(clientErrors().length, 1);
  for (let index = 0; index < 40; index += 1)
    noteClientError("panel", new Error(`e${index}`), 3000 + index);
  const entries = clientErrors();
  assert.equal(entries.length, 30);
  assert.equal(entries[entries.length - 1].text, "panel: e39");
  clearClientErrors();
  assert.deepEqual(clientErrors(), []);
});

test("repeat after the merge window is a new entry", () => {
  clearClientErrors();
  noteClientError("schedules", new Error("late"), 0);
  noteClientError("schedules", new Error("late"), 5 * 60 * 1000 + 1);
  assert.equal(clientErrors().length, 2);
});

test("interleaved repeats merge within the window and code is truncated", () => {
  clearClientErrors();
  noteClientError("memory", new Error("a"), 1000);
  noteClientError("usage", new Error("b"), 2000);
  noteClientError("memory", new Error("a"), 3000);
  noteClientError("panel", { message: "c", code: "y".repeat(200) }, 4000);
  const entries = clientErrors();
  assert.equal(entries.length, 3);
  assert.equal(entries[1].text, "memory: a (×2)");
  assert.equal(entries[1].time, 3000);
  assert.equal(entries[2]?.code?.length, 64);
});
