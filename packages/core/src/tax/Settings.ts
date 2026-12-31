/**
 * How a company works out tax: whether it rounds the tax of each line or of
 * the document, and which code a line gets that names none.
 *
 * See {@link codeFor} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import type * as BizError from "../BizError.js";
import * as Id from "../Id.js";
import * as Tenancy from "../Tenancy.js";
import { violation } from "./internal/rules.js";
import * as TaxCode from "./TaxCode.js";

/** The entity kind of a company's settings in events, errors and policies. */
export const ENTITY = "TaxSettings";

/** The id of a company's settings. */
export const SettingsId = Id.make("TaxSettingsId");

/** The id of a company's settings. */
export type SettingsId = typeof SettingsId.Type;

/**
 * What tax is rounded for: each `line`, or the `document`, where the lines of
 * one code are taxed together and the odd cents go to the lines.
 */
export const Basis = Schema.Literals(["line", "document"]);

/** What tax is rounded for. */
export type Basis = typeof Basis.Type;

const Text = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(200));

/** The code of the lines that a rule is for: every one of its use, unless it has conditions. */
export const Rule = Schema.Struct({
  /** Whether it is for sales or purchases. */
  use: TaxCode.Use,
  /** The tax category that a line has to have. */
  category: Schema.optionalKey(Text),
  /** The tax treatment that the customer or supplier has to have, from their profile. */
  treatment: Schema.optionalKey(Text),
  /** The tax code. */
  taxCodeId: TaxCode.TaxCodeId,
});

/** The code of the lines that a rule is for. */
export type Rule = typeof Rule.Type;

const Rules = Schema.Array(Rule).check(Schema.isMaxLength(1000));

/** How a company works out tax. */
export class Settings extends Schema.Class<Settings, { readonly brand: unique symbol }>(
  "@effect-biz/tax/Settings/Settings",
)({
  /** Its id. */
  id: SettingsId,
  /** The company, which has one of these. */
  companyId: Tenancy.CompanyId,
  /** What tax is rounded for. */
  basis: Basis,
  /** Which code a line gets that names none. */
  rules: Rules,
  /** Who changed it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/** What a company that has set nothing has: the tax of a document is rounded, and no line gets a code. */
export const unset: Pick<Settings, "basis" | "rules"> = { basis: "document", rules: [] };

/** What to set; what is left out stays as it is. */
export const ConfigureInput = Schema.Struct({
  /** What tax is rounded for. */
  basis: Schema.optionalKey(Basis),
  /** Every rule: they take the place of those there are. */
  rules: Schema.optionalKey(Rules),
});

/** What to set. */
export type ConfigureInput = typeof ConfigureInput.Type;

/** Whether two rules are for the same lines. */
const isSameScope = (left: Rule, right: Rule): boolean =>
  left.use === right.use && left.category === right.category && left.treatment === right.treatment;

/**
 * Refuses rules that give a code which is not the company's, is archived or
 * is for the other use, and two rules that are for the same lines.
 */
export const checkRules = (
  rules: ReadonlyArray<Rule>,
  /** The company's codes. */
  codes: ReadonlyArray<TaxCode.TaxCode>,
): Result.Result<void, BizError.BusinessRuleViolation> => {
  const wrong = Array.findFirst(
    rules,
    (rule) =>
      !Array.some(
        codes,
        (code) => code.id === rule.taxCodeId && code.use === rule.use && !Audit.isArchived(code),
      ),
  );
  if (Option.isSome(wrong)) {
    const { use, taxCodeId } = wrong.value;
    return Result.fail(
      violation("unknown-code", `A rule for ${use} gives a code the company does not have for it`, {
        use,
        taxCodeId,
      }),
    );
  }
  return Array.dedupeWith(rules, isSameScope).length < rules.length
    ? Result.fail(violation("duplicate-rule", "Two rules are for the same lines"))
    : Result.void;
};

/** What is known of a line that names no code. */
export interface Facts {
  /** Whether it is sold or bought. */
  readonly use: TaxCode.Use;
  /** Its tax category. */
  readonly category: Option.Option<string>;
  /** The tax treatment of the customer or supplier. */
  readonly treatment: Option.Option<string>;
}

const meets = (condition: Option.Option<string>, value: Option.Option<string>): boolean =>
  Option.match(condition, { onNone: () => true, onSome: (each) => Option.contains(value, each) });

/** The rule with a treatment comes first, and then the one with a category. */
const byPrecedence = O.combine(
  O.mapInput(O.Boolean, ({ treatment }: Rule) => treatment === undefined),
  O.mapInput(O.Boolean, ({ category }: Rule) => category === undefined),
);

/**
 * The code that a company's rules give a line. A rule for the customer's or
 * supplier's treatment is taken before one for the line's category, and one
 * for both before either.
 *
 * @example
 * ```ts
 * import { Option } from "effect";
 * import * as Settings from "@thomasfosterau/effect-biz/tax/Settings";
 * import * as TaxCode from "@thomasfosterau/effect-biz/tax/TaxCode";
 *
 * const gst = TaxCode.TaxCodeId.make("0190a6e4-1c2d-7abc-8def-000000000001");
 * const free = TaxCode.TaxCodeId.make("0190a6e4-1c2d-7abc-8def-000000000002");
 * const rules = [
 *   { use: "sales", taxCodeId: gst },
 *   { use: "sales", category: "fresh-food", taxCodeId: free },
 * ] as const;
 *
 * const code = Settings.codeFor(rules, {
 *   use: "sales",
 *   category: Option.some("fresh-food"),
 *   treatment: Option.none(),
 * });
 * console.log(Option.contains(code, free)); // true
 * ```
 */
export const codeFor = (
  rules: ReadonlyArray<Rule>,
  { use, category, treatment }: Facts,
): Option.Option<TaxCode.TaxCodeId> =>
  Option.map(
    Array.head(
      Array.sort(
        Array.filter(
          rules,
          (rule) =>
            rule.use === use &&
            meets(Option.fromUndefinedOr(rule.category), category) &&
            meets(Option.fromUndefinedOr(rule.treatment), treatment),
        ),
        byPrecedence,
      ),
    ),
    ({ taxCodeId }) => taxCodeId,
  );
