/** The tables of pos, declared once. */

import * as PriceList from "@thomasfosterau/effect-biz/catalogue/PriceList";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Location from "@thomasfosterau/effect-biz/inventory/Location";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as CashMovement from "@thomasfosterau/effect-biz/pos/CashMovement";
import * as Register from "@thomasfosterau/effect-biz/pos/Register";
import * as Shift from "@thomasfosterau/effect-biz/pos/Shift";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as CardCode from "@thomasfosterau/effect-biz/pos/CardCode";
import * as ExpirySettings from "@thomasfosterau/effect-biz/pos/ExpirySettings";
import * as StoredValue from "@thomasfosterau/effect-biz/pos/StoredValue";
import * as StoredValueEntry from "@thomasfosterau/effect-biz/pos/StoredValueEntry";
import { isNotNull } from "@thomasfosterau/effect-orm/Expr";
import * as Schema from "effect/Schema";
import * as Store from "@thomasfosterau/effect-biz/pos/Store";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Effect from "effect/Effect";
import * as Migrations from "../../Migrations.js";
import * as Tables from "../../Tables.js";

const unique = { unique: true };

const declareStores = (declare: Tables.Declare) => {
  const stores = declare.entity("pos_stores", Store.StoreId, {
    companyId: declare.id(Tenancy.CompanyId),
    code: declare.text(Store.Code),
    name: declare.text(Store.Name),
    warehouseId: declare.id(Location.WarehouseId),
    locationId: declare.id(Location.LocationId),
    priceListId: declare.id(PriceList.PriceListId),
    currency: declare.text(Currency.CurrencyCode),
    isTaxInclusive: declare.boolean(),
  });
  return {
    stores,
    indexes: [
      ...declare.findIndexes(stores, { code: "text", name: "text" }),
      declare.index(stores, "code_key", [stores.tenantId, stores.companyId, stores.code], unique),
    ],
  };
};

const declareRegisters = (declare: Tables.Declare) => {
  const registers = declare.entity("pos_registers", Register.RegisterId, {
    companyId: declare.id(Tenancy.CompanyId),
    storeId: declare.id(Store.StoreId),
    code: declare.text(Store.Code),
    name: declare.text(Store.Name),
    shiftId: declare.id(Register.ShiftId).nullable(),
    shifts: declare.integer(Register.Register.fields.shifts).named("shift_count"),
  });
  return {
    registers,
    indexes: [
      ...declare.findIndexes(registers, { code: "text", name: "text" }),
      declare.index(
        registers,
        "code_key",
        [registers.tenantId, registers.storeId, registers.code],
        unique,
      ),
    ],
  };
};

const declareShifts = (declare: Tables.Declare) => {
  const shifts = declare.entity("pos_shifts", Shift.ShiftId, {
    companyId: declare.id(Tenancy.CompanyId),
    storeId: declare.id(Store.StoreId),
    registerId: declare.id(Register.RegisterId),
    number: declare.integer(Shift.Shift.fields.number).named("shift_number"),
    currency: declare.text(Currency.CurrencyCode),
    float: declare.json(Money.Money).named("opening_float"),
    totals: declare.json(Shift.Totals),
    status: declare.text(Shift.Status),
    closing: declare.json(Shift.Closing).nullable(),
  });
  // What happened to each drawer besides sales and refunds. A row never changes.
  const movements = declare.entity("pos_cash_movements", CashMovement.CashMovementId, {
    companyId: declare.id(Tenancy.CompanyId),
    shiftId: declare.id(Shift.ShiftId),
    kind: declare.text(CashMovement.Kind),
    amount: declare.json(Money.Money).nullable(),
    reason: declare.text(CashMovement.Reason).nullable(),
  });
  return {
    shifts,
    movements,
    indexes: [
      ...declare.findIndexes(shifts, { storeId: "id", number: "number", status: "text" }),
      declare.index(
        shifts,
        "number_key",
        [shifts.tenantId, shifts.registerId, shifts.number],
        unique,
      ),
      ...declare.findIndexes(movements, { shiftId: "id" }),
    ],
  };
};

/** What the first version declares. */
const shops = Tables.make((declare) => {
  const { stores, indexes: ofStores } = declareStores(declare);
  const { registers, indexes: ofRegisters } = declareRegisters(declare);
  const { shifts, movements, indexes: ofShifts } = declareShifts(declare);

  return {
    stores,
    registers,
    shifts,
    movements,
    indexes: [...ofStores, ...ofRegisters, ...ofShifts],
  };
});

/** What the second version declares: gift cards and store credit. */
const values = Tables.make((declare) => {
  const storedValues = declare.entity("pos_stored_values", StoredValue.StoredValueId, {
    companyId: declare.id(Tenancy.CompanyId),
    kind: declare.text(StoredValue.Kind),
    customerId: declare.id(Party.PartyId).nullable(),
    ending: declare.text(CardCode.Ending).named("code_ending").nullable(),
    currency: declare.text(Currency.CurrencyCode),
    balance: declare.json(Money.Money),
    isEmpty: declare.boolean(),
    holds: declare.json(Schema.Array(StoredValue.Hold)),
    expiresOn: declare.text(CalendarDate.CalendarDate).nullable(),
    isBlocked: declare.boolean(),
  });
  // Apart from the card, so that only what looks a code up reads any of it.
  const codes = declare.table("pos_card_codes", {
    tenantId: declare.id(Tenancy.TenantId),
    storedValueId: declare.id(StoredValue.StoredValueId),
    digest: declare.text(Schema.NonEmptyString),
  });
  // What each balance is the sum of. A row never changes.
  const entries = declare.entity("pos_stored_value_entries", StoredValueEntry.StoredValueEntryId, {
    companyId: declare.id(Tenancy.CompanyId),
    storedValueId: declare.id(StoredValue.StoredValueId),
    kind: declare.text(StoredValueEntry.Kind),
    amount: declare.json(Money.Money),
    entityKind: declare.text(Schema.NonEmptyString),
    entityId: declare.text(Schema.NonEmptyString),
  });
  const settings = declare.entity("pos_stored_value_expiry", ExpirySettings.ExpirySettingsId, {
    companyId: declare.id(Tenancy.CompanyId),
    giftCardMonths: declare.integer(Schema.Int).nullable(),
    storeCreditMonths: declare.integer(Schema.Int).nullable(),
  });
  return {
    storedValues,
    codes,
    entries,
    settings,
    valueIndexes: [
      ...declare.findIndexes(storedValues, {}),
      declare.index(
        storedValues,
        "customer_idx",
        [storedValues.tenantId, storedValues.customerId],
        { where: isNotNull(storedValues.customerId) },
      ),
      declare.index(
        storedValues,
        "expires_on_idx",
        [storedValues.tenantId, storedValues.companyId, storedValues.expiresOn],
        { where: isNotNull(storedValues.expiresOn) },
      ),
      declare.index(codes, "digest_key", [codes.tenantId, codes.digest], unique),
      ...declare.findIndexes(entries, { storedValueId: "id", entityId: "text" }),
      ...declare.findIndexes(settings, {}),
      declare.index(settings, "company_key", [settings.tenantId, settings.companyId], unique),
    ],
  };
});

/** The tables as they are now, for the repositories. */
export const tables = Effect.zipWith(shops, values, (before, now) => ({ ...before, ...now }));

/** What the first version declares, in order. */
const declaredFirst = ({
  stores,
  registers,
  shifts,
  movements,
  indexes,
}: Effect.Success<typeof shops>) => [stores, registers, shifts, movements, ...indexes];

/** The migrations that make them. Each declares every table there is once it has run. */
export const module = Migrations.make({
  name: "pos",
  dependsOn: ["core"],
  versions: [
    { id: "0001_create_pos", declared: Effect.map(shops, declaredFirst) },
    {
      id: "0002_create_stored_values",
      declared: Effect.map(tables, (now) => [
        ...declaredFirst(now),
        now.storedValues,
        now.codes,
        now.entries,
        now.settings,
        ...now.valueIndexes,
      ]),
    },
  ],
});
