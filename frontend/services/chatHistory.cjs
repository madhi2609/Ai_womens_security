'use strict';

function startOfLocalDay(value) {
  const date = new Date(value);
  date.setHours(0, 0, 0, 0);
  return date;
}

function groupConversationsByDate(conversations, now = new Date()) {
  const today = startOfLocalDay(now);
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const sevenDaysAgo = new Date(today);
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
  const groups = [
    { title: 'Today', items: [] },
    { title: 'Yesterday', items: [] },
    { title: 'Previous 7 days', items: [] },
    { title: 'Older', items: [] },
  ];

  for (const conversation of conversations || []) {
    const updated = startOfLocalDay(conversation.updated_at || conversation.created_at || now);
    const group = updated >= today
      ? groups[0]
      : updated >= yesterday
        ? groups[1]
        : updated >= sevenDaysAgo
          ? groups[2]
          : groups[3];
    group.items.push(conversation);
  }
  return groups.filter((group) => group.items.length > 0);
}

function createClientMessageId(now = Date.now(), random = Math.random) {
  return `chat-${now}-${random().toString(36).slice(2, 12)}`;
}

module.exports = { groupConversationsByDate, createClientMessageId };
