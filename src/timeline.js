/** Appends one event to a shipment's timeline. Pass a transaction to keep it atomic. */
export function addEvent(q, { tenantId, awb, conversationId = null, type, detail = {} }) {
  return q.query(
    'insert into timeline (tenant_id, awb, conversation_id, type, detail) values ($1, $2, $3, $4, $5)',
    [tenantId, awb, conversationId, type, JSON.stringify(detail)],
  );
}
