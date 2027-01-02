import { layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { expect } from "vite-plus/test";
import * as ApprovalPolicies from "@thomasfosterau/effect-biz/workflow/ApprovalPolicies";
import * as ApprovalRequest from "@thomasfosterau/effect-biz/workflow/ApprovalRequest";
import * as Approvals from "@thomasfosterau/effect-biz/workflow/Approvals";
import type * as Delegation from "@thomasfosterau/effect-biz/workflow/Delegation";
import * as Delegations from "@thomasfosterau/effect-biz/workflow/Delegations";
import {
  approve,
  as,
  aud,
  company,
  inbox,
  managerStep,
  order,
  otherTenant,
  policyOf,
  refusal,
  servicesOver,
  step,
  stepsFor,
  story,
  submit,
  type Stores,
  takeEvents,
  user,
} from "./approvalFixtures.ts";

/** Where a run of the suite keeps its data, and what skips a case when that is not there. */
export interface Storage<Beneath, E> {
  readonly name: string;
  readonly stores: Layer.Layer<Stores | Beneath, E>;
  readonly guard?: (ctx: {
    readonly skip: (note?: string) => void;
  }) => Effect.Effect<void, never, Beneath>;
}

const typesOf = Array.map(({ type }: { readonly type: string }) => type);

const { Approvals: Service } = Approvals;

/** What every store does. */
export const approvalsSuite = <Beneath, E>({
  name,
  stores,
  guard = () => Effect.void,
}: Storage<Beneath, E>) =>
  layer(servicesOver(stores), { buildPerTest: true })(`approvals ${name}`, (it) => {
    const test = <
      A,
      F,
      R extends Layer.Success<ReturnType<typeof servicesOver<Beneath, E, never>>>,
    >(
      label: string,
      run: () => Effect.Effect<A, F, R>,
    ) => it.effect(label, (ctx) => Effect.andThen(guard(ctx), Effect.suspend(run)));

    test("keeps one policy for a company's documents of a type", () =>
      Effect.gen(function* () {
        const policies = yield* ApprovalPolicies.ApprovalPolicies;
        const first = yield* stepsFor(managerStep);
        expect(yield* refusal(stepsFor())).toBe("approval.policy-exists");
        const changed = yield* policies
          .update(first.id, { allowsSelfApproval: true })
          .pipe(as("ana"));
        expect(changed.rules).toEqual(first.rules);
        yield* policies.update(first.id, { allowsSelfApproval: true }).pipe(as("ana"));
        yield* policies.archive(first.id, 2).pipe(as("ana"));
        expect(yield* refusal(submit("sam", "A"))).toBe("approval.no-policy");
        const second = yield* stepsFor();
        expect(yield* refusal(policies.restore(first.id).pipe(as("ana")))).toBe(
          "approval.policy-exists",
        );
        yield* policies.archive(second.id).pipe(as("ana"));
        yield* policies.restore(first.id).pipe(as("ana"));
        const { items } = yield* policies.find({ eq: { companyId: company } }).pipe(as("ana"));
        expect(Array.map(items, ({ id }) => id)).toEqual([first.id]);
        expect(yield* policies.get(first.id).pipe(as("ana"))).toEqual(items[0]);
        expect(yield* refusal(policies.get(first.id).pipe(as("sam")))).toBe("Forbidden");
        expect(typesOf(yield* takeEvents())).toHaveLength(6);
      }));

    test("approves at once what its policy asks nobody about, and nothing it has no rule for", () =>
      Effect.gen(function* () {
        yield* policyOf([
          {
            name: "small",
            when: { amount: { currency: aud("0").currency, below: aud("500").amount } },
            steps: [],
          },
          { name: "sales", when: { departments: ["sales"] }, steps: [managerStep] },
        ]);
        yield* takeEvents();
        const small = yield* submit("sam", "A", { amount: aud("499.99") });
        expect([small.status, small.rule]).toEqual(["approved", "small"]);
        expect(story(small)).toEqual(["requested by sam", "approved-automatically by approvals"]);
        expect(typesOf(yield* takeEvents())).toEqual(["approval.requested", "approval.approved"]);
        expect(yield* refusal(submit("sam", "B", { amount: aud("500") }))).toBe("approval.no-rule");
        const large = yield* submit("sam", "B", { amount: aud("500"), department: "sales" });
        expect(large.status).toBe("pending");
      }));

    test("goes through every step, and waits for all of a group", () =>
      Effect.gen(function* () {
        yield* stepsFor(
          managerStep,
          step("Board", "all", ["lee", "max"]),
          step("Any", "any", ["ana", "lee"]),
        );
        yield* takeEvents();
        const { id } = yield* submit("sam", "A");
        expect([yield* inbox("kim"), yield* inbox("lee")]).toEqual([["A"], []]);
        expect(yield* refusal(approve("lee", id))).toBe("approval.not-approver");
        yield* approve("kim", id, "Fine by me.");
        expect([yield* inbox("kim"), yield* inbox("lee")]).toEqual([[], ["A"]]);
        yield* approve("lee", id);
        expect([yield* inbox("lee"), yield* inbox("max")]).toEqual([[], ["A"]]);
        expect(yield* refusal(approve("lee", id))).toBe("approval.not-approver");
        yield* approve("max", id);
        const done = yield* approve("lee", id);
        expect(done.status).toBe("approved");
        expect(yield* inbox("ana")).toEqual([]);
        expect(yield* refusal(approve("ana", id))).toBe("InvalidTransition");
        const { items } = yield* Service.use((_) => _.find({ document: order("A") })).pipe(
          as("sam"),
        );
        expect(items).toEqual([done]);
        expect(story(done)).toEqual([
          "requested by sam",
          "approved by kim at 0",
          "approved by lee at 1",
          "approved by max at 1",
          "approved by lee at 2",
        ]);
        expect(done.history[1]?.comment).toEqual(Option.some("Fine by me."));
        const events = yield* takeEvents();
        expect(typesOf(events)).toEqual([
          "approval.requested",
          "approval.given",
          "approval.step-approved",
          "approval.given",
          "approval.given",
          "approval.step-approved",
          "approval.given",
          "approval.approved",
        ]);
        expect(events[2]?.payload).toEqual({
          requestId: id,
          companyId: company,
          document: order("A"),
          step: 0,
          to: [user("lee"), user("max")],
        });
      }));

    test("lets nobody approve what they asked for, unless the policy does", () =>
      Effect.gen(function* () {
        const { id: policyId } = yield* stepsFor(step("Board", "all", ["sam", "lee"]));
        const board = yield* submit("sam", "A");
        expect(ApprovalRequest.waitingOn(board)).toEqual([user("lee")]);
        // Lee's delegate may not be Sam either.
        yield* Delegations.Delegations.use((_) => _.create({ to: user("sam") })).pipe(as("lee"));
        expect(yield* refusal(approve("sam", board.id))).toBe("approval.self-approval");
        expect(
          yield* refusal(
            Service.use((_) => _.reassign(board.id, { from: user("lee"), to: user("sam") })).pipe(
              as("lee"),
            ),
          ),
        ).toBe("approval.self-approval");

        const policies = yield* ApprovalPolicies.ApprovalPolicies;
        const only = [{ name: "all", steps: [step("Sam", "any", ["sam"])] }] as const;
        yield* policies.update(policyId, { rules: only }).pipe(as("ana"));
        expect(yield* refusal(submit("sam", "B"))).toBe("approval.no-approver");
        yield* policies.update(policyId, { allowsSelfApproval: true }).pipe(as("ana"));
        const own = yield* submit("sam", "B");
        expect((yield* approve("sam", own.id)).status).toBe("approved");
      }));

    test("asks a department's head, and the head's manager when the head asks", () =>
      Effect.gen(function* () {
        yield* stepsFor({ name: "Head", approvers: { kind: "department-head" } });
        const waits = (by: string, id: string, department: string) =>
          Effect.map(submit(by, id, { department }), ApprovalRequest.waitingOn);
        expect(yield* waits("sam", "A", "sales")).toEqual([user("kim")]);
        expect(yield* waits("kim", "B", "sales")).toEqual([user("max")]);
        expect(yield* refusal(submit("sam", "C", { department: "legal" }))).toBe(
          "approval.no-approver",
        );
        expect(yield* refusal(submit("sam", "C"))).toBe("approval.no-approver");
      }));

    test("lets a delegate answer while the delegation holds, and says for whom", () =>
      Effect.gen(function* () {
        const delegations = yield* Delegations.Delegations;
        const now = yield* DateTime.now;
        yield* stepsFor(managerStep);
        const { id } = yield* submit("sam", "A");
        yield* delegations
          .create({ to: user("lee"), startsAt: DateTime.add(now, { days: 1 }) })
          .pipe(as("kim"));
        yield* delegations.create({ to: user("max") }).pipe(as("lee"));
        expect(yield* inbox("lee")).toEqual([]);
        const { id: held } = yield* delegations
          .create({
            to: user("lee"),
            startsAt: DateTime.subtract(now, { days: 1 }),
            endsAt: DateTime.add(now, { days: 1 }),
          })
          .pipe(as("kim"));
        expect(yield* inbox("lee")).toEqual(["A"]);
        // What is delegated to Lee, Lee has not delegated to Max.
        expect(yield* refusal(approve("max", id))).toBe("approval.not-approver");
        expect(yield* refusal(delegations.end(held).pipe(as("lee")))).toBe("Forbidden");
        yield* delegations.end(held).pipe(as("kim"));
        expect(yield* refusal(approve("lee", id))).toBe("approval.not-approver");
        expect((yield* delegations.end(held).pipe(as("kim"))).audit.version).toBe(2);

        const forKim = { from: user("kim"), to: user("lee") };
        expect(yield* refusal(delegations.create(forKim).pipe(as("sam")))).toBe("Forbidden");
        yield* delegations.create(forKim).pipe(as("ana"));
        const done = yield* approve("lee", id);
        expect(story(done)).toEqual(["requested by sam", "approved by lee at 0 for kim"]);
        const { items } = yield* delegations
          .find({ from: user("kim"), sort: [{ field: "startsAt" }] })
          .pipe(as("ana"));
        expect(items).toHaveLength(3);
        const wrong = (input: Delegation.CreateInput) =>
          refusal(delegations.create(input).pipe(as("kim")));
        expect(yield* wrong({ to: user("kim") })).toBe("ValidationError");
        expect(yield* wrong({ to: user("lee"), startsAt: now, endsAt: now })).toBe(
          "ValidationError",
        );
      }));

    test("reassigns an approver's part, and keeps whose it was", () =>
      Effect.gen(function* () {
        yield* stepsFor(step("Board", "all", ["kim", "lee"]));
        const { id } = yield* submit("sam", "A");
        const move = (by: string, from: string, to: string) =>
          Service.use((_) =>
            _.reassign(id, { from: user(from), to: user(to), comment: "On leave." }),
          ).pipe(as(by));
        expect(yield* refusal(move("sam", "kim", "max"))).toBe("Forbidden");
        expect(yield* refusal(move("max", "max", "ana"))).toBe("approval.not-approver");
        expect(yield* refusal(move("kim", "kim", "lee"))).toBe("approval.already-approver");
        yield* move("kim", "kim", "max");
        const moved = yield* move("ana", "max", "ana");
        expect(moved.steps[0]?.assignments[0]).toMatchObject({
          approver: user("ana"),
          original: Option.some(user("kim")),
        });
        expect(yield* inbox("kim")).toEqual([]);
        yield* approve("ana", id);
        const done = yield* approve("lee", id);
        expect(story(done)).toEqual([
          "requested by sam",
          "reassigned by kim at 0 for kim to max",
          "reassigned by ana at 0 for max to ana",
          "approved by ana at 0",
          "approved by lee at 0",
        ]);
      }));

    test("ends at one rejection, or when it is withdrawn, and may be asked again", () =>
      Effect.gen(function* () {
        yield* stepsFor(step("Board", "all", ["kim", "lee"]), managerStep);
        const { id } = yield* submit("sam", "A");
        expect(yield* refusal(submit("sam", "A"))).toBe("approval.already-pending");
        const reject = Service.use((_) => _.reject(id, { reason: "Too dear." }));
        expect(yield* refusal(reject.pipe(as("max")))).toBe("approval.not-approver");
        const { status, history } = yield* reject.pipe(as("lee"));
        expect([status, history[1]?.comment]).toEqual(["rejected", Option.some("Too dear.")]);
        expect(yield* inbox("kim")).toEqual([]);
        const again = yield* submit("sam", "A");
        const withdraw = Service.use((_) => _.withdraw(again.id));
        expect(yield* refusal(withdraw.pipe(as("kim")))).toBe("Forbidden");
        expect((yield* withdraw.pipe(as("sam"))).status).toBe("withdrawn");
        expect(yield* refusal(withdraw.pipe(as("ana")))).toBe("InvalidTransition");
        yield* submit("sam", "B");
        const { items } = yield* Service.use((_) =>
          _.find({ requestedBy: user("sam"), in: { status: ["rejected", "withdrawn"] } }),
        ).pipe(as("sam"));
        expect(items).toHaveLength(2);
        expect(typesOf(yield* takeEvents())).toEqual(
          expect.arrayContaining(["approval.rejected", "approval.withdrawn"]),
        );
      }));

    test("refuses a stale decision, and shows another tenant nothing", () =>
      Effect.gen(function* () {
        yield* stepsFor(step("Board", "all", ["kim", "lee"]));
        const { id } = yield* submit("sam", "A");
        yield* approve("lee", id);
        expect(yield* refusal(Service.use((_) => _.approve(id, {}, 1)).pipe(as("kim")))).toBe(
          "ConcurrencyConflict",
        );
        expect(yield* refusal(Service.use((_) => _.get(id)).pipe(as("kim", otherTenant)))).toBe(
          "NotFound",
        );
        const { items } = yield* Service.use((_) => _.pending()).pipe(as("kim", otherTenant));
        expect(items).toEqual([]);
        expect(yield* Service.use((_) => _.get(id)).pipe(as("kim"))).toMatchObject({
          status: "pending",
        });
      }));
  });
