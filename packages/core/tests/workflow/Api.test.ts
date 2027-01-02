import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import { describe, expect } from "vite-plus/test";
import * as ApprovalRpc from "../../src/workflow/Rpc.ts";
import { HostApi } from "./Api.fixtures.ts";

const { paths } = OpenApi.fromApi(HostApi);

describe("the contract", () => {
  it("offers the same commands on both surfaces, and submitting on neither", () => {
    const http = Array.flatMap(Record.values(paths), ({ get, post, patch }) =>
      Array.map(
        Array.filter([get, post, patch], Predicate.isNotUndefined),
        ({ operationId }) => operationId,
      ),
    );
    const rpc = [...ApprovalRpc.ApprovalRpcs.requests.keys()].toSorted();
    expect(http.toSorted()).toEqual(rpc);
    expect(rpc).toMatchInlineSnapshot(`
      [
        "approvals.delegation.create",
        "approvals.delegation.end",
        "approvals.delegation.list",
        "approvals.policy.archive",
        "approvals.policy.create",
        "approvals.policy.get",
        "approvals.policy.list",
        "approvals.policy.restore",
        "approvals.policy.update",
        "approvals.request.approve",
        "approvals.request.get",
        "approvals.request.list",
        "approvals.request.pending",
        "approvals.request.reassign",
        "approvals.request.reject",
        "approvals.request.withdraw",
      ]
    `);
  });
});
