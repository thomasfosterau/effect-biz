import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Record from "effect/Record";
import * as Ref from "effect/Ref";
import * as String from "effect/String";
import { expect } from "vite-plus/test";
import * as Authorization from "../../src/Authorization.ts";
import * as ApprovalPolicies from "../../src/workflow/ApprovalPolicies.ts";
import * as Approvals from "../../src/workflow/Approvals.ts";
import * as Delegations from "../../src/workflow/Delegations.ts";
import * as Processes from "../../src/workflow/Processes.ts";
import { callEverything, implementationOf, StandIn } from "../provider.fixtures.ts";
import { clients, HostApi, hostOver, HostRpcs, signIn } from "./Api.fixtures.ts";
import { as, order, user } from "./fixtures.ts";

const catalogues = [
  ApprovalPolicies.actions,
  Approvals.actions,
  Delegations.actions,
  Processes.actions,
];

/** Ana does everything; Lee does nothing. */
const authorizer = Layer.orDie(
  Auth.Authorizer.Authorizer.layer({
    policies: [
      Auth.Policy.permit({
        id: "ana-manages",
        principal: Auth.Policy.eq(Auth.Entity.ref("User", "ana")),
      }),
    ],
    model: Authorization.model({ principals: ["User"], catalogues }),
  }),
);

const services = Layer.mergeAll(
  Layer.effect(
    ApprovalPolicies.ApprovalPolicies,
    Effect.flatMap(
      implementationOf<ApprovalPolicies.Implementation>("ApprovalPolicies"),
      ApprovalPolicies.make,
    ),
  ),
  Layer.effect(
    Approvals.Approvals,
    Effect.flatMap(implementationOf<Approvals.Implementation>("Approvals"), Approvals.make),
  ),
  Layer.effect(
    Delegations.Delegations,
    Effect.flatMap(implementationOf<Delegations.Implementation>("Delegations"), Delegations.make),
  ),
  Layer.effect(
    Processes.Processes,
    Effect.flatMap(implementationOf<Processes.Implementation>("Processes"), Processes.make),
  ),
).pipe(Layer.provideMerge(Layer.merge(StandIn.layer, authorizer)));

const everything = Effect.gen(function* () {
  const { http, processes, rpc } = yield* clients;
  return yield* callEverything({
    api: HostApi,
    rpcs: HostRpcs,
    clients: { http: { approvals: http, processes }, rpc },
  });
}).pipe(as("ana"));

layer(hostOver(services), { buildPerTest: true })(
  "the approvals and the processes over any provider",
  (it) => {
    it.effect("asks for the same method on each surface", () =>
      Effect.gen(function* () {
        yield* signIn("ana");
        const { http, rpc } = yield* everything;
        expect(rpc).toMatchInlineSnapshot(`
        {
          "approvals.delegation.create": "Delegations.create",
          "approvals.delegation.end": "Delegations.approverOf, Delegations.end",
          "approvals.delegation.list": "Delegations.find",
          "approvals.policy.archive": "ApprovalPolicies.archive",
          "approvals.policy.create": "ApprovalPolicies.create",
          "approvals.policy.get": "ApprovalPolicies.get",
          "approvals.policy.list": "ApprovalPolicies.find",
          "approvals.policy.restore": "ApprovalPolicies.restore",
          "approvals.policy.update": "ApprovalPolicies.update",
          "approvals.request.approve": "Approvals.approve",
          "approvals.request.get": "Approvals.get",
          "approvals.request.list": "Approvals.find",
          "approvals.request.pending": "Approvals.pending",
          "approvals.request.reassign": "Approvals.reassign",
          "approvals.request.reject": "Approvals.reject",
          "approvals.request.withdraw": "Approvals.get, Approvals.withdraw",
          "processes.get": "Processes.get",
          "processes.list": "Processes.find",
        }
      `);
        expect(Record.filter(http, (outcome, name) => outcome !== rpc[name])).toEqual({});
      }),
    );

    it.effect("changes nothing on behalf of those who may not", () =>
      Effect.gen(function* () {
        yield* signIn("lee");
        const { http, rpc } = yield* everything;
        const isRefused = String.includes(": Forbidden");
        expect(Record.filter({ ...http, ...rpc }, (outcome) => !isRefused(outcome))).toEqual({});
      }),
    );

    it.effect("submits a document only for whoever may, and delegates nothing impossible", () =>
      Effect.gen(function* () {
        const { asked } = yield* StandIn;
        const approvals = yield* Approvals.Approvals;
        const submit = approvals.request({ document: order("A"), attributes: {} });
        expect((yield* Effect.flip(submit.pipe(as("lee"))))._tag).toBe("Forbidden");
        expect(yield* Ref.get(asked)).toEqual([]);
        yield* submit.pipe(as("ana"));
        expect(yield* Ref.get(asked)).toEqual(["Approvals.request"]);

        const delegations = yield* Delegations.Delegations;
        const now = yield* DateTime.now;
        const toSelf = delegations.create({ to: user("ana") }).pipe(as("ana"));
        const toNothing = delegations
          .create({ to: user("lee"), startsAt: now, endsAt: now })
          .pipe(as("ana"));
        expect((yield* Effect.flip(toSelf))._tag).toBe("ValidationError");
        expect((yield* Effect.flip(toNothing))._tag).toBe("ValidationError");
      }),
    );
  },
);
