/** How other modules ask for their documents to be approved. */
import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import { expect } from "vite-plus/test";
import { fieldsOf } from "../../src/internal/copying.ts";
import { approving } from "../../src/workflow/internal/asking.ts";
import * as ApprovalRequest from "../../src/workflow/ApprovalRequest.ts";
import * as Approvals from "../../src/workflow/Approvals.ts";
import { implementationOf, sampleOf, StandIn } from "../provider.fixtures.ts";
import { as } from "./fixtures.ts";

const services = Layer.effect(
  Approvals.Approvals,
  implementationOf<Approvals.Implementation>("Approvals"),
).pipe(Layer.provideMerge(StandIn.layer));

layer(services, { buildPerTest: true })("asking for an approval", (it) => {
  it.effect("waits for a request unless it needed nobody, and takes back only what waits", () =>
    Effect.gen(function* () {
      const { asked, answer } = yield* StandIn;
      const { ask, withdraw } = yield* approving;
      const sample = fieldsOf(yield* sampleOf(ApprovalRequest.Request));
      const askOnce = (status: ApprovalRequest.Status, comment?: string) =>
        Effect.andThen(
          Ref.set(answer, new ApprovalRequest.Request({ ...sample, status })),
          ask("Order", "1", {}, comment),
        );
      expect(yield* askOnce("approved")).toEqual(Option.none());
      const waiting = yield* askOnce("pending", "Urgent");
      expect(waiting).toEqual(
        Option.some({
          requestId: sample.id,
          at: sample.requestedAt,
          by: sample.requestedBy.id,
        }),
      );
      yield* withdraw(Option.none());
      expect(yield* Ref.get(asked)).toEqual(["Approvals.request", "Approvals.request"]);
      yield* withdraw(waiting);
      expect(yield* Ref.get(asked)).toContain("Approvals.withdraw");
    }).pipe(as("ana")),
  );
});
