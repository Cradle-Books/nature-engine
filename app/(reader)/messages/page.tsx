import type { Metadata } from "next";
import { ChatContent } from "@/components/chat/chat";
import "./chat.css";

export const metadata: Metadata = { title: "Messages - Cradle" };

export default function MessagesPage() {
  return <ChatContent />;
}
