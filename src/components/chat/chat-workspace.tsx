"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Ban,
  Check,
  CheckCheck,
  Flag,
  Lock,
  Megaphone,
  MessageSquare,
  Pin,
  Plus,
  Reply,
  Search,
  Send,
  ShieldAlert,
  Trash2,
  Unlock,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import {
  containsExternalUrl,
  countGraphemes,
  exceedsMaxDigits,
  MAX_CHAT_MESSAGE_GRAPHEMES,
  PHONE_NUMBER_OR_DIGITS_ERROR,
} from "@/modules/chat/validation";

export type ChatConversationDTO = {
  id: string;
  type: "PRIVATE" | "GLOBAL_GROUP" | "SPECIALIZED_GROUP";
  category: string;
  name: string;
  isDisabled: boolean;
  privateAdminId: string | null;
  privatePartnerId: string | null;
  unreadCount: number;
  participantCount: number;
  lastMessage: {
    id: string;
    content: string;
    senderId: string;
    isBroadcast: boolean;
    createdAt: string;
  } | null;
  lastMessageAt: string | null;
};

export type ChatContactDTO = {
  userId: string;
  partnerId: string | null;
  displayName: string;
  code: string | null;
  role: string;
};

export type ChatMessageDTO = {
  id: string;
  conversationId: string;
  senderId: string;
  senderName: string;
  senderRole: string;
  content: string;
  replyTo: {
    id: string;
    content: string;
    senderName: string;
  } | null;
  mentionedUserIds: string[];
  isPinned: boolean;
  isBroadcast: boolean;
  createdAt: string;
};

type MemberDTO = {
  userId: string;
  displayName: string;
  role: string;
  lastReadAt: string | null;
};

type PinnedDTO = {
  id: string;
  content: string;
  senderId: string;
  pinnedAt: string | null;
};

type ReportDTO = {
  id: string;
  reason: string;
  details: string | null;
  status: "OPEN" | "REVIEWED" | "RESOLVED" | "DISMISSED";
  createdAt: string;
  conversation: { id: string; name: string | null; type: string };
  message: { id: string; content: string } | null;
  reporter: { firstName: string; lastName: string; partner?: { displayName: string } | null };
  reportedUser: { firstName: string; lastName: string; partner?: { displayName: string } | null };
};

type SuspensionDTO = {
  id: string;
  userId: string;
  type: "TEMPORARY" | "PERMANENT";
  reason: string | null;
  expiresAt: string | null;
  user: {
    id: string;
    firstName: string;
    lastName: string;
    email: string;
    partner?: { displayName: string; code: string } | null;
  };
};

type Props = {
  initialConversationId?: string | null;
  compact?: boolean;
  isOpen?: boolean;
  onUnreadChange?: (count: number) => void;
};

export function ChatWorkspace({
  initialConversationId = null,
  compact = false,
  isOpen = true,
  onUnreadChange,
}: Props) {
  const [actor, setActor] = useState<{
    userId: string;
    isAdmin: boolean;
    displayName: string;
  } | null>(null);
  const [accessError, setAccessError] = useState<string | null>(null);
  const [loadingInbox, setLoadingInbox] = useState(true);

  const [conversations, setConversations] = useState<ChatConversationDTO[]>([]);
  const [contacts, setContacts] = useState<ChatContactDTO[]>([]);
  const [activeId, setActiveId] = useState<string | null>(initialConversationId);
  const [inboxTab, setInboxTab] = useState<"ALL" | "PRIVATE" | "GROUP">("ALL");
  const [searchQuery, setSearchQuery] = useState("");

  const [messages, setMessages] = useState<ChatMessageDTO[]>([]);
  const [pinnedMessages, setPinnedMessages] = useState<PinnedDTO[]>([]);
  const [members, setMembers] = useState<MemberDTO[]>([]);
  const [activeDisabled, setActiveDisabled] = useState(false);
  const [hasMore, setHasMore] = useState(false);

  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [replyTo, setReplyTo] = useState<ChatMessageDTO | null>(null);
  const [mentionedIds, setMentionedIds] = useState<string[]>([]);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);

  // Panels: new-chat | new-group | group-settings | broadcast | reports | suspensions | report-msg
  const [panel, setPanel] = useState<
    | null
    | "new-chat"
    | "new-group"
    | "group-settings"
    | "broadcast"
    | "reports"
    | "suspensions"
    | { type: "report-msg"; message: ChatMessageDTO }
  >(null);

  // Admin panel states
  const [groupName, setGroupName] = useState("");
  const [groupCategory, setGroupCategory] = useState<
    "PERFORMANCE_LEVEL" | "CAMPAIGN" | "PROJECT" | "OTHER"
  >("OTHER");
  const [groupMemberIds, setGroupMemberIds] = useState<string[]>([]);
  const [renameValue, setRenameValue] = useState("");

  const [broadcastContent, setBroadcastContent] = useState("");
  const [broadcastAll, setBroadcastAll] = useState(true);
  const [broadcastTargets, setBroadcastTargets] = useState<string[]>([]);

  const [reports, setReports] = useState<ReportDTO[]>([]);
  const [suspensions, setSuspensions] = useState<SuspensionDTO[]>([]);
  const [suspendTargetId, setSuspendTargetId] = useState("");
  const [suspendType, setSuspendType] = useState<"TEMPORARY" | "PERMANENT">("TEMPORARY");
  const [suspendHours, setSuspendHours] = useState(24);
  const [suspendReason, setSuspendReason] = useState("");

  const [reportReason, setReportReason] = useState("");
  const [reportDetails, setReportDetails] = useState("");

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const lastCursorRef = useRef<string | null>(null);

  const fetchInbox = useCallback(async () => {
    try {
      const res = await fetch("/api/chat/conversations", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) {
        setAccessError(data.error || "Accès au Chat refusé.");
        setLoadingInbox(false);
        return;
      }
      setAccessError(null);
      setActor(data.actor);
      setConversations(data.conversations || []);
      setContacts(data.contacts || []);
      onUnreadChange?.(data.totalUnread ?? 0);
      setLoadingInbox(false);
    } catch {
      setLoadingInbox(false);
    }
  }, [onUnreadChange]);

  const markRead = useCallback(async (convId: string, lastMsgId?: string) => {
    try {
      await fetch(`/api/chat/conversations/${convId}/read`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lastReadMessageId: lastMsgId }),
      });
      setConversations((prev) =>
        prev.map((c) => (c.id === convId ? { ...c, unreadCount: 0 } : c)),
      );
    } catch {
      // Non-blocking
    }
  }, []);

  const fetchMessages = useCallback(
    async (convId: string, incremental = false) => {
      try {
        const afterParam =
          incremental && lastCursorRef.current
            ? `?after=${encodeURIComponent(lastCursorRef.current)}`
            : "";
        const res = await fetch(
          `/api/chat/conversations/${convId}/messages${afterParam}`,
          { cache: "no-store" },
        );
        if (!res.ok) return;
        const data = await res.json();

        setPinnedMessages(data.pinnedMessages || []);
        setMembers(data.conversation?.members || []);
        setActiveDisabled(Boolean(data.conversation?.isDisabled));

        const incoming: ChatMessageDTO[] = data.messages || [];
        if (incremental && lastCursorRef.current) {
          if (incoming.length > 0) {
            setMessages((prev) => {
              const seen = new Set(prev.map((m) => m.id));
              const merged = [...prev];
              for (const m of incoming) {
                if (!seen.has(m.id)) merged.push(m);
              }
              return merged;
            });
            lastCursorRef.current = incoming[incoming.length - 1].createdAt;
            await markRead(convId, incoming[incoming.length - 1].id);
          }
        } else {
          setMessages(incoming);
          setHasMore(Boolean(data.hasMore));
          lastCursorRef.current =
            incoming.length > 0 ? incoming[incoming.length - 1].createdAt : null;
          if (incoming.length > 0) {
            await markRead(convId, incoming[incoming.length - 1].id);
          } else {
            await markRead(convId);
          }
        }
      } catch {
        // Ignore transient poll error
      }
    },
    [markRead],
  );

  const selectConversation = useCallback((id: string | null) => {
    lastCursorRef.current = null;
    setMessages([]);
    setReplyTo(null);
    setMentionedIds([]);
    setActiveId(id);
  }, []);

  // Initial inbox load
  useEffect(() => {
    if (!isOpen) return;
    const timer = setTimeout(() => {
      void fetchInbox();
    }, 0);
    return () => clearTimeout(timer);
  }, [isOpen, fetchInbox]);

  // Load selected conversation
  useEffect(() => {
    if (!isOpen || !activeId) return;
    const timer = setTimeout(() => {
      void fetchMessages(activeId, false);
    }, 0);
    return () => clearTimeout(timer);
  }, [isOpen, activeId, fetchMessages]);

  // 4-second incremental polling ONLY when open, conversation active, and tab visible
  useEffect(() => {
    if (!isOpen || !activeId) return;
    const interval = setInterval(() => {
      if (document.visibilityState === "visible") {
        fetchMessages(activeId, true);
        fetchInbox();
      }
    }, 4000);
    return () => clearInterval(interval);
  }, [isOpen, activeId, fetchMessages, fetchInbox]);

  const activeConv = useMemo(
    () => conversations.find((c) => c.id === activeId) ?? null,
    [conversations, activeId],
  );

  const filteredConversations = useMemo(() => {
    return conversations.filter((c) => {
      if (inboxTab === "PRIVATE" && c.type !== "PRIVATE") return false;
      if (inboxTab === "GROUP" && c.type === "PRIVATE") return false;
      if (searchQuery.trim()) {
        return c.name.toLowerCase().includes(searchQuery.toLowerCase());
      }
      return true;
    });
  }, [conversations, inboxTab, searchQuery]);

  const graphemeCount = countGraphemes(draft);
  const hasUrl = containsExternalUrl(draft);
  const hasTooManyDigits = exceedsMaxDigits(draft);
  const canSend =
    Boolean(activeId) &&
    !activeDisabled &&
    !sending &&
    draft.trim().length > 0 &&
    graphemeCount <= MAX_CHAT_MESSAGE_GRAPHEMES &&
    !hasUrl &&
    !hasTooManyDigits;

  function handleDraftChange(val: string) {
    setDraft(val);
    const match = /(?:^|\s)@([^\s@]*)$/.exec(val);
    if (match) {
      setMentionQuery(match[1].toLowerCase());
    } else {
      setMentionQuery(null);
    }
  }

  function insertMention(member: MemberDTO) {
    const replaced = draft.replace(/@([^\s@]*)$/, `@${member.displayName} `);
    setDraft(replaced);
    setMentionedIds((prev) => Array.from(new Set([...prev, member.userId])));
    setMentionQuery(null);
  }

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    if (!activeId || !canSend) return;
    setSending(true);
    try {
      const res = await fetch(`/api/chat/conversations/${activeId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content: draft,
          replyToId: replyTo?.id ?? null,
          mentionedUserIds: mentionedIds,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Impossible d'envoyer le message.");
        return;
      }
      setDraft("");
      setReplyTo(null);
      setMentionedIds([]);
      setMentionQuery(null);
      setMessages((prev) => [...prev, data.message]);
      lastCursorRef.current = data.message.createdAt;
      setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: "smooth" }), 50);
      fetchInbox();
    } finally {
      setSending(false);
    }
  }

  async function handleLoadOlder() {
    if (!activeId || messages.length === 0) return;
    const oldest = messages[0].id;
    const res = await fetch(
      `/api/chat/conversations/${activeId}/messages?before=${encodeURIComponent(oldest)}`,
      { cache: "no-store" },
    );
    if (!res.ok) return;
    const data = await res.json();
    const older: ChatMessageDTO[] = data.messages || [];
    setHasMore(Boolean(data.hasMore));
    if (older.length > 0) {
      setMessages((prev) => [...older, ...prev]);
    }
  }

  async function handleStartPrivateChat(targetUserId: string) {
    const res = await fetch("/api/chat/conversations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "PRIVATE", targetUserId }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error || "Impossible d'ouvrir cette conversation.");
      return;
    }
    setPanel(null);
    await fetchInbox();
    selectConversation(data.id);
  }

  async function handleCreateGroup(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/chat/conversations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "GROUP",
        name: groupName,
        category: groupCategory,
        memberUserIds: groupMemberIds,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error || "Création impossible.");
      return;
    }
    toast.success(`Groupe « ${data.name} » créé.`);
    setGroupName("");
    setGroupMemberIds([]);
    setPanel(null);
    await fetchInbox();
    selectConversation(data.id);
  }

  async function handleDeleteMessage(msgId: string) {
    const res = await fetch(`/api/chat/messages/${msgId}`, { method: "DELETE" });
    if (res.ok) {
      setMessages((prev) => prev.filter((m) => m.id !== msgId));
      setPinnedMessages((prev) => prev.filter((p) => p.id !== msgId));
      toast.success("Message supprimé définitivement.");
    } else {
      toast.error("Suppression impossible.");
    }
  }

  async function handleTogglePin(msg: ChatMessageDTO) {
    const res = await fetch(`/api/chat/messages/${msg.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin: !msg.isPinned }),
    });
    if (res.ok && activeId) {
      await fetchMessages(activeId, false);
      toast.success(msg.isPinned ? "Message désépinglé." : "Message épinglé.");
    }
  }

  async function handleToggleGroupDisabled() {
    if (!activeConv) return;
    const res = await fetch(`/api/chat/conversations/${activeConv.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isDisabled: !activeDisabled }),
    });
    if (res.ok) {
      setActiveDisabled(!activeDisabled);
      fetchInbox();
      toast.success(!activeDisabled ? "Groupe mis en lecture seule." : "Groupe réactivé.");
    }
  }

  async function handleRenameGroup() {
    if (!activeConv || !renameValue.trim()) return;
    const res = await fetch(`/api/chat/conversations/${activeConv.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: renameValue.trim() }),
    });
    if (res.ok) {
      await fetchInbox();
      toast.success("Groupe renommé.");
    } else {
      const d = await res.json();
      toast.error(d.error || "Erreur.");
    }
  }

  async function handleDeleteConversation() {
    if (!activeConv) return;
    const res = await fetch(`/api/chat/conversations/${activeConv.id}`, {
      method: "DELETE",
    });
    if (res.ok) {
      setPanel(null);
      setActiveId(null);
      setMessages([]);
      await fetchInbox();
      toast.success("Conversation supprimée.");
    } else {
      const d = await res.json();
      toast.error(d.error || "Suppression impossible.");
    }
  }

  async function handleToggleGroupMember(userId: string, currentlyIn: boolean) {
    if (!activeConv) return;
    const res = await fetch(`/api/chat/conversations/${activeConv.id}/members`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        currentlyIn ? { removeUserIds: [userId] } : { addUserIds: [userId] },
      ),
    });
    if (res.ok) {
      await fetchMessages(activeConv.id, false);
      toast.success(currentlyIn ? "Membre retiré." : "Membre ajouté.");
    }
  }

  async function handleSendBroadcast(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/chat/broadcast", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content: broadcastContent,
        allActivePartners: broadcastAll,
        targetPartnerUserIds: broadcastAll ? undefined : broadcastTargets,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error || "Diffusion impossible.");
      return;
    }
    toast.success(`Diffusion envoyée à ${data.sentCount} partenaire(s).`);
    setBroadcastContent("");
    setPanel(null);
    fetchInbox();
  }

  async function openReportsPanel() {
    setPanel("reports");
    const res = await fetch("/api/chat/reports", { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      setReports(data.reports || []);
    }
  }

  async function handleReviewReport(
    reportId: string,
    status: "RESOLVED" | "DISMISSED",
  ) {
    const res = await fetch("/api/chat/reports", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reportId, status }),
    });
    if (res.ok) {
      setReports((prev) =>
        prev.map((r) => (r.id === reportId ? { ...r, status } : r)),
      );
      toast.success("Signalement mis à jour.");
    }
  }

  async function openSuspensionsPanel() {
    setPanel("suspensions");
    if (contacts.length > 0 && !suspendTargetId) {
      setSuspendTargetId(contacts[0].userId);
    }
    const res = await fetch("/api/chat/suspensions", { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      setSuspensions(data.suspensions || []);
    }
  }

  async function handleSuspendUser(e: React.FormEvent) {
    e.preventDefault();
    if (!suspendTargetId) return;
    const res = await fetch("/api/chat/suspensions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        targetUserId: suspendTargetId,
        type: suspendType,
        durationHours: suspendType === "TEMPORARY" ? suspendHours : undefined,
        reason: suspendReason,
      }),
    });
    if (res.ok) {
      toast.success("Accès Chat suspendu pour ce partenaire.");
      setSuspendReason("");
      openSuspensionsPanel();
    } else {
      const d = await res.json();
      toast.error(d.error || "Erreur.");
    }
  }

  async function handleRestoreSuspension(userId: string) {
    const res = await fetch(`/api/chat/suspensions?userId=${encodeURIComponent(userId)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      setSuspensions((prev) => prev.filter((s) => s.userId !== userId));
      toast.success("Accès Chat rétabli.");
    }
  }

  async function handleSubmitReport(e: React.FormEvent) {
    e.preventDefault();
    if (typeof panel !== "object" || panel?.type !== "report-msg" || !activeId) return;
    const res = await fetch("/api/chat/reports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        conversationId: activeId,
        messageId: panel.message.id,
        reportedUserId: panel.message.senderId,
        reason: reportReason,
        details: reportDetails,
      }),
    });
    if (res.ok) {
      toast.success("Signalement envoyé à l'administration.");
      setReportReason("");
      setReportDetails("");
      setPanel(null);
    } else {
      const d = await res.json();
      toast.error(d.error || "Impossible d'envoyer le signalement.");
    }
  }

  if (loadingInbox) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-sm text-muted-foreground">
        Chargement du Chat...
      </div>
    );
  }

  if (accessError) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
        <ShieldAlert className="h-10 w-10 text-destructive" />
        <p className="text-sm font-medium text-foreground">{accessError}</p>
      </div>
    );
  }

  const mentionCandidates =
    mentionQuery !== null
      ? members.filter((m) =>
          m.displayName.toLowerCase().includes(mentionQuery) && m.userId !== actor?.userId,
        )
      : [];

  return (
    <div
      className={`relative flex overflow-hidden rounded-xl border border-border bg-card shadow-sm ${
        compact ? "h-[520px]" : "h-[calc(100vh-11rem)] min-h-[540px]"
      }`}
    >
      {/* Left: Organized Inbox */}
      <div
        className={`flex w-full flex-col border-e border-border md:w-80 ${
          activeId ? "hidden md:flex" : "flex"
        }`}
      >
        <div className="space-y-2 border-b border-border p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-semibold">Messagerie</span>
            <div className="flex items-center gap-1">
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="h-7 w-7"
                title="Nouvelle discussion privée"
                onClick={() => setPanel("new-chat")}
              >
                <Plus className="h-4 w-4" />
              </Button>
              {actor?.isAdmin && (
                <>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="h-7 w-7"
                    title="Créer un groupe"
                    onClick={() => setPanel("new-group")}
                  >
                    <Users className="h-4 w-4" />
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="h-7 w-7"
                    title="Diffusion directe"
                    onClick={() => setPanel("broadcast")}
                  >
                    <Megaphone className="h-4 w-4" />
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="h-7 w-7"
                    title="Signalements"
                    onClick={openReportsPanel}
                  >
                    <Flag className="h-4 w-4" />
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="h-7 w-7"
                    title="Suspensions Chat"
                    onClick={openSuspensionsPanel}
                  >
                    <Ban className="h-4 w-4" />
                  </Button>
                </>
              )}
            </div>
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute start-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              className="h-8 ps-8 text-xs"
              placeholder="Rechercher..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>

          <div className="flex gap-1">
            {(
              [
                ["ALL", "Toutes"],
                ["PRIVATE", "Privées"],
                ["GROUP", "Groupes"],
              ] as const
            ).map(([k, lbl]) => (
              <Button
                key={k}
                type="button"
                size="sm"
                variant={inboxTab === k ? "default" : "ghost"}
                className="h-7 flex-1 text-xs"
                onClick={() => setInboxTab(k)}
              >
                {lbl}
              </Button>
            ))}
          </div>
        </div>

        <div className="flex-1 divide-y divide-border overflow-y-auto">
          {filteredConversations.length === 0 ? (
            <div className="p-4 text-center text-xs text-muted-foreground">
              Aucune conversation.
            </div>
          ) : (
            filteredConversations.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => selectConversation(c.id)}
                className={`flex w-full items-start justify-between gap-2 p-3 text-start transition-colors hover:bg-muted/50 ${
                  activeId === c.id ? "bg-muted/70" : ""
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-xs font-semibold text-foreground">
                      {c.name}
                    </span>
                    {c.type !== "PRIVATE" && (
                      <Badge variant="outline" className="text-[9px]">
                        {c.type === "GLOBAL_GROUP" ? "Global" : "Groupe"}
                      </Badge>
                    )}
                    {c.isDisabled && <Lock className="h-3 w-3 text-amber-500" />}
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                    {c.lastMessage?.content || "Aucun message"}
                  </p>
                </div>
                {c.unreadCount > 0 && (
                  <Badge className="shrink-0 text-[10px]">{c.unreadCount}</Badge>
                )}
              </button>
            ))
          )}
        </div>
      </div>

      {/* Right: Active Thread */}
      <div className={`flex flex-1 flex-col ${!activeId ? "hidden md:flex" : "flex"}`}>
        {!activeConv ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-muted-foreground">
            <MessageSquare className="h-10 w-10 opacity-40" />
            <p className="text-sm">Sélectionnez une conversation pour commencer.</p>
          </div>
        ) : (
          <>
            {/* Thread Header */}
            <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2.5">
              <div className="flex items-center gap-2 min-w-0">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="md:hidden"
                  onClick={() => setActiveId(null)}
                >
                  ←
                </Button>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-semibold">{activeConv.name}</span>
                    {activeDisabled && (
                      <Badge variant="secondary" className="text-[10px]">
                        Lecture seule
                      </Badge>
                    )}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    {activeConv.type === "PRIVATE"
                      ? "Discussion privée Admin ↔ Partenaire"
                      : `${members.length} membre(s)`}
                  </div>
                </div>
              </div>

              {actor?.isAdmin && (
                <div className="flex items-center gap-1">
                  {activeConv.type === "SPECIALIZED_GROUP" && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs"
                      onClick={() => {
                        setRenameValue(activeConv.name);
                        setPanel("group-settings");
                      }}
                    >
                      Gérer
                    </Button>
                  )}
                  {activeConv.type !== "PRIVATE" && (
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="h-7 w-7"
                      title={activeDisabled ? "Réactiver le groupe" : "Désactiver (lecture seule)"}
                      onClick={handleToggleGroupDisabled}
                    >
                      {activeDisabled ? <Unlock className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
                    </Button>
                  )}
                  {activeConv.type !== "GLOBAL_GROUP" && (
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="h-7 w-7 text-destructive"
                      title="Supprimer la conversation"
                      onClick={handleDeleteConversation}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </div>
              )}
            </div>

            {/* Pinned Banner */}
            {pinnedMessages.length > 0 && (
              <div className="border-b border-border bg-amber-500/10 px-3 py-1.5 text-xs">
                <div className="flex items-center gap-1.5 font-medium text-amber-800 dark:text-amber-200">
                  <Pin className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">Épinglé : {pinnedMessages[0].content}</span>
                </div>
              </div>
            )}

            {/* Messages */}
            <div className="flex-1 space-y-3 overflow-y-auto p-3">
              {hasMore && (
                <div className="text-center">
                  <Button type="button" size="sm" variant="outline" onClick={handleLoadOlder}>
                    Charger les messages précédents
                  </Button>
                </div>
              )}

              {messages.map((m) => {
                const isMine = m.senderId === actor?.userId;
                const readByOther =
                  isMine &&
                  members.some(
                    (mem) =>
                      mem.userId !== actor?.userId &&
                      mem.lastReadAt &&
                      new Date(mem.lastReadAt) >= new Date(m.createdAt),
                  );

                return (
                  <div
                    key={m.id}
                    id={`chat-msg-${m.id}`}
                    className={`flex flex-col ${isMine ? "items-end" : "items-start"}`}
                  >
                    <div
                      className={`group max-w-[82%] rounded-xl px-3 py-2 text-xs shadow-xs ${
                        isMine
                          ? "bg-primary text-primary-foreground"
                          : "border border-border bg-muted/50 text-foreground"
                      }`}
                    >
                      <div className="mb-0.5 flex items-center gap-1.5 text-[10px] opacity-80">
                        <span className="font-semibold">{m.senderName}</span>
                        {m.isBroadcast && (
                          <Badge variant="secondary" className="text-[9px]">
                            Diffusion
                          </Badge>
                        )}
                        {m.isPinned && <Pin className="h-2.5 w-2.5" />}
                      </div>

                      {m.replyTo && (
                        <button
                          type="button"
                          onClick={() =>
                            document
                              .getElementById(`chat-msg-${m.replyTo?.id}`)
                              ?.scrollIntoView({ behavior: "smooth", block: "center" })
                          }
                          className="mb-1.5 block w-full rounded border-s-2 border-current/50 bg-black/10 px-2 py-1 text-start text-[11px] opacity-90"
                        >
                          <div className="font-semibold">{m.replyTo.senderName}</div>
                          <div className="truncate">{m.replyTo.content}</div>
                        </button>
                      )}

                      <p className="whitespace-pre-wrap break-words">{m.content}</p>

                      <div className="mt-1 flex items-center justify-end gap-2 text-[10px] opacity-75">
                        <span>
                          {new Date(m.createdAt).toLocaleTimeString("fr-FR", {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                        {isMine &&
                          (readByOther ? (
                            <CheckCheck className="h-3 w-3" />
                          ) : (
                            <Check className="h-3 w-3" />
                          ))}
                      </div>
                    </div>

                    <div className="mt-0.5 flex items-center gap-1 opacity-70 hover:opacity-100">
                      <button
                        type="button"
                        className="p-1 text-[10px] text-muted-foreground hover:text-foreground"
                        onClick={() => setReplyTo(m)}
                        title="Répondre"
                      >
                        <Reply className="h-3 w-3" />
                      </button>
                      {!isMine && (
                        <button
                          type="button"
                          className="p-1 text-[10px] text-muted-foreground hover:text-amber-600"
                          onClick={() => setPanel({ type: "report-msg", message: m })}
                          title="Signaler"
                        >
                          <Flag className="h-3 w-3" />
                        </button>
                      )}
                      {actor?.isAdmin && (
                        <>
                          <button
                            type="button"
                            className="p-1 text-[10px] text-muted-foreground hover:text-primary"
                            onClick={() => handleTogglePin(m)}
                            title={m.isPinned ? "Désépingler" : "Épingler"}
                          >
                            <Pin className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            className="p-1 text-[10px] text-muted-foreground hover:text-destructive"
                            onClick={() => handleDeleteMessage(m.id)}
                            title="Supprimer définitivement"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
              <div ref={messagesEndRef} />
            </div>

            {/* Composer */}
            <form onSubmit={handleSend} className="relative border-t border-border p-2.5">
              {mentionCandidates.length > 0 && (
                <div className="absolute bottom-full start-2.5 z-20 mb-1 max-h-40 w-64 overflow-y-auto rounded-lg border border-border bg-card p-1 shadow-md">
                  {mentionCandidates.slice(0, 8).map((m) => (
                    <button
                      key={m.userId}
                      type="button"
                      onClick={() => insertMention(m)}
                      className="flex w-full items-center justify-between rounded px-2 py-1.5 text-xs hover:bg-muted"
                    >
                      <span>@{m.displayName}</span>
                      <Badge variant="outline" className="text-[9px]">
                        {m.role === "PARTNER" ? "Partenaire" : "Admin"}
                      </Badge>
                    </button>
                  ))}
                </div>
              )}

              {replyTo && (
                <div className="mb-2 flex items-center justify-between rounded-md bg-muted px-2.5 py-1.5 text-xs">
                  <div className="min-w-0">
                    <span className="font-semibold">Réponse à {replyTo.senderName} : </span>
                    <span className="truncate text-muted-foreground">{replyTo.content}</span>
                  </div>
                  <button type="button" onClick={() => setReplyTo(null)}>
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {hasUrl && (
                <div className="mb-1.5 flex items-center gap-1.5 text-[11px] text-destructive">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  <span>Les liens externes (URL) sont interdits dans le chat.</span>
                </div>
              )}

              {hasTooManyDigits && (
                <div className="mb-1.5 flex items-center gap-1.5 text-[11px] text-destructive">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  <span>{PHONE_NUMBER_OR_DIGITS_ERROR}</span>
                </div>
              )}

              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <Input
                    disabled={activeDisabled || sending}
                    placeholder={
                      activeDisabled
                        ? "Groupe en lecture seule..."
                        : "Écrivez un message (texte, emojis, @mention)..."
                    }
                    value={draft}
                    onChange={(e) => handleDraftChange(e.target.value)}
                  />
                </div>
                <Button type="submit" size="icon" disabled={!canSend}>
                  <Send className="h-4 w-4" />
                </Button>
              </div>
              <div className="mt-1 flex justify-end text-[10px] text-muted-foreground">
                <span className={graphemeCount > MAX_CHAT_MESSAGE_GRAPHEMES ? "text-destructive font-semibold" : ""}>
                  {graphemeCount}/{MAX_CHAT_MESSAGE_GRAPHEMES}
                </span>
              </div>
            </form>
          </>
        )}
      </div>

      {/* Overlay Modal Panels */}
      {panel && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/40 p-4">
          <div className="max-h-[90%] w-full max-w-md overflow-y-auto rounded-xl border border-border bg-card p-4 shadow-lg">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold">
                {panel === "new-chat" && "Nouvelle discussion privée"}
                {panel === "new-group" && "Créer un groupe spécialisé"}
                {panel === "group-settings" && "Gérer le groupe"}
                {panel === "broadcast" && "Diffusion directe aux partenaires"}
                {panel === "reports" && "Boîte des signalements"}
                {panel === "suspensions" && "Suspensions Chat"}
                {typeof panel === "object" && panel.type === "report-msg" && "Signaler un message"}
              </h3>
              <Button type="button" size="icon" variant="ghost" className="h-7 w-7" onClick={() => setPanel(null)}>
                <X className="h-4 w-4" />
              </Button>
            </div>

            {panel === "new-chat" && (
              <div className="max-h-72 space-y-1.5 overflow-y-auto">
                {contacts.map((c) => (
                  <button
                    key={c.userId}
                    type="button"
                    onClick={() => handleStartPrivateChat(c.userId)}
                    className="flex w-full items-center justify-between rounded-lg border border-border px-3 py-2 text-xs hover:bg-muted/50"
                  >
                    <span className="font-medium">{c.displayName}</span>
                    <Badge variant="outline" className="text-[10px]">
                      {c.code ?? "Admin"}
                    </Badge>
                  </button>
                ))}
              </div>
            )}

            {panel === "new-group" && (
              <form onSubmit={handleCreateGroup} className="space-y-3">
                <div className="space-y-1">
                  <Label className="text-xs">Nom du groupe</Label>
                  <Input value={groupName} onChange={(e) => setGroupName(e.target.value)} required />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Catégorie</Label>
                  <NativeSelect
                    value={groupCategory}
                    onChange={(e) => setGroupCategory(e.target.value as never)}
                  >
                    <option value="PERFORMANCE_LEVEL">Niveau de performance</option>
                    <option value="CAMPAIGN">Campagne</option>
                    <option value="PROJECT">Projet</option>
                    <option value="OTHER">Autre</option>
                  </NativeSelect>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Membres partenaires</Label>
                  <div className="max-h-40 space-y-1 overflow-y-auto rounded border border-border p-2">
                    {contacts.map((c) => (
                      <label key={c.userId} className="flex items-center justify-between text-xs">
                        <span>{c.displayName}</span>
                        <Checkbox
                          checked={groupMemberIds.includes(c.userId)}
                          onCheckedChange={() =>
                            setGroupMemberIds((prev) =>
                              prev.includes(c.userId)
                                ? prev.filter((x) => x !== c.userId)
                                : [...prev, c.userId],
                            )
                          }
                        />
                      </label>
                    ))}
                  </div>
                </div>
                <Button type="submit" size="sm" className="w-full">
                  Créer le groupe
                </Button>
              </form>
            )}

            {panel === "group-settings" && activeConv && (
              <div className="space-y-4">
                <div className="flex gap-2">
                  <Input value={renameValue} onChange={(e) => setRenameValue(e.target.value)} />
                  <Button type="button" size="sm" onClick={handleRenameGroup}>
                    Renommer
                  </Button>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">Membres partenaires</Label>
                  <div className="max-h-48 space-y-1 overflow-y-auto rounded border border-border p-2">
                    {contacts.map((c) => {
                      const inGroup = members.some((m) => m.userId === c.userId);
                      return (
                        <div key={c.userId} className="flex items-center justify-between text-xs">
                          <span>{c.displayName}</span>
                          <Button
                            type="button"
                            size="sm"
                            variant={inGroup ? "destructive" : "outline"}
                            className="h-6 text-[10px]"
                            onClick={() => handleToggleGroupMember(c.userId, inGroup)}
                          >
                            {inGroup ? "Retirer" : "Ajouter"}
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {panel === "broadcast" && (
              <form onSubmit={handleSendBroadcast} className="space-y-3">
                <label className="flex items-center gap-2 text-xs">
                  <Checkbox checked={broadcastAll} onCheckedChange={(v) => setBroadcastAll(Boolean(v))} />
                  <span>Tous les partenaires actifs ({contacts.length})</span>
                </label>
                {!broadcastAll && (
                  <div className="max-h-36 space-y-1 overflow-y-auto rounded border border-border p-2">
                    {contacts.map((c) => (
                      <label key={c.userId} className="flex items-center justify-between text-xs">
                        <span>{c.displayName}</span>
                        <Checkbox
                          checked={broadcastTargets.includes(c.userId)}
                          onCheckedChange={() =>
                            setBroadcastTargets((prev) =>
                              prev.includes(c.userId)
                                ? prev.filter((x) => x !== c.userId)
                                : [...prev, c.userId],
                            )
                          }
                        />
                      </label>
                    ))}
                  </div>
                )}
                <Input
                  placeholder="Message de diffusion (max 500 car., sans URL)..."
                  value={broadcastContent}
                  onChange={(e) => setBroadcastContent(e.target.value)}
                  required
                />
                <Button type="submit" size="sm" className="w-full">
                  Envoyer la diffusion
                </Button>
              </form>
            )}

            {panel === "reports" && (
              <div className="max-h-80 space-y-2 overflow-y-auto">
                {reports.length === 0 ? (
                  <p className="text-xs text-muted-foreground">Aucun signalement.</p>
                ) : (
                  reports.map((r) => (
                    <div key={r.id} className="space-y-1 rounded border border-border p-2.5 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold">{r.reason}</span>
                        <Badge variant="outline" className="text-[10px]">
                          {r.status}
                        </Badge>
                      </div>
                      {r.message && (
                        <p className="rounded bg-muted px-2 py-1 text-[11px]">« {r.message.content} »</p>
                      )}
                      {r.status === "OPEN" && (
                        <div className="flex gap-2 pt-1">
                          <Button type="button" size="sm" className="h-6 text-[10px]" onClick={() => handleReviewReport(r.id, "RESOLVED")}>
                            Résoudre
                          </Button>
                          <Button type="button" size="sm" variant="outline" className="h-6 text-[10px]" onClick={() => handleReviewReport(r.id, "DISMISSED")}>
                            Ignorer
                          </Button>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}

            {panel === "suspensions" && (
              <div className="space-y-4">
                <form onSubmit={handleSuspendUser} className="space-y-2 rounded border border-border p-2.5">
                  <NativeSelect value={suspendTargetId} onChange={(e) => setSuspendTargetId(e.target.value)}>
                    {contacts.map((c) => (
                      <option key={c.userId} value={c.userId}>
                        {c.displayName} ({c.code})
                      </option>
                    ))}
                  </NativeSelect>
                  <div className="flex gap-2">
                    <NativeSelect
                      value={suspendType}
                      onChange={(e) => setSuspendType(e.target.value as "TEMPORARY" | "PERMANENT")}
                    >
                      <option value="TEMPORARY">Temporaire</option>
                      <option value="PERMANENT">Permanente</option>
                    </NativeSelect>
                    {suspendType === "TEMPORARY" && (
                      <Input
                        type="number"
                        min={1}
                        value={suspendHours}
                        onChange={(e) => setSuspendHours(Number(e.target.value))}
                        placeholder="Heures"
                      />
                    )}
                  </div>
                  <Input
                    placeholder="Motif (optionnel)"
                    value={suspendReason}
                    onChange={(e) => setSuspendReason(e.target.value)}
                  />
                  <Button type="submit" size="sm" variant="destructive" className="w-full">
                    Suspendre du Chat
                  </Button>
                </form>

                <div className="space-y-1.5">
                  {suspensions.map((s) => (
                    <div key={s.id} className="flex items-center justify-between rounded border border-border px-2.5 py-1.5 text-xs">
                      <div>
                        <div className="font-medium">
                          {s.user.partner?.displayName || `${s.user.firstName} ${s.user.lastName}`}
                        </div>
                        <div className="text-[10px] text-muted-foreground">{s.type}</div>
                      </div>
                      <Button type="button" size="sm" variant="outline" className="h-6 text-[10px]" onClick={() => handleRestoreSuspension(s.userId)}>
                        Rétablir
                      </Button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {typeof panel === "object" && panel.type === "report-msg" && (
              <form onSubmit={handleSubmitReport} className="space-y-3">
                <p className="rounded bg-muted p-2 text-xs">« {panel.message.content} »</p>
                <Input
                  placeholder="Motif du signalement *"
                  value={reportReason}
                  onChange={(e) => setReportReason(e.target.value)}
                  required
                />
                <Input
                  placeholder="Détails complémentaires (optionnel)"
                  value={reportDetails}
                  onChange={(e) => setReportDetails(e.target.value)}
                />
                <Button type="submit" size="sm" className="w-full">
                  Envoyer le signalement
                </Button>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
