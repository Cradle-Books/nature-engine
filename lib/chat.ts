import { API_BASE_URL, apiRequest, ApiError, isObject } from "./http";

export type ChatMessage = {
  type: "chat.message";
  id: number;
  conversation: number;
  sender: number;
  sender_username: string;
  content: string;
  created_at: string;
};

export type ChatParticipant = { id: number; username: string };
export type ChatConversation = {
  id: number;
  participants: number[];
  participant_details: ChatParticipant[];
  created_at: string;
};

function parseConversation(value: unknown): ChatConversation {
  if (
    !isObject(value)
    || typeof value.id !== "number"
    || !Array.isArray(value.participants)
    || !Array.isArray(value.participant_details)
    || typeof value.created_at !== "string"
  ) {
    throw new Error("A conversation response has an unexpected format.");
  }

  const participants = value.participants;
  const participantDetails = value.participant_details;
  if (
    !participants.every((id): id is number => typeof id === "number")
    || !participantDetails.every(
      (person) => isObject(person)
        && typeof person.id === "number"
        && typeof person.username === "string",
    )
  ) {
    throw new Error("Conversation participants have an unexpected format.");
  }

  return {
    id: value.id,
    participants,
    participant_details: participantDetails as ChatParticipant[],
    created_at: value.created_at,
  };
}

function parseMessage(value: unknown): ChatMessage {
  if (
    !isObject(value)
    || typeof value.id !== "number"
    || typeof value.conversation !== "number"
    || typeof value.sender !== "number"
    || typeof value.sender_username !== "string"
    || typeof value.content !== "string"
    || typeof value.created_at !== "string"
  ) {
    throw new Error("A chat message has an unexpected format.");
  }

  return { ...value, type: "chat.message" } as ChatMessage;
}

export async function fetchChatConversations(): Promise<ChatConversation[]> {
  const data = await apiRequest("/api/chat/conversations/", {}, true);
  if (!Array.isArray(data)) {
    throw new Error("The conversation list has an unexpected format.");
  }
  return data.map(parseConversation);
}

export async function createChatConversation(participantId: number): Promise<ChatConversation> {
  const data = await apiRequest(
    "/api/chat/create/",
    {
      method: "POST",
      body: JSON.stringify({ participants: [participantId] }),
    },
    true,
  );
  return parseConversation(data);
}

export async function fetchChatMessages(conversationId: number): Promise<ChatMessage[]> {
  const data = await apiRequest(
    `/api/chat/conversations/${conversationId}/messages/`,
    {},
    true,
  );
  if (!Array.isArray(data)) {
    throw new Error("The message history has an unexpected format.");
  }
  return data.map(parseMessage);
}

export async function fetchChatUserId(): Promise<number> {
  const data = await apiRequest("/api/chat/me/", {}, true);
  if (!isObject(data) || typeof data.id !== "number") {
    throw new Error("Your chat profile has an unexpected format.");
  }
  return data.id;
}

export async function connectToChatConversation(conversationId: number): Promise<WebSocket> {
  if (!Number.isSafeInteger(conversationId) || conversationId < 1) {
    throw new TypeError("conversationId must be a positive integer.");
  }

  const ticketData = await apiRequest(
    "/api/chat/websocket-ticket/",
    { method: "POST" },
    true,
  );
  if (!isObject(ticketData) || typeof ticketData.ticket !== "string" || !ticketData.ticket) {
    throw new ApiError("The chat connection ticket was invalid.", 500);
  }

  const apiUrl = new URL(API_BASE_URL);
  if (apiUrl.protocol !== "http:" && apiUrl.protocol !== "https:") {
    throw new ApiError("The chat server URL must use HTTP or HTTPS.", 0);
  }

  const socketUrl = new URL(`/ws/chat/${conversationId}/`, apiUrl);
  socketUrl.protocol = apiUrl.protocol === "https:" ? "wss:" : "ws:";
  socketUrl.searchParams.set("ticket", ticketData.ticket);
  return new WebSocket(socketUrl);
}

export function parseChatSocketEvent(value: unknown): ChatMessage | null {
  if (!isObject(value) || value.type !== "chat.message") return null;
  return parseMessage(value);
}
