"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowUp, LoaderCircle, MessageCircle, Plus, Search } from "lucide-react";
import { Avatar, Button, Input, PageHeading } from "@/components/ui";
import { useSession } from "@/components/session-provider";
import {
  connectToChatConversation,
  createChatConversation,
  fetchChatConversations,
  fetchChatMessages,
  fetchChatUserId,
  parseChatSocketEvent,
  type ChatConversation,
  type ChatMessage,
} from "@/lib/chat";
import { searchReaders } from "@/lib/community";

type SocketStatus = "connecting" | "connected" | "disconnected" | "error";
const conversationsKey = ["chat-conversations"] as const;
const userIdKey = ["chat-user-id"] as const;
const messagesKey = (conversationId: number) => ["chat-messages", conversationId] as const;

type ChatSocketEvent = ChatMessage | { type: "error"; message: string };

function messageFromSocket(data: string): ChatSocketEvent | null {
  try {
    const parsed: unknown = JSON.parse(data);
    if (
      typeof parsed === "object"
      && parsed !== null
      && "type" in parsed
      && parsed.type === "error"
      && "message" in parsed
      && typeof parsed.message === "string"
    ) {
      return { type: "error", message: parsed.message };
    }
    return parseChatSocketEvent(parsed);
  } catch {
    return null;
  }
}

function formatTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(date);
}

function formatDay(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(date);
}

export function ChatContent() {
  const session = useSession();
  const queryClient = useQueryClient();
  const authenticated = session.status === "authenticated";
  const username = session.profile?.username ?? "";
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [readerInput, setReaderInput] = useState("");
  const [readerSearch, setReaderSearch] = useState("");
  const [draft, setDraft] = useState("");
  const [socketStatus, setSocketStatus] = useState<SocketStatus>("disconnected");
  const [socketError, setSocketError] = useState("");
  const [retrySocket, setRetrySocket] = useState(0);
  const [mobileChatOpen, setMobileChatOpen] = useState(false);
  const socketRef = useRef<WebSocket | null>(null);
  const messageEndRef = useRef<HTMLDivElement>(null);

  const userQuery = useQuery({
    queryKey: [...userIdKey, username],
    queryFn: fetchChatUserId,
    enabled: authenticated,
  });
  const conversationsQuery = useQuery({
    queryKey: [...conversationsKey, username],
    queryFn: fetchChatConversations,
    enabled: authenticated,
  });
  const selectedConversation = conversationsQuery.data?.find(
    (conversation) => conversation.id === selectedId,
  ) ?? null;
  const currentUserId = userQuery.data;
  const otherParticipant = selectedConversation?.participant_details.find(
    (participant) => participant.id !== currentUserId,
  );
  const messageQuery = useQuery({
    queryKey: selectedId ? messagesKey(selectedId) : ["chat-messages", "none"],
    queryFn: async () => {
      const history = await fetchChatMessages(selectedId as number);
      const liveMessages = queryClient.getQueryData<ChatMessage[]>(messagesKey(selectedId as number)) ?? [];
      const messagesById = new Map<number, ChatMessage>();
      for (const message of [...history, ...liveMessages]) {
        messagesById.set(message.id, message);
      }
      return [...messagesById.values()].sort(
        (left, right) => left.created_at.localeCompare(right.created_at) || left.id - right.id,
      );
    },
    enabled: authenticated && selectedId !== null,
  });
  const searchQuery = useQuery({
    queryKey: ["chat-reader-search", username, readerSearch],
    queryFn: () => searchReaders(readerSearch),
    enabled: authenticated && Boolean(readerSearch),
  });

  const conversations = conversationsQuery.data ?? [];
  const messages = messageQuery.data ?? [];
  const connectionMutation = useMutation({
    mutationFn: createChatConversation,
    onSuccess: async (conversation) => {
      await queryClient.invalidateQueries({ queryKey: conversationsKey });
      setSelectedId(conversation.id);
      setMobileChatOpen(true);
      setReaderSearch("");
      setReaderInput("");
    },
  });

  const conversationNames = useMemo(() => {
    const names = new Map<number, string>();
    for (const conversation of conversations) {
      const peer = conversation.participant_details.find(
        (participant) => participant.id !== currentUserId,
      );
      if (peer) names.set(conversation.id, peer.username);
    }
    return names;
  }, [conversations, currentUserId]);

  useEffect(() => {
    if (selectedId === null || !authenticated) return;

    let active = true;
    let socket: WebSocket | null = null;
    setSocketStatus("connecting");
    setSocketError("");

    void connectToChatConversation(selectedId).then((connection) => {
      if (!active) {
        connection.close();
        return;
      }

      socket = connection;
      socketRef.current = connection;
      connection.addEventListener("open", () => {
        if (active) setSocketStatus("connected");
      });
      connection.addEventListener("message", (event) => {
        if (!active || typeof event.data !== "string") return;
        const message = messageFromSocket(event.data);
        if (!message) {
          setSocketError("Cradle received an unexpected message from the chat server.");
          return;
        }
        if (message.type === "error") {
          setSocketError(message.message);
          return;
        }
        queryClient.setQueryData<ChatMessage[]>(
          messagesKey(selectedId),
          (existing = []) => existing.some((item) => item.id === message.id)
            ? existing
            : [...existing, message],
        );
      });
      connection.addEventListener("error", () => {
        if (active) {
          setSocketStatus("error");
          setSocketError("The live connection encountered a problem. Try reconnecting.");
        }
      });
      connection.addEventListener("close", (event) => {
        if (!active) return;
        setSocketStatus("disconnected");
        if (event.code === 4401) {
          setSocketError("Your chat connection expired. Reconnect to continue.");
        } else if (event.code === 4403) {
          setSocketError("You no longer have access to this conversation.");
        }
      });
    }).catch((error: unknown) => {
      if (!active) return;
      setSocketStatus("error");
      setSocketError(error instanceof Error ? error.message : "The chat connection could not be opened.");
    });

    return () => {
      active = false;
      socketRef.current = null;
      socket?.close();
    };
  }, [authenticated, queryClient, retrySocket, selectedId]);

  useEffect(() => {
    messageEndRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [messages.length, selectedId]);

  function submitReaderSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = readerInput.trim().replace(/^@/, "");
    if (query) setReaderSearch(query);
  }

  function startConversation(readerId: number) {
    const existing = conversations.find(
      (conversation) => conversation.participants.length === 2
        && conversation.participants.includes(readerId)
        && conversation.participants.includes(currentUserId ?? -1),
    );
    if (existing) {
      setSelectedId(existing.id);
      setMobileChatOpen(true);
      setReaderSearch("");
      setReaderInput("");
      return;
    }
    connectionMutation.mutate(readerId);
  }

  function submitMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.trim();
    const socket = socketRef.current;
    if (!text || !socket || socket.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify({ type: "chat.message", content: text }));
    setDraft("");
  }

  function selectConversation(conversation: ChatConversation) {
    setSelectedId(conversation.id);
    setMobileChatOpen(true);
    setSocketError("");
  }

  const socketLabel = socketStatus === "connected"
    ? "Live"
    : socketStatus === "connecting"
      ? "Connecting"
      : socketStatus === "error"
        ? "Connection issue"
        : "Offline";

  return (
    <div className="chat-page">
      <PageHeading
        title="Messages"
        description="A quiet place to talk about the books that stay with you."
      />

      <section
        className={`chat-layout card${mobileChatOpen ? " chat-layout--conversation-open" : ""}`}
        aria-label="Private messages"
      >
        <aside className="chat-sidebar" aria-label="Your conversations">
          <div className="chat-sidebar-heading">
            <div>
              <h2>Your reading circle</h2>
              <p>{conversations.length} {conversations.length === 1 ? "conversation" : "conversations"}</p>
            </div>
            <span className="chat-heading-icon" aria-hidden="true"><MessageCircle size={18} /></span>
          </div>

          <form className="chat-reader-search" onSubmit={submitReaderSearch} role="search">
            <label htmlFor="chat-reader-search">Start a conversation</label>
            <div className="chat-search-row">
              <Search size={16} aria-hidden="true" />
              <Input
                id="chat-reader-search"
                value={readerInput}
                onChange={(event) => setReaderInput(event.target.value)}
                placeholder="Search exact username"
                autoComplete="off"
              />
              <Button type="submit" variant="ghost" aria-label="Search readers">
                <ArrowUp size={15} />
              </Button>
            </div>
          </form>

          {readerSearch && (
            <div className="chat-search-results" aria-live="polite">
              {searchQuery.isPending && <p role="status">Looking for @{readerSearch}…</p>}
              {searchQuery.isError && (
                <p className="chat-inline-error" role="alert">{searchQuery.error.message}</p>
              )}
              {searchQuery.isSuccess && searchQuery.data.length === 0 && (
                <p>No reader found with that username.</p>
              )}
              {searchQuery.data?.map((reader) => (
                <article className="chat-search-result" key={reader.id}>
                  <Avatar name={reader.username} />
                  <span>{reader.username}</span>
                  <Button
                    variant="secondary"
                    disabled={connectionMutation.isPending}
                    onClick={() => startConversation(reader.id)}
                    aria-label={`Message ${reader.username}`}
                  >
                    {connectionMutation.isPending ? <LoaderCircle size={14} className="chat-spin" /> : <Plus size={14} />}
                    Message
                  </Button>
                </article>
              ))}
              {connectionMutation.isError && (
                <p className="chat-inline-error" role="alert">{connectionMutation.error.message}</p>
              )}
            </div>
          )}

          <div className="chat-conversation-list">
            {conversationsQuery.isPending && <p className="chat-list-status" role="status">Gathering your conversations…</p>}
            {conversationsQuery.isError && (
              <div className="chat-list-status" role="alert">
                <p>{conversationsQuery.error.message}</p>
                <Button variant="secondary" onClick={() => void conversationsQuery.refetch()}>Try again</Button>
              </div>
            )}
            {conversationsQuery.isSuccess && conversations.length === 0 && (
              <div className="chat-list-empty">
                <MessageCircle size={22} />
                <p>No conversations yet.</p>
                <span>Search for a reader above to say hello.</span>
              </div>
            )}
            {conversations.map((conversation) => {
              const name = conversationNames.get(conversation.id) ?? "Reader";
              return (
                <button
                  type="button"
                  className={`chat-conversation-item${selectedId === conversation.id ? " chat-conversation-item--active" : ""}`}
                  key={conversation.id}
                  onClick={() => selectConversation(conversation)}
                  aria-current={selectedId === conversation.id ? "true" : undefined}
                >
                  <Avatar name={name} />
                  <span className="chat-conversation-copy">
                    <span className="chat-conversation-name">{name}</span>
                    <span className="chat-conversation-preview">A private conversation</span>
                  </span>
                  <time className="chat-conversation-date" dateTime={conversation.created_at}>
                    {formatDay(conversation.created_at)}
                  </time>
                </button>
              );
            })}
          </div>
        </aside>

        <section className="chat-thread" aria-label="Conversation">
          {!selectedConversation ? (
            <div className="chat-welcome">
              <span className="chat-welcome-mark"><MessageCircle size={25} /></span>
              <h2>Good conversations begin with a shared story.</h2>
              <p>Choose someone from your reading circle, or find a reader to start a private chat.</p>
            </div>
          ) : (
            <>
              <header className="chat-thread-header">
                <Button
                  className="chat-back-button"
                  variant="ghost"
                  onClick={() => setMobileChatOpen(false)}
                  aria-label="Back to conversations"
                >
                  <ArrowLeft size={17} />
                </Button>
                <Avatar name={otherParticipant?.username ?? "Reader"} />
                <div className="chat-thread-person">
                  <h2>{otherParticipant?.username ?? "Reader"}</h2>
                  <p><span className={`chat-status-dot chat-status-dot--${socketStatus}`} />{socketLabel}</p>
                </div>
                {(socketStatus === "error" || socketStatus === "disconnected") && (
                  <Button
                    variant="secondary"
                    onClick={() => setRetrySocket((count) => count + 1)}
                  >
                    Reconnect
                  </Button>
                )}
              </header>

              {socketError && <p className="chat-socket-error" role="alert">{socketError}</p>}

              <div className="chat-message-list" aria-live="polite" aria-label="Messages">
                {messageQuery.isPending && <p className="chat-history-status" role="status">Opening your conversation…</p>}
                {messageQuery.isError && (
                  <div className="chat-history-status" role="alert">
                    <p>{messageQuery.error.message}</p>
                    <Button variant="secondary" onClick={() => void messageQuery.refetch()}>Load history again</Button>
                  </div>
                )}
                {messageQuery.isSuccess && messages.length === 0 && (
                  <div className="chat-first-message">
                    <p>This conversation is just beginning.</p>
                    <span>Send a note about a book, a passage, or whatever you’re reading.</span>
                  </div>
                )}
                {messages.map((message) => {
                  const ownMessage = message.sender === currentUserId;
                  return (
                    <article
                      className={`chat-message${ownMessage ? " chat-message--own" : ""}`}
                      key={message.id}
                    >
                      <div className="chat-message-meta">
                        <span>{ownMessage ? "You" : message.sender_username}</span>
                        <time dateTime={message.created_at}>{formatTime(message.created_at)}</time>
                      </div>
                      <p>{message.content}</p>
                    </article>
                  );
                })}
                <div ref={messageEndRef} />
              </div>

              <form className="chat-composer" onSubmit={submitMessage}>
                <label className="sr-only" htmlFor="chat-message-input">Write a message</label>
                <Input
                  id="chat-message-input"
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  placeholder="Write a thoughtful note…"
                  maxLength={2000}
                  disabled={socketStatus !== "connected"}
                />
                <Button
                  type="submit"
                  disabled={socketStatus !== "connected" || !draft.trim()}
                  aria-label="Send message"
                >
                  <ArrowUp size={17} />
                  <span>Send</span>
                </Button>
                <span className="chat-character-count">{draft.length}/2000</span>
              </form>
            </>
          )}
        </section>
      </section>
    </div>
  );
}
