/**
 * The attribute service: what variants differ in, and the values allowed.
 *
 * Each command validates its input, asks effect-auth's `Authorizer` (one of
 * {@link actions}), and commits its change and its event (`./AttributeEvent`) in
 * one unit of work.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as Parties from "@thomasfosterau/effect-biz-party/Parties";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Attribute from "./Attribute.js";
import * as AttributeEvent from "./AttributeEvent.js";
import * as AttributeRepository from "./AttributeRepository.js";
import { violation } from "./internal/products.js";

import {
  type Crud,
  crud,
  patched,
  toolkit,
  validated,
  type Verb,
  verbs,
} from "./internal/service.js";

/** The actions this service authorises, on `Attribute::"<id>"` or `Attribute::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"attribute", Verb> = Authorization.catalogue({
  resource: "attribute",
  entityType: Attribute.ENTITY,
  verbs,
});

/** The attribute service's shape. */
export interface Service extends Crud<Attribute.Attribute, Attribute.AttributeId> {
  /** Creates an attribute with its values. */
  readonly create: (
    input: Attribute.CreateInput,
  ) => Effect.Effect<
    Attribute.Attribute,
    Exclude<Parties.CommandError, BizError.NotFound | BizError.InvalidTransition>,
    Parties.CallContext
  >;
  /** Renames the attribute or its values, adds values or reorders them. One left out is refused (`catalogue.value-removed`): variants name it. */
  readonly update: (
    id: Attribute.AttributeId,
    input: Attribute.UpdateInput,
    version?: number,
  ) => Effect.Effect<
    Attribute.Attribute,
    Parties.CommandError | BizError.BusinessRuleViolation,
    Parties.CallContext
  >;
}

/**
 * The attribute service.
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Attributes extends Context.Service<Attributes, Service>()(
  "@effect-biz-catalogue/Attributes/Attributes",
) {}

const dependencies = Effect.all(
  {
    repository: Effect.service(AttributeRepository.AttributeRepository),
    tools: toolkit,
  },
  { concurrency: 1 },
);

const serviceOf = ({ repository, tools }: Effect.Success<typeof dependencies>): Service => {
  const { authorize, transact, insert, change, generate, ...common } = crud(tools, {
    entity: Attribute.ENTITY,
    actions,
    repository,
    events: AttributeEvent,
    payload: ({ id }: Attribute.Attribute) => ({ attributeId: id }),
  });

  return {
    ...common,
    create: Effect.fn("Attributes.create")(function* (raw) {
      const input = yield* validated(Attribute.CreateInput, raw);
      yield* authorize("create", "*");
      const id = yield* generate(Attribute.AttributeId);
      return yield* transact(
        Effect.flatMap(Audit.created, (audit) =>
          insert(new Attribute.Attribute({ ...input, id, audit })),
        ),
      );
    }),
    update: Effect.fn("Attributes.update")(function* (id, raw, version) {
      const input = yield* validated(Attribute.UpdateInput, raw);
      yield* authorize("update", id);
      return yield* change(id, Option.fromUndefinedOr(version), (attribute) =>
        Arr.every(attribute.values, ({ code }) =>
          Option.isSome(Attribute.valueOf({ values: input.values ?? attribute.values }, code)),
        )
          ? Effect.succeed(new Attribute.Attribute(patched(attribute, input)))
          : Effect.fail(
              violation("value-removed", "A value is not removed: products' variants name it"),
            ),
      );
    }),
  };
};

/**
 * The {@link Attributes} service.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Auth from "@thomasfosterau/effect-auth";
 * import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
 * import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
 * import * as Id from "@thomasfosterau/effect-biz/Id";
 * import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
 * import * as AttributeRepository from "@thomasfosterau/effect-biz-catalogue/AttributeRepository";
 * import * as Attributes from "@thomasfosterau/effect-biz-catalogue/Attributes";
 *
 * const program = Effect.gen(function* () {
 *   const attributes = yield* Attributes.Attributes;
 *   const size = yield* attributes.create({
 *     name: "Size",
 *     values: [{ code: "S", name: "Small" }, { code: "L", name: "Large" }],
 *   });
 *   return size.values.length;
 * });
 *
 * const layer = Attributes.layer.pipe(
 *   Layer.provide([
 *     AttributeRepository.layerMemory,
 *     UnitOfWork.layerMemory,
 *     EventRecorder.layer.pipe(Layer.provide(Outbox.layerMemory)),
 *     Authorization.layerPermissive, // allows everything: give your own policies instead
 *   ]),
 *   Layer.provide(Id.layer),
 * );
 *
 * Effect.runPromise(
 *   program.pipe(
 *     Effect.provide(layer),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *     Authorization.withActor(),
 *     Auth.System.provide("example"),
 *   ),
 * ).then(console.log); // 2
 * ```
 */
export const layer: Layer.Layer<
  Attributes,
  never,
  Effect.Services<typeof dependencies>
> = Layer.effect(Attributes, Effect.map(dependencies, serviceOf));
