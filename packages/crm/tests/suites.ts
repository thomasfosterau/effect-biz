/** How every suite of this package runs over each store it is given. */
import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import { type Stores, servicesOver, storesMemory } from "./fixtures.ts";

/** Where a run of the suites keeps its data, and what skips a case when that is not there. */
export interface Storage<E> {
  readonly name: string;
  readonly stores: Layer.Layer<Stores, E>;
  readonly guard?: (ctx: { readonly skip: (note?: string) => void }) => Effect.Effect<void>;
}

/** The suites' data in memory. */
export const memory: Storage<never> = { name: "in memory", stores: storesMemory };

type Services = Layer.Success<ReturnType<typeof servicesOver>>;

/** Registers a suite's cases over one storage, each with a store of its own. */
export const suite = <Failure>(
  title: string,
  { name, stores, guard = () => Effect.void }: Storage<Failure>,
  register: (
    test: <Refusal>(label: string, run: () => Effect.Effect<void, Refusal, Services>) => void,
  ) => void,
): void =>
  layer(servicesOver(stores), { buildPerTest: true })(`${title}, ${name}`, (it) =>
    register((label, run) =>
      it.effect(label, (ctx) => Effect.andThen(guard(ctx), Effect.suspend(run))),
    ),
  );
