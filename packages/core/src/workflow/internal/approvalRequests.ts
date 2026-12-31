import * as BizError from "../../BizError.js";
import * as Entity from "../../Entity.js";
import * as Decision from "@thomasfosterau/effect-domain/Decision";
import * as Type from "@thomasfosterau/effect-domain/Type";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Account from "../Account.js";
import * as ApprovalEvent from "../ApprovalEvent.js";
import * as ApprovalRequest from "../ApprovalRequest.js";
import { refuse } from "./service.js";

/** A request as an effect-domain type and aggregate, with the events its commands record. */
export const entity = Entity.make(ApprovalRequest.ENTITY, ApprovalRequest.Request, {
  events: [
    ApprovalEvent.Given,
    ApprovalEvent.StepApproved,
    ApprovalEvent.Approved,
    ApprovalEvent.Rejected,
    ApprovalEvent.Withdrawn,
    ApprovalEvent.Escalated,
    ApprovalEvent.Reassigned,
  ],
});

/** Who the workflow acts as when nobody does. */
export const system: Account.Account = { type: "System", id: "approvals" };

/** What every command says: who gives it, and when. */
const signed = { by: Account.Account, at: Schema.DateTimeUtc };

const comment = Schema.Option(Schema.String);

/** Answers the current step, for the caller and for whoever delegated to them. */
export class Answer extends Schema.TaggedClass<Answer, { readonly brand: unique symbol }>()(
  "AnswerApprovalRequest",
  {
    ...signed,
    outcome: ApprovalRequest.Outcome,
    /** Those who have delegated to the caller. */
    delegators: Schema.Array(Account.Account),
    comment,
  },
) {}

export class Withdraw extends Schema.TaggedClass<Withdraw, { readonly brand: unique symbol }>()(
  "WithdrawApprovalRequest",
  signed,
) {}

/** Gives an approver's part of the current step to somebody else. */
export class Reassign extends Schema.TaggedClass<Reassign, { readonly brand: unique symbol }>()(
  "ReassignApprovalRequest",
  { ...signed, from: Account.Account, to: Account.Account, comment },
) {}

/** Lets others approve a step that took too long; one that is settled by then changes nothing. */
export class Escalate extends Schema.TaggedClass<Escalate, { readonly brand: unique symbol }>()(
  "EscalateApprovalRequest",
  { at: Schema.DateTimeUtc, step: Schema.Int },
) {}

/** Any of a request's own commands. */
export type Command = Answer | Withdraw | Reassign | Escalate;

/** An entry of a request's history; what is left out is nothing. */
export const entry = (
  required: Pick<ApprovalRequest.Entry, "action" | "at" | "by">,
  rest: Partial<ApprovalRequest.Entry> = {},
): ApprovalRequest.Entry => ({
  step: Option.none(),
  onBehalfOf: [],
  to: [],
  comment: Option.none(),
  ...rest,
  ...required,
});

/** Somebody a step waits for. */
export const assign = (approver: Account.Account, isEscalation = false) => ({
  approver,
  original: Option.none<Account.Account>(),
  isEscalation,
  answer: Option.none<ApprovalRequest.Answer>(),
});

const isApproved = ({ answer }: ApprovalRequest.Assignment): boolean =>
  Option.exists(answer, ({ outcome }) => outcome === "approved");

/** Whether a step has the approvals it needs: any one escalation approver's is enough. */
const isSettled = ({ mode, assignments }: ApprovalRequest.Step): boolean => {
  const asked = Array.filter(assignments, ({ isEscalation }) => !isEscalation);
  return (
    Array.some(assignments, (each) => each.isEscalation && isApproved(each)) ||
    (mode === "any" ? Array.some(asked, isApproved) : Array.every(asked, isApproved))
  );
};

type Fields = Pick<
  ApprovalRequest.Request,
  | "companyId"
  | "document"
  | "requestedBy"
  | "allowsSelfApproval"
  | "steps"
  | "currentStep"
  | "status"
  | "history"
>;

const named = (
  requestId: ApprovalRequest.RequestId,
  { companyId, document }: Pick<Fields, "companyId" | "document">,
) => ({ requestId, companyId, document });

/** The step a pending request is at, or a refusal of the command for one that is decided. */
const stepOf = (id: string, { status, steps, currentStep }: Fields, command: string) =>
  Effect.fromOption(Option.filter(Array.get(steps, currentStep), () => status === "pending")).pipe(
    Effect.mapError(
      () =>
        new BizError.InvalidTransition({
          entity: ApprovalRequest.ENTITY,
          id,
          from: status,
          command,
        }),
    ),
  );

const withStep = ({ steps, currentStep }: Fields, step: ApprovalRequest.Step) =>
  Array.map(steps, (each, index) => (index === currentStep ? step : each));

const isOpen = ({ answer }: ApprovalRequest.Assignment) => Option.isNone(answer);

const accountsOf = Array.map(({ approver }: ApprovalRequest.Assignment) => approver);

/** A request's aggregate, deciding every command of `./Approvals`. */
export const aggregate = entity.aggregate
  .handles(Answer, (request, { by, at, outcome, delegators, comment: said }, { id }) =>
    Effect.gen(function* () {
      const { fields } = request;
      const step = yield* stepOf(id, fields, outcome === "approved" ? "approve" : "reject");
      const isTheirs = (each: ApprovalRequest.Assignment) =>
        isOpen(each) && Array.contains([by, ...delegators], each.approver);
      const theirs = accountsOf(Array.filter(step.assignments, isTheirs));
      if (!Array.isReadonlyArrayNonEmpty(theirs)) {
        return yield* refuse("approval.not-approver", "The request does not wait for this account");
      }
      if (!fields.allowsSelfApproval && Equal.equals(by, fields.requestedBy)) {
        return yield* refuse(
          "approval.self-approval",
          "Whoever asked for the approval may not answer it",
        );
      }

      const answered = {
        ...step,
        assignments: Array.map(step.assignments, (each) =>
          isTheirs(each) ? { ...each, answer: Option.some({ outcome, by, at }) } : each,
        ),
      };
      const { currentStep } = fields;
      const history = Array.append(
        fields.history,
        entry(
          { action: outcome, at, by },
          {
            step: Option.some(currentStep),
            onBehalfOf: Array.dedupe(
              Array.filter(theirs, (approver) => !Equal.equals(approver, by)),
            ),
            comment: said,
          },
        ),
      );
      const next = { steps: withStep(fields, answered), history };
      const about = { ...named(id, fields), step: currentStep };
      if (outcome === "rejected") {
        return Decision.accept(Type.patch(request, { ...next, status: outcome }), [
          ApprovalEvent.Rejected.happened(about),
        ]);
      }
      const given = ApprovalEvent.Given.happened(about);
      if (!isSettled(answered)) {
        return Decision.accept(Type.patch(request, next), [given]);
      }
      return Option.match(Array.get(fields.steps, currentStep + 1), {
        onNone: () =>
          Decision.accept(Type.patch(request, { ...next, status: outcome }), [
            given,
            ApprovalEvent.Approved.happened({
              ...named(id, fields),
              step: Option.some(currentStep),
            }),
          ]),
        onSome: ({ assignments }) =>
          Decision.accept(Type.patch(request, { ...next, currentStep: currentStep + 1 }), [
            given,
            ApprovalEvent.StepApproved.happened({ ...about, to: accountsOf(assignments) }),
          ]),
      });
    }),
  )
  .handles(Withdraw, (request, { by, at }, { id }) =>
    Effect.gen(function* () {
      const { fields } = request;
      yield* stepOf(id, fields, "withdraw");

      const step = fields.currentStep;
      return Decision.accept(
        Type.patch(request, {
          status: "withdrawn",
          history: Array.append(
            fields.history,
            entry({ action: "withdrawn", at, by }, { step: Option.some(step) }),
          ),
        }),
        [ApprovalEvent.Withdrawn.happened({ ...named(id, fields), step })],
      );
    }),
  )
  .handles(Reassign, (request, { by, at, from, to, comment: said }, { id }) =>
    Effect.gen(function* () {
      const { fields } = request;
      const step = yield* stepOf(id, fields, "reassign");
      const isFrom = (each: ApprovalRequest.Assignment) =>
        isOpen(each) && Equal.equals(each.approver, from);
      if (!Array.some(step.assignments, isFrom)) {
        return yield* refuse("approval.not-approver", "The request does not wait for this account");
      }
      if (Array.contains(accountsOf(step.assignments), to)) {
        return yield* refuse("approval.already-approver", "The step has this approver already");
      }
      if (!fields.allowsSelfApproval && Equal.equals(to, fields.requestedBy)) {
        return yield* refuse(
          "approval.self-approval",
          "Whoever asked for the approval may not answer it",
        );
      }

      const assignments = Array.map(step.assignments, (each) =>
        isFrom(each)
          ? { ...each, approver: to, original: Option.orElseSome(each.original, () => from) }
          : each,
      );
      const { currentStep } = fields;
      return Decision.accept(
        Type.patch(request, {
          steps: withStep(fields, { ...step, assignments }),
          history: Array.append(
            fields.history,
            entry(
              { action: "reassigned", at, by },
              { step: Option.some(currentStep), onBehalfOf: [from], to: [to], comment: said },
            ),
          ),
        }),
        [
          ApprovalEvent.Reassigned.happened({
            ...named(id, fields),
            step: currentStep,
            to: [to],
          }),
        ],
      );
    }),
  )
  .handles(Escalate, (request, { at, step: index }, { id }) => {
    const { fields } = request;
    const due = Option.filter(
      Array.get(fields.steps, index),
      ({ isEscalated }) =>
        fields.status === "pending" && fields.currentStep === index && !isEscalated,
    );
    return Effect.succeed(
      Option.match(
        Option.flatMap(due, (step) => Option.map(step.escalation, ({ to }) => ({ step, to }))),
        {
          onNone: () => Decision.unchanged,
          onSome: ({ step, to }) =>
            Decision.accept(
              Type.patch(request, {
                steps: withStep(fields, {
                  ...step,
                  isEscalated: true,
                  assignments: [
                    ...step.assignments,
                    ...Array.map(to, (account) => assign(account, true)),
                  ],
                }),
                history: Array.append(
                  fields.history,
                  entry({ action: "escalated", at, by: system }, { step: Option.some(index), to }),
                ),
              }),
              [ApprovalEvent.Escalated.happened({ ...named(id, fields), step: index, to })],
            ),
        },
      ),
    );
  });
