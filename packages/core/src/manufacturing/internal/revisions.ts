/** What is kept in revisions, each in effect from a day: bills of materials and routings. Nothing here reads or writes. */

import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Result from "effect/Result";
import type * as Audit from "../../Audit.js";
import type * as BizError from "../../BizError.js";
import type * as CalendarDate from "../../CalendarDate.js";
import type * as Product from "../../catalogue/Product.js";
import type * as DomainEvent from "../../DomainEvent.js";
import { type Decided, happened } from "../../internal/service.js";
import type * as Tenancy from "../../Tenancy.js";
import { violation } from "./violation.js";

/** One revision of how a company makes a variant. */
export interface Revised extends Audit.Audited {
  readonly companyId: Tenancy.CompanyId;
  readonly variantId: Product.VariantId;
  readonly revision: number;
  readonly status: "draft" | "active" | "obsolete";
  readonly validFrom: Option.Option<CalendarDate.CalendarDate>;
  readonly validUntil: Option.Option<CalendarDate.CalendarDate>;
}

const isOn = ({ status, validFrom, validUntil }: Revised, on: CalendarDate.CalendarDate): boolean =>
  status === "active" &&
  Option.exists(validFrom, (from) => from <= on) &&
  Option.getOrElse(
    Option.map(validUntil, (until) => on <= until),
    () => true,
  );

/** The one that takes over from the other is the greater. */
const Precedence = Order.combine(
  Order.mapInput(Option.makeOrder(Order.String), ({ validFrom }: Revised) => validFrom),
  Order.mapInput(Order.Number, ({ revision }: Revised) => revision),
);

/** Which of one variant's revisions in a company is in effect on a day: the active one that started last. */
export const inEffect = <A extends Revised>(
  revisions: ReadonlyArray<A>,
  on: CalendarDate.CalendarDate,
): Option.Option<A> => {
  const current = Array.filter(revisions, (each) => isOn(each, on));
  return Array.isReadonlyArrayNonEmpty(current)
    ? Option.some(Array.max(current, Precedence))
    : Option.none();
};

type Changes = Partial<Pick<Revised, "status" | "validFrom" | "validUntil">>;

/** What a new revision has of its own. */
export interface Fresh<Id> extends Pick<Revised, "revision" | "audit"> {
  readonly id: Id;
}

/** What the commands that a revision goes through its life by decide. */
export const decisions = <A extends Revised, P>({
  make,
  events,
  payloadOf,
  checkComplete,
}: {
  /** One with some of its fields changed. */
  readonly make: (current: A, changes: Partial<A> | Changes | Fresh<A["id"]>) => A;
  readonly events: {
    readonly [K in "Created" | "Updated" | "Activated" | "Retired"]: DomainEvent.DomainEvent<
      string,
      P,
      unknown
    >;
  };
  readonly payloadOf: (revision: A) => P;
  /** Refuses one that does not say enough to be put into effect. */
  readonly checkComplete: (revision: A) => Result.Result<void, BizError.BusinessRuleViolation>;
}) => {
  const decided = (next: A, event: keyof typeof events): Decided<A> => ({
    next,
    events: [happened(events[event], payloadOf(next))],
  });
  return {
    /** A new draft. */
    drafted: (next: A) => decided(next, "Created"),
    /** A new draft with all that is on another revision but its days. */
    revised: (current: A, fresh: Fresh<A["id"]>) =>
      decided(
        make(make(current, fresh), {
          status: "draft",
          validFrom: Option.none(),
          validUntil: Option.none(),
        }),
        "Created",
      ),
    /** A draft after a change. */
    updated: (current: A, changes: Partial<A>) => decided(make(current, changes), "Updated"),
    /** One that is in effect from a day until another, if there is one. */
    activated: (
      current: A,
      from: CalendarDate.CalendarDate,
      until: Option.Option<CalendarDate.CalendarDate>,
    ): Result.Result<Decided<A>, BizError.BusinessRuleViolation> =>
      Result.flatMap(checkComplete(current), () =>
        Option.exists(until, (last) => last < from)
          ? Result.fail(violation("days", "Its last day is before its first", { from }))
          : Result.succeed(
              decided(
                make(current, {
                  status: "active",
                  validFrom: Option.some(from),
                  validUntil: until,
                }),
                "Activated",
              ),
            ),
      ),
    /** One that is no longer in effect on any day. */
    retired: (current: A) => decided(make(current, { status: "obsolete" }), "Retired"),
  };
};
