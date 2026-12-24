/** How every suite of this module runs over each store it is given. */
import { layer } from "@effect/vitest";
import type * as Repository from "@thomasfosterau/effect-biz/Repository";
import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import type * as Auth from "@thomasfosterau/effect-auth";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import { inCompany, type Services, servicesOver, type Stores, storesMemory } from "./fixtures.ts";

/** Where a run of the suites keeps its data, and what skips a case when that is not there. */
export interface Storage<E> {
  readonly name: string;
  readonly stores: Layer.Layer<Stores, E>;
  readonly guard?: (ctx: { readonly skip: (note?: string) => void }) => Effect.Effect<void>;
}

/** The suites' data in memory. */
export const memory: Storage<never> = { name: "in memory", stores: storesMemory };

/** What a case runs with: the services, who asks, and for which company. */
export type Needs =
  | Services
  | Repository.WriteContext
  | Auth.Authorizer.CurrentPrincipal
  | Tenancy.CompanyContext;

/** Registers a suite's cases over one storage, each with a store and a company of its own. */
export const suite = <Failure>(
  title: string,
  { name, stores, guard = () => Effect.void }: Storage<Failure>,
  register: (
    test: <Refusal>(label: string, run: () => Effect.Effect<void, Refusal, Needs>) => void,
  ) => void,
): void =>
  layer(servicesOver(stores), { buildPerTest: true })(`${title}, ${name}`, (it) =>
    register((label, run) =>
      it.effect(label, (ctx) => Effect.andThen(guard(ctx), inCompany(Effect.suspend(run)))),
    ),
  );
