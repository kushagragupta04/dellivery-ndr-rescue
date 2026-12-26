import { mayHoldAddress, maskForModel } from '../safety/mask.js';
import { log } from '../safety/log.js';
import { readWithRules } from './rules.js';

const CLEAR = ['stop', 'abusive', 'cancel', 'discount', 'day', 'slot', 'received', 'offTopic', 'prepaid', 'wrongPerson', 'human', 'address'];
const wordCount = (text) => text.trim().split(/\s+/).length;

/** The rules found nothing, or only a yes/no inside a longer sentence they may have misread. */
export function needsModel(rules, text) {
  if (CLEAR.some((k) => rules[k])) return false;
  return !(rules.yes || rules.no) || wordCount(text) > 5;
}

/**
 * Reads a customer message. Rules go first: they are free, instant and cannot be
 * talked round. Only a message they cannot read goes to the model, masked, and
 * never one that may hold an address. If the model fails, the rules' answer stands.
 */
export function createReader({ db, model = null, maxCallsPerChat = 12 }) {
  return async function read(text, { conversation, shipment }) {
    const rules = readWithRules(text);
    const asked = conversation.draft?.asked;
    if (!model || !needsModel(rules, text) || mayHoldAddress(text, asked)) return rules;
    const { rows: [{ used }] } = await db.query('select count(*)::int as used from llm_calls where conversation_id = $1', [conversation.id]);
    if (used >= maxCallsPerChat) return rules;

    const pending = Object.keys(conversation.draft?.pending ?? {}).join(' and ');
    const context = pending ? `asked the customer to confirm: ${pending}` : `asked the customer about: ${asked ?? 'the delivery'}`;
    const prompt = `The assistant ${context}.\nCustomer message: """${maskForModel(text, shipment)}"""`;
    const answer = await model.label(prompt);
    await db.query(
      `insert into llm_calls (conversation_id, model, masked_prompt, tokens_in, tokens_out, ok, ms) values ($1,$2,$3,$4,$5,$6,$7)`,
      [conversation.id, model.name, prompt, answer.tokensIn, answer.tokensOut, answer.ok, answer.ms]);
    if (!answer.ok) {
      log('warn', 'model did not answer; using rules', { error: answer.error });
      return rules;
    }
    return { ...answer.reading, by: 'model' };
  };
}
