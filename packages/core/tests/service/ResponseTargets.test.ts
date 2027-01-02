import { it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { describe, expect } from "vite-plus/test";
import { between, counterexample } from "../../../../tests/properties.ts";
import * as CalendarDate from "../../src/CalendarDate.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import * as BusinessHours from "../../src/service/BusinessHours.ts";
import * as Clocks from "../../src/service/internal/clocks.ts";
import * as ResponseClock from "../../src/service/ResponseClock.ts";
import * as ResponseTargets from "../../src/service/ResponseTargets.ts";

const at = (iso: string) => DateTime.makeUnsafe(iso);
const isoOf = Option.map(DateTime.formatIso);

/** What an option holds, in a case that has made sure of it. */
const held = <A>(option: Option.Option<A>): A =>
  Option.getOrElse(option, () => expect.fail("Nothing is there"));
const date = (iso: string) => CalendarDate.CalendarDate.make(iso);

const opening = (day: number, from = "09:00", to = "17:00") =>
  new BusinessHours.Opening({ day, from, to });

const weekdays = (timeZone: string, holidays: ReadonlyArray<string> = []) =>
  new BusinessHours.Calendar({
    hours: new BusinessHours.BusinessHours({
      timeZone,
      openings: [opening(5), opening(1), opening(2), opening(3), opening(4)],
      holidays: Option.none(),
    }),
    holidays: Array.map(holidays, date),
  });

const sydney = weekdays("Australia/Sydney", ["2026-10-05"]);

describe("business hours", () => {
  it("skip the weekend, a public holiday and the hour that daylight saving takes", () => {
    // Half past four on the Friday before the clocks go forward and Labour Day.
    const due = BusinessHours.after(sydney, at("2026-10-02T06:30:00Z"), BusinessHours.minutes(60));
    // Half past nine on the Tuesday, which is an hour earlier in UTC.
    expect(DateTime.formatIso(due)).toBe("2026-10-05T22:30:00.000Z");
  });

  it("are as long as the day is when the clocks change", () => {
    const hours = new BusinessHours.BusinessHours({
      timeZone: "Australia/Sydney",
      openings: [opening(0, "00:00", "24:00")],
      holidays: Option.none(),
    });
    const calendar = new BusinessHours.Calendar({ hours, holidays: [] });
    const lengthOf = (from: string, to: string) =>
      BusinessHours.between(calendar, at(from), at(to)) / 3_600_000;
    expect(lengthOf("2026-10-03T00:00:00Z", "2026-10-05T00:00:00Z")).toBe(23);
    expect(lengthOf("2026-04-04T00:00:00Z", "2026-04-06T00:00:00Z")).toBe(25);
  });

  it("count a break, and nothing before they open or after they close", () => {
    const hours = new BusinessHours.BusinessHours({
      timeZone: "UTC",
      openings: [opening(1, "13:00", "17:00"), opening(1, "09:00", "12:00")],
      holidays: Option.none(),
    });
    const calendar = new BusinessHours.Calendar({ hours, holidays: [] });
    const due = (from: string, count: number) =>
      DateTime.formatIso(BusinessHours.after(calendar, at(from), BusinessHours.minutes(count)));
    expect(due("2026-07-13T06:00:00Z", 180)).toBe("2026-07-13T12:00:00.000Z");
    expect(due("2026-07-13T11:30:00Z", 60)).toBe("2026-07-13T13:30:00.000Z");
    expect(due("2026-07-13T18:00:00Z", 1)).toBe("2026-07-20T09:01:00.000Z");
  });

  it.effect("have as much time up to a moment as it was worked out from", () =>
    Effect.gen(function* () {
      const found = yield* counterexample(
        Arbitrary.all({
          from: between(1_767_225_600_000, 1_830_297_600_000),
          millis: between(1, 2_000_000_000),
        }),
        ({ from, millis }) => {
          const start = DateTime.toUtc(DateTime.makeUnsafe(from));
          const due = BusinessHours.after(sydney, start, millis);
          return BusinessHours.between(sydney, start, due) === millis;
        },
      );
      expect(found).toEqual(Option.none());
    }),
  );

  it("end, though every day that is known is a holiday", () => {
    const horizon = BusinessHours.horizon(sydney.hours, at("2026-10-02T06:30:00Z"), 60);
    const days = CalendarDate.daysBetween(date("2026-10-01"), horizon);
    const calendar = new BusinessHours.Calendar({
      hours: sydney.hours,
      holidays: Array.makeBy(days + 1, (day) => CalendarDate.addDays(date("2026-10-01"), day)),
    });
    const due = BusinessHours.after(calendar, at("2026-10-02T06:30:00Z"), 1);
    expect(BusinessHours.dateOf(sydney.hours, due) > horizon).toBe(true);
  });
});

const targetId = ResponseClock.TargetId.make("0190a6e4-1c2d-7abc-8def-0000000000f1");

const target = (
  times: Partial<Pick<ResponseTargets.Target, "firstResponse" | "resolution" | "warnBefore">> = {},
) =>
  new ResponseTargets.Target({
    id: targetId,
    name: "Everything",
    when: {},
    firstResponse: Option.some(60),
    resolution: Option.some(240),
    warnBefore: Option.some(15),
    escalateTo: Option.none(),
    ...times,
  });

const calendar = weekdays("UTC");

/** Clocks of a ticket opened at nine on a Monday. */
const opened = (given = target()) =>
  held(Clocks.start({ target: Option.some(given), calendar, at: at("2026-07-13T09:00:00Z") }));

const waiting: Clocks.Step = { isWaiting: true, isAnswered: false, isFinished: false };
const answered: Clocks.Step = { isWaiting: false, isAnswered: true, isFinished: false };
const resolved: Clocks.Step = { isWaiting: false, isAnswered: true, isFinished: true };

const onwards = (clocks: ResponseClock.Clocks, moment: string, step: Clocks.Step) =>
  Clocks.step(clocks, [], at(moment), step);

const resolutionOf = ({ resolution }: ResponseClock.Clocks) => held(resolution);
const answerOf = ({ firstResponse }: ResponseClock.Clocks) => held(firstResponse);

describe("a ticket's clocks", () => {
  it("stop while it waits on the customer, and go on from there when it is opened again", () => {
    const start = opened();
    expect(isoOf(ResponseClock.dueAt(Option.some(start)))).toEqual(
      Option.some("2026-07-13T10:00:00.000Z"),
    );
    const replied = onwards(start, "2026-07-13T09:30:00Z", answered);
    expect(ResponseClock.dueAt(Option.some(replied))).toEqual(Option.none());
    expect(ResponseClock.outcomeOf(answerOf(replied))).toEqual(Option.some("met"));
    // Of the four hours, half an hour is used.
    const back = onwards(replied, "2026-07-14T10:00:00Z", waiting);
    expect(isoOf(resolutionOf(back).dueAt)).toEqual(Option.some("2026-07-14T13:30:00.000Z"));
    const done = onwards(back, "2026-07-14T11:00:00Z", resolved);
    expect(ResponseClock.outcomeOf(resolutionOf(done))).toEqual(Option.some("met"));
    const again = onwards(done, "2026-07-15T09:00:00Z", waiting);
    expect(isoOf(resolutionOf(again).dueAt)).toEqual(Option.some("2026-07-15T11:30:00.000Z"));
    expect(ResponseClock.outcomeOf(resolutionOf(again))).toEqual(Option.none());
    // The first answer is given once.
    expect(answerOf(again)).toEqual(answerOf(replied));
  });

  it("tell staff once that a time is near, and once that it was missed", () => {
    const toldAt = (clocks: ResponseClock.Clocks, moment: string) => {
      const next = Clocks.announce(clocks, at(moment));
      const alerts = Clocks.alertsOf(Option.some(clocks), Option.some(next));
      return { next, alerts: Array.map(alerts, ({ kind, alert }) => `${kind} ${alert}`) };
    };
    const early = toldAt(opened(), "2026-07-13T09:44:59Z");
    expect(early.alerts).toEqual([]);
    const near = toldAt(early.next, "2026-07-13T09:45:00Z");
    expect(near.alerts).toEqual(["first-response near"]);
    expect(toldAt(near.next, "2026-07-13T09:50:00Z").alerts).toEqual([]);
    const late = toldAt(near.next, "2026-07-13T10:00:00Z");
    expect(late.alerts).toEqual(["first-response missed"]);
    expect(toldAt(late.next, "2026-07-13T12:00:00Z").alerts).toEqual([]);
    // A job that was away for a day says only that both were missed, and when they were due.
    const away = toldAt(opened(), "2026-07-14T12:00:00Z");
    expect(away.alerts).toEqual(["first-response missed", "resolution missed"]);
    expect(isoOf(resolutionOf(away.next).missedAt)).toEqual(
      Option.some("2026-07-13T13:00:00.000Z"),
    );
    expect(ResponseClock.alertAt(Option.some(away.next))).toEqual(Option.none());
  });

  it("note a miss that no job had seen when staff answer", () => {
    const inTime = onwards(opened(), "2026-07-13T10:00:00Z", answered);
    expect(ResponseClock.outcomeOf(answerOf(inTime))).toEqual(Option.some("met"));
    const start = opened();
    const late = onwards(start, "2026-07-13T10:00:01Z", answered);
    expect(ResponseClock.outcomeOf(answerOf(late))).toEqual(Option.some("missed"));
    expect(Clocks.alertsOf(Option.some(start), Option.some(late))).toHaveLength(1);
    // A missed clock that goes on is due when it was, so that it is listed first.
    const missed = onwards(start, "2026-07-13T14:00:00Z", answered);
    const back = onwards(missed, "2026-07-14T10:00:00Z", waiting);
    expect(isoOf(resolutionOf(back).dueAt)).toEqual(Option.some("2026-07-13T13:00:00.000Z"));
  });

  it("count what was used towards another target", () => {
    const aimAt = (given: Option.Option<ResponseTargets.Target>, moment: string) => ({
      target: given,
      calendar,
      at: at(moment),
    });
    const missed = Clocks.announce(opened(), at("2026-07-13T10:30:00Z"));
    const state = { isWaiting: true, isAnswered: false };
    const longer = held(
      Clocks.retarget(
        Option.some(missed),
        [],
        aimAt(Option.some(target({ firstResponse: Option.some(120) })), "2026-07-13T10:30:00Z"),
        state,
      ),
    );
    expect(isoOf(answerOf(longer).dueAt)).toEqual(Option.some("2026-07-13T11:00:00.000Z"));
    expect(answerOf(longer).missedAt).toEqual(Option.none());
    const shorter = held(
      Clocks.retarget(
        Option.some(missed),
        [],
        aimAt(Option.some(target({ firstResponse: Option.some(30) })), "2026-07-13T10:30:00Z"),
        state,
      ),
    );
    // Said to be missed once, it is not said again.
    expect(Clocks.alertsOf(Option.some(missed), Option.some(shorter))).toEqual([]);
    expect(ResponseClock.alertAt(Option.some(shorter))).toEqual(
      Option.some(at("2026-07-13T12:45:00Z")),
    );
    expect(
      Clocks.retarget(Option.some(missed), [], aimAt(Option.none(), "2026-07-13T10:30:00Z"), state),
    ).toEqual(Option.none());
  });
});

describe("the targets of a company", () => {
  const isConfigurable = Schema.is(ResponseTargets.ConfigureInput);
  const { hours } = calendar;

  it("give a ticket the first that it fits", () => {
    const targets = [
      new ResponseTargets.Target({
        ...fieldsOf(target()),
        name: "VIP",
        when: { customerGroups: ["vip"] },
      }),
      new ResponseTargets.Target({
        ...fieldsOf(target()),
        name: "Urgent",
        when: { priorities: ["urgent", "high"] },
      }),
    ];
    const nameFor = (facts: ResponseTargets.Facts) =>
      Option.map(ResponseTargets.targetFor(targets, facts), ({ name }) => name);
    const vip = Option.some("vip");
    expect(nameFor({ priority: "urgent", customerGroup: vip })).toEqual(Option.some("VIP"));
    expect(nameFor({ priority: "high", customerGroup: Option.none() })).toEqual(
      Option.some("Urgent"),
    );
    expect(nameFor({ priority: "low", customerGroup: Option.none() })).toEqual(Option.none());
  });

  it("warn before the time is up, and are due within a year of the hours", () => {
    const given = (input: Partial<ResponseTargets.TargetInput>) =>
      isConfigurable({ hours, targets: [{ name: "Everything", when: {}, ...input }] });
    expect(given({})).toBe(true);
    expect(given({ firstResponse: 60, warnBefore: 59 })).toBe(true);
    expect(given({ firstResponse: 60, resolution: 600, warnBefore: 60 })).toBe(false);
    expect(given({ resolution: 52 * 5 * 8 * 60 })).toBe(true);
    expect(given({ resolution: 52 * 5 * 8 * 60 + 1 })).toBe(false);
  });
});
