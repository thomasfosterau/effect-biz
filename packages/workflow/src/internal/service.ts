/** What every service of this package is built with. */
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as Entity from "@thomasfosterau/effect-biz/Entity";
import * as Page from "@thomasfosterau/effect-biz/Page";
import type * as Repository from "@thomasfosterau/effect-biz/Repository";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Account from "../Account.js";

/** A repository of an entity's rows, its own commands included. */
export type PortOf<E> =
  E extends Entity.Entity<infer A, infer K, infer T, infer Event>
    ? Omit<Repository.Port<A, K>, keyof Entity.Repository<A, K, T, Event>> &
        Entity.Repository<A, K, T, Event>
    : never;

/** Checks a command's input against its schema, for a caller the types did not hold. */
export const validated = <A>(schema: Schema.Codec<A, unknown>, input: A) =>
  BizError.decodeUnknown(Schema.toType(schema))(input);

/** Asks an authorizer for one of a catalogue's actions on an entity of its type. */
export const authorizing =
  <Resource extends string, Verb extends string>(
    authorizer: Auth.Authorizer.Authorizer["Service"],
    { action, entityType }: Authorization.Catalogue<Resource, Verb>,
  ) =>
  (verb: Verb, id: string) =>
    Effect.provideService(
      Authorization.authorize(action(verb), Auth.Entity.ref(entityType, id)),
      Auth.Authorizer.Authorizer,
      authorizer,
    );

/** The account whose call it is. */
export const caller = Effect.map(
  Effect.service(Auth.Authorizer.CurrentPrincipal),
  ({ type, id }): Account.Account => ({ type, id }),
);

/** Whether a condition holds of its value, or was not given. */
export const holds = <A>(condition: Option.Option<A>, test: (value: A) => boolean): boolean =>
  Option.match(condition, { onNone: () => true, onSome: test });

/** Refuses with a rule's code and reason. */
export const refuse = (code: string, reason: string) =>
  Effect.fail(new BizError.BusinessRuleViolation({ code, reason }));

/** Every item of a paged read, however many pages it takes. */
export const everyPage = <A, E, R>(
  read: (request: Page.Request) => Effect.Effect<Page.Page<A>, E, R>,
  request: Page.Request = { limit: Page.maxLimit },
): Effect.Effect<ReadonlyArray<A>, E, R> =>
  Effect.flatMap(read(request), ({ items, nextCursor }) =>
    Option.match(nextCursor, {
      onNone: () => Effect.succeed(items),
      onSome: (cursor) =>
        Effect.map(everyPage(read, { ...request, cursor }), Arr.prependAll(items)),
    }),
  );
