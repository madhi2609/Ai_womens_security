'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { groupConversationsByDate, createClientMessageId } = require('../services/chatHistory.cjs');

test('history groups by local day into required date buckets', () => {
  const now = new Date(2026, 10, 12, 12);
  const dates = [
    new Date(2026, 10, 12, 1),
    new Date(2026, 10, 11, 15),
    new Date(2026, 10, 8, 9),
    new Date(2026, 10, 1, 9),
  ];
  const groups = groupConversationsByDate(dates.map((date, id) => ({ id, updated_at: date.toISOString() })), now);
  assert.deepEqual(groups.map((group) => group.title), ['Today', 'Yesterday', 'Previous 7 days', 'Older']);
  assert.deepEqual(groups.map((group) => group.items.length), [1, 1, 1, 1]);
});

test('history keeps input ordering within each group and client request ids are unique', () => {
  const now = new Date(2026, 10, 12, 12);
  const list = [{ id: 4, updated_at: now }, { id: 3, updated_at: now }];
  assert.deepEqual(groupConversationsByDate(list, now)[0].items.map((item) => item.id), [4, 3]);
  assert.notEqual(createClientMessageId(1, () => 0.1), createClientMessageId(1, () => 0.2));
});
