import { useEffect, useRef, useState } from "react";

import { UserAvatar } from "@/components/user-avatar";
import { conversationImage, type ConversationSummary } from "./chat-api";
import { useConversationImages } from "./conversation-images";

export function ConversationListAvatar({ conversation, name, viewerId }: {
  conversation: ConversationSummary;
  name: string;
  viewerId?: string;
}) {
  const legacyImage = conversationImage(conversation, viewerId);
  if (!viewerId || conversation.type === "dm" || conversation.myStatus !== "active") {
    return <UserAvatar name={name} image={legacyImage} />;
  }
  return <PrivateListAvatar key={JSON.stringify([viewerId, conversation.id])}
    viewerId={viewerId} conversationId={conversation.id} name={name} fallback={legacyImage} />;
}

function PrivateListAvatar({ viewerId, conversationId, name, fallback }: {
  viewerId: string;
  conversationId: string;
  name: string;
  fallback: string | null;
}) {
  const marker = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const element = marker.current;
    // Keep the existing fallback in browsers without visibility observation.
    if (!element || typeof IntersectionObserver !== "function") return;
    const visibility = new IntersectionObserver(([entry]) => setVisible(entry?.isIntersecting === true));
    visibility.observe(element);
    return () => visibility.disconnect();
  }, []);
  const { avatar } = useConversationImages(viewerId, conversationId, visible, true);
  return (
    <span ref={marker} className="block">
      <UserAvatar name={name} image={avatar ?? fallback} />
    </span>
  );
}
