import assert from "node:assert/strict";
import { z } from "zod";
import { TencentMemory } from "../src/rpc.js";
import { Rules } from "../../opencode-tencentdb-rules-plugin/src/rpc.js";

/** Validate the complete rule RPC document, including nested schemas and error payloads. */
function check(
  schema: Record<string, unknown>,
  label: string,
  needsDescription = true,
) {
  if (needsDescription)
    assert.equal(
      typeof schema.description,
      "string",
      `${label}: missing description`,
    );
  assert(
    schema.type || schema.anyOf || schema.oneOf || schema.$ref,
    `${label}: missing type`,
  );
  if (schema.type === "object") {
    assert.equal(
      schema.additionalProperties,
      false,
      `${label}: free-form object`,
    );
    for (const [key, property] of Object.entries(schema.properties ?? {}))
      check(property as Record<string, unknown>, `${label}.${key}`);
  }
  if (schema.items)
    check(schema.items as Record<string, unknown>, `${label}[]`, false);
  for (const variant of (schema.anyOf ?? schema.oneOf ?? []) as Record<
    string,
    unknown
  >[])
    check(variant, label, false);
}

for (const [name, method] of Object.entries({
  ...Rules.methods,
  ...Object.fromEntries(
    Object.entries(TencentMemory.methods).filter(([name]) =>
      name.startsWith("rules"),
    ),
  ),
})) {
  for (const [part, schema] of Object.entries({
    input: method.input,
    output: method.output,
    ...method.errors,
  })) {
    check(z.toJSONSchema(schema), `${name}.${part}`);
  }
}
console.log("Rule RPC schemas have complete types and descriptions.");
