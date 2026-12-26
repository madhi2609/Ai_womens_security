BEGIN;

ALTER TABLE chat_messages
    ADD COLUMN IF NOT EXISTS client_message_id VARCHAR(80);

ALTER TABLE chat_messages
    ADD COLUMN IF NOT EXISTS status VARCHAR(12) NOT NULL DEFAULT 'completed';

CREATE UNIQUE INDEX IF NOT EXISTS uq_chat_messages_conversation_client_request
    ON chat_messages (conversation_id, client_message_id)
    WHERE client_message_id IS NOT NULL AND role = 'user';

COMMIT;
