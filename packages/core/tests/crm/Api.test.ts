import { describe, expect } from "vite-plus/test";
import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as HashSet from "effect/HashSet";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as CrmRpc from "../../src/crm/Rpc.ts";
import { HostApi, rpcs } from "./Api.fixtures.ts";

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const decodeJson = Schema.decodeSync(Schema.fromJsonString(Schema.Json));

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

const { paths, tags, components } = OpenApi.fromApi(HostApi);

describe("the contract", () => {
  it("is this OpenAPI document", () => {
    expect(withoutEnvelope(decodeJson(encodeJson({ paths, tags, components })))).toMatchSnapshot();
  });

  it("offers the same commands on both surfaces", () => {
    const http = Array.flatMap(Record.values(paths), ({ get, post, patch }) =>
      Array.map(
        Array.filter([get, post, patch], Predicate.isNotUndefined),
        ({ operationId }) => operationId,
      ),
    );
    // RPC has the one list; HTTP keeps what is personal out of its URL.
    expect(http.toSorted()).toEqual(
      [...rpcs.requests.keys(), "leads.lead.search", "opportunities.opportunity.search"].toSorted(),
    );
  });

  it("answers a website's form with nothing", () => {
    expect(Record.keys(paths["/leads/capture"]?.post?.responses ?? {})).toContain("204");
    const answers = globalThis.Array.from(CrmRpc.LeadFormRpcs.requests.values(), (rpc) =>
      Schema.toJsonSchemaDocument(rpc.successSchema),
    );
    expect(encodeJson(answers)).not.toMatch(/"properties"/);
  });
});
