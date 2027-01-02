import { it } from "@effect/vitest";
import * as Actor from "@thomasfosterau/effect-biz/Actor";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Aggregate from "@thomasfosterau/effect-domain/Aggregate";
import * as Decision from "@thomasfosterau/effect-domain/Decision";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { describe, expect } from "vite-plus/test";
import type * as Account from "@thomasfosterau/effect-biz/workflow/Account";
import * as ApprovalPolicy from "@thomasfosterau/effect-biz/workflow/ApprovalPolicy";
import * as ApprovalRequest from "@thomasfosterau/effect-biz/workflow/ApprovalRequest";
import * as OrgChart from "@thomasfosterau/effect-biz/workflow/OrgChart";
import { Requests, settling } from "@thomasfosterau/effect-biz/workflow/ProviderInternal";
import { aud, company, managerStep, order, step, tenant, user } from "./fixtures.ts";

const currency = Currency.make("AUD");

describe("ruleFor", () => {
  const fits = (when: ApprovalPolicy.Conditions, attributes: ApprovalPolicy.Attributes) =>
    Option.isSome(ApprovalPolicy.ruleFor([{ name: "rule", when, steps: [] }], attributes));
  const range = {
    amount: { currency, from: Decimal.make("100"), below: Decimal.make("500") },
  };

  it.each([
    ["99.99", false],
    ["100", true],
    ["499.99", true],
    ["500", false],
    ["-250", true],
    ["-5000", false],
  ])("has bounds that %s is inside: %s", (amount, expected) => {
    expect(fits(range, { amount: aud(amount) })).toBe(expected);
  });

  it("never fits an amount in another currency, or a document without one", () => {
    const usd = Money.make(Decimal.make("250"), Currency.make("USD"));
    expect([fits(range, { amount: usd }), fits(range, {})]).toEqual([false, false]);
  });

  it("wants every condition, and one value of each list", () => {
    const when: ApprovalPolicy.Conditions = {
      costCentres: ["CC1"],
      requesterRoles: ["buyer", "lead"],
      categories: ["it"],
    };
    const fitting = { costCentre: "CC1", requesterRoles: ["lead"], categories: ["it", "food"] };
    expect(fits(when, fitting)).toBe(true);
    expect(fits(when, { ...fitting, costCentre: "CC2" })).toBe(false);
    expect(fits(when, { ...fitting, requesterRoles: [] })).toBe(false);
    expect(fits(when, { ...fitting, categories: ["food"] })).toBe(false);
  });
});

describe("a policy's rules", () => {
  const isRules = Schema.is(ApprovalPolicy.Rules);

  it("refuse what could never be right", () => {
    const rule = { name: "all", steps: [managerStep] };
    const kim = user("kim");
    expect(isRules([rule])).toBe(true);
    expect(isRules([])).toBe(false);
    expect(isRules([rule, rule])).toBe(false);
    const bound = Decimal.make("5");
    expect(isRules([{ ...rule, when: { amount: { currency, from: bound, below: bound } } }])).toBe(
      false,
    );
    const twice = { kind: "accounts", mode: "any", accounts: [kim, { ...kim }] };
    expect(isRules([{ ...rule, steps: [{ name: "Twice", approvers: twice }] }])).toBe(false);
  });
});

const at = DateTime.makeUnsafe("2026-03-02T00:00:00Z");
const [sam, kim, lee, max] = [user("sam"), user("kim"), user("lee"), user("max")];
const requestId = ApprovalRequest.RequestId.make("0190a6e4-1c2d-7abc-8def-0000000000d1");

/** Sam reports to Kim, who heads sales and reports to Max. */
const chart = Effect.scoped(
  Effect.map(
    Layer.build(
      OrgChart.layerStatic({
        managers: [
          { account: sam, manager: kim },
          { account: kim, manager: max },
        ],
        heads: { sales: kim },
      }),
    ),
    (built) => Context.get(built, OrgChart.OrgChart),
  ),
);

/** A policy's steps once they name everybody, for a document that an account submits. */
const settled = (
  requester: Account.Account,
  steps: ReadonlyArray<ApprovalPolicy.Step>,
  attributes: ApprovalPolicy.Attributes = {},
  allowsSelfApproval = false,
) =>
  Effect.flatMap(chart, (known) =>
    Effect.forEach(
      steps,
      (each) => settling(known)(each, { requester, attributes, allowsSelfApproval }),
      { concurrency: 1 },
    ),
  ).pipe(Tenancy.withTenant(tenant));

/** The rule a refusal names, or what else went wrong. */
const refusalOf = (error: BizError.BizError | { readonly _tag: string }) =>
  error instanceof BizError.BusinessRuleViolation ? error.code : error._tag;

const approversOf = ({ assignments }: ApprovalRequest.Step) =>
  Array.map(assignments, ({ approver }) => approver.id);

describe("who approves", () => {
  const head: ApprovalPolicy.Step = { name: "Head", approvers: { kind: "department-head" } };
  const sales = { department: "sales" };

  it.effect("is never whoever asks, unless the policy says so", () =>
    Effect.gen(function* () {
      const board = step("Board", "all", ["sam", "lee"]);
      const steps = yield* settled(sam, [managerStep, board, head], sales);
      expect(Array.map(steps, approversOf)).toEqual([["kim"], ["lee"], ["kim"]]);
      // Kim heads the department, so it is Kim's manager's to say.
      expect(Array.map(yield* settled(kim, [head], sales), approversOf)).toEqual([["max"]]);
      expect(Array.map(yield* settled(sam, [board], {}, true), approversOf)).toEqual([
        ["sam", "lee"],
      ]);
      expect(refusalOf(yield* Effect.flip(settled(max, [managerStep])))).toBe(
        "approval.no-approver",
      );
      expect(refusalOf(yield* Effect.flip(settled(sam, [head])))).toBe("approval.no-approver");
    }),
  );

  it.effect("leaves whoever asks out of an escalation, and it out when nobody is left", () =>
    Effect.gen(function* () {
      const after = Duration.days(1);
      const steps = yield* settled(sam, [
        { ...managerStep, escalation: { after, to: [max, sam] } },
        { ...managerStep, escalation: { after, to: [sam] } },
      ]);
      expect(Array.map(steps, ({ escalation }) => Option.map(escalation, ({ to }) => to))).toEqual([
        Option.some([max]),
        Option.none(),
      ]);
    }),
  );
});

/** What commands make of Sam's request for the steps given: how it stands, and what happened. */
const deciding = Effect.fnUntraced(function* (
  policySteps: ReadonlyArray<ApprovalPolicy.Step>,
  commands: ReadonlyArray<Requests.Command>,
) {
  const start = new ApprovalRequest.Request({
    id: requestId,
    companyId: company,
    document: order("A"),
    attributes: {},
    requestedBy: sam,
    requestedAt: at,
    policyId: ApprovalPolicy.PolicyId.make("0190a6e4-1c2d-7abc-8def-0000000000d2"),
    rule: "all",
    allowsSelfApproval: false,
    steps: yield* settled(sam, policySteps),
    currentStep: 0,
    status: "pending",
    history: [
      {
        action: "requested",
        by: sam,
        at,
        step: Option.none(),
        onBehalfOf: [],
        to: [],
        comment: Option.none(),
      },
    ],
    audit: yield* Audit.created.pipe(Actor.withActor(Actor.system("test"))),
  });
  const { state, events } = yield* Effect.reduce(
    commands,
    () => ({
      state: Requests.entity.toInstance(start, tenant),
      events: Array.empty<string>(),
    }),
    (current, command) =>
      Effect.map(
        Aggregate.decide(Requests.aggregate, requestId, command, Option.some(current.state), {
          at,
          actor: Option.some("test"),
          tenant: Option.some<string>(tenant),
        }),
        (decision) =>
          Decision.isUnchanged(decision)
            ? current
            : {
                state: decision.state,
                events: Array.appendAll(
                  current.events,
                  Array.map(decision.events, ({ _tag }) => _tag),
                ),
              },
      ),
  );
  const request = Requests.entity.fromInstance(state, 2n);

  return { request, events };
});

const nobody = { comment: Option.none(), delegators: [] };
const approvedBy = (by: Account.Account, delegators: ReadonlyArray<Account.Account> = []) =>
  new Requests.Answer({ by, at, outcome: "approved", ...nobody, delegators });
const passedOn = (from: Account.Account, to: Account.Account) =>
  new Requests.Reassign({ by: from, at, from, to, comment: Option.none() });

describe("a request", () => {
  const board = step("Board", "all", ["kim", "lee"]);

  it.effect("is approved once every step is, by approvers and those who stand in for them", () =>
    Effect.gen(function* () {
      const { request, events } = yield* deciding(
        [board, managerStep],
        [approvedBy(lee), passedOn(kim, max), approvedBy(max), approvedBy(max, [kim])],
      );
      expect(request.status).toBe("approved");
      expect(ApprovalRequest.waitingOn(request)).toEqual([]);
      expect(Array.map(request.history, ({ action, by }) => `${action} ${by.id}`)).toEqual([
        "requested sam",
        "approved lee",
        "reassigned kim",
        "approved max",
        "approved max",
      ]);
      expect(events).toEqual([
        "approval.given",
        "approval.reassigned",
        "approval.given",
        "approval.step-approved",
        "approval.given",
        "approval.approved",
      ]);
    }),
  );

  it.effect("waits for an escalation's approvers too, and for any one of them", () =>
    Effect.gen(function* () {
      const late = { ...board, escalation: { after: Duration.days(1), to: [max] } } as const;
      const escalate = new Requests.Escalate({ at, step: 0 });
      const waiting = yield* deciding([late], [escalate, escalate]);
      expect(ApprovalRequest.waitingOn(waiting.request)).toEqual([kim, lee, max]);
      expect(waiting.events).toEqual(["approval.escalated"]);
      const { request } = yield* deciding([late], [escalate, approvedBy(max)]);
      expect(request.status).toBe("approved");
      const over = yield* deciding([late], [new Requests.Withdraw({ by: sam, at }), escalate]);
      expect([over.request.status, over.events]).toEqual(["withdrawn", ["approval.withdrawn"]]);
    }),
  );

  it.effect("ends at one rejection, and refuses who it does not wait for", () =>
    Effect.gen(function* () {
      const rejected = new Requests.Answer({ by: kim, at, outcome: "rejected", ...nobody });
      const { request, events } = yield* deciding([board], [rejected]);
      expect([request.status, events]).toEqual(["rejected", ["approval.rejected"]]);
      const refused = (...commands: ReadonlyArray<Requests.Command>) =>
        Effect.map(Effect.flip(deciding([board], commands)), refusalOf);
      expect(yield* refused(rejected, approvedBy(lee))).toBe("InvalidTransition");
      expect(yield* refused(approvedBy(max))).toBe("approval.not-approver");
      expect(yield* refused(approvedBy(sam, [kim]))).toBe("approval.self-approval");
      expect(yield* refused(passedOn(max, lee))).toBe("approval.not-approver");
      expect(yield* refused(passedOn(kim, lee))).toBe("approval.already-approver");
      expect(yield* refused(passedOn(kim, sam))).toBe("approval.self-approval");
    }),
  );
});
