/** Looks a pincode up once and remembers it, to save TMS calls. Returns null if the TMS cannot say. */
export function createPincodes({ db, maxAgeDays = 7 }) {
  return async function isServiceable(client, pincode) {
    const { rows } = await db.query(
      `select serviceable from pincodes where pincode = $1 and fetched_at > now() - $2 * interval '1 day'`,
      [pincode, maxAgeDays],
    );
    if (rows[0]) return rows[0].serviceable;
    const found = await client.getPincode(pincode).catch(() => null);
    if (!found) return null;
    await db.query(
      `insert into pincodes (pincode, serviceable) values ($1, $2)
       on conflict (pincode) do update set serviceable = excluded.serviceable, fetched_at = now()`,
      [pincode, found.serviceable === true],
    );
    return found.serviceable === true;
  };
}
