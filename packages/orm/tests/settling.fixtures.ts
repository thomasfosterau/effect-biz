/** Stands in for what settles the dimensions of documents. Unless a case says otherwise, it changes nothing. */
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as DimensionSet from "@thomasfosterau/effect-biz/DimensionSet";
import * as DocumentDimensions from "@thomasfosterau/effect-biz/DocumentDimensions";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";

const passing: DocumentDimensions.Service = {
  settle: ({ lines }) => Effect.succeed(Array.map(lines, ({ dimensions }) => dimensions)),
};

const Rules = Context.Reference<DocumentDimensions.Service>("test/Settling/Rules", {
  defaultValue: () => passing,
});

/** Provide it beneath the services of a suite. */
export const layer: Layer.Layer<never> = Layer.succeed(DocumentDimensions.DocumentDimensions, {
  settle: (request) => Effect.flatMap(Rules, ({ settle }) => settle(request)),
});

/** The cost centre that {@link settled} gives. */
export const head = DimensionSet.ValueId.make("0190a6e4-1c2d-7abc-8def-0000000000c1");

const giveHead = (line: DocumentDimensions.Line) =>
  line.isSettled === true ? line.dimensions : { "cost-centre": head, ...line.dimensions };

/**
 * Runs a call for a company that gives every line {@link head} where it has
 * no cost centre of its own, and answers what was asked meanwhile.
 */
export const settled = <A, E, R>(call: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const asked = yield* Ref.make<ReadonlyArray<DocumentDimensions.Request>>([]);
    const result = yield* Effect.provideService(call, Rules, {
      settle: (request) =>
        Effect.as(Ref.update(asked, Array.append(request)), Array.map(request.lines, giveHead)),
    });

    return { result, asked: yield* Ref.get(asked) };
  });

/** Runs a call for a company that refuses every document. */
export const refused = <A, E, R>(
  call: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | BizError.BusinessRuleViolation, R> =>
  Effect.provideService(call, Rules, {
    settle: () =>
      Effect.fail(
        new BizError.BusinessRuleViolation({
          code: "dimensions.required",
          reason: "A line needs a cost centre",
          details: Option.none(),
        }),
      ),
  });
