import fs from 'node:fs';

/** Prices and assumptions. Change config/costs.json, not this file. */
export const COSTS = JSON.parse(fs.readFileSync(new URL('../../config/costs.json', import.meta.url)));

/** Rupees for a period: model tokens, channel messages and the period's share of hosting. */
export function costInr({ tokensIn, tokensOut, messages, days }, c = COSTS) {
  const model = ((tokensIn * c.model_usd_per_million_input + tokensOut * c.model_usd_per_million_output) / 1e6) * c.usd_to_inr;
  const channel = messages * c.channel_inr_per_message;
  const hosting = (c.hosting_usd_per_month * c.usd_to_inr * days) / 30;
  return { model, channel, hosting, total: model + channel + hosting };
}
