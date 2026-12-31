import { it, layer } from "@effect/vitest";
import * as Filter from "@thomasfosterau/effect-jsonapi/Filter";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import { describe, expect } from "vite-plus/test";
import type * as ApprovalRequest from "../../src/workflow/ApprovalRequest.ts";
import * as ApprovalRpc from "../../src/workflow/Rpc.ts";
import { clients, host, HostApi, sendRpc, signIn } from "./Api.fixtures.ts";
import { company, managerStep, order, step, stepsFor, submit, user } from "./approvalFixtures.ts";

const { paths } = OpenApi.fromApi(HostApi);

const headers = {};
const at = (version: number) => ({ payload: { meta: { version } } });

const newPolicy = {
  documentType: "Expense",
  rules: [
    {
      name: "all",
      steps: [
        {
          ...managerStep,
          escalation: { after: Duration.days(2), to: [user("max")] },
        },
      ],
    },
  ],
} as const;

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

layer(host, { buildPerTest: true })("the approvals over HTTP", (it) => {
  it.effect("sets a policy, and changes it", () =>
    Effect.gen(function* () {
      const { http } = yield* clients;
      yield* signIn("ana");
      const { data } = yield* http["policy.create"]({
        headers,
        payload: { data: { type: "approval-policies", attributes: newPolicy } },
      });
      expect(data.attributes.rules).toEqual(newPolicy.rules);
      const params = { id: data.id };
      const change = (id: typeof data.id) =>
        http["policy.update"]({
          params,
          payload: {
            data: {
              type: "approval-policies",
              id,
              attributes: { allowsSelfApproval: true },
              meta: { version: 1 },
            },
          },
        });
      const { data: changed } = yield* change(data.id);
      expect(changed.attributes.allowsSelfApproval).toBe(true);
      const { id: other } = yield* stepsFor(managerStep);
      expect((yield* Effect.flip(change(other)))._tag).toBe("ValidationError");
      yield* http["policy.archive"]({ params, ...at(2) });
      const listed = yield* http["policy.list"]({
        query: { filter: Filter.eq("companyId", company) },
      });
      expect(Array.map(listed.data, ({ id }) => id)).toEqual([other]);
      yield* http["policy.restore"]({ params, ...at(3) });
      const { data: read } = yield* http["policy.get"]({ params, query: {} });
      expect(read.meta?.version).toBe(4);
    }),
  );

  it.effect("answers a request, a delegate's too, and finds it by its document", () =>
    Effect.gen(function* () {
      const { http } = yield* clients;
      yield* stepsFor(step("Board", "all", ["kim", "lee"]));
      const { id } = yield* submit("sam", "A");
      const params = { id };
      yield* signIn("kim");
      const { data: delegation } = yield* http["delegation.create"]({
        headers,
        payload: { data: { type: "approval-delegations", attributes: { to: user("max") } } },
      });
      yield* signIn("max");
      const waiting = yield* http["request.pending"]({ query: {} });
      expect(Array.map(waiting.data, (each) => each.id)).toEqual([id]);
      const { data: given } = yield* http["request.approve"]({
        params,
        payload: { meta: { comment: "Fine.", version: 1 } },
      });
      expect(given.attributes.history[1]).toMatchObject({
        by: user("max"),
        onBehalfOf: [user("kim")],
        comment: Option.some("Fine."),
      });
      yield* signIn("lee");
      yield* http["request.reassign"]({
        params,
        payload: { meta: { from: user("lee"), to: user("ana"), version: 2 } },
      });
      yield* signIn("ana");
      const { data: refused } = yield* http["request.reject"]({
        params,
        payload: { meta: { reason: "Too dear.", version: 3 } },
      });
      expect(refused.attributes.status).toBe("rejected");

      const again = yield* submit("sam", "A");
      yield* submit("sam", "B");
      yield* signIn("sam");
      yield* http["request.withdraw"]({ params: { id: again.id }, ...at(1) });
      const listed = yield* http["request.list"]({
        query: {
          documentKind: "PurchaseOrder",
          documentId: "A",
          requestedByType: "User",
          requestedById: "sam",
          filter: Filter.isIn("status", ["rejected", "withdrawn"]),
        },
      });
      expect(Array.map(listed.data, (each) => each.id).toSorted()).toEqual(
        [id, again.id].toSorted(),
      );
      const { data: read } = yield* http["request.get"]({ params, query: {} });
      expect(read.attributes).toEqual(refused.attributes);

      yield* signIn("ana");
      const activeAt = yield* DateTime.now;
      const find = http["delegation.list"]({
        query: { fromType: "User", fromId: "kim", toType: "User", toId: "max", activeAt },
      });
      expect((yield* find).data).toHaveLength(1);
      yield* http["delegation.end"]({ params: { id: delegation.id }, ...at(1) });
      expect((yield* find).data).toEqual([]);
      const half = yield* Effect.flip(http["request.list"]({ query: { documentKind: "Order" } }));
      expect(half._tag).toBe("ValidationError");
    }),
  );
});

layer(host, { buildPerTest: true })("the approvals over RPC", (it) => {
  it.effect("sets a policy, delegates and answers", () =>
    Effect.gen(function* () {
      const { rpc } = yield* clients;
      yield* signIn("ana");
      const policy = yield* rpc["approvals.policy.create"]({
        ...newPolicy,
        documentType: "PurchaseOrder",
      });
      const { id: policyId } = policy;
      yield* rpc["approvals.policy.archive"]({ id: policyId, version: 1 });
      yield* rpc["approvals.policy.restore"]({ id: policyId, version: 2 });
      yield* rpc["approvals.policy.update"]({
        id: policyId,
        input: { rules: [{ name: "board", steps: [step("Board", "all", ["kim", "lee"])] }] },
      });
      expect((yield* rpc["approvals.policy.get"]({ id: policyId })).audit.version).toBe(4);
      const policies = yield* rpc["approvals.policy.list"]({ query: {}, page: {} });
      expect(policies.items).toHaveLength(1);

      const [first, second, third] = [
        yield* submit("sam", "A"),
        yield* submit("sam", "B"),
        yield* submit("sam", "C"),
      ];
      const statusOf = ({ status }: ApprovalRequest.Request) => status;
      yield* signIn("kim");
      const { id: delegationId } = yield* rpc["approvals.delegation.create"]({ to: user("max") });
      yield* signIn("lee");
      yield* rpc["approvals.request.approve"]({ id: first.id, input: {} });
      yield* rpc["approvals.request.reassign"]({
        id: second.id,
        input: { from: user("lee"), to: user("ana") },
      });
      yield* signIn("max");
      const pending = yield* rpc["approvals.request.pending"]({ limit: 2 });
      expect([pending.items.length, Option.isSome(pending.nextCursor)]).toEqual([2, true]);
      const done = yield* rpc["approvals.request.approve"]({ id: first.id, input: {} });
      const rejected = yield* rpc["approvals.request.reject"]({
        id: second.id,
        input: { reason: "Too dear." },
      });
      yield* signIn("sam");
      const withdrawn = yield* rpc["approvals.request.withdraw"]({ id: third.id });
      expect(Array.map([done, rejected, withdrawn], statusOf)).toEqual([
        "approved",
        "rejected",
        "withdrawn",
      ]);
      const found = yield* rpc["approvals.request.list"]({
        query: {},
        page: {},
        holding: { document: order("A") },
      });
      expect(found.items).toEqual([yield* rpc["approvals.request.get"]({ id: first.id })]);

      yield* signIn("ana");
      yield* rpc["approvals.delegation.end"]({ id: delegationId });
      const delegations = yield* rpc["approvals.delegation.list"]({
        query: {},
        page: {},
        holding: { from: user("kim") },
      });
      expect(Option.isSome((yield* Effect.fromOption(Array.head(delegations.items))).endsAt)).toBe(
        true,
      );
    }),
  );

  it.effect("refuses a misspelt condition, which would list everything", () =>
    Effect.gen(function* () {
      yield* signIn("sam");
      const answer = yield* sendRpc("approvals.request.list", {
        query: {},
        page: {},
        holding: { documents: order("A") },
      });
      expect(answer).toContain("documents");
      expect(answer).not.toContain("Success");
    }),
  );
});
