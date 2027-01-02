/** What `LeaveTypes` does, over the stores. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as LeaveRules from "@thomasfosterau/effect-biz/hr/LeaveRules";
import * as LeaveType from "@thomasfosterau/effect-biz/hr/LeaveType";
import * as LeaveTypeEvent from "@thomasfosterau/effect-biz/hr/LeaveTypeEvent";
import type * as LeaveTypes from "@thomasfosterau/effect-biz/hr/LeaveTypes";
import { lifecycle, patched, refuseIf } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { changing, forCompanyOf } from "./changing.js";

/** What `LeaveTypes` calls. */
export const leaveTypes = Effect.map(
  Effect.all([changing, LeaveRules.LeaveRules], { concurrency: 1 }),
  ([{ leaveTypes: repository, command, tools }, rules]) => {
    const { insert, change, generate, archive, restore, get } = lifecycle(tools, {
      entity: LeaveType.ENTITY,
      repository,
      events: LeaveTypeEvent,
      payload: LeaveTypeEvent.payloadOf,
    });

    /** Refuses a rule that nobody knows. */
    const checkRule = (rule: LeaveType.LeaveType["rule"]) =>
      Option.match(rule, {
        onNone: () => Effect.void,
        onSome: (name) =>
          Effect.flatMap(rules.ruleNamed(name), (known) =>
            refuseIf(Option.isNone(known), () =>
              BizError.invalid(["rule"], "No leave rule has this name"),
            ),
          ),
      });

    const implementation: LeaveTypes.Implementation = {
      get,
      find: (query, request) => repository.find(query, request),
      create: Effect.fnUntraced(function* (input) {
        const companyId = yield* Tenancy.currentCompany;
        const id = yield* generate(LeaveType.LeaveTypeId);
        const rule = Option.fromUndefinedOr(input.rule);
        yield* checkRule(rule);
        return yield* command(
          Effect.gen(function* () {
            const { items } = yield* repository.find(
              { eq: { companyId }, named: input.code, archived: "include" },
              { limit: 1 },
            );
            yield* refuseIf(
              Array.isReadonlyArrayNonEmpty(items),
              () => new BizError.AlreadyExists({ entity: LeaveType.ENTITY, key: input.code }),
            );
            return yield* insert(
              new LeaveType.LeaveType({
                countsAsService: input.isPaid,
                countsForRetirement: input.isPaid,
                isPaidOut: false,
                whenShort: "refuse",
                ...input,
                id,
                companyId,
                rule,
                audit: yield* Audit.created,
              }),
            );
          }),
        );
      }),
      update: Effect.fnUntraced(function* (id, input, version) {
        if (input.rule !== undefined) yield* checkRule(input.rule);
        return yield* command(
          forCompanyOf(repository.get(id), () =>
            change(id, Option.fromUndefinedOr(version), (current) =>
              Effect.succeed(new LeaveType.LeaveType(patched(current, input))),
            ),
          ),
        );
      }),
      archive: (id, version) =>
        command(forCompanyOf(repository.get(id), () => archive(id, version))),
      restore: (id, version) =>
        command(forCompanyOf(repository.get(id), () => restore(id, version))),
    };
    return implementation;
  },
);
