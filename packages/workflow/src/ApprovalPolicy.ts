/**
 * The approval policy model: which documents of a company need approval, and
 * whose.
 *
 * A {@link Policy} is for one type of document. Its {@link Rule}s are read in
 * order, and the first that fits a document says who approves it, step by
 * step. It is written only through `./ApprovalPolicies`.
 *
 * See {@link ruleFor} for an example.
 *
 * @module
 */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Arr from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Duration from "effect/Duration";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Account from "./Account.js";

/** The kind of entity a policy is: what errors and events name. */
export const ENTITY = "ApprovalPolicy";

/** A policy's id. */
export const PolicyId = Id.make("ApprovalPolicyId");

/** A policy's id. */
export type PolicyId = typeof PolicyId.Type;

/** Text that is not blank and has no space around it. */
const Text = Schema.Trimmed.check(Schema.isNonEmpty());

/** What a module says of a document for its policy's rules to read. */
export const Attributes = Schema.Struct({
  /** What the document is worth, in its own currency. */
  amount: Schema.optionalKey(Money.Money),
  /** The department it is for. */
  department: Schema.optionalKey(Text),
  /** The cost centre it is charged to. */
  costCentre: Schema.optionalKey(Text),
  /** The roles of whoever asks. */
  requesterRoles: Schema.optionalKey(Schema.Array(Text)),
  /** The product categories on its lines. */
  categories: Schema.optionalKey(Schema.Array(Text)),
});

/** What a module says of a document. */
export type Attributes = typeof Attributes.Type;

/** An amount's bounds, in one currency; an amount in any other is outside them. */
const AmountRange = Schema.Struct({
  /** The currency of both bounds. */
  currency: Currency.CurrencyCode,
  /** The least amount inside. */
  from: Schema.optionalKey(Decimal.Decimal),
  /** The least amount that is too much. */
  below: Schema.optionalKey(Decimal.Decimal),
}).check(
  Schema.makeFilter(
    ({ from, below }: { readonly from?: Decimal.Decimal; readonly below?: Decimal.Decimal }) =>
      from === undefined || below === undefined || BigDecimal.isLessThan(from, below),
    {
      identifier: "AmountRange_ordered",
      title: "Ordered range",
      description: "A range whose `from` is less than its `below`",
      expected: "a range whose `from` is less than its `below`",
    },
  ),
);

/** What a rule asks of a document. All must hold, and any one value of a list will do. */
export const Conditions = Schema.Struct({
  /** Its amount is within these bounds. A credit counts by its size, whatever its sign. */
  amount: Schema.optionalKey(AmountRange),
  /** It is for one of these departments. */
  departments: Schema.optionalKey(Schema.NonEmptyArray(Text)),
  /** It is charged to one of these cost centres. */
  costCentres: Schema.optionalKey(Schema.NonEmptyArray(Text)),
  /** Whoever asks has one of these roles. */
  requesterRoles: Schema.optionalKey(Schema.NonEmptyArray(Text)),
  /** One of its lines is in one of these product categories. */
  categories: Schema.optionalKey(Schema.NonEmptyArray(Text)),
});

/** What a rule asks of a document. */
export type Conditions = typeof Conditions.Type;

/** How many of a step's approvers have to agree. */
export const Mode = Schema.Literals(["any", "all"]);

/** How many of a step's approvers have to agree. */
export type Mode = typeof Mode.Type;

/** Who approves a step: named accounts, or whoever the `./OrgChart` says when approval is asked for. */
export const Approvers = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("accounts"),
    /** Whether one of them is enough. */
    mode: Mode,
    accounts: Account.Accounts,
  }),
  /** The manager of whoever asks. */
  Schema.Struct({ kind: Schema.Literal("manager") }),
  /** The head of the document's department; the head's manager when the head asks. */
  Schema.Struct({ kind: Schema.Literal("department-head") }),
]);

/** Who approves a step. */
export type Approvers = typeof Approvers.Type;

/** What happens to a step that waits too long. */
export const Escalation = Schema.Struct({
  /** How long after the step began. */
  after: Schema.DurationFromMillis.check(
    Schema.makeFilter(
      (after: Duration.Duration) =>
        Duration.isFinite(after) && Duration.isGreaterThan(after, Duration.zero),
      {
        identifier: "Escalation_after",
        title: "Escalation time",
        description: "A time that comes",
        expected: "a time that comes",
      },
    ),
  ),
  /** Who may approve it then, beside those it waits for. Any one of them is enough. */
  to: Account.Accounts,
});

/** What happens to a step that waits too long. */
export type Escalation = typeof Escalation.Type;

/** One of the approvals a rule asks for; each begins when the one before it is given. */
export const Step = Schema.Struct({
  /** What it is called. */
  name: Text,
  /** Who gives it. */
  approvers: Approvers,
  /** What happens when they take too long: nothing by default. */
  escalation: Schema.optionalKey(Escalation),
});

/** One of the approvals a rule asks for. */
export type Step = typeof Step.Type;

/** A rule of a policy. */
export const Rule = Schema.Struct({
  /** What it is called, once in its policy. */
  name: Text,
  /** The documents it is for: every one by default. */
  when: Schema.optionalKey(Conditions),
  /** The approvals it asks for, first to last. With none, the document is approved at once. */
  steps: Schema.Array(Step),
});

/** A rule of a policy. */
export type Rule = typeof Rule.Type;

/** A policy's rules, first to last. */
export const Rules = Schema.NonEmptyArray(Rule).check(
  Schema.makeFilter(
    (rules: ReadonlyArray<Rule>) =>
      Arr.dedupe(Arr.map(rules, ({ name }) => name)).length === rules.length,
    {
      identifier: "Rules_distinct",
      title: "Distinct rules",
      description: "Rules whose names differ",
      expected: "rules whose names differ",
    },
  ),
);

/** A policy's rules, first to last. */
export type Rules = typeof Rules.Type;

/** Who approves a company's documents of one type. */
export class Policy extends Schema.Class<Policy, { readonly brand: unique symbol }>(
  "@effect-biz/workflow/ApprovalPolicy/Policy",
)({
  /** Its id. */
  id: PolicyId,
  /** The company whose documents they are. */
  companyId: Tenancy.CompanyId,
  /** The type of document, as its module names it: `"PurchaseOrder"`. */
  documentType: Schema.NonEmptyString,
  /** Its rules, first to last. The first that fits a document is the only one that counts. */
  rules: Rules,
  /** Whether whoever asks for an approval may also give it. */
  allowsSelfApproval: Schema.Boolean,
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** What creating a policy takes. */
export const CreateInput = Schema.Struct({
  /** The type of document it is for. */
  documentType: Schema.NonEmptyString,
  /** Its rules, first to last. */
  rules: Rules,
  /** Whether whoever asks for an approval may also give it: not by default. */
  allowsSelfApproval: Schema.optionalKey(Schema.Boolean),
});

/** What creating a policy takes. */
export type CreateInput = typeof CreateInput.Type;

/** What updating a policy takes. What is left out stays. */
export const UpdateInput = Schema.Struct({
  /** All its rules, first to last. */
  rules: Schema.optionalKey(Rules),
  /** Whether whoever asks for an approval may also give it. */
  allowsSelfApproval: Schema.optionalKey(Schema.Boolean),
});

/** What updating a policy takes. */
export type UpdateInput = typeof UpdateInput.Type;

/** Whether an amount is within a rule's bounds. */
const isWithin = (
  { currency, from, below }: typeof AmountRange.Type,
  amount: Money.Money,
): boolean => {
  const size = BigDecimal.abs(amount.amount);
  return (
    amount.currency === currency &&
    (from === undefined || BigDecimal.isGreaterThanOrEqualTo(size, from)) &&
    (below === undefined || BigDecimal.isLessThan(size, below))
  );
};

/** Whether a rule asks nothing of an attribute, or a document has one of the values it asks for. */
const hasOne = (wanted: Option.Option<ReadonlyArray<string>>, had: ReadonlyArray<string>) =>
  Option.match(wanted, {
    onNone: () => true,
    onSome: (values) => Arr.some(had, (value) => values.includes(value)),
  });

const given = Option.fromUndefinedOr;

const fits = (when: Conditions, attributes: Attributes): boolean =>
  Option.match(given(when.amount), {
    onNone: () => true,
    onSome: (range) => Option.exists(given(attributes.amount), (amount) => isWithin(range, amount)),
  }) &&
  hasOne(given(when.departments), Arr.fromNullishOr(attributes.department)) &&
  hasOne(given(when.costCentres), Arr.fromNullishOr(attributes.costCentre)) &&
  hasOne(given(when.requesterRoles), attributes.requesterRoles ?? []) &&
  hasOne(given(when.categories), attributes.categories ?? []);

/**
 * The rule that says who approves a document: the first whose conditions all
 * hold. A document without an attribute does not fit a rule that asks for it.
 *
 * @example
 * ```ts
 * import { Option } from "effect";
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as Money from "@thomasfosterau/effect-biz/Money";
 * import * as ApprovalPolicy from "@thomasfosterau/effect-biz-workflow/ApprovalPolicy";
 *
 * const AUD = Currency.make("AUD");
 * const rules: ReadonlyArray<ApprovalPolicy.Rule> = [
 *   { name: "small", when: { amount: { currency: AUD, below: Decimal.make("500") } }, steps: [] },
 *   { name: "rest", steps: [{ name: "Manager", approvers: { kind: "manager" } }] },
 * ];
 *
 * const nameFor = (amount: string) =>
 *   Option.map(
 *     ApprovalPolicy.ruleFor(rules, { amount: Money.make(Decimal.make(amount), AUD) }),
 *     ({ name }) => name,
 *   );
 * console.log(nameFor("499.99"), nameFor("500")); // Some("small") Some("rest")
 * ```
 */
export const ruleFor = (rules: ReadonlyArray<Rule>, attributes: Attributes): Option.Option<Rule> =>
  Arr.findFirst(rules, ({ when = {} }) => fits(when, attributes));
