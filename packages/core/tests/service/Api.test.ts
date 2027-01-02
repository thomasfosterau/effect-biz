import { describe, expect } from "vite-plus/test";
import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as HashSet from "effect/HashSet";
import * as HttpApi from "effect/http-api/HttpApi";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as TicketsHttpApi from "../../src/service/HttpApi.ts";
import * as TicketsRpc from "../../src/service/Rpc.ts";
import { HostApi } from "./Api.fixtures.ts";

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/** What JSON:API wraps around every resource, the same in every document. */
const ENVELOPE = HashSet.make("links", "jsonapi", "included", "relationships");

const isList = Schema.is(Schema.Array(Schema.Json));
const isRecord: (value: Schema.Json) => value is Schema.JsonObject = Schema.is(
  Schema.Record(Schema.String, Schema.Json),
);

/** A document without {@link ENVELOPE}, which would be nearly all of it. */
const withoutEnvelope = (value: Schema.Json): Schema.Json => {
  if (isList(value)) return Array.map(value, withoutEnvelope);
  return isRecord(value)
    ? Record.map(
        Record.filter(value, (_, key) => !HashSet.has(ENVELOPE, key)),
        withoutEnvelope,
      )
    : value;
};

const decodeJson = Schema.decodeSync(Schema.fromJsonString(Schema.Json));

describe("the contract", () => {
  it("is this OpenAPI document", () => {
    const { paths, tags } = OpenApi.fromApi(HostApi);
    expect(withoutEnvelope(decodeJson(encodeJson({ paths, tags })))).toMatchSnapshot();
  });

  it("has nowhere in a customer's schemas for what only staff see", () => {
    const rpcs = globalThis.Array.from(TicketsRpc.CustomerRpcs.requests.values(), (rpc) => [
      Schema.toJsonSchemaDocument(rpc.payloadSchema),
      Schema.toJsonSchemaDocument(rpc.successSchema),
    ]);
    const http = OpenApi.fromApi(HttpApi.make("portal").add(TicketsHttpApi.CustomerGroup));
    const staff = OpenApi.fromApi(HttpApi.make("staff").add(TicketsHttpApi.StaffGroup));
    const staffOnly =
      /"(visibility|assignee|account|guest|priority|queue|queueId|ruleId|clocks|dueAt|targetId)"/;
    expect(encodeJson(staff)).toMatch(staffOnly);
    expect(encodeJson(http)).not.toMatch(staffOnly);
    expect(encodeJson(rpcs)).not.toMatch(staffOnly);
  });
});
