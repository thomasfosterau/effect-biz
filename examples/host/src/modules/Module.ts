/** What a module adds to the files that gather them all: `Access.ts`, `Events.ts` and `Seed.ts`. */
import type * as LookUp from "@thomasfosterau/effect-biz-orm/LookUp";
import type * as AuditTrail from "@thomasfosterau/effect-biz/AuditTrail";
import type * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import type * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import type * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import type * as Account from "@thomasfosterau/effect-biz/ledger/Account";
import type * as AccountMapping from "@thomasfosterau/effect-biz/ledger/AccountMapping";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";

/** What one module adds. `R` is what its subscribers need. */
interface Module<R> {
  /** Every action it has. Admins may take them all. */
  readonly catalogues: ReadonlyArray<Authorization.Declared>;
  /** Those that staff may take too. */
  readonly staff: ReadonlyArray<string>;
  /** What the system does for it, and the actions that each needs: what reads other modules, and its subscribers. */
  readonly systems: ReadonlyArray<LookUp.LookUp>;
  /** The events that the audit trail keeps. */
  readonly trail: ReadonlyArray<AuditTrail.Tracked>;
  /** What it does about events, in no order: each is delivered to on its own. */
  readonly subscribers: Effect.Effect<ReadonlyArray<Subscriber.Subscriber>, never, R>;
  /** What each demo company numbers, and how. */
  readonly numbered: ReadonlyArray<readonly [NumberSequence.DocumentType, string]>;
  /** The documents that wait for a manager. */
  readonly approved: ReadonlyArray<string>;
  /** What it adds to the demo chart of accounts. */
  readonly accounts: ReadonlyArray<Account.CreateInput>;
  /** Which accounts it posts to, by purpose. */
  readonly mapped: ReadonlyArray<readonly [purpose: AccountMapping.Purpose, code: string]>;
}

/** What a module adds, with nothing for what it leaves out. */
export const make = <R = never>(module: Partial<Module<R>>): Module<R> => ({
  catalogues: [],
  staff: [],
  systems: [],
  trail: [],
  subscribers: Effect.succeed([]),
  numbered: [],
  approved: [],
  accounts: [],
  mapped: [],
  ...module,
});

/** Every action of some catalogues. */
export const every = (catalogues: ReadonlyArray<Authorization.Declared>): ReadonlyArray<string> =>
  Array.flatMap(catalogues, ({ ids }): ReadonlyArray<string> => ids);
