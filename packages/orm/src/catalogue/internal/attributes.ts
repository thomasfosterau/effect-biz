/** What `Attributes` does, over the stores. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Attribute from "@thomasfosterau/effect-biz/catalogue/Attribute";
import * as AttributeEvent from "@thomasfosterau/effect-biz/catalogue/AttributeEvent";
import * as Attributes from "@thomasfosterau/effect-biz/catalogue/Attributes";
import { lifecycle, lifecycleTools, patched } from "@thomasfosterau/effect-biz/ProviderInternal";
import { violation } from "@thomasfosterau/effect-biz/catalogue/ProviderInternal";
import { CatalogueStores } from "./stores.js";

const dependencies = Effect.all(
  {
    repository: CatalogueStores.from("attributes"),
    tools: lifecycleTools,
  },
  { concurrency: 1 },
);

const serviceOf = ({
  repository,
  tools,
}: Effect.Success<typeof dependencies>): Attributes.Implementation => {
  const { transact, insert, change, generate, ...common } = lifecycle(tools, {
    entity: Attribute.ENTITY,
    repository,
    events: AttributeEvent,
    payload: ({ id }: Attribute.Attribute) => ({ attributeId: id }),
  });

  return {
    ...common,
    create: Effect.fnUntraced(function* (input) {
      const id = yield* generate(Attribute.AttributeId);
      return yield* transact(
        Effect.flatMap(Audit.created, (audit) =>
          insert(new Attribute.Attribute({ ...input, id, audit })),
        ),
      );
    }),
    update: Effect.fnUntraced(function* (id, input, version) {
      return yield* change(id, Option.fromUndefinedOr(version), (attribute) =>
        Array.every(attribute.values, ({ code }) =>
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

/** What `Attributes` calls. */
export const attributes = Effect.map(dependencies, serviceOf);
