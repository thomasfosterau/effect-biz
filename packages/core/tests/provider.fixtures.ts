import * as Arbitrary from "effect/Arbitrary";
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HttpApi from "effect/http-api/HttpApi";
import type * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import type * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Ref from "effect/Ref";
import type * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

/** A module's services over a stand-in provider: what core promises whatever is beneath it. */

/** What the stand-in was asked, what its last call was given, and what it answers. */
export class StandIn extends Context.Service<
  StandIn,
  {
    readonly asked: Ref.Ref<ReadonlyArray<string>>;
    /** The arguments of the last method asked. */
    readonly given: Ref.Ref<ReadonlyArray<unknown>>;
    readonly answer: Ref.Ref<unknown>;
  }
>()("test/StandIn") {
  /** Has every method answer this from now on. */
  static readonly answering = (answer: unknown) =>
    StandIn.use((standIn) => Ref.set(standIn.answer, answer));
  static readonly layer = Layer.effect(
    StandIn,
    Effect.all(
      {
        asked: Ref.make<ReadonlyArray<string>>([]),
        given: Ref.make<ReadonlyArray<unknown>>([]),
        answer: Ref.make<unknown>(null),
      },
      { concurrency: 1 },
    ),
  );
}

/**
 * An implementation of a service whose every method gives the answer that a
 * test chose. `effects` names the members that are not functions.
 */
export const implementationOf = <Implementation extends object>(
  service: string,
  effects: ReadonlyArray<string> = [],
): Effect.Effect<Implementation, never, StandIn> =>
  Effect.map(StandIn, ({ asked, given, answer }) => {
    const member = (method: string) => {
      const ask = Effect.andThen(
        Ref.update(asked, Array.append(`${service}.${method}`)),
        Ref.get(answer),
      );
      return Array.contains(effects, method)
        ? ask
        : (...args: ReadonlyArray<unknown>) => Effect.andThen(Ref.set(given, args), ask);
    };
    return new Proxy<Implementation>(Object.create(null), {
      get: (_, method) => member(String(method)),
    });
  });

/**
 * Something small that a schema allows, the same in each run: an order has many fields that a draw may not fit.
 * A bigger one is drawn where nothing small passes, as of what needs one of two optional fields.
 */
export const sampleOf = <A>(schema: Schema.Schema<A>): Effect.Effect<A> => {
  const ofSize = (size: number) =>
    Arbitrary.sampleEffect(Arbitrary.schema(schema), {
      count: 1,
      seed: 7,
      size,
      maxDiscards: 20_000,
    });
  return ofSize(2).pipe(
    Effect.catch(() => ofSize(10)),
    Effect.flatMap((samples) => Effect.fromOption(Array.head(samples))),
    Effect.orDie,
  );
};

const named = Schema.decodeUnknownOption(
  Schema.Struct({ data: Schema.Struct({ id: Schema.String }) }),
);

/** The least that a schema allows, where it demands nothing: a list's filters are any the client names. */
const leastOf = (schema: Schema.Top) =>
  Schema.is(schema)({}) ? Effect.succeed<unknown>({}) : sampleOf(schema);

/** The schema of a list's request, which has a query. */
const Listing = Schema.declare(
  (schema: unknown): schema is Schema.Struct<{ readonly query: Schema.Top }> =>
    Predicate.hasProperty(schema, "fields") && Predicate.hasProperty(schema.fields, "query"),
);

/** A procedure's request: a list's filters may allow nothing to be sorted by, which no sample fits. */
const payloadOf = (schema: Schema.Top) =>
  Schema.is(Listing)(schema)
    ? Effect.all(Record.map(schema.fields, leastOf), { concurrency: 1 })
    : sampleOf(schema);

/** A request of an endpoint, which names its resource by the same id in the path and the body. */
const requestOf = Effect.fnUntraced(function* (endpoint: HttpApiEndpoint.Top) {
  const bodies = Array.flatMap([...endpoint.payload.values()], ({ schemas }) =>
    Array.fromIterable<Schema.Top>(schemas),
  );
  const parts = Record.getSomes({
    params: Option.fromUndefinedOr(endpoint.params),
    payload: Array.head(bodies),
  });
  const request: Record<string, unknown> = yield* Effect.all(Record.map(parts, sampleOf), {
    concurrency: 1,
  });

  return {
    ...request,
    ...(endpoint.query !== undefined && { query: yield* leastOf(endpoint.query) }),
    ...Option.match(named(request["payload"]), {
      onNone: () => ({}),
      onSome: ({ data }) => ({ params: { id: data.id } }),
    }),
    headers: {},
  };
});

const isPage = Schema.is(Schema.Struct({ nextCursor: Schema.Option(Schema.String) }));

/** An answer whose cursor can be put in a link: a draw may be half of a character. */
const linkable = (answer: unknown) =>
  isPage(answer)
    ? { ...answer, nextCursor: Option.map(answer.nextCursor, (cursor) => cursor.toWellFormed()) }
    : answer;

type Call = (request: unknown) => Effect.Effect<unknown, unknown>;

/** Both surfaces of a module, and a typed client of each. */
export interface Surfaces<
  ApiId extends string,
  Groups extends HttpApiGroup.Constraint,
  Rpcs extends Rpc.Any,
> {
  readonly api: HttpApi.HttpApi<ApiId, Groups>;
  readonly rpcs: { readonly requests: ReadonlyMap<string, Rpcs> };
  readonly clients: { readonly http: object; readonly rpc: object };
}

/**
 * Calls everything on both surfaces with a request that its schema allows,
 * where the provider answers with something the schema of the answer allows.
 * Gives the methods the provider was asked for, or why the call failed, by the
 * operation's name. An endpoint that no RPC shares its name with, such as a
 * file's download, is left out.
 */
export const callEverything = Effect.fnUntraced(function* <
  ApiId extends string,
  Groups extends HttpApiGroup.Constraint,
  Rpcs extends Rpc.AnyWithProps,
>({ api, rpcs, clients }: Surfaces<ApiId, Groups, Rpcs>) {
  const { asked, answer } = yield* StandIn;
  const outcomeOf = Effect.fnUntraced(function* (
    success: Schema.Top,
    call: Effect.Effect<unknown, unknown>,
  ) {
    yield* Ref.set(asked, []);
    yield* Ref.set(answer, linkable(yield* sampleOf(success)));
    const exit = yield* Effect.exit(call);
    const methods = (yield* Ref.get(asked)).join(", ");

    return Exit.isSuccess(exit) ? methods : `${methods}: ${Cause.pretty(exit.cause)}`;
  });

  const rpc = yield* Effect.forEach(
    rpcs.requests,
    Effect.fnUntraced(function* ([tag, { payloadSchema, successSchema }]) {
      const call: Call = Reflect.get(clients.rpc, tag);
      return [tag, yield* outcomeOf(successSchema, call(yield* payloadOf(payloadSchema)))] as const;
    }),
    { concurrency: 1 },
  );

  const endpoints = Array.empty<readonly [group: string, endpoint: HttpApiEndpoint.Top]>();
  HttpApi.reflect(api, {
    onGroup: () => undefined,
    onEndpoint: ({ group, endpoint }) => {
      endpoints.push([group.identifier, endpoint]);
    },
  });
  const shared = Array.getSomes(
    Array.map(endpoints, ([group, endpoint]) => {
      const tag = `${group}.${endpoint.identifier}`;
      return Option.map(Option.fromUndefinedOr(rpcs.requests.get(tag)), ({ successSchema }) => ({
        tag,
        group,
        endpoint,
        successSchema,
      }));
    }),
  );
  const http = yield* Effect.forEach(
    shared,
    Effect.fnUntraced(function* ({ tag, group, endpoint, successSchema }) {
      const call: Call = Reflect.get(Reflect.get(clients.http, group), endpoint.identifier);
      return [tag, yield* outcomeOf(successSchema, call(yield* requestOf(endpoint)))] as const;
    }),
    { concurrency: 1 },
  );

  return { rpc: Record.fromEntries(rpc), http: Record.fromEntries(http) };
});
