/** What the services of payroll do, over their tables. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Entity from "@thomasfosterau/effect-biz/Entity";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import * as PayCalendar from "@thomasfosterau/effect-biz/payroll/PayCalendar";
import * as PayCalendarEvent from "@thomasfosterau/effect-biz/payroll/PayCalendarEvent";
import type * as PayCalendars from "@thomasfosterau/effect-biz/payroll/PayCalendars";
import * as PayItem from "@thomasfosterau/effect-biz/payroll/PayItem";
import * as PayItemEvent from "@thomasfosterau/effect-biz/payroll/PayItemEvent";
import type * as PayItems from "@thomasfosterau/effect-biz/payroll/PayItems";
import * as PaySetup from "@thomasfosterau/effect-biz/payroll/PaySetup";
import {
  everyPage,
  lifecycle,
  lifecycleTools,
  patched,
  refuseIf,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as String from "effect/String";
import * as Repository from "../../Repository.js";
import { setupsOver } from "./paySetups.js";
import { tables } from "./tables.js";

/** Refuses a code that one of a company's has, whatever its case. A company has few, so all are read. */
const refuseTaken = <E, R>(
  entity: string,
  code: string,
  read: (request: Page.Request) => Effect.Effect<Page.Page<{ readonly code: string }>, E, R>,
) =>
  Effect.flatMap(everyPage(read), (all) =>
    refuseIf(
      Array.some(all, (each) => String.toLowerCase(each.code) === String.toLowerCase(code)),
      () => new BizError.AlreadyExists({ entity, key: code }),
    ),
  );

/** What the services of payroll call. */
export const implementations = Effect.fnUntraced(function* () {
  const { calendars, items, setups } = yield* tables;
  const tools = yield* lifecycleTools;
  const calendarRepository = yield* Repository.make({
    table: calendars,
    entity: Entity.make(PayCalendar.ENTITY, PayCalendar.PayCalendar),
    filterable: { companyId: "id", code: "text", name: "text", frequency: "text" },
    searchable: ["code", "name"],
  });
  const itemRepository = yield* Repository.make({
    table: items,
    entity: Entity.make(PayItem.ENTITY, PayItem.PayItem),
    filterable: { companyId: "id", code: "text", name: "text", kind: "text" },
    searchable: ["code", "name"],
  });
  const ofCalendars = lifecycle(tools, {
    entity: PayCalendar.ENTITY,
    repository: calendarRepository,
    events: PayCalendarEvent,
    payload: PayCalendarEvent.payloadOf,
  });
  const ofItems = lifecycle(tools, {
    entity: PayItem.ENTITY,
    repository: itemRepository,
    events: PayItemEvent,
    payload: PayItemEvent.payloadOf,
  });

  const payCalendars: PayCalendars.Implementation = {
    get: ofCalendars.get,
    find: ofCalendars.find,
    archive: ofCalendars.archive,
    restore: ofCalendars.restore,
    create: Effect.fnUntraced(function* (input) {
      const companyId = yield* Tenancy.currentCompany;
      const id = yield* ofCalendars.generate(PayCalendar.PayCalendarId);
      const audit = yield* Audit.created;
      const next = new PayCalendar.PayCalendar({
        paymentOffset: 0,
        ...input,
        id,
        companyId,
        audit,
      });
      return yield* ofCalendars.transact(
        Effect.andThen(
          refuseTaken(PayCalendar.ENTITY, input.code, (request) =>
            calendarRepository.find({ eq: { companyId }, archived: "include" }, request),
          ),
          ofCalendars.insert(next),
        ),
      );
    }),
    update: (id, input, version) =>
      ofCalendars.change(id, Option.fromUndefinedOr(version), (current) =>
        Effect.succeed(new PayCalendar.PayCalendar(patched(current, input))),
      ),
  };

  const payItems: PayItems.Implementation = {
    get: ofItems.get,
    find: ofItems.find,
    archive: ofItems.archive,
    restore: ofItems.restore,
    create: Effect.fnUntraced(function* (input) {
      const companyId = yield* Tenancy.currentCompany;
      const id = yield* ofItems.generate(PayItem.PayItemId);
      const audit = yield* Audit.created;
      const category = Option.fromUndefinedOr(input.category);
      const next = new PayItem.PayItem({ ...input, category, id, companyId, audit });
      return yield* ofItems.transact(
        Effect.andThen(
          refuseTaken(PayItem.ENTITY, input.code, (request) =>
            itemRepository.find({ eq: { companyId }, archived: "include" }, request),
          ),
          ofItems.insert(next),
        ),
      );
    }),
    update: (id, input, version) =>
      ofItems.change(id, Option.fromUndefinedOr(version), (current) =>
        Effect.succeed(new PayItem.PayItem(patched(current, input))),
      ),
  };
  const paySetups = yield* setupsOver({
    tools,
    calendars: calendarRepository,
    items: itemRepository,
    setups: yield* Repository.make({
      table: setups,
      entity: Entity.make(PaySetup.ENTITY, PaySetup.PaySetup),
      filterable: {},
    }),
  });

  return { payCalendars, payItems, paySetups };
});
