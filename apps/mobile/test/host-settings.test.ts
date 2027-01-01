import test from "node:test";
import assert from "node:assert/strict";
import {
  configFields,
  credentialReferences,
  fieldValue,
  pathValue,
} from "../src/host-settings/schema.ts";
import type { SettingsNamespace } from "../src/host-settings/schema.ts";

const namespace = (
  schema: unknown,
  extra: Partial<SettingsNamespace> = {},
): SettingsNamespace => ({
  ns: "example",
  autoGenerate: true,
  schema,
  value: {},
  secrets: [],
  revision: 7,
  applies: "live",
  ...extra,
});
test("reads referenced Schemastery fields without evaluating plugin callbacks", () => {
  const form = namespace({
    uid: 1,
    refs: {
      "1": { type: "object", dict: { enabled: 2, mode: 3, hidden: 6 } },
      "2": { type: "boolean" },
      "3": { type: "union", list: [4, 5] },
      "4": { type: "const", value: "ask" },
      "5": { type: "const", value: "never" },
      "6": { type: "string", meta: { hidden: true } },
    },
  });
  const fields = configFields(form);
  assert.deepEqual(
    fields.map((field) => [field.path, field.kind]),
    [
      [["enabled"], "boolean"],
      [["mode"], "enum"],
    ],
  );
  assert.equal(fieldValue(fields[1], '"never"'), "never");
  assert.throws(() => fieldValue(fields[1], '"allow-everything"'));
});
test("secret metadata wins over a schema scalar and never supplies a saved value", () => {
  const form = namespace(
    { type: "object", dict: { key: { type: "string" } } },
    { secrets: [{ path: ["key"], set: true }], value: {} },
  );
  const field = configFields(form)[0];
  assert.equal(field.secret, true);
  assert.equal(field.configured, true);
  assert.equal("value" in field, false);
  assert.equal(pathValue(form.value, field.path), undefined);
});
test("config introspection rejects prototype paths and inherited properties", () => {
  const dict = JSON.parse(
    '{"__proto__":{"type":"string"},"safe":{"type":"number"}}',
  );
  assert.deepEqual(
    configFields(namespace({ type: "object", dict })).map(
      (field) => field.path,
    ),
    [["safe"]],
  );
  assert.equal(
    pathValue(Object.create({ leaked: "private" }), ["leaked"]),
    undefined,
  );
  assert.equal(pathValue({}, ["__proto__"]), undefined);
});
test("recursive schemas stop and complex unions are explicitly unsupported", () => {
  const fields = configFields(
    namespace({
      uid: 1,
      refs: {
        "1": { type: "object", dict: { self: 1, branch: 2 } },
        "2": { type: "union", list: [1] },
      },
    }),
  );
  assert.equal(fields.length, 1);
  assert.equal(fields[0].kind, "unsupported");
});
test("existing collection items retain exact mutation paths and host constraints", () => {
  const fields = configFields(
    namespace(
      {
        type: "object",
        dict: {
          ports: {
            type: "array",
            inner: {
              type: "number",
              meta: { min: 1, max: 65535, disabled: true },
            },
          },
        },
      },
      { value: { ports: [8788] } },
    ),
  );
  const port = fields.find((field) => field.kind === "number")!;
  assert.deepEqual(port.path, ["ports", "0"]);
  assert.equal(port.disabled, true);
  assert.equal(fieldValue(port, "8788"), 8788);
  for (const invalid of ["", "NaN", "0", "65536"])
    assert.throws(() => fieldValue(port, invalid));
});
test("credential discovery uses only validated API key references", () => {
  const refs = credentialReferences([
    namespace(
      {},
      {
        value: {
          providers: {
            a: { apiKeyEnv: "MODEL_API_KEY" },
            b: { apiKeyEnv: "MODEL_API_KEY" },
            bad: { apiKeyEnv: "not a reference" },
            inline: { apiKey: "do-not-collect" },
          },
        },
      },
    ),
  ]);
  assert.deepEqual(refs, ["MODEL_API_KEY"]);
});

import {
  collectionWithAdded,
  collectionWithRemoved,
} from "../src/host-settings/schema.ts";

test("discriminated unions expand branch fields and switch as a whole object", () => {
  const form = namespace(
    {
      type: "object",
      dict: {
        provider: {
          type: "union",
          list: [
            {
              type: "object",
              dict: {
                kind: { type: "const", value: "local" },
                path: { type: "string" },
              },
            },
            {
              type: "object",
              dict: {
                kind: { type: "const", value: "remote" },
                url: { type: "string" },
                retries: { type: "number", meta: { min: 0 } },
              },
            },
          ],
        },
      },
    },
    { value: { provider: { kind: "remote", url: "https://x", retries: 2 } } },
  );
  const field = configFields(form).find((row) => row.kind === "union")!;
  assert.equal(field.discriminator, "kind");
  assert.equal(field.currentBranch, "remote");
  assert.deepEqual(
    field.branches?.map((branch) => branch.value),
    ["local", "remote"],
  );
  assert.deepEqual(
    field.branches?.[1].fields.map((row) => row.path),
    [
      ["provider", "url"],
      ["provider", "retries"],
    ],
  );
  // Switching writes the whole object: no url/retries residue on local.
  assert.deepEqual(field.branches?.[0].initial, { kind: "local", path: "" });
});

test("collections add and remove as a whole value with safety limits", () => {
  const form = namespace(
    {
      type: "object",
      dict: {
        ports: { type: "array", inner: { type: "number", meta: { min: 1 } } },
        labels: { type: "dict", inner: { type: "string" } },
      },
    },
    { value: { ports: [8788], labels: { a: "1" } } },
  );
  const fields = configFields(form);
  const ports = fields.find((row) => row.path[0] === "ports" && row.kind === "collection")!;
  const labels = fields.find((row) => row.path[0] === "labels" && row.kind === "collection")!;
  assert.deepEqual(collectionWithAdded(ports, [8788]), [8788, 1]);
  assert.deepEqual(collectionWithRemoved(ports, [8788, 9], "0"), [9]);
  assert.deepEqual(collectionWithAdded(labels, { a: "1" }, "b"), { a: "1", b: "" });
  assert.deepEqual(collectionWithRemoved(labels, { a: "1" }, "a"), {});
  assert.throws(() => collectionWithAdded(labels, {}, "__proto__"));
  assert.throws(() => collectionWithAdded(labels, { a: "1" }, "a"));
  assert.throws(() => collectionWithRemoved(labels, {}, "missing"));
});

test("secret-bearing and oversized collections degrade to host editing", () => {
  const secretForm = namespace(
    {
      type: "object",
      dict: {
        keys: {
          type: "array",
          inner: { type: "object", dict: { token: { type: "string" } } },
        },
      },
    },
    {
      value: { keys: [{}] },
      secrets: [{ path: ["keys", "0", "token"], set: true }],
    },
  );
  const secretField = configFields(secretForm).find(
    (row) => row.path[0] === "keys" && row.path.length === 1,
  )!;
  assert.equal(secretField.kind, "unsupported");
  assert.equal(secretField.collection?.canEdit, false);
  assert.throws(() => collectionWithAdded(secretField, [{}]));
  const big = namespace(
    { type: "object", dict: { items: { type: "array", inner: { type: "string" } } } },
    { value: { items: Array.from({ length: 101 }, () => "x") } },
  );
  const bigField = configFields(big).find((row) => row.path[0] === "items" && row.path.length === 1)!;
  assert.equal(bigField.kind, "unsupported");
  assert.match(bigField.reason || "", /too large/);
});

test("schema-side secret roles degrade unions and empty collections", () => {
  const unionForm = namespace(
    {
      type: "object",
      dict: {
        provider: {
          type: "union",
          list: [
            { type: "object", dict: { kind: { type: "const", value: "local" } } },
            {
              type: "object",
              dict: {
                kind: { type: "const", value: "remote" },
                token: { type: "string", meta: { role: "secret" } },
              },
            },
          ],
        },
      },
    },
    { value: { provider: { kind: "local" } }, secrets: [] },
  );
  const unionField = configFields(unionForm).find((row) => row.path[0] === "provider")!;
  assert.equal(unionField.kind, "unsupported");
  const emptyForm = namespace(
    {
      type: "object",
      dict: {
        keys: {
          type: "array",
          inner: {
            type: "object",
            dict: { token: { type: "string", meta: { role: "secret" } } },
          },
        },
      },
    },
    { value: { keys: [] }, secrets: [] },
  );
  const keysField = configFields(emptyForm).find((row) => row.path[0] === "keys")!;
  assert.equal(keysField.kind, "unsupported");
  assert.equal(keysField.collection?.canEdit, false);
  assert.throws(() => collectionWithAdded(keysField, []));
});
