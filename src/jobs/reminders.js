const istHour = (now) => new Date(now.getTime() + 5.5 * 3600000).getUTCHours();

/** Follows up quiet chats, between 9 am and 9 pm IST only. */
export function createReminders({ db, conversations, now = () => new Date() }) {
  return async function remindDue(limit = 50) {
    const hour = istHour(now());
    if (hour < 9 || hour >= 21) return 0;
    const { rows } = await db.query(
      `select id from conversations where reminder_due_at <= now() and handled_by = 'bot'
         and state in ('collecting','awaiting_yes') order by reminder_due_at limit $1`, [limit]);
    for (const { id } of rows) await conversations.followUp(id);
    return rows.length;
  };
}
