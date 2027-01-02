/**
 * The employment contract service, which a provider implements: starts, varies
 * and ends contracts, and says which terms applied on which days.
 *
 * See {@link EmploymentContracts} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import * as CalendarDate from "../CalendarDate.js";
import type { CallContext, CommandError, Crud } from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Provider from "../Provider.js";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Employee from "./Employee.js";
import * as EmploymentContract from "./EmploymentContract.js";

/** What a caller may do with contracts. */
export type Verb = "start" | "read" | "list" | "vary" | "end" | "archive" | "restore";

/**
 * The actions this service authorises, on `EmploymentContract::"<id>"`, for
 * the host's `AuthorizationModel`. Whoever may read a contract sees what the
 * employee is paid, which `employee:read` does not show.
 */
export const actions: Authorization.Catalogue<"employment-contract", Verb> =
  Authorization.catalogue({
    resource: "employment-contract",
    entityType: EmploymentContract.ENTITY,
    verbs: ["start", "read", "list", "vary", "end", "archive", "restore"],
  });

/** What a command gives. */
type Changed = Effect.Effect<
  EmploymentContract.EmploymentContract,
  CommandError | BizError.BusinessRuleViolation,
  CallContext
>;

/** What reading terms fails with. */
type ReadError =
  | BizError.Forbidden
  | BizError.Unavailable
  | BizError.NotFound
  | BizError.ValidationError;

/** What a provider keeps and answers. */
interface Stored extends Omit<
  Crud<
    EmploymentContract.EmploymentContract,
    EmploymentContract.EmploymentContractId,
    EmploymentContract.ContractQuery
  >,
  "archive" | "restore"
> {
  /**
   * Starts an employee's contract, on a day on which the company employs them
   * (`hr.contract-outside-employment`). One who has another contract on any of
   * its days is refused (`hr.contract-overlap`).
   */
  readonly start: (input: EmploymentContract.StartInput) => Changed;
  /**
   * Changes the terms from a day that the contract covers
   * (`hr.contract-not-in-force`), past or to come. What a later variation
   * changed stays as that one has it, and the rest changes after it too. An
   * earlier mistake is put right by varying it again from the same day.
   */
  readonly vary: (
    id: EmploymentContract.EmploymentContractId,
    input: EmploymentContract.VaryInput,
    version?: number,
  ) => Changed;
  /**
   * Gives a contract its last day, or another one. Nothing need be called when
   * the employment itself ends: a contract covers no day after that.
   */
  readonly end: (
    id: EmploymentContract.EmploymentContractId,
    input: EmploymentContract.EndInput,
    version?: number,
  ) => Changed;
  /** Takes back a contract's last day. It is refused when another has started since (`hr.contract-overlap`). */
  readonly reopen: (id: EmploymentContract.EmploymentContractId, version?: number) => Changed;
  /** Archives a contract that should not have been: it covers no day any more. */
  readonly archive: (id: EmploymentContract.EmploymentContractId, version?: number) => Changed;
  /** Restores an archived contract, unless another covers one of its days by now (`hr.contract-overlap`). */
  readonly restore: (id: EmploymentContract.EmploymentContractId, version?: number) => Changed;
  /**
   * The terms of some employees over some days, for pay and leave to be worked
   * out by: a segment for each run of days on which they were the same, by
   * employee, in the order asked for, and then by day. Days on which somebody
   * was not employed, or had no contract, are in no segment. It takes
   * `employment-contract:list`.
   */
  readonly between: (
    input: EmploymentContract.BetweenInput,
  ) => Effect.Effect<ReadonlyArray<EmploymentContract.Segment>, ReadError, CallContext>;
}

/** The contract service's methods. */
export interface Service extends Stored {
  /**
   * The terms an employee was, is or will be employed on, on a day, as they
   * are known now. It takes `employment-contract:list`.
   */
  readonly asOf: (
    employeeId: Employee.EmployeeId,
    day: CalendarDate.CalendarDate,
  ) => Effect.Effect<Option.Option<EmploymentContract.Terms>, ReadError, CallContext>;
}

/**
 * The {@link EmploymentContracts} service.
 *
 * @example
 * ```ts
 * import * as EmploymentContracts from "@thomasfosterau/effect-biz/hr/EmploymentContracts";
 *
 * console.log(EmploymentContracts.actions.action("vary")); // "employment-contract:vary"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class EmploymentContracts extends Context.Service<EmploymentContracts, Service>()(
  "@effect-biz/hr/EmploymentContracts/EmploymentContracts",
) {}

/** What a provider writes of {@link EmploymentContracts}. */
export type Implementation = Provider.Methods<Stored>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      start: Effect.fn("EmploymentContracts.start")(function* (raw) {
        const input = yield* validated(EmploymentContract.StartInput, raw);
        yield* authorize("start", "*");
        return yield* provider.start(input);
      }),
      vary: Effect.fn("EmploymentContracts.vary")(function* (id, raw, version) {
        const input = yield* validated(EmploymentContract.VaryInput, raw);
        yield* authorize("vary", id);
        return yield* provider.vary(id, input, version);
      }),
      end: Effect.fn("EmploymentContracts.end")(function* (id, raw, version) {
        const input = yield* validated(EmploymentContract.EndInput, raw);
        yield* authorize("end", id);
        return yield* provider.end(id, input, version);
      }),
      reopen: Effect.fn("EmploymentContracts.reopen")(function* (id, version) {
        yield* authorize("end", id);
        return yield* provider.reopen(id, version);
      }),
      between: Effect.fn("EmploymentContracts.between")(function* (raw) {
        const input = yield* validated(EmploymentContract.BetweenInput, raw);
        yield* authorize("list", "*");
        return yield* provider.between(input);
      }),
      asOf: Effect.fn("EmploymentContracts.asOf")(function* (employeeId, day) {
        const input = yield* validated(EmploymentContract.BetweenInput, {
          employeeIds: [employeeId],
          days: { from: day, to: day },
        });
        yield* authorize("list", "*");
        const segments = yield* provider.between(input);

        return Option.map(Array.head(segments), ({ terms }) => terms);
      }),
      archive: Effect.fn("EmploymentContracts.archive")(function* (id, version) {
        yield* authorize("archive", id);
        return yield* provider.archive(id, version);
      }),
      restore: Effect.fn("EmploymentContracts.restore")(function* (id, version) {
        yield* authorize("restore", id);
        return yield* provider.restore(id, version);
      }),
      get: Effect.fn("EmploymentContracts.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("EmploymentContracts.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
    };
  });
