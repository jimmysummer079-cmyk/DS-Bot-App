export interface SettingsNamespace {
  ns: string;
  autoGenerate: boolean;
  schema: unknown;
  value: unknown;
  base?: unknown;
  user?: unknown;
  applies: "live";
  secrets: Array<{ path: string[]; set: boolean }>;
  revision: number;
}
export interface SettingsDescription {
  writable: boolean;
  hasDocument: boolean;
  namespaces: SettingsNamespace[];
}
export interface UnionBranch {
  value: string;
  fields: ConfigField[];
  /** Whole-object value for switching to this branch (no residual fields). */
  initial: Record<string, unknown>;
}
export interface ConfigField {
  path: string[];
  kind:
    | "string"
    | "number"
    | "boolean"
    | "enum"
    | "union"
    | "collection"
    | "unsupported";
  /** Discriminated union: discriminator key, branches, current branch value. */
  discriminator?: string;
  branches?: UnionBranch[];
  currentBranch?: string;
  /** Collection add/remove metadata; edits write the whole collection. */
  collection?: {
    type: "array" | "dict";
    keys: string[];
    canEdit: boolean;
    /** Default value for a newly added entry. */
    initial: unknown;
  };
  label: string;
  description?: string;
  secret: boolean;
  configured: boolean;
  choices?: Array<string | number | boolean | null>;
  min?: number;
  max?: number;
  required?: boolean;
  disabled?: boolean;
  reason?: string;
}

const unsafe = new Set(["__proto__", "prototype", "constructor"]);
const object = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
export function pathValue(value: unknown, path: string[]): unknown {
  let current = value;
  for (const key of path) {
    if (
      unsafe.has(key) ||
      current === null ||
      typeof current !== "object" ||
      !Object.prototype.hasOwnProperty.call(current, key)
    )
      return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

// Read the documented Schemastery wire envelope as data. Never evaluate schema
// callbacks, template strings, or plugin code in the phone process.
export function configFields(namespace: SettingsNamespace): ConfigField[] {
  const envelope = object(namespace.schema) || {};
  const refs = object(envelope.refs) || {};
  const fields = new Map<string, ConfigField>();
  const resolve = (value: unknown): Record<string, unknown> | undefined =>
    object(
      typeof value === "number" || typeof value === "string"
        ? refs[String(value)]
        : value,
    );
  function schemaHasSecret(
    raw: unknown,
    depth = 0,
    parents: Set<unknown> = new Set(),
  ): boolean {
    const node = resolve(raw);
    if (!node || depth > 12 || parents.has(node)) return false;
    if (object(node.meta)?.role === "secret") return true;
    const next = new Set(parents).add(node);
    const children = [
      ...Object.values(object(node.dict) || {}),
      ...(Array.isArray(node.list) ? node.list : []),
      ...(node.inner !== undefined ? [node.inner] : []),
    ];
    return children.some((child) => schemaHasSecret(child, depth + 1, next));
  }
  function defaultValue(raw: unknown, depth = 0): unknown {
    const node = resolve(raw);
    if (!node || depth > 8) return undefined;
    const meta = object(node.meta) || {};
    if (meta.role === "secret") return undefined;
    if (meta.default !== undefined) return meta.default;
    if (node.type === "const") return node.value;
    if (node.type === "string") return "";
    if (node.type === "number")
      return typeof meta.min === "number" ? meta.min : 0;
    if (node.type === "boolean") return false;
    if (node.type === "array") return [];
    if (node.type === "dict") return {};
    if (node.type === "object") {
      const out: Record<string, unknown> = {};
      for (const [key, child] of Object.entries(object(node.dict) || {})) {
        if (unsafe.has(key)) continue;
        const value = defaultValue(child, depth + 1);
        if (value !== undefined) out[key] = value;
      }
      return out;
    }
    if (node.type === "union") {
      const first = (Array.isArray(node.list) ? node.list : [])[0];
      return first === undefined ? undefined : defaultValue(first, depth + 1);
    }
    return undefined;
  }
  function visit(
    raw: unknown,
    path: string[],
    depth: number,
    parents: Set<unknown>,
    inheritedDisabled = false,
    sink: Map<string, ConfigField> = fields,
  ) {
    const node = resolve(raw);
    if (
      !node ||
      depth > 12 ||
      path.some((key) => unsafe.has(key)) ||
      parents.has(node)
    )
      return;
    const meta = object(node.meta) || {};
    if (meta.hidden === true) return;
    const secretState = namespace.secrets.find(
      (entry) => entry.path.join("\0") === path.join("\0"),
    );
    const secret = meta.role === "secret" || !!secretState;
    const description =
      typeof meta.description === "string"
        ? meta.description
        : (object(meta.description)?.["en-US"] ?? object(meta.description)?.en);
    const base = {
      path,
      label:
        typeof meta.title === "string"
          ? meta.title
          : path.join(" · ") || namespace.ns,
      ...(typeof description === "string" ? { description } : {}),
      secret,
      configured: secretState?.set === true,
      ...(typeof meta.min === "number" ? { min: meta.min } : {}),
      ...(typeof meta.max === "number" ? { max: meta.max } : {}),
      required: meta.required === true,
      disabled: inheritedDisabled || meta.disabled === true,
    };
    const add = (field: ConfigField) => sink.set(path.join("\0"), field);
    if (secret) {
      add({ ...base, kind: "string" });
      return;
    }
    const next = new Set(parents).add(node);
    if (node.type === "object") {
      for (const [key, child] of Object.entries(object(node.dict) || {}))
        visit(child, [...path, key], depth + 1, next, base.disabled, sink);
      return;
    }
    if (node.type === "intersect") {
      for (const child of Array.isArray(node.list) ? node.list : [])
        visit(child, path, depth + 1, next, base.disabled, sink);
      return;
    }
    if (node.type === "array" || node.type === "dict") {
      const values = pathValue(namespace.value, path);
      const keys =
        node.type === "array" && Array.isArray(values)
          ? values.map((_, index) => String(index))
          : Object.keys(object(values) || {}).filter(
              (key) => !unsafe.has(key),
            );
      // Whole-collection writes must never carry secret values back, and
      // oversized collections stay host-only (100 entries / 64KB).
      const containsSecret =
        schemaHasSecret(node.inner) ||
        namespace.secrets.some(
          (entry) =>
            entry.path.length > path.length &&
            path.every((key, index) => entry.path[index] === key),
        );
      const bytes = (() => {
        try {
          return JSON.stringify(values ?? null).length;
        } catch {
          return Infinity;
        }
      })();
      const canEdit = !containsSecret && keys.length <= 100 && bytes <= 65536;
      add({
        ...base,
        kind: canEdit ? "collection" : "unsupported",
        collection: {
          type: node.type,
          keys,
          canEdit,
          initial: defaultValue(node.inner),
        },
        ...(canEdit
          ? {}
          : {
              reason: containsSecret
                ? "This collection contains secret values. Existing entries can be edited below; add or remove entries in Harness on your host."
                : "This collection is too large to edit safely on mobile. Existing entries can be edited below; add or remove entries in Harness on your host.",
            }),
      });
      for (const key of keys)
        visit(node.inner, [...path, key], depth + 1, next, base.disabled, sink);
      return;
    }
    if (node.type === "union") {
      const choices = (Array.isArray(node.list) ? node.list : []).map(resolve);
      if (
        choices.length &&
        choices.every(
          (choice) =>
            choice?.type === "const" &&
            (choice.value === null ||
              ["string", "number", "boolean"].includes(typeof choice.value)),
        )
      ) {
        add({
          ...base,
          kind: "enum",
          choices: choices.map(
            (choice) => choice!.value as string | number | boolean | null,
          ),
        });
      } else {
        // Discriminated union: every branch is an object sharing a const
        // discriminator key. Branch fields expand; switching writes the
        // whole object so no residual fields survive.
        const branchNodes = choices.filter(
          (choice) => choice?.type === "object",
        );
        const discriminator =
          branchNodes.length === choices.length && choices.length > 1
            ? Object.keys(object(branchNodes[0]?.dict) || {}).find((key) =>
                branchNodes.every((branch) => {
                  const child = resolve(object(branch?.dict)?.[key]);
                  return child?.type === "const" &&
                    typeof child.value === "string";
                }),
              )
            : undefined;
        const branchSecret =
          branchNodes.some((branch) => schemaHasSecret(branch)) ||
          namespace.secrets.some(
            (entry) =>
              entry.path.length > path.length &&
              path.every((key, index) => entry.path[index] === key),
          );
        const discriminatorValues = discriminator
          ? branchNodes.map((branch) =>
              String(resolve(object(branch?.dict)?.[discriminator])?.value),
            )
          : [];
        const duplicateBranch =
          new Set(discriminatorValues).size !== discriminatorValues.length;
        if (
          discriminator &&
          !unsafe.has(discriminator) &&
          branchNodes.length <= 8 &&
          depth <= 3 &&
          !branchSecret &&
          !duplicateBranch
        ) {
          const current = object(pathValue(namespace.value, path));
          const branches: UnionBranch[] = branchNodes.map((branch) => {
            const value = String(
              resolve(object(branch?.dict)?.[discriminator])?.value,
            );
            const branchFields = new Map<string, ConfigField>();
            for (const [key, child] of Object.entries(
              object(branch?.dict) || {},
            )) {
              if (key === discriminator) continue;
              visit(
                child,
                [...path, key],
                depth + 1,
                next,
                base.disabled,
                branchFields,
              );
            }
            const initial = defaultValue(branch);
            return {
              value,
              fields: [...branchFields.values()],
              initial: object(initial) || { [discriminator]: value },
            };
          });
          add({
            ...base,
            kind: "union",
            discriminator,
            branches,
            currentBranch:
              typeof current?.[discriminator] === "string"
                ? String(current[discriminator])
                : branches[0]?.value,
          });
        } else
          add({
            ...base,
            kind: "unsupported",
            reason:
              "This field uses a custom host editor. Simple fields stay editable on mobile; open Harness settings on the host to change this one.",
          });
      }
      return;
    }
    if (node.type === "const") {
      add({
        ...base,
        kind: "unsupported",
        reason: "This value is fixed by the host schema.",
      });
      return;
    }
    if (["string", "number", "boolean"].includes(String(node.type))) {
      add({ ...base, kind: node.type as "string" | "number" | "boolean" });
    } else
      add({
        ...base,
        kind: "unsupported",
        reason: `The ${String(node.type || "custom")} field uses a custom host editor. Simple fields stay editable on mobile; open Harness settings on the host to change this one.`,
      });
  }
  visit(envelope.refs ? envelope.uid : envelope, [], 0, new Set());
  return [...fields.values()].filter((field) => field.path.length > 0);
}

export function credentialReferences(
  namespaces: SettingsNamespace[],
): string[] {
  const refs = new Set<string>();
  function visit(value: unknown, depth: number) {
    if (depth > 12 || value === null || typeof value !== "object") return;
    for (const [key, item] of Object.entries(value)) {
      if (unsafe.has(key)) continue;
      if (
        key === "apiKeyEnv" &&
        typeof item === "string" &&
        /^[A-Za-z_][A-Za-z0-9_]*$/.test(item)
      )
        refs.add(item);
      else if (typeof item === "object") visit(item, depth + 1);
    }
  }
  for (const namespace of namespaces) visit(namespace.value, 0);
  return [...refs].sort();
}

export function fieldValue(
  field: ConfigField,
  draft: string,
): string | number | boolean | null {
  if (field.kind === "number") {
    const value = Number(draft);
    if (!draft.trim() || !Number.isFinite(value))
      throw new Error("Enter a valid number.");
    if (field.min !== undefined && value < field.min)
      throw new Error(`Enter a number of at least ${field.min}.`);
    if (field.max !== undefined && value > field.max)
      throw new Error(`Enter a number no greater than ${field.max}.`);
    return value;
  }
  if (field.kind === "boolean") return draft === "true";
  if (field.kind === "enum") {
    const found = field.choices?.find(
      (value) => JSON.stringify(value) === draft,
    );
    if (found === undefined)
      throw new Error("Choose one of the available options.");
    return found;
  }
  if (field.required && draft.trim() === "")
    throw new Error("This field is required.");
  return draft;
}

/** Whole-collection value after adding one entry (single set op upstream). */
export function collectionWithAdded(
  field: ConfigField,
  current: unknown,
  key?: string,
): unknown {
  if (!field.collection?.canEdit)
    throw new Error("This collection cannot be edited on mobile.");
  if (field.collection.type === "array") {
    const list = Array.isArray(current) ? [...current] : [];
    if (list.length >= 100) throw new Error("Collection entry limit reached.");
    list.push(field.collection.initial);
    return list;
  }
  const name = (key ?? "").trim();
  if (!name || unsafe.has(name))
    throw new Error("Enter a valid entry name.");
  const dict = { ...(object(current) || {}) };
  if (Object.hasOwn(dict, name)) throw new Error("That entry already exists.");
  if (Object.keys(dict).length >= 100)
    throw new Error("Collection entry limit reached.");
  dict[name] = field.collection.initial;
  return dict;
}

/** Whole-collection value after removing one entry. */
export function collectionWithRemoved(
  field: ConfigField,
  current: unknown,
  key: string,
): unknown {
  if (!field.collection?.canEdit)
    throw new Error("This collection cannot be edited on mobile.");
  if (field.collection.type === "array") {
    const list = Array.isArray(current) ? [...current] : [];
    const index = Number(key);
    if (!Number.isInteger(index) || index < 0 || index >= list.length)
      throw new Error("That entry no longer exists.");
    list.splice(index, 1);
    return list;
  }
  if (unsafe.has(key)) throw new Error("Enter a valid entry name.");
  const dict = { ...(object(current) || {}) };
  if (!Object.hasOwn(dict, key)) throw new Error("That entry no longer exists.");
  delete dict[key];
  return dict;
}
