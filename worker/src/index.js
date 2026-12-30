var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/bookings.js
var json = /* @__PURE__ */ __name((obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } }), "json");
var body = /* @__PURE__ */ __name(async (req) => {
  try {
    return await req.json();
  } catch {
    return null;
  }
}, "body");
var pick = /* @__PURE__ */ __name((obj, cols) => {
  const out = {};
  for (const c of cols) if (obj && obj[c] !== void 0) out[c] = obj[c];
  return out;
}, "pick");
async function nextId(env, series) {
  const r = await env.DB.prepare("UPDATE counters SET value = value + 1 WHERE name = ? RETURNING value").bind(series).first();
  const prefix = series === "travel" ? "T" : series === "enquiry" ? "E" : "C";
  return prefix + r.value;
}
__name(nextId, "nextId");
async function insertRow(env, table, data, extra = {}) {
  const m = { ...data, ...extra };
  const cols = Object.keys(m);
  const sql = `INSERT INTO ${table} (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")}) RETURNING *`;
  return env.DB.prepare(sql).bind(...cols.map((c) => m[c])).first();
}
__name(insertRow, "insertRow");
// Resolve a customer_id from a booking write. The caller may send `customer_id`
// (the booking's current link, a hint) and/or `customer: {name, phone}`. Phone is the
// registry key: a known phone links to (and refreshes the name on) its existing row;
// an unknown phone updates the current row in place if there is one, else creates one.
// With no phone we update the current row's name, else create a name-only row. Returns
// the id, or null when nothing identifies a customer. If `customer` is absent entirely,
// the booking's existing link is left untouched.
async function resolveCustomer(env, input) {
  const cur = input && input.customer_id != null && input.customer_id !== "" ? Number(input.customer_id) : null;
  if (!input || input.customer === void 0 || input.customer === null) return cur;
  const c = input.customer || {};
  const name = (c.name == null ? "" : String(c.name)).trim() || null;
  const phone = (c.phone == null ? "" : String(c.phone)).trim() || null;
  if (phone) {
    const existing = await env.DB.prepare("SELECT id FROM customers WHERE phone = ?").bind(phone).first();
    if (existing) {
      if (name) await env.DB.prepare("UPDATE customers SET name = ? WHERE id = ?").bind(name, existing.id).run();
      return existing.id;
    }
    if (cur) {
      await env.DB.prepare("UPDATE customers SET name = ?, phone = ? WHERE id = ?").bind(name, phone, cur).run();
      return cur;
    }
    const row = await env.DB.prepare("INSERT INTO customers (name, phone) VALUES (?, ?) RETURNING id").bind(name, phone).first();
    return row.id;
  }
  if (cur) {
    if (name) await env.DB.prepare("UPDATE customers SET name = ? WHERE id = ?").bind(name, cur).run();
    return cur;
  }
  if (name) {
    const row = await env.DB.prepare("INSERT INTO customers (name) VALUES (?) RETURNING id").bind(name).first();
    return row.id;
  }
  return null;
}
__name(resolveCustomer, "resolveCustomer");
var TRAVEL_COLS = [
  "start_date",
  "end_date",
  "pax",
  "itinerary",
  "addons",
  "exclusions",
  "booking_amount",
  "cost_except_car",
  "car_cost",
  "car_included",
  "vendor_name",
  "vendor_contact",
  "commission",
  "comments",
  "cancelled",
  "cancelled_at",
  "cancel_reason",
  "ext_driver",
  "ext_car_no",
  "ext_contact"
];
var CAR_COLS = [
  "car_id",
  "driver_id",
  "start_date",
  "end_date",
  "duty_type",
  "route",
  "vendor_name",
  "vendor_contact",
  "commission",
  "toll",
  "driver_cost",
  "pricing_type",
  "flat_fare",
  "base_fare",
  "per_km_rate",
  "distance_km",
  "remarks",
  "cancelled",
  "cancelled_at",
  "cancel_reason"
];
var CAR_JOIN = `SELECT cb.*, c.registration_no, m.make, m.model, d.name AS driver_name,
    COALESCE(sc.name, pc.name) AS customer_name,
    COALESCE(sc.phone, pc.phone) AS customer_phone
  FROM car_bookings cb
  LEFT JOIN cars c ON c.id = cb.car_id
  LEFT JOIN car_models m ON m.id = c.model_id
  LEFT JOIN drivers d ON d.id = cb.driver_id
  LEFT JOIN customers sc ON sc.id = cb.customer_id
  LEFT JOIN travel_bookings tb ON tb.id = cb.travel_booking_id
  LEFT JOIN customers pc ON pc.id = tb.customer_id`;
async function createTravel(env, input, audit) {
  if (!input || !input.customer || !String(input.customer.name || "").trim())
    return json({ error: "missing_customer_name" }, 400);
  if (input.car_included && (!input.car || !input.car.car_id))
    return json({ error: "car_included_requires_car.car_id" }, 400);
  const customer_id = await resolveCustomer(env, input);
  const displayId = await nextId(env, "travel");
  const travel = await insertRow(env, "travel_bookings", { ...pick(input, TRAVEL_COLS), customer_id }, { display_id: displayId });
  const hotels = Array.isArray(input.hotels) ? input.hotels : [];
  for (const h of hotels)
    await env.DB.prepare("INSERT INTO travel_booking_hotels (travel_booking_id, hotel_name, location, contact) VALUES (?,?,?,?)").bind(travel.id, h.hotel_name ?? null, h.location ?? null, h.contact ?? null).run();
  let car_booking = null;
  if (input.car_included)
    car_booking = await insertRow(
      env,
      "car_bookings",
      pick(input.car, CAR_COLS),
      { display_id: displayId, origin: "travel", travel_booking_id: travel.id }
    );
  if (audit) audit.record({
    action: "create", entity: "travel_booking", entity_id: travel.id, entity_label: travel.display_id,
    summary: `Created travel booking ${travel.display_id}` + (input.customer && input.customer.name ? ` for ${String(input.customer.name).trim()}` : ""),
    changes: { ...auditSnapshot(travel, ["display_id", "customer_id", ...TRAVEL_COLS]), _hotels: hotels.length, _car_booking: car_booking ? car_booking.display_id : null }
  });
  return json({ data: { ...travel, hotels, car_booking } }, 201);
}
__name(createTravel, "createTravel");
async function getTravel(env, id) {
  const t = await env.DB.prepare(
    `SELECT t.*, cu.name AS customer_name, cu.phone AS customer_phone
     FROM travel_bookings t LEFT JOIN customers cu ON cu.id = t.customer_id WHERE t.id = ?`
  ).bind(id).first();
  if (!t) return json({ error: "not_found" }, 404);
  const hotels = (await env.DB.prepare("SELECT * FROM travel_booking_hotels WHERE travel_booking_id = ?").bind(id).all()).results;
  const car_booking = await env.DB.prepare("SELECT * FROM car_bookings WHERE travel_booking_id = ?").bind(id).first();
  const payments = (await env.DB.prepare("SELECT * FROM payments WHERE travel_booking_id = ? ORDER BY received_on").bind(id).all()).results;
  return json({ data: { ...t, hotels, car_booking, payments } });
}
__name(getTravel, "getTravel");
async function listTravel(env) {
  return json({ data: (await env.DB.prepare(
    `SELECT t.*, cu.name AS customer_name, cu.phone AS customer_phone
     FROM travel_bookings t LEFT JOIN customers cu ON cu.id = t.customer_id ORDER BY t.id DESC`
  ).all()).results });
}
__name(listTravel, "listTravel");
async function updateTravel(env, id, input, audit) {
  input = input || {};
  const before = await env.DB.prepare("SELECT * FROM travel_bookings WHERE id = ?").bind(id).first();
  const data = pick(input, TRAVEL_COLS);
  if (input.customer !== void 0) data.customer_id = await resolveCustomer(env, input);
  const cols = Object.keys(data);
  if (cols.length) {
    const ok = await env.DB.prepare(`UPDATE travel_bookings SET ${cols.map((c) => `${c} = ?`).join(", ")} WHERE id = ? RETURNING id`).bind(...cols.map((c) => data[c]), id).first();
    if (!ok) return json({ error: "not_found" }, 404);
  }
  if (Array.isArray(input.hotels)) {
    await env.DB.prepare("DELETE FROM travel_booking_hotels WHERE travel_booking_id = ?").bind(id).run();
    for (const h of input.hotels)
      await env.DB.prepare("INSERT INTO travel_booking_hotels (travel_booking_id, hotel_name, location, contact) VALUES (?,?,?,?)").bind(id, h.hotel_name ?? null, h.location ?? null, h.contact ?? null).run();
  }
  // Reconcile the linked fleet car_booking to match car_included. Only runs when the
  // caller explicitly sends car_included, so older callers that never touch car type
  // are unaffected. This moves NO money: the car pot is still driven by car_cost /
  // car_included on the travel row; the linked car_bookings row is only the fleet-car
  // detail record. Linked travel cars carry no standalone payments (advances are stored
  // against travel_booking_id), so removing one orphans nothing.
  if (input.car_included !== void 0) {
    const existing = await env.DB.prepare("SELECT id FROM car_bookings WHERE travel_booking_id = ?").bind(id).first();
    if (input.car_included && input.car && input.car.car_id) {
      const carData = pick(input.car, CAR_COLS);
      if (existing) {
        const ccols = Object.keys(carData);
        if (ccols.length)
          await env.DB.prepare(`UPDATE car_bookings SET ${ccols.map((c) => `${c} = ?`).join(", ")} WHERE id = ?`).bind(...ccols.map((c) => carData[c]), existing.id).run();
      } else {
        const trow = await env.DB.prepare("SELECT display_id FROM travel_bookings WHERE id = ?").bind(id).first();
        await insertRow(env, "car_bookings", carData, { display_id: trow ? trow.display_id : null, origin: "travel", travel_booking_id: id });
      }
    } else if (existing) {
      await env.DB.prepare("DELETE FROM car_bookings WHERE travel_booking_id = ?").bind(id).run();
    }
  }
  if (audit && before) {
    const label = before.display_id;
    const toggled = "cancelled" in data && before.cancelled !== data.cancelled;
    const action = toggled ? Number(data.cancelled) ? "cancel" : "restore" : "update";
    const changes = auditDiff(before, data, [...TRAVEL_COLS, "customer_id"]) || {};
    if (Array.isArray(input.hotels)) changes._hotels_set = input.hotels.length;
    const summary = action === "cancel" ? `Cancelled travel booking ${label}` + (data.cancel_reason ? ` \u2014 ${String(data.cancel_reason).trim()}` : "") : action === "restore" ? `Restored travel booking ${label}` : `Edited travel booking ${label}`;
    audit.record({ action, entity: "travel_booking", entity_id: Number(id), entity_label: label, summary, changes: Object.keys(changes).length ? changes : null });
  }
  return getTravel(env, id);
}
__name(updateTravel, "updateTravel");
async function createCar(env, input, audit) {
  if (!input || !input.car_id) return json({ error: "missing_car_id" }, 400);
  if (input.pricing_type && !["flat", "distance"].includes(input.pricing_type))
    return json({ error: "bad_pricing_type" }, 400);
  const customer_id = input.customer !== void 0 ? await resolveCustomer(env, input) : null;
  const displayId = await nextId(env, "car");
  const row = await insertRow(env, "car_bookings", { ...pick(input, CAR_COLS), customer_id }, { display_id: displayId, origin: "standalone" });
  if (audit) audit.record({
    action: "create", entity: "car_booking", entity_id: row.id, entity_label: row.display_id,
    summary: `Created car booking ${row.display_id}`,
    changes: auditSnapshot(row, ["display_id", "origin", "customer_id", ...CAR_COLS])
  });
  return json({ data: row }, 201);
}
__name(createCar, "createCar");
async function getCar(env, id) {
  const row = await env.DB.prepare(`${CAR_JOIN} WHERE cb.id = ?`).bind(id).first();
  if (!row) return json({ error: "not_found" }, 404);
  const payments = (await env.DB.prepare("SELECT * FROM payments WHERE car_booking_id = ? ORDER BY received_on").bind(id).all()).results;
  return json({ data: { ...row, payments } });
}
__name(getCar, "getCar");
async function listCars(env, url) {
  const origin = url.searchParams.get("origin");
  const sql = CAR_JOIN + (origin ? " WHERE cb.origin = ?" : "") + " ORDER BY cb.id DESC";
  const { results } = await env.DB.prepare(sql).bind(...origin ? [origin] : []).all();
  return json({ data: results });
}
__name(listCars, "listCars");
async function updateCar(env, id, input, audit) {
  input = input || {};
  const before = audit ? await env.DB.prepare("SELECT * FROM car_bookings WHERE id = ?").bind(id).first() : null;
  const data = pick(input, CAR_COLS);
  if (input.customer !== void 0) data.customer_id = await resolveCustomer(env, input);
  const cols = Object.keys(data);
  if (!cols.length) return json({ error: "empty_body", detail: "Nothing to update \u2014 no changes were provided." }, 400);
  const row = await env.DB.prepare(`UPDATE car_bookings SET ${cols.map((c) => `${c} = ?`).join(", ")} WHERE id = ? RETURNING *`).bind(...cols.map((c) => data[c]), id).first();
  if (!row) return json({ error: "not_found" }, 404);
  if (audit && before) {
    const label = row.display_id || before.display_id;
    const toggled = "cancelled" in data && before.cancelled !== data.cancelled;
    const action = toggled ? Number(data.cancelled) ? "cancel" : "restore" : "update";
    const summary = action === "cancel" ? `Cancelled car booking ${label}` + (data.cancel_reason ? ` \u2014 ${String(data.cancel_reason).trim()}` : "") : action === "restore" ? `Restored car booking ${label}` : `Edited car booking ${label}`;
    audit.record({ action, entity: "car_booking", entity_id: row.id, entity_label: label, summary, changes: auditDiff(before, row, [...CAR_COLS, "customer_id"]) });
  }
  return json({ data: row });
}
__name(updateCar, "updateCar");
async function createPayment(env, input, audit) {
  if (!input) return json({ error: "bad_body" }, 400);
  const t = input.travel_booking_id ?? null, cb = input.car_booking_id ?? null;
  if (!!t === !!cb) return json({ error: "exactly_one_booking_required" }, 400);
  if (input.amount == null) return json({ error: "missing_amount" }, 400);
  if (!input.received_on) return json({ error: "missing_received_on" }, 400);
  let label = null;
  if (cb) {
    const r = await env.DB.prepare("SELECT origin, display_id FROM car_bookings WHERE id = ?").bind(cb).first();
    if (!r) return json({ error: "car_booking_not_found" }, 404);
    if (r.origin === "travel") return json({ error: "payments_not_allowed_on_travel_linked_car" }, 400);
    label = r.display_id;
  } else {
    const r = await env.DB.prepare("SELECT display_id FROM travel_bookings WHERE id = ?").bind(t).first();
    label = r ? r.display_id : null;
  }
  const row = await insertRow(env, "payments", {
    travel_booking_id: t,
    car_booking_id: cb,
    amount: input.amount,
    received_on: input.received_on,
    note: input.note ?? null
  });
  if (audit) audit.record({
    action: "payment.record", entity: "payment", entity_id: row.id, entity_label: label,
    summary: `Recorded ${inr(row.amount)} against ${label || (t ? "travel booking #" + t : "car booking #" + cb)}` + (row.received_on ? ` (received ${row.received_on})` : ""),
    changes: auditSnapshot(row, ["travel_booking_id", "car_booking_id", "amount", "received_on", "note"])
  });
  return json({ data: row }, 201);
}
__name(createPayment, "createPayment");
async function listPayments(env, url) {
  const t = url.searchParams.get("travel_booking_id"), cb = url.searchParams.get("car_booking_id");
  let sql = "SELECT * FROM payments", binds = [];
  if (t) {
    sql += " WHERE travel_booking_id = ?";
    binds.push(t);
  } else if (cb) {
    sql += " WHERE car_booking_id = ?";
    binds.push(cb);
  }
  sql += " ORDER BY received_on";
  return json({ data: (await env.DB.prepare(sql).bind(...binds).all()).results });
}
__name(listPayments, "listPayments");
async function deletePayment(env, id, audit) {
  const r = await env.DB.prepare("DELETE FROM payments WHERE id = ? RETURNING *").bind(id).first();
  if (!r) return json({ error: "not_found" }, 404);
  if (audit) audit.record({
    action: "payment.delete", entity: "payment", entity_id: r.id,
    entity_label: r.travel_booking_id ? "travel #" + r.travel_booking_id : "car #" + r.car_booking_id,
    summary: `Deleted payment of ${inr(r.amount)}` + (r.received_on ? ` received ${r.received_on}` : ""),
    changes: auditSnapshot(r, ["travel_booking_id", "car_booking_id", "amount", "received_on", "note"])
  });
  return json({ ok: true });
}
__name(deletePayment, "deletePayment");
async function handleBookings(request, env, url, res, id, audit) {
  const method = request.method;
  try {
    if (res === "travel-bookings") {
      if (!id && method === "GET") return listTravel(env);
      if (!id && method === "POST") return createTravel(env, await body(request), audit);
      if (id && method === "GET") return getTravel(env, id);
      if (id && (method === "PATCH" || method === "PUT")) return updateTravel(env, id, await body(request), audit);
      return json({ error: "method_not_allowed" }, 405);
    }
    if (res === "car-bookings") {
      if (!id && method === "GET") return listCars(env, url);
      if (!id && method === "POST") return createCar(env, await body(request), audit);
      if (id && method === "GET") return getCar(env, id);
      if (id && (method === "PATCH" || method === "PUT")) return updateCar(env, id, await body(request), audit);
      return json({ error: "method_not_allowed" }, 405);
    }
    if (res === "payments") {
      if (!id && method === "GET") return listPayments(env, url);
      if (!id && method === "POST") return createPayment(env, await body(request), audit);
      if (id && method === "DELETE") return deletePayment(env, id, audit);
      return json({ error: "method_not_allowed" }, 405);
    }
    return json({ error: "not_found" }, 404);
  } catch (err) {
    return json({ error: "server_error", detail: String(err?.message || err) }, 500);
  }
}
__name(handleBookings, "handleBookings");

// src/finance.js
var json2 = /* @__PURE__ */ __name((obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } }), "json");
var body2 = /* @__PURE__ */ __name(async (req) => {
  try {
    return await req.json();
  } catch {
    return null;
  }
}, "body");
var pick2 = /* @__PURE__ */ __name((obj, cols) => {
  const out = {};
  for (const c of cols) if (obj && obj[c] !== void 0) out[c] = obj[c];
  return out;
}, "pick");
async function insertRow2(env, table, data) {
  const cols = Object.keys(data);
  const sql = `INSERT INTO ${table} (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")}) RETURNING *`;
  return env.DB.prepare(sql).bind(...cols.map((c) => data[c])).first();
}
__name(insertRow2, "insertRow");
var EXP_COLS = ["date", "amount", "reason", "category", "paid_by_user_id", "remarks"];
async function createExpense(env, input, audit) {
  // paid_by_user_id is NOT required: NULL = paid straight from the category's pot
  // (no partner reimbursement). date/amount/category remain mandatory.
  for (const r of ["date", "amount", "category"])
    if (input == null || input[r] == null) return json2({ error: `missing_${r}` }, 400);
  try {
    const row = await insertRow2(env, "expenses", pick2(input, EXP_COLS));
    if (audit) audit.record({
      action: "create", entity: "expense", entity_id: row.id, entity_label: `${inr(row.amount)} ${row.category}`,
      summary: `Added ${inr(row.amount)} ${row.category === "car" ? "car" : "travel"} expense` + (row.reason ? ` (${row.reason})` : "") + (row.paid_by_user_id == null ? " paid from pot" : ""),
      changes: auditSnapshot(row, EXP_COLS)
    });
    return json2({ data: row }, 201);
  } catch (e) {
    return json2({ error: "insert_failed", detail: String(e?.message || e) }, 400);
  }
}
__name(createExpense, "createExpense");
async function listExpenses(env, url) {
  let sql = `SELECT e.*, u.name AS paid_by_name FROM expenses e LEFT JOIN users u ON u.id = e.paid_by_user_id`;
  const w = [], b = [];
  const cat = url.searchParams.get("category");
  if (cat) {
    w.push("e.category = ?");
    b.push(cat);
  }
  const month = url.searchParams.get("month");
  if (month) {
    w.push("e.date LIKE ?");
    b.push(month + "%");
  }
  const payer = url.searchParams.get("paid_by");
  if (payer) {
    w.push("e.paid_by_user_id = ?");
    b.push(payer);
  }
  if (w.length) sql += " WHERE " + w.join(" AND ");
  sql += " ORDER BY e.date DESC";
  return json2({ data: (await env.DB.prepare(sql).bind(...b).all()).results });
}
__name(listExpenses, "listExpenses");
async function updateExpense(env, id, input, audit) {
  const data = pick2(input || {}, EXP_COLS);
  const cols = Object.keys(data);
  if (!cols.length) return json2({ error: "empty_body" }, 400);
  const before = audit ? await env.DB.prepare("SELECT * FROM expenses WHERE id = ?").bind(id).first() : null;
  const row = await env.DB.prepare(`UPDATE expenses SET ${cols.map((c) => `${c} = ?`).join(", ")} WHERE id = ? RETURNING *`).bind(...cols.map((c) => data[c]), id).first();
  if (!row) return json2({ error: "not_found" }, 404);
  if (audit && before) audit.record({
    action: "update", entity: "expense", entity_id: row.id, entity_label: `${inr(row.amount)} ${row.category}`,
    summary: `Edited expense ${inr(row.amount)} ${row.category}`, changes: auditDiff(before, row, EXP_COLS)
  });
  return json2({ data: row });
}
__name(updateExpense, "updateExpense");
async function deleteExpense(env, id, audit) {
  const r = await env.DB.prepare("DELETE FROM expenses WHERE id = ? RETURNING *").bind(id).first();
  if (!r) return json2({ error: "not_found" }, 404);
  if (audit) audit.record({
    action: "delete", entity: "expense", entity_id: r.id, entity_label: `${inr(r.amount)} ${r.category}`,
    summary: `Deleted expense ${inr(r.amount)} ${r.category}`, changes: auditSnapshot(r, EXP_COLS)
  });
  return json2({ ok: true });
}
__name(deleteExpense, "deleteExpense");
async function createSplitConfig(env, input, audit) {
  if (!input || !input.stream || !input.effective_from) return json2({ error: "missing_stream_or_effective_from" }, 400);
  if (!["travel", "car"].includes(input.stream)) return json2({ error: "bad_stream" }, 400);
  const members = Array.isArray(input.members) ? input.members : [];
  if (!members.length) return json2({ error: "members_required" }, 400);
  try {
    const v = await env.DB.prepare("INSERT INTO split_config_versions (stream, effective_from, note) VALUES (?,?,?) RETURNING *").bind(input.stream, input.effective_from, input.note ?? null).first();
    for (const uid of members)
      await env.DB.prepare("INSERT INTO split_config_members (version_id, user_id) VALUES (?,?)").bind(v.id, uid).run();
    if (audit) audit.record({
      action: "create", entity: "split_config", entity_id: v.id, entity_label: `${input.stream} split`,
      summary: `Changed ${input.stream} split (from ${input.effective_from}): ${members.length} partner${members.length === 1 ? "" : "s"}`,
      changes: { stream: input.stream, effective_from: input.effective_from, members }
    });
    return json2({ data: { ...v, members } }, 201);
  } catch (e) {
    return json2({ error: "create_failed", detail: String(e?.message || e) }, 400);
  }
}
__name(createSplitConfig, "createSplitConfig");
async function listSplitConfig(env, url) {
  const stream = url.searchParams.get("stream");
  const sql = "SELECT * FROM split_config_versions" + (stream ? " WHERE stream = ?" : "") + " ORDER BY stream, effective_from DESC";
  const versions = (await env.DB.prepare(sql).bind(...stream ? [stream] : []).all()).results;
  for (const v of versions)
    v.members = (await env.DB.prepare(
      "SELECT m.user_id, u.name FROM split_config_members m LEFT JOIN users u ON u.id = m.user_id WHERE m.version_id = ?"
    ).bind(v.id).all()).results;
  return json2({ data: versions });
}
__name(listSplitConfig, "listSplitConfig");
async function deleteSplitConfig(env, id, audit) {
  const r = await env.DB.prepare("DELETE FROM split_config_versions WHERE id = ? RETURNING *").bind(id).first();
  if (!r) return json2({ error: "not_found" }, 404);
  if (audit) audit.record({
    action: "delete", entity: "split_config", entity_id: r.id, entity_label: `${r.stream} split`,
    summary: `Removed a ${r.stream} split version (effective ${r.effective_from})`, changes: auditSnapshot(r, ["stream", "effective_from", "note"])
  });
  return json2({ ok: true });
}
__name(deleteSplitConfig, "deleteSplitConfig");
async function createSettlement(env, input, audit) {
  if (!input || input.user_id == null || !input.period_month || input.amount_snapshot == null)
    return json2({ error: "missing_user_id_period_month_or_amount" }, 400);
  try {
    const row = await env.DB.prepare(
      "INSERT INTO settlements (user_id, period_month, amount_snapshot, breakdown_json, settled_by, note) VALUES (?,?,?,?,?,?) RETURNING *"
    ).bind(
      input.user_id,
      input.period_month,
      input.amount_snapshot,
      input.breakdown_json ? JSON.stringify(input.breakdown_json) : null,
      input.settled_by ?? null,
      input.note ?? null
    ).first();
    if (audit) audit.record({
      action: "settle", entity: "settlement", entity_id: row.id, entity_label: row.period_month,
      summary: `Settled ${row.period_month} for partner #${row.user_id} \u2014 ${inr(row.amount_snapshot)}`,
      changes: auditSnapshot(row, ["user_id", "period_month", "amount_snapshot", "note"])
    });
    return json2({ data: row }, 201);
  } catch (e) {
    return json2({ error: "settle_failed", detail: String(e?.message || e) }, 400);
  }
}
__name(createSettlement, "createSettlement");
async function listSettlements(env, url) {
  let sql = "SELECT * FROM settlements", w = [], b = [];
  const u = url.searchParams.get("user_id");
  if (u) {
    w.push("user_id = ?");
    b.push(u);
  }
  const m = url.searchParams.get("month");
  if (m) {
    w.push("period_month = ?");
    b.push(m);
  }
  if (w.length) sql += " WHERE " + w.join(" AND ");
  sql += " ORDER BY period_month DESC";
  return json2({ data: (await env.DB.prepare(sql).bind(...b).all()).results });
}
__name(listSettlements, "listSettlements");
async function deleteSettlement(env, id, audit) {
  const r = await env.DB.prepare("DELETE FROM settlements WHERE id = ? RETURNING *").bind(id).first();
  if (!r) return json2({ error: "not_found" }, 404);
  if (audit) audit.record({
    action: "unsettle", entity: "settlement", entity_id: r.id, entity_label: r.period_month,
    summary: `Un-settled ${r.period_month} for partner #${r.user_id}`, changes: auditSnapshot(r, ["user_id", "period_month", "amount_snapshot"])
  });
  return json2({ ok: true });
}
__name(deleteSettlement, "deleteSettlement");
async function handleFinance(request, env, url, res, id, audit) {
  const method = request.method;
  try {
    if (res === "expenses") {
      if (!id && method === "GET") return listExpenses(env, url);
      if (!id && method === "POST") return createExpense(env, await body2(request), audit);
      if (id && (method === "PATCH" || method === "PUT")) return updateExpense(env, id, await body2(request), audit);
      if (id && method === "DELETE") return deleteExpense(env, id, audit);
      return json2({ error: "method_not_allowed" }, 405);
    }
    if (res === "split-config") {
      if (!id && method === "GET") return listSplitConfig(env, url);
      if (!id && method === "POST") return createSplitConfig(env, await body2(request), audit);
      if (id && method === "DELETE") return deleteSplitConfig(env, id, audit);
      return json2({ error: "method_not_allowed" }, 405);
    }
    if (res === "settlements") {
      if (!id && method === "GET") return listSettlements(env, url);
      if (!id && method === "POST") return createSettlement(env, await body2(request), audit);
      if (id && method === "DELETE") return deleteSettlement(env, id, audit);
      return json2({ error: "method_not_allowed" }, 405);
    }
    return json2({ error: "not_found" }, 404);
  } catch (err) {
    return json2({ error: "server_error", detail: String(err?.message || err) }, 500);
  }
}
__name(handleFinance, "handleFinance");

// src/files.js
var json3 = /* @__PURE__ */ __name((obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } }), "json");
var MAX_BYTES = 15 * 1024 * 1024;
var safe = /* @__PURE__ */ __name((s) => (s || "file").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 80), "safe");
async function handleFiles(request, env, url, res, audit) {
  const method = request.method;
  if (!env.DOCS) return json3({ error: "r2_not_bound" }, 500);
  if (res === "upload" && method === "POST") {
    const len = Number(request.headers.get("content-length") || 0);
    if (len > MAX_BYTES) return json3({ error: "too_large", max_bytes: MAX_BYTES }, 413);
    if (!request.body) return json3({ error: "empty_body" }, 400);
    const folder = safe(url.searchParams.get("folder") || "misc");
    const name = safe(url.searchParams.get("name") || "file");
    const key = `${folder}/${crypto.randomUUID()}-${name}`;
    const contentType = request.headers.get("content-type") || "application/octet-stream";
    await env.DOCS.put(key, request.body, { httpMetadata: { contentType } });
    if (audit) audit.record({ action: "upload", entity: "file", entity_label: key, summary: `Uploaded a file to ${folder}/`, changes: { key, contentType, folder } });
    return json3({ key, contentType }, 201);
  }
  if (res === "file" && method === "GET") {
    const key = url.searchParams.get("key");
    if (!key) return json3({ error: "missing_key" }, 400);
    const obj = await env.DOCS.get(key);
    if (!obj) return json3({ error: "not_found" }, 404);
    const headers = new Headers();
    headers.set("content-type", obj.httpMetadata?.contentType || "application/octet-stream");
    headers.set("cache-control", "private, max-age=60");
    return new Response(obj.body, { headers });
  }
  if (res === "file" && method === "DELETE") {
    const key = url.searchParams.get("key");
    if (!key) return json3({ error: "missing_key" }, 400);
    await env.DOCS.delete(key);
    if (audit) audit.record({ action: "file.delete", entity: "file", entity_label: key, summary: `Deleted file ${key}` });
    return json3({ ok: true });
  }
  return json3({ error: "method_not_allowed" }, 405);
}
__name(handleFiles, "handleFiles");

// src/admin.js
var json4 = /* @__PURE__ */ __name((obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } }), "json");
// --- Cloudflare Access JWT verification ------------------------------------
// Prod /admin/* requests reach this Worker through Access on the custom domain, which
// sets a signed RS256 JWT in the Cf-Access-Jwt-Assertion header. We verify it against
// the team's JWKS and check iss + aud, then trust its `email` claim as the actor. This
// is the REAL auth and the trustworthy source of the audit actor (the old code trusted
// the raw Cf-Access-Authenticated-User-Email header, which a client can forge on the
// open workers.dev subdomain). The bearer token survives ONLY as a local-dev path — see
// `authorize`. JWKS is cached per isolate (Access rotates signing keys; refetch hourly).
var _jwks = { keys: null, at: 0 };
var JWKS_TTL = 36e5;
async function accessJwks(env) {
  const now = Date.now();
  if (_jwks.keys && now - _jwks.at < JWKS_TTL) return _jwks.keys;
  const res = await fetch(`https://${env.ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error("jwks " + res.status);
  const data = await res.json();
  _jwks = { keys: data.keys || [], at: now };
  return _jwks.keys;
}
__name(accessJwks, "accessJwks");
function b64urlToBytes(s) {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
__name(b64urlToBytes, "b64urlToBytes");
// Returns the verified lower-cased email, or null if the token is absent/invalid or
// Access isn't configured (ACCESS_AUD / ACCESS_TEAM_DOMAIN unset). Checks claims first
// (cheap: iss, aud, exp/nbf with 60s skew), then the RS256 signature via Web Crypto.
async function verifyAccessJwt(request, env) {
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token || !env.ACCESS_AUD || !env.ACCESS_TEAM_DOMAIN) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  let header, payload;
  try {
    header = JSON.parse(new TextDecoder().decode(b64urlToBytes(parts[0])));
    payload = JSON.parse(new TextDecoder().decode(b64urlToBytes(parts[1])));
  } catch {
    return null;
  }
  if (payload.iss !== `https://${env.ACCESS_TEAM_DOMAIN}`) return null;
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!aud.includes(env.ACCESS_AUD)) return null;
  const now = Math.floor(Date.now() / 1e3);
  if (typeof payload.exp === "number" && now > payload.exp + 60) return null;
  if (typeof payload.nbf === "number" && now < payload.nbf - 60) return null;
  let keys;
  try {
    keys = await accessJwks(env);
  } catch {
    return null;
  }
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) return null;
  let ok = false;
  try {
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    const signed = new TextEncoder().encode(parts[0] + "." + parts[1]);
    ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64urlToBytes(parts[2]), signed);
  } catch {
    return null;
  }
  if (!ok) return null;
  const email = (payload.email || "").trim().toLowerCase();
  return email || null;
}
__name(verifyAccessJwt, "verifyAccessJwt");
// Authenticate an /admin/* request → { ok, email, via }. Prod: a verified Access JWT
// (via "access", actor = its email). Dev: the bearer token (via "token", actor =
// DEV_ACTOR_EMAIL), kept ONLY for local dev against workers.dev — the token is a wrangler
// secret, no longer shipped in the client bundle. PHASE 1 accepts EITHER so a JWT bug
// can't lock prod out; PHASE 2 drops the bundle token, leaving prod effectively JWT-only.
async function authorize(request, env) {
  const email = await verifyAccessJwt(request, env);
  if (email) return { ok: true, email, via: "access" };
  if (env.ADMIN_DEV_TOKEN && (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "") === env.ADMIN_DEV_TOKEN) {
    return { ok: true, email: (env.DEV_ACTOR_EMAIL || "").trim().toLowerCase() || null, via: "token" };
  }
  return { ok: false, email: null, via: null };
}
__name(authorize, "authorize");
var body3 = /* @__PURE__ */ __name(async (req) => {
  try {
    return await req.json();
  } catch {
    return null;
  }
}, "body");
var pick3 = /* @__PURE__ */ __name((obj, cols) => {
  const out = {};
  for (const c of cols) if (obj[c] !== void 0) out[c] = obj[c];
  return out;
}, "pick");
var RESOURCES = {
  cars: {
    table: "cars",
    writable: [
      "model_id",
      "registration_no",
      "rc_doc_key",
      "insurance_doc_key",
      "insurance_expiry",
      "pollution_doc_key",
      "pollution_expiry",
      "fitness_doc_key",
      "fitness_expiry",
      "permit_doc_key",
      "permit_expiry",
      "road_tax_doc_key",
      "road_tax_expiry",
      "vltd_doc_key",
      "vltd_expiry",
      "extra_docs",
      "active"
    ],
    required: ["registration_no"],
    listSql: `SELECT c.*, m.make, m.model, m.body_type, m.image_url
              FROM cars c LEFT JOIN car_models m ON m.id = c.model_id
              ORDER BY c.active DESC, m.make, m.model`
  },
  drivers: {
    table: "drivers",
    writable: ["name", "contact", "identity_doc_key", "licence_no", "licence_doc_key", "licence_expiry", "active"],
    required: ["name"],
    listSql: `SELECT * FROM drivers ORDER BY active DESC, name`,
    // hard-delete guard: past bookings block outright (history is never rewritten);
    // upcoming ones must be reassigned first. dateExpr classifies by trip date.
    refs: [{ table: "car_bookings", col: "driver_id", label: "car booking", dateExpr: "COALESCE(end_date, start_date)" }]
  },
  users: {
    table: "users",
    writable: ["name", "email", "phone", "photo_key", "active"],
    required: ["name", "email"],
    listSql: `SELECT * FROM users ORDER BY active DESC, name`
  },
  enquiries: {
    table: "enquiries",
    // triage only — the submitted fields are immutable; just status + follow-up note.
    // An invalid status is rejected by the table's CHECK constraint (update_failed).
    writable: ["status", "note"],
    required: [],
    listSql: `SELECT * FROM enquiries ORDER BY id DESC`
  },
  customers: {
    // the shared customer registry (phone-keyed). Bookings resolve/link customers via
    // resolveCustomer on write; this generic CRUD backs the ?phone= lookup + admin edits.
    table: "customers",
    writable: ["name", "phone", "active"],
    required: [],
    listSql: `SELECT * FROM customers ORDER BY id DESC`
  }
};
var list = /* @__PURE__ */ __name(async (env, d) => json4({ data: (await env.DB.prepare(d.listSql).all()).results }), "list");
var getOne = /* @__PURE__ */ __name(async (env, d, id) => {
  const row = await env.DB.prepare(`SELECT * FROM ${d.table} WHERE id = ?`).bind(id).first();
  return row ? json4({ data: row }) : json4({ error: "not_found" }, 404);
}, "getOne");
var create = /* @__PURE__ */ __name(async (env, d, input, audit, entity) => {
  const data = pick3(input, d.writable);
  for (const r of d.required) if (!data[r]) return json4({ error: `missing_${r}` }, 400);
  const cols = Object.keys(data);
  if (!cols.length) return json4({ error: "empty_body" }, 400);
  const sql = `INSERT INTO ${d.table} (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")}) RETURNING *`;
  try {
    const row = await env.DB.prepare(sql).bind(...cols.map((c) => data[c])).first();
    if (audit && entity) {
      const label = auditLabel(entity, row);
      audit.record({ action: "create", entity, entity_id: row.id, entity_label: label, summary: `Added ${entity.replace(/_/g, " ")}${label ? " " + label : ""}`, changes: auditSnapshot(row, ["id", ...d.writable]) });
    }
    return json4({ data: row }, 201);
  } catch (e) {
    return json4({ error: "insert_failed", detail: String(e?.message || e) }, 400);
  }
}, "create");
var update = /* @__PURE__ */ __name(async (env, d, id, input, audit, entity) => {
  const data = pick3(input, d.writable);
  const cols = Object.keys(data);
  if (!cols.length) return json4({ error: "empty_body" }, 400);
  const before = audit && entity ? await env.DB.prepare(`SELECT * FROM ${d.table} WHERE id = ?`).bind(id).first() : null;
  const sql = `UPDATE ${d.table} SET ${cols.map((c) => `${c} = ?`).join(", ")} WHERE id = ? RETURNING *`;
  try {
    const row = await env.DB.prepare(sql).bind(...cols.map((c) => data[c]), id).first();
    if (!row) return json4({ error: "not_found" }, 404);
    if (audit && entity && before) {
      const label = auditLabel(entity, row);
      let summary = `Edited ${entity.replace(/_/g, " ")}${label ? " " + label : ""}`;
      if (entity === "enquiry" && before.status !== row.status) summary = `Enquiry ${label}: ${before.status} \u2192 ${row.status}`;
      audit.record({ action: "update", entity, entity_id: row.id, entity_label: label, summary, changes: auditDiff(before, row, d.writable) });
    }
    return json4({ data: row });
  } catch (e) {
    return json4({ error: "update_failed", detail: String(e?.message || e) }, 400);
  }
}, "update");
var softDelete = /* @__PURE__ */ __name(async (env, d, id, audit, entity) => {
  const row = await env.DB.prepare(`UPDATE ${d.table} SET active = 0 WHERE id = ? RETURNING *`).bind(id).first();
  if (!row) return json4({ error: "not_found" }, 404);
  if (audit && entity) {
    const label = auditLabel(entity, row);
    audit.record({ action: "deactivate", entity, entity_id: row.id, entity_label: label, summary: `Deactivated ${entity.replace(/_/g, " ")}${label ? " " + label : ""}` });
  }
  return json4({ ok: true });
}, "softDelete");
var hardDelete = /* @__PURE__ */ __name(async (env, d, id, audit, entity) => {
  const today = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
  for (const r of d.refs || []) {
    if (r.dateExpr) {
      const total = (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${r.table} WHERE ${r.col} = ?`).bind(id).first())?.n || 0;
      if (!total) continue;
      const upcoming = (await env.DB.prepare(
        `SELECT id, display_id, start_date, end_date FROM ${r.table} WHERE ${r.col} = ? AND ${r.dateExpr} >= ? ORDER BY ${r.dateExpr}`
      ).bind(id, today).all()).results;
      const past = total - upcoming.length;
      if (past > 0)
        return json4({ error: "historical", detail: `This driver is on ${past} past ${r.label}${past === 1 ? "" : "s"}. Historical records can't be reassigned \u2014 deactivate the driver instead.` }, 409);
      if (upcoming.length)
        return json4({ error: "reassign_required", detail: `This driver has ${upcoming.length} upcoming ${r.label}${upcoming.length === 1 ? "" : "s"}. Reassign ${upcoming.length === 1 ? "it" : "them"} to another driver before deleting.`, bookings: upcoming }, 409);
    } else {
      const n = (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${r.table} WHERE ${r.col} = ?`).bind(id).first())?.n || 0;
      if (n > 0)
        return json4({ error: "in_use", detail: `Still linked to ${n} ${r.label}${n === 1 ? "" : "s"} \u2014 deactivate instead.` }, 409);
    }
  }
  try {
    const row = await env.DB.prepare(`DELETE FROM ${d.table} WHERE id = ? RETURNING *`).bind(id).first();
    if (!row) return json4({ error: "not_found" }, 404);
    if (audit && entity) {
      const label = auditLabel(entity, row);
      audit.record({ action: "delete", entity, entity_id: row.id, entity_label: label, summary: `Deleted ${entity.replace(/_/g, " ")}${label ? " " + label : ""}`, changes: auditSnapshot(row, ["id", ...d.writable]) });
    }
    return json4({ ok: true });
  } catch (e) {
    return json4({ error: "delete_failed", detail: String(e?.message || e) }, 400);
  }
}, "hardDelete");
// ---- audit log (application-side; see migrations/0011_audit_logs.sql) ----
// The Worker is the single write chokepoint, so every mutation is logged here with
// the real actor (Cloudflare Access email), a semantic action, and a field-level
// diff. One audit row per user action. The INSERT is deferred to ctx.waitUntil(),
// so it never adds latency; actor resolution costs ZERO reads (email stored raw,
// the display name is LEFT JOINed at read time). Only an EDIT reads the old row.
var ENTITY_OF = { cars: "car", drivers: "driver", users: "user", enquiries: "enquiry", customers: "customer" };
var inr = /* @__PURE__ */ __name((n) => {
  const v = Math.round(Number(n) || 0), s = String(Math.abs(v));
  const grouped = s.length <= 3 ? s : s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",") + "," + s.slice(-3);
  return (v < 0 ? "-" : "") + "\u20B9" + grouped;
}, "inr");
function auditLabel(entity, row) {
  if (!row) return null;
  switch (entity) {
    case "car": return row.registration_no || "#" + row.id;
    case "driver":
    case "user": return row.name || "#" + row.id;
    case "customer": return row.name || row.phone || "#" + row.id;
    default: return row.display_id || (row.id != null ? "#" + row.id : null);
  }
}
__name(auditLabel, "auditLabel");
function auditSnapshot(row, cols) {
  const o = {};
  if (!row) return o;
  for (const c of cols) if (row[c] !== void 0) o[c] = row[c];
  return o;
}
__name(auditSnapshot, "auditSnapshot");
function auditDiff(oldRow, newRow, cols) {
  const changes = {};
  for (const c of cols) {
    const b = newRow ? newRow[c] : void 0;
    if (b === void 0) continue;
    const a = oldRow ? oldRow[c] : void 0;
    if (String(a ?? "") !== String(b ?? "")) changes[c] = { from: a ?? null, to: b ?? null };
  }
  return Object.keys(changes).length ? changes : null;
}
__name(auditDiff, "auditDiff");
// The actor is taken from `auth` (the verified Access-JWT email, or the dev-token's
// DEV_ACTOR_EMAIL) — never from the raw, spoofable Cf-Access-Authenticated-User-Email
// header. `via` ("access" | "token") is recorded in meta so prod (access) is tellable
// from local dev (token) in the log.
function makeAudit(request, env, url, auth) {
  const email = auth && auth.email || null;
  const meta = {
    ip: request.headers.get("CF-Connecting-IP") || null,
    country: request.cf && request.cf.country || null,
    user_agent: (request.headers.get("User-Agent") || "").slice(0, 300) || null,
    method: request.method,
    path: url.pathname,
    via: auth && auth.via || null
  };
  const events = [];
  return {
    email,
    record(ev) { if (ev && ev.action) events.push(ev); },
    async flush() {
      if (!events.length) return;
      try {
        await env.DB.batch(events.map((ev) => env.DB.prepare(
          "INSERT INTO audit_logs (actor_email, action, entity, entity_id, entity_label, summary, changes_json, meta_json) VALUES (?,?,?,?,?,?,?,?)"
        ).bind(
          email, ev.action, ev.entity ?? null, ev.entity_id ?? null, ev.entity_label ?? null,
          ev.summary ?? null, ev.changes ? JSON.stringify(ev.changes) : null, JSON.stringify(meta)
        )));
      } catch (e) {
        console.error("[audit] flush failed:", e?.message || e);
      }
    }
  };
}
__name(makeAudit, "makeAudit");
async function listAudit(env, url) {
  const p = url.searchParams;
  const limit = Math.min(200, Math.max(1, Number(p.get("limit")) || 100));
  // Filter clauses (shared by the data query AND the COUNT in page mode). `before` (keyset)
  // is NOT a filter — it's appended only on the keyset path below.
  const w = [], b = [];
  const action = p.get("action"); if (action) { w.push("al.action = ?"); b.push(action); }
  const entity = p.get("entity"); if (entity) { w.push("al.entity = ?"); b.push(entity); }
  const actor = p.get("actor"); if (actor) { w.push("al.actor_email = ?"); b.push(actor.trim().toLowerCase()); }
  const from = p.get("from"); if (from) { w.push("al.created_at >= ?"); b.push(from + " 00:00:00"); }
  const to = p.get("to"); if (to) { w.push("al.created_at <= ?"); b.push(to + " 23:59:59"); }
  const q = (p.get("q") || "").trim();
  if (q) {
    w.push("(al.actor_email LIKE ? OR al.entity_label LIKE ? OR al.summary LIKE ? OR u.name LIKE ?)");
    const like = "%" + q + "%"; b.push(like, like, like, like);
  }
  // The JOIN to users is needed even for COUNT because the `q` filter matches u.name.
  const base = `FROM audit_logs al LEFT JOIN users u ON lower(u.email) = al.actor_email`
    + (w.length ? " WHERE " + w.join(" AND ") : "");

  // Page mode (numbered pager): a total count + LIMIT/OFFSET. Triggered by `page`.
  const pageParam = Number(p.get("page"));
  if (pageParam) {
    const countRow = await env.DB.prepare(`SELECT COUNT(*) AS n ${base}`).bind(...b).first();
    const total = (countRow && countRow.n) || 0;
    const pageCount = Math.max(1, Math.ceil(total / limit));
    const page = Math.min(Math.max(1, pageParam), pageCount);
    const offset = (page - 1) * limit;
    const sql = `SELECT al.*, u.name AS actor_name ${base} ORDER BY al.id DESC LIMIT ? OFFSET ?`;
    const rows = (await env.DB.prepare(sql).bind(...b, limit, offset).all()).results;
    return json4({ data: rows, total, page, pageSize: limit, pageCount });
  }

  // Keyset mode (legacy "Load older" cursor): id < before, no total.
  const wk = w.slice(), bk = b.slice();
  const before = Number(p.get("before"));
  if (before) { wk.push("al.id < ?"); bk.push(before); }
  const where = wk.length ? " WHERE " + wk.join(" AND ") : "";
  const sql = `SELECT al.*, u.name AS actor_name FROM audit_logs al LEFT JOIN users u ON lower(u.email) = al.actor_email${where} ORDER BY al.id DESC LIMIT ?`;
  const rows = (await env.DB.prepare(sql).bind(...bk, limit + 1).all()).results;
  const hasMore = rows.length > limit;
  const data = hasMore ? rows.slice(0, limit) : rows;
  return json4({ data, next: hasMore ? data[data.length - 1].id : null });
}
__name(listAudit, "listAudit");
async function handleAdmin(request, env, url, ctx) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204 });
  const auth = await authorize(request, env);
  if (!auth.ok) return json4({ error: "unauthorized" }, 401);
  const parts = url.pathname.replace(/\/+$/, "").split("/").filter(Boolean);
  const method = request.method;
  const res = parts[1];
  const id = parts[2];
  const audit = makeAudit(request, env, url, auth);
  const resp = await (async () => {
  try {
    if (res === "audit-logs" && !id && method === "GET") return listAudit(env, url);
    if (res === "audit" && id === "session" && method === "POST") {
      audit.record({ action: "login", entity: "session", summary: "Signed in" });
      return json4({ ok: true });
    }
    if (res === "audit" && id === "outreach" && method === "POST") {
      const inp = await body(request) || {};
      const to = typeof inp.to === "string" ? inp.to.trim().slice(0, 80) : "";
      const entity = typeof inp.entity === "string" ? inp.entity.slice(0, 40) : null;
      const entity_id = Number.isFinite(Number(inp.entity_id)) ? Number(inp.entity_id) : null;
      const label = typeof inp.entity_label === "string" ? inp.entity_label.slice(0, 80) : null;
      audit.record({
        action: "contact", entity, entity_id, entity_label: label,
        summary: "WhatsApp message" + (to ? " to " + to : "")
      });
      return json4({ ok: true });
    }
    if (res === "health" && method === "GET") {
      return json4({ ok: true, counts: await env.DB.prepare(
        "SELECT (SELECT COUNT(*) FROM car_models) AS car_models, (SELECT COUNT(*) FROM users) AS users"
      ).first() });
    }
    if (res === "makes" && method === "GET") {
      const { results } = await env.DB.prepare("SELECT DISTINCT make FROM car_models ORDER BY make").all();
      return json4({ makes: results.map((x) => x.make) });
    }
    if (res === "car-models" && method === "GET") {
      const make = url.searchParams.get("make");
      const stmt = make ? env.DB.prepare("SELECT id, make, model, body_type, fuel_types FROM car_models WHERE make = ? ORDER BY model").bind(make) : env.DB.prepare("SELECT id, make, model, body_type, fuel_types FROM car_models ORDER BY make, model");
      return json4({ models: (await stmt.all()).results });
    }
    if (res === "travel-bookings" || res === "car-bookings" || res === "payments") {
      return handleBookings(request, env, url, res, id, audit);
    }
    if (res === "expenses" || res === "split-config" || res === "settlements") {
      return handleFinance(request, env, url, res, id, audit);
    }
    if (res === "upload" || res === "file") {
      return handleFiles(request, env, url, res, audit);
    }
    if (res === "customers" && !id && method === "GET" && url.searchParams.get("phone")) {
      const ph = url.searchParams.get("phone");
      const row = await env.DB.prepare("SELECT * FROM customers WHERE phone = ?").bind(ph).first();
      return json4({ data: row || null });
    }
    const d = RESOURCES[res];
    if (d) {
      const entity = ENTITY_OF[res];
      if (!id && method === "GET") return list(env, d);
      if (!id && method === "POST") return create(env, d, await body3(request) || {}, audit, entity);
      if (id && method === "GET") return getOne(env, d, id);
      if (id && (method === "PATCH" || method === "PUT")) return update(env, d, id, await body3(request) || {}, audit, entity);
      if (id && method === "DELETE") return url.searchParams.get("hard") ? hardDelete(env, d, id, audit, entity) : softDelete(env, d, id, audit, entity);
      return json4({ error: "method_not_allowed" }, 405);
    }
    return json4({ error: "not_found", path: url.pathname }, 404);
  } catch (err) {
    return json4({ error: "server_error", detail: String(err?.message || err) }, 500);
  }
  })();
  if (ctx && ctx.waitUntil) ctx.waitUntil(audit.flush()); else await audit.flush();
  return resp;
}
__name(handleAdmin, "handleAdmin");

// src/index.js
var WINDOW_SECONDS = 600;
var MAX_PER_WINDOW = 5;
var MAX_BODY_BYTES = 8192;
var FIELD_MAX = 2e3;
var index_default = {
  async scheduled(event, env, ctx) {
    // Daily audit-log prune (Cron Trigger in wrangler.toml): drop rows > 24 months old.
    try {
      await env.DB.prepare("DELETE FROM audit_logs WHERE created_at < datetime('now','-24 months')").run();
    } catch (e) {
      console.error("[audit] prune failed:", e?.message || e);
    }
  },
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/admin" || url.pathname.startsWith("/admin/")) {
      return handleAdmin(request, env, url, ctx);
    }
    const origin = request.headers.get("Origin") || "";
    const allowed = parseOrigins(env.ALLOWED_ORIGINS);
    const cors = corsHeaders(origin, allowed);
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }
    if (request.method !== "POST") {
      return json5({ error: "method_not_allowed" }, 405, cors);
    }
    if (allowed.length && !allowed.includes(origin)) {
      return json5({ error: "forbidden_origin" }, 403, cors);
    }
    if (env.NOTIFIER_KEY && request.headers.get("x-api-key") !== env.NOTIFIER_KEY) {
      return json5({ error: "forbidden" }, 403, cors);
    }
    if (Number(request.headers.get("content-length") || 0) > MAX_BODY_BYTES) {
      return json5({ error: "too_large" }, 413, cors);
    }
    let body4;
    try {
      body4 = await request.json();
    } catch {
      return json5({ error: "bad_json" }, 400, cors);
    }
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    if (await isRateLimited(env, ip)) {
      return json5({ error: "rate_limited" }, 429, cors);
    }
    if (env.TURNSTILE_SECRET) {
      const passed = await verifyTurnstile(env.TURNSTILE_SECRET, body4.turnstileToken, ip);
      if (!passed) return json5({ error: "challenge_failed" }, 403, cors);
    }
    const data = normalise(body4);
    if (!data.name) return json5({ error: "missing_name" }, 400, cors);
    if (!data.phone && !data.email) return json5({ error: "missing_contact" }, 400, cors);
    // Persist the enquiry FIRST so it's never lost even if email delivery fails.
    // Additive to the existing flow: the response below is unchanged (ok iff a
    // delivery channel succeeded); email_sent is backfilled after the attempt.
    let enquiryId = null;
    try {
      enquiryId = await saveEnquiry(env, data, request);
    } catch (err) {
      console.error("[enquiry] DB save failed:", err?.message || err);
    }
    const channels = [{ name: "email", run: sendEmail(env, data) }];
    const results = await Promise.allSettled(channels.map((c) => c.run));
    results.forEach((r, i) => {
      if (r.status === "rejected") {
        console.error(`[${channels[i].name}] failed:`, r.reason?.message || r.reason);
      }
    });
    const delivered = results.some((r) => r.status === "fulfilled");
    const emailIdx = channels.findIndex((c) => c.name === "email");
    const emailOk = emailIdx >= 0 && results[emailIdx]?.status === "fulfilled";
    if (enquiryId != null && emailOk) {
      await env.DB.prepare("UPDATE enquiries SET email_sent = 1 WHERE id = ?").bind(enquiryId).run()
        .catch((err) => console.error("[enquiry] email_sent update failed:", err?.message || err));
    }
    return delivered ? json5({ ok: true }, 200, cors) : json5({ error: "send_failed" }, 502, cors);
  }
};
var parseOrigins = /* @__PURE__ */ __name((s) => (s || "").split(",").map((o) => o.trim()).filter(Boolean), "parseOrigins");
function corsHeaders(origin, allowed) {
  const permit = allowed.length === 0 || allowed.includes(origin);
  return {
    "Access-Control-Allow-Origin": permit && origin ? origin : allowed[0] || "null",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, x-api-key",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin"
  };
}
__name(corsHeaders, "corsHeaders");
var json5 = /* @__PURE__ */ __name((obj, status, cors) => new Response(JSON.stringify(obj), {
  status,
  headers: { "Content-Type": "application/json", ...cors }
}), "json");
var str = /* @__PURE__ */ __name((v) => typeof v === "string" ? v.trim().slice(0, FIELD_MAX) : "", "str");
function normalise(body4) {
  return {
    name: str(body4.name),
    phone: str(body4.phone),
    email: str(body4.email),
    intent: str(body4.intent),
    where: str(body4.where),
    message: str(body4.message)
  };
}
__name(normalise, "normalise");
async function saveEnquiry(env, data, request) {
  const display_id = await nextId(env, "enquiry");
  const h = request.headers;
  const cap = /* @__PURE__ */ __name((v, n) => v ? String(v).slice(0, n) : null, "cap");
  const row = await insertRow(env, "enquiries", {
    name: data.name,
    phone: data.phone || null,
    email: data.email || null,
    intent: data.intent || null,
    destination: data.where || null,
    message: data.message || null,
    source_url: cap(h.get("Referer"), 500),
    country: (request.cf && request.cf.country) || null,
    ip: h.get("CF-Connecting-IP") || null,
    user_agent: cap(h.get("User-Agent"), 500)
  }, { display_id });
  return row ? row.id : null;
}
__name(saveEnquiry, "saveEnquiry");
async function isRateLimited(env, ip) {
  if (!env.RATE_LIMIT) return false;
  const key = `rl:${ip}`;
  const now = Date.now();
  let rec = null;
  try {
    rec = await env.RATE_LIMIT.get(key, "json");
  } catch (err) {
    console.error("KV read failed:", err?.message);
    return false;
  }
  const write = /* @__PURE__ */ __name((value, ttl) => env.RATE_LIMIT.put(key, JSON.stringify(value), {
    expirationTtl: Math.max(60, ttl)
    // KV enforces a 60s minimum
  }).catch((err) => console.error("KV write failed:", err?.message)), "write");
  if (!rec || typeof rec.reset !== "number" || now > rec.reset) {
    await write({ n: 1, reset: now + WINDOW_SECONDS * 1e3 }, WINDOW_SECONDS);
    return false;
  }
  if (rec.n >= MAX_PER_WINDOW) return true;
  await write({ n: rec.n + 1, reset: rec.reset }, Math.ceil((rec.reset - now) / 1e3));
  return false;
}
__name(isRateLimited, "isRateLimited");
async function verifyTurnstile(secret, token, ip) {
  if (!token) return false;
  const form = new FormData();
  form.append("secret", secret);
  form.append("response", token);
  if (ip && ip !== "unknown") form.append("remoteip", ip);
  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body: form
    });
    const out = await res.json();
    if (!out.success) console.warn("Turnstile rejected:", out["error-codes"]);
    return out.success === true;
  } catch (err) {
    console.error("Turnstile unreachable:", err?.message);
    return false;
  }
}
__name(verifyTurnstile, "verifyTurnstile");
var escapeHtml = /* @__PURE__ */ __name((s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;"), "escapeHtml");
function subjectFor(d) {
  const tail = d.where ? ` \xB7 ${d.where}` : "";
  return `Enquiry \u2013 ${d.name}${tail}`;
}
__name(subjectFor, "subjectFor");
function textBody(d) {
  const rows = [
    ["Name", d.name],
    ["Phone", d.phone],
    ["Email", d.email],
    ["Planning", d.intent],
    ["Where", d.where]
  ].filter(([, v]) => v);
  let out = rows.map(([k, v]) => `${k}: ${v}`).join("\n");
  if (d.message) out += `

Message:
${d.message}`;
  return out;
}
__name(textBody, "textBody");
function htmlBody(d) {
  const row = /* @__PURE__ */ __name((label, value) => value ? `<tr>
           <td style="padding:7px 16px 7px 0;color:#8a7b6d;font-size:13px;white-space:nowrap;vertical-align:top">${label}</td>
           <td style="padding:7px 0;color:#29211c;font-size:15px">${escapeHtml(value)}</td>
         </tr>` : "", "row");
  const message = d.message ? `<div style="margin-top:22px;padding-top:18px;border-top:1px solid #e2d8c8">
         <div style="color:#8a7b6d;font-size:13px;margin-bottom:6px">Message</div>
         <div style="color:#29211c;font-size:15px;line-height:1.6;white-space:pre-wrap">${escapeHtml(d.message)}</div>
       </div>` : "";
  const replyLine = d.email ? `<p style="margin:22px 0 0;color:#8a7b6d;font-size:13px">Reply to this email to answer ${escapeHtml(d.name)} directly.</p>` : "";
  return `<!doctype html><html><body style="margin:0;padding:24px;background:#f1ebe0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif">
    <div style="max-width:520px;margin:0 auto;background:#f6f1e7;border:1px solid #e2d8c8;border-radius:6px;padding:26px">
      <div style="color:#a9674c;font-size:11px;letter-spacing:.16em;text-transform:uppercase;margin-bottom:14px">New enquiry</div>
      <table style="border-collapse:collapse;width:100%">${row("Name", d.name) + row("Phone", d.phone) + row("Email", d.email) + row("Planning", d.intent) + row("Where", d.where)}</table>
      ${message}
      ${replyLine}
    </div>
  </body></html>`;
}
__name(htmlBody, "htmlBody");
async function sendEmail(env, d) {
  if (!env.RESEND_API_KEY) throw new Error("RESEND_API_KEY not set");
  const payload = {
    from: env.MAIL_FROM,
    to: [env.MAIL_TO],
    subject: subjectFor(d),
    text: textBody(d),
    html: htmlBody(d)
  };
  if (d.email) payload.reply_to = d.email;
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  });
  if (!res.ok) {
    throw new Error(`Resend ${res.status}: ${await res.text().catch(() => "")}`);
  }
  return res.json().catch(() => null);
}
__name(sendEmail, "sendEmail");
export {
  index_default as default
};
//# sourceMappingURL=index.js.map
