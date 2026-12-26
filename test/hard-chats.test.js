import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFile } from 'node:child_process';

// Every harder chat that was once missed must stay fixed, with the model off.
test('all harder chats, rules only', async () => {
  const out = await new Promise((resolve) => execFile(process.execPath, ['eval/hard.js'], { env: { ...process.env, GEMINI_API_KEY: '' } }, (_e, stdout) => resolve(stdout)));
  const [, right, total] = /Hard chats: (\d+)\/(\d+)/.exec(out) ?? [];
  assert.ok(total > 140 && right === total, out);
});
