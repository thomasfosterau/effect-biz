import { describe, expect, it } from "vite-plus/test";
import * as Option from "effect/Option";
import * as Queue from "../../src/service/Queue.ts";
import * as RoutingRules from "../../src/service/RoutingRules.ts";
import { Turns } from "../../src/service/internal/rules.ts";

const queues = {
  urgent: Queue.QueueId.make("0190a6e4-1c2d-7abc-8def-0000000000a1"),
  billing: Queue.QueueId.make("0190a6e4-1c2d-7abc-8def-0000000000a2"),
  french: Queue.QueueId.make("0190a6e4-1c2d-7abc-8def-0000000000a3"),
  wholesale: Queue.QueueId.make("0190a6e4-1c2d-7abc-8def-0000000000a4"),
  everybody: Queue.QueueId.make("0190a6e4-1c2d-7abc-8def-0000000000a5"),
};

const rule = (name: keyof typeof queues, when: RoutingRules.Conditions) =>
  new RoutingRules.Rule({
    id: RoutingRules.RuleId.make(queues[name].replace(/a(.)$/, "b$1")),
    name,
    when,
    queueId: queues[name],
  });

const rules = [
  rule("urgent", { priorities: ["urgent"], channels: ["phone", "chat"] }),
  rule("billing", { categories: ["Billing", "Refunds"] }),
  rule("french", { languages: ["fr"] }),
  rule("wholesale", { customerGroups: ["wholesale"] }),
];

const plain: RoutingRules.Facts = {
  category: Option.none(),
  channel: "web",
  priority: "normal",
  language: Option.none(),
  customerGroup: Option.none(),
};

describe("which queue a ticket goes to", () => {
  it.each<readonly [string, Partial<RoutingRules.Facts>, keyof typeof queues | "nowhere"]>([
    ["fits none", {}, "nowhere"],
    ["meets every condition", { priority: "urgent", channel: "chat" }, "urgent"],
    ["meets one of two conditions", { priority: "urgent" }, "nowhere"],
    ["fits a later rule", { priority: "urgent", category: Option.some("Refunds") }, "billing"],
    [
      "fits several rules, and the first decides",
      { category: Option.some("Billing"), language: Option.some("fr") },
      "billing",
    ],
    ["has a category in another case", { category: Option.some("billing") }, "nowhere"],
    ["has a dialect of the language", { language: Option.some("FR-ca") }, "french"],
    ["has a language that only starts alike", { language: Option.some("fry") }, "nowhere"],
    ["has a customer in the group", { customerGroup: Option.some("wholesale") }, "wholesale"],
  ])("when it %s", (_, facts, expected) => {
    const routed = (defaultQueueId: Option.Option<Queue.QueueId>) =>
      RoutingRules.queueFor({ rules, defaultQueueId }, { ...plain, ...facts });
    const queueId = expected === "nowhere" ? undefined : queues[expected];
    const named = rules.find((each) => each.name === expected)?.id;
    expect(Option.getOrUndefined(Option.map(routed(Option.none()), (to) => to.queueId))).toBe(
      queueId,
    );
    expect(Option.getOrUndefined(routed(Option.some(queues.everybody)))).toEqual({
      queueId: queueId ?? queues.everybody,
      ruleId: Option.fromUndefinedOr(named),
    });
  });
});

const user = (id: string) => ({ type: "User", id });
const [ana, bo, cy] = [user("ana"), user("bo"), user("cy")];

describe("who a queue gives a ticket to", () => {
  const members = [ana, bo, cy];
  it.each([
    ["by hand", { members, assignment: "by-hand" as const }, Option.some(ana), [], undefined],
    ["the first member first", { members, assignment: "in-turn" as const }, Option.none(), [], ana],
    ["the next in turn", { members, assignment: "in-turn" as const }, Option.some(ana), [], bo],
    [
      "the first after the last",
      { members, assignment: "in-turn" as const },
      Option.some(cy),
      [],
      ana,
    ],
    [
      "the first when the last has left",
      { members: [bo, cy], assignment: "in-turn" as const },
      Option.some(ana),
      [],
      bo,
    ],
    [
      "nobody, without members",
      { members: [], assignment: "in-turn" as const },
      Option.none(),
      [],
      undefined,
    ],
    [
      "the fewest, and of those the next in turn",
      { members, assignment: "fewest-open" as const },
      Option.some(bo),
      [
        { account: ana, open: 1 },
        { account: bo, open: 1 },
        { account: cy, open: 2 },
      ],
      ana,
    ],
    [
      "somebody who has none",
      { members, assignment: "fewest-open" as const },
      Option.none(),
      [
        { account: ana, open: 1 },
        { account: { type: "Bot", id: "bo" }, open: 9 },
        { account: cy, open: 2 },
      ],
      bo,
    ],
  ])("%s", (_, queue, last, loads, expected) => {
    expect(Option.getOrUndefined(Turns.next(queue, last, loads))).toEqual(expected);
  });
});
