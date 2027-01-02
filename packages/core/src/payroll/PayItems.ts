/**
 * The pay item service, which a provider implements: keeps what each company
 * pays and takes off, and says how its country treats it.
 *
 * See {@link PayItems} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Company from "../Company.js";
import {
  type CallContext,
  type CommandError,
  type Crud,
  guarded,
  type Verb,
  verbs,
} from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Provider from "../Provider.js";
import * as Tenancy from "../Tenancy.js";
import * as PayItem from "./PayItem.js";
import * as PayrollRules from "./PayrollRules.js";

/** What a caller may do with pay items. */
export type { Verb };

/** The actions this service authorises, on `PayItem::"<id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"pay-item", Verb> = Authorization.catalogue({
  resource: "pay-item",
  entityType: PayItem.ENTITY,
  verbs,
});

/** What a command on a pay item fails with. */
export type ChangeError = CommandError | BizError.BusinessRuleViolation;

/** What a provider keeps and answers. */
interface Stored extends Crud<PayItem.PayItem, PayItem.PayItemId> {
  /**
   * Creates a pay item of the current company. A code that another of the
   * company's has, archived or not, is `AlreadyExists`. See
   * `PayItem.checkCalculation` and `PayrollRules.checkCategory` for what is
   * refused.
   */
  readonly create: (
    input: PayItem.CreateInput,
  ) => Effect.Effect<
    PayItem.PayItem,
    ChangeError | BizError.AlreadyExists,
    CallContext | Tenancy.CompanyContext
  >;
  /** Changes a pay item, for what is worked out from now on. Its kind is for good. */
  readonly update: (
    id: PayItem.PayItemId,
    input: PayItem.UpdateInput,
    version?: number,
  ) => Effect.Effect<PayItem.PayItem, ChangeError, CallContext>;
}

/** The pay item service's methods. */
export interface Service extends Stored {
  /**
   * How the rules of the company's country treat an item that is paid on a
   * day. A country without rules is `payroll.no-rules`, and an item that they
   * do not provide for `payroll.untreated`.
   */
  readonly treatment: (
    id: PayItem.PayItemId,
    paidOn: CalendarDate.CalendarDate,
  ) => Effect.Effect<
    PayrollRules.PayItemTreatment,
    | BizError.Forbidden
    | BizError.Unavailable
    | BizError.ValidationError
    | BizError.NotFound
    | BizError.BusinessRuleViolation,
    CallContext
  >;
}

/**
 * The {@link PayItems} service.
 *
 * @example
 * ```ts
 * import * as PayItems from "@thomasfosterau/effect-biz/payroll/PayItems";
 *
 * console.log(PayItems.actions.action("create")); // "pay-item:create"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class PayItems extends Context.Service<PayItems, Service>()(
  "@effect-biz/payroll/PayItems/PayItems",
) {}

/** What a provider writes of {@link PayItems}. */
export type Implementation = Provider.Methods<Stored>;

/** The service over a provider's implementation: it checks the input, the caller and the company's rules first. */
export const make = (
  provider: Implementation,
): Effect.Effect<
  Service,
  never,
  Auth.Authorizer.Authorizer | Company.CompanyRepository | PayrollRules.PayrollRules
> =>
  Effect.gen(function* () {
    const authorize = authorizing(yield* Auth.Authorizer.Authorizer, actions);
    const companies = yield* Company.CompanyRepository;
    const payrollRules = yield* PayrollRules.PayrollRules;

    /** Refuses what an item of a company can't be: the rules are asked only of a category. */
    const check = Effect.fnUntraced(function* (
      companyId: Tenancy.CompanyId,
      { kind, category, calculation }: Pick<PayItem.PayItem, "kind" | "category" | "calculation">,
    ) {
      const { baseCurrency, country } = yield* companies.get(companyId);
      yield* Effect.fromResult(PayItem.checkCalculation({ kind, calculation }, baseCurrency));
      if (Option.isSome(category)) {
        const rules = yield* payrollRules.of(country);
        yield* Effect.fromResult(PayrollRules.checkCategory(rules, kind, category.value));
      }
    });

    return {
      create: Effect.fn("PayItems.create")(function* (raw) {
        const input = yield* validated(PayItem.CreateInput, raw);
        yield* authorize("create", "*");
        yield* check(yield* Tenancy.currentCompany, {
          ...input,
          category: Option.fromUndefinedOr(input.category),
        });
        return yield* provider.create(input);
      }),
      update: Effect.fn("PayItems.update")(function* (id, raw, version) {
        const input = yield* validated(PayItem.UpdateInput, raw);
        yield* authorize("update", id);
        if (input.category !== undefined || input.calculation !== undefined) {
          // Neither the company nor the kind ever changes, so what is checked here is so at the commit.
          const { companyId, kind, calculation } = yield* provider.get(id);
          yield* check(companyId, {
            kind,
            category: input.category ?? Option.none(),
            calculation: input.calculation ?? calculation,
          });
        }
        return yield* provider.update(id, input, version);
      }),
      treatment: Effect.fn("PayItems.treatment")(function* (id, raw) {
        const paidOn = yield* validated(CalendarDate.CalendarDate, raw);
        yield* authorize("read", id);
        const item = yield* provider.get(id);
        const { country } = yield* companies.get(item.companyId);
        const rules = yield* payrollRules.of(country);
        return yield* Effect.fromResult(PayrollRules.treatmentOf(rules, item, paidOn));
      }),
      ...guarded("PayItems", authorize, provider),
    };
  });
