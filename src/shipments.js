/** Saves an NDR from the TMS. Safe to repeat: the same event updates its own row. */
export async function saveNdr(db, tenantId, n) {
  await db.query(
    `insert into shipments (tenant_id, awb, ndr_id, brand, reason_code, courier_remark, attempt_no,
       attempted_at, payment_mode, cod_amount, customer, address, items)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
     on conflict (tenant_id, awb) do update set
       ndr_id = excluded.ndr_id, reason_code = excluded.reason_code, courier_remark = excluded.courier_remark,
       attempt_no = excluded.attempt_no, attempted_at = excluded.attempted_at, payment_mode = excluded.payment_mode,
       customer = excluded.customer, address = excluded.address, fetched_at = now()`,
    [tenantId, n.awb, n.ndr_id, n.brand, n.reason_code, n.courier_remark ?? null, n.attempt_no ?? null,
      n.attempted_at ?? null, n.payment_mode ?? null, n.cod_amount ?? null,
      JSON.stringify(n.customer ?? {}), JSON.stringify(n.address ?? {}), JSON.stringify(n.items ?? [])],
  );
}

export async function getShipment(db, tenantId, awb) {
  const { rows } = await db.query('select * from shipments where tenant_id = $1 and awb = $2', [tenantId, awb]);
  return rows[0] ?? null;
}
