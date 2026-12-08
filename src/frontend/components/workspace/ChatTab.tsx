"use client";

import { useEffect, useRef, useState } from "react";
import { MessageSquare, Send, Users } from "lucide-react";
import { apiClient, broadcastTripUpdate } from "@/frontend/lib/api-client";
import { formatShortDateTime } from "@/frontend/lib/format";
import { useTripWorkspace } from "@/frontend/lib/TripWorkspaceContext";
import { Badge, Button, Card } from "../ui/Primitives";

export function ChatTab() {
  const { workspace, applyWorkspaceUpdate, refreshLatest, notify } =
    useTripWorkspace();
  const { trip, members, currentMember, messages } = workspace;
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const latestMessageId = messages.at(-1)?.id ?? null;
  const lastSeenIdRef = useRef<string | null>(latestMessageId);

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const isNewArrival =
      latestMessageId !== null && latestMessageId !== lastSeenIdRef.current;
    container.scrollTo({
      top: container.scrollHeight,
      behavior: isNewArrival ? "smooth" : "auto",
    });
    lastSeenIdRef.current = latestMessageId;
  }, [latestMessageId]);

  async function handleSend(e?: React.FormEvent) {
    e?.preventDefault();
    const trimmed = body.trim();
    if (!trimmed || sending) return;

    setSending(true);
    try {
      const res = await apiClient.sendMessage(trip.id, trimmed);
      setBody("");
      broadcastTripUpdate(trip.id, res.eventVersion);
      let hasSkippedEvents = false;
      applyWorkspaceUpdate((prev) => {
        if (res.eventVersion > prev.trip.eventVersion + 1) {
          hasSkippedEvents = true;
        }
        const nextMessages = prev.messages.some((m) => m.id === res.message.id)
          ? prev.messages
          : [...prev.messages, res.message];
        return {
          ...prev,
          trip: {
            ...prev.trip,
            eventVersion: Math.max(prev.trip.eventVersion, res.eventVersion),
          },
          messages: nextMessages,
        };
      });
      if (hasSkippedEvents) {
        void refreshLatest();
      }
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Could not send message",
        "error",
      );
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h2 className="text-base font-semibold flex items-center gap-2">
              <MessageSquare className="h-4 w-4 text-cyan-400" />
              Trip Group Chat
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Live collaborative chat across all {members.length} trip members
              (auto-synced across browsers).
            </p>
          </div>
          <Badge tone="cyan">
            <Users className="h-3 w-3" />
            {members.length} members
          </Badge>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {members.map((m) => {
            const isMe = currentMember?.id === m.id;
            return (
              <span
                key={m.id}
                className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px]"
              >
                <span
                  className="inline-flex h-4 w-4 items-center justify-center rounded-full text-[9px] font-bold text-slate-950"
                  style={{ backgroundColor: m.avatarColor }}
                >
                  {m.displayName.slice(0, 1).toUpperCase()}
                </span>
                <span className="font-medium text-[var(--text-primary)]">
                  {m.displayName}
                  {isMe ? " (You)" : ""}
                </span>
                {m.status === "LEFT" && (
                  <span className="text-[10px] text-amber-500 dark:text-amber-400">
                    · Left
                  </span>
                )}
              </span>
            );
          })}
        </div>
      </Card>

      <Card className="flex flex-col overflow-hidden">
        <div ref={scrollContainerRef} className="h-[420px] overflow-y-auto p-4 space-y-3">
          {messages.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center text-center text-xs text-[var(--text-muted)]">
              <MessageSquare className="h-7 w-7 text-cyan-400/70 mb-2" />
              <p className="font-medium text-[var(--text-primary)]">
                No messages yet
              </p>
              <p className="mt-1 max-w-xs">
                Coordinate meeting points, parallel routes, bookings, or
                settlements with everyone in the group.
              </p>
            </div>
          ) : (
            messages.map((msg) => {
              const isMe = currentMember?.id === msg.senderMemberId;
              const timeText = formatShortDateTime(msg.createdAt, trip.timezone);

              return (
                <div
                  key={msg.id}
                  className={`flex items-end gap-2.5 ${
                    isMe ? "flex-row-reverse" : "flex-row"
                  }`}
                >
                  <div
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold text-slate-950"
                    style={{ backgroundColor: msg.senderAvatarColor }}
                    title={msg.senderName}
                  >
                    {msg.senderName.slice(0, 2).toUpperCase()}
                  </div>

                  <div
                    className={`max-w-[78%] sm:max-w-[68%] rounded-2xl px-3.5 py-2.5 text-xs ${
                      isMe
                        ? "bg-cyan-500/18 border border-cyan-500/35 text-[var(--text-primary)] rounded-br-sm"
                        : "bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-primary)] rounded-bl-sm"
                    }`}
                  >
                    <div className="mb-1 flex flex-wrap items-center gap-1.5 text-[10px] text-[var(--text-muted)]">
                      <span className="font-semibold text-[var(--text-primary)]">
                        {isMe ? "You" : msg.senderName}
                      </span>
                      {msg.senderIsCreator ? (
                        <span className="text-amber-500 dark:text-amber-400">
                          Creator
                        </span>
                      ) : msg.senderRole === "ADMIN" ? (
                        <span className="text-indigo-500 dark:text-indigo-400">
                          Admin
                        </span>
                      ) : null}
                      {msg.senderStatus === "LEFT" && (
                        <span className="text-amber-500 dark:text-amber-400">
                          · Left early
                        </span>
                      )}
                      <span>· {timeText}</span>
                    </div>
                    <p className="whitespace-pre-wrap break-words leading-relaxed">
                      {msg.body}
                    </p>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <form
          onSubmit={handleSend}
          className="border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40 p-3 flex items-end gap-2"
        >
          <div className="flex-1">
            <textarea
              rows={2}
              maxLength={1500}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder={
                currentMember
                  ? `Message the group as ${currentMember.displayName}... (Enter to send)`
                  : "Message the group..."
              }
              className="w-full resize-none rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/60 focus:border-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/20"
            />
            {body.length > 1200 && (
              <div className="mt-1 text-right text-[10px] text-[var(--text-muted)]">
                {body.length}/1500
              </div>
            )}
          </div>
          <Button
            type="submit"
            disabled={sending || !body.trim()}
            className="h-10 shrink-0"
          >
            <Send className="h-3.5 w-3.5" />
            {sending ? "Sending..." : "Send"}
          </Button>
        </form>
      </Card>
    </div>
  );
}
