import { getStoredToken } from "./auth";
import { apiRequest } from "./api";

async function authenticatedChatRequest(path, options = {}) {
  const token = await getStoredToken();
  if (!token) throw new Error("Your session has expired. Please sign in again.");
  return apiRequest(path, { ...options, token });
}

export function getChatConversations(limit = 20, offset = 0) {
  return authenticatedChatRequest(`/chat/conversations?limit=${limit}&offset=${offset}`);
}

export function createChatConversation() {
  return authenticatedChatRequest("/chat/conversations", { method: "POST" });
}

export function getChatConversation(id) {
  return authenticatedChatRequest(`/chat/conversations/${id}`);
}

export function renameChatConversation(id, title) {
  return authenticatedChatRequest(`/chat/conversations/${id}`, {
    method: "PATCH",
    body: { title },
  });
}

export function deleteChatConversation(id) {
  return authenticatedChatRequest(`/chat/conversations/${id}`, { method: "DELETE" });
}

export function deleteAllChatConversations() {
  return authenticatedChatRequest("/chat/conversations", { method: "DELETE" });
}

export function sendChatMessage(id, message, language, clientMessageId) {
  return authenticatedChatRequest(`/chat/conversations/${id}/messages`, {
    method: "POST",
    // Keep the client waiting slightly longer than the backend's maximum AI timeout.
    timeoutMs: 175000,
    body: { message, language, client_message_id: clientMessageId },
  });
}
