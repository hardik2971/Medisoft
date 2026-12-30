import clsx from "clsx";
import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  limitToLast,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import { ArrowLeft, Check, Download, FileText, Image as ImageIcon, MessageSquare, Paperclip, Pencil, Plus, Search, Send, Trash2, Users, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { useAuth } from "../auth";
import { compressImageToDataUrl } from "../components/Forms";
import { Avatar, Toast } from "../components/ui";
import { db } from "../firebase";
import { useCollection, type Doc } from "../lib/data";
import { toDate } from "../lib/format";

interface ChatDoc extends Doc {
  type: "dm" | "group";
  name?: string;
  memberIds?: string[];
  memberNames?: Record<string, string>;
  memberRoles?: Record<string, string>;
  createdBy?: string;
  createdAt?: any;
  lastMessage?: string;
  lastMessageAt?: any;
  lastSenderId?: string;
  lastSenderName?: string;
  lastReadAt?: Record<string, any>;
  unreadCounts?: Record<string, number>;
}

interface ChatMsg extends Doc {
  type?: "text" | "image" | "pdf";
  text: string;
  attachmentName?: string;
  attachmentData?: string;
  attachmentSize?: number;
  senderId: string;
  senderName: string;
  senderRole?: string;
  createdAt?: any;
  editedAt?: any;
}

const dmIdFor = (a: string, b: string) => {
  const [x, y] = [a.trim(), b.trim()].sort();
  return `dm__${x}__${y}`;
};

type TsArg = Parameters<typeof toDate>[0];

const fmtStamp = (v: TsArg) => {
  const d = toDate(v);
  if (!d) return "";
  return d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
};

const fmtMsgStamp = (v: TsArg) => {
  const d = toDate(v);
  if (!d) return "";
  return `${d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}, ${d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}`;
};

function chatTitle(c: ChatDoc, myUid: string): string {
  if (c.type === "group") return (c.name || "").trim() || "Group Chat";
  const other = (c.memberIds ?? []).find((id) => id !== myUid) ?? "";
  return c.memberNames?.[other] || "Direct Chat";
}

function isUnreadChat(c: ChatDoc, myUid: string): boolean {
  const lastAt = toDate(c.lastMessageAt);
  if (!lastAt || !c.lastSenderId || c.lastSenderId === myUid) return false;
  const seen = toDate(c.lastReadAt?.[myUid]);
  if (!seen) return true;
  return lastAt.getTime() > seen.getTime();
}

function unreadCountForChat(c: ChatDoc, myUid: string): number {
  const cnt = Number(c.unreadCounts?.[myUid] ?? 0);
  if (cnt > 0) return cnt;
  return isUnreadChat(c, myUid) ? 1 : 0;
}

function fmtBytes(n: number): string {
  if (!n || n <= 0) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ""));
    r.onerror = () => reject(new Error("Could not read file."));
    r.readAsDataURL(file);
  });
}

function openDataUrl(dataUrl: string, fileName: string, downloadOnly = false) {
  const [header, b64] = dataUrl.split(",");
  if (!b64) return;
  const mimeMatch = header.match(/data:([^;]+)/);
  const mime = mimeMatch ? mimeMatch[1] : "application/octet-stream";
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const blob = new Blob([bytes], { type: mime });
  const url = URL.createObjectURL(blob);
  if (downloadOnly) {
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName || "attachment";
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  } else {
    window.open(url, "_blank", "noopener,noreferrer");
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}

export default function Chat() {
  const { user, profile } = useAuth();
  const myUid = user?.uid ?? "";
  const myName = String(profile?.name || user?.email || "Admin");
  const myRole = String(profile?.role || "admin");

  const { data: rawUsers } = useCollection("users", [], "users");
  const [chats, setChats] = useState<ChatDoc[]>([]);
  const [activeId, setActiveId] = useState<string>("");
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [groupModal, setGroupModal] = useState<{ mode: "create" | "edit"; chat?: ChatDoc } | null>(null);
  const [previewImg, setPreviewImg] = useState<{ src: string; name: string } | null>(null);
  const [editingMsg, setEditingMsg] = useState<{ id: string; text: string; isLatest: boolean } | null>(null);

  const endRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Live chats subscription for signed-in user
  useEffect(() => {
    if (!myUid) return;
    const q = query(collection(db, "chats"), where("memberIds", "array-contains", myUid));
    return onSnapshot(q, (snap) => {
      const rows = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as ChatDoc)
        .sort((a, b) => {
          const ta = toDate(a.lastMessageAt ?? a.createdAt)?.getTime() ?? 0;
          const tb = toDate(b.lastMessageAt ?? b.createdAt)?.getTime() ?? 0;
          return tb - ta;
        });
      setChats(rows);
    });
  }, [myUid]);

  // All active users (Salesmen first, then Admins/Managers)
  const teammates = useMemo(() => {
    const list = (rawUsers ?? []).filter((u) => u.active !== false && u.id !== myUid);
    return [...list].sort((a, b) => {
      const aMr = a.role === "mr" ? 0 : 1;
      const bMr = b.role === "mr" ? 0 : 1;
      if (aMr !== bMr) return aMr - bMr;
      return String(a.name || "").localeCompare(String(b.name || ""));
    });
  }, [rawUsers, myUid]);

  const activeChat = useMemo(() => chats.find((c) => c.id === activeId) ?? null, [chats, activeId]);

  // Subscribe to messages of active chat + mark read
  useEffect(() => {
    if (!activeId || !myUid) {
      setMessages([]);
      return;
    }
    const q = query(collection(db, "chats", activeId, "messages"), orderBy("createdAt", "asc"), limitToLast(150));
    const unsub = onSnapshot(q, (snap) => {
      setMessages(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as ChatMsg));
      window.setTimeout(() => endRef.current?.scrollIntoView({ behavior: "smooth" }), 50);
    });
    return () => unsub();
  }, [activeId, myUid]);

  useEffect(() => {
    if (!activeChat || !myUid || unreadCountForChat(activeChat, myUid) <= 0) return;
    updateDoc(doc(db, "chats", activeChat.id), {
      [`lastReadAt.${myUid}`]: serverTimestamp(),
      [`unreadCounts.${myUid}`]: 0,
    }).catch(() => {});
  }, [activeChat, myUid]);

  const dmByPeer = useMemo(() => {
    const m = new Map<string, ChatDoc>();
    for (const c of chats) {
      if (c.type !== "group") {
        const peer = (c.memberIds ?? []).find((id) => id !== myUid);
        if (peer) m.set(peer, c);
      }
    }
    return m;
  }, [chats, myUid]);

  const ql = search.trim().toLowerCase();
  const filteredChats = useMemo(
    () =>
      chats.filter((c) => {
        if (!ql) return true;
        return chatTitle(c, myUid).toLowerCase().includes(ql) || String(c.lastMessage || "").toLowerCase().includes(ql);
      }),
    [chats, myUid, ql],
  );

  const filteredTeammates = useMemo(
    () =>
      teammates.filter((u) => {
        if (!ql) return true;
        return (
          String(u.name || "").toLowerCase().includes(ql) ||
          String(u.username || "").toLowerCase().includes(ql) ||
          String(u.role || "").toLowerCase().includes(ql)
        );
      }),
    [teammates, ql],
  );

  const openDm = async (peer: Doc) => {
    if (!myUid) return;
    const id = dmIdFor(myUid, peer.id);
    try {
      const ref = doc(db, "chats", id);
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        const ids = [myUid, peer.id].sort();
        await setDoc(ref, {
          type: "dm",
          name: "",
          memberIds: ids,
          memberNames: { [myUid]: myName, [peer.id]: String(peer.name || peer.username || "Salesman") },
          memberRoles: { [myUid]: myRole, [peer.id]: String(peer.role || "mr") },
          createdBy: myUid,
          createdByName: myName,
          createdAt: serverTimestamp(),
          lastMessage: "",
          lastSenderId: "",
          lastSenderName: "",
          lastReadAt: { [myUid]: serverTimestamp() },
        });
      }
      setActiveId(id);
    } catch (e: unknown) {
      setToastMsg(String((e as { message?: string })?.message ?? e));
    }
  };

  const sendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text || !activeId || !myUid || sending) return;
    setSending(true);
    setDraft("");
    try {
      const chatRef = doc(db, "chats", activeId);
      const msgRef = doc(collection(db, "chats", activeId, "messages"));
      const batch = writeBatch(db);
      batch.set(msgRef, {
        type: "text",
        text,
        senderId: myUid,
        senderName: myName,
        senderRole: myRole,
        createdAt: serverTimestamp(),
      });
      const unreadPatch: Record<string, unknown> = { [`unreadCounts.${myUid}`]: 0 };
      for (const uid of activeChat?.memberIds ?? []) {
        if (uid && uid !== myUid) unreadPatch[`unreadCounts.${uid}`] = increment(1);
      }
      batch.update(chatRef, {
        lastMessage: text,
        lastMessageAt: serverTimestamp(),
        lastSenderId: myUid,
        lastSenderName: myName,
        [`lastReadAt.${myUid}`]: serverTimestamp(),
        ...unreadPatch,
      });
      await batch.commit();
    } catch (err: unknown) {
      setToastMsg(String((err as { message?: string })?.message ?? err));
    } finally {
      setSending(false);
    }
  };

  const handleAttachment = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file || !activeId || !myUid || sending) return;
    if (fileRef.current) fileRef.current.value = "";
    const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
    const isImg = file.type.startsWith("image/") || /\.(png|jpe?g|webp|gif)$/i.test(file.name);
    if (!isPdf && !isImg) {
      setToastMsg("Only Image or PDF files are supported.");
      return;
    }
    setSending(true);
    try {
      let dataUrl = "";
      let size = file.size;
      if (isImg) {
        dataUrl = await compressImageToDataUrl(file, 1080, 260_000);
        size = Math.round((dataUrl.length * 3) / 4);
      } else {
        if (file.size > 700 * 1024) {
          throw new Error("PDF must be 700 KB or smaller.");
        }
        dataUrl = await readAsDataUrl(file);
        if (dataUrl.length > 960_000) {
          throw new Error("PDF is too large to attach in chat.");
        }
      }
      const caption = draft.trim();
      setDraft("");
      const type = isImg ? "image" : "pdf";
      const preview = caption || (isImg ? "📷 Image" : `📄 ${file.name}`);
      const chatRef = doc(db, "chats", activeId);
      const msgRef = doc(collection(db, "chats", activeId, "messages"));
      const batch = writeBatch(db);
      batch.set(msgRef, {
        type,
        text: caption,
        attachmentName: file.name,
        attachmentData: dataUrl,
        attachmentSize: size,
        senderId: myUid,
        senderName: myName,
        senderRole: myRole,
        createdAt: serverTimestamp(),
      });
      const unreadPatch: Record<string, unknown> = { [`unreadCounts.${myUid}`]: 0 };
      for (const uid of activeChat?.memberIds ?? []) {
        if (uid && uid !== myUid) unreadPatch[`unreadCounts.${uid}`] = increment(1);
      }
      batch.update(chatRef, {
        lastMessage: preview,
        lastMessageAt: serverTimestamp(),
        lastSenderId: myUid,
        lastSenderName: myName,
        [`lastReadAt.${myUid}`]: serverTimestamp(),
        ...unreadPatch,
      });
      await batch.commit();
    } catch (err: unknown) {
      setToastMsg(String((err as { message?: string })?.message ?? err));
    } finally {
      setSending(false);
    }
  };

  const saveEditedMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMsg || !activeId || !myUid) return;
    const clean = editingMsg.text.trim();
    const targetMsg = messages.find((x) => x.id === editingMsg.id);
    if (!targetMsg) return;
    if (!targetMsg.attachmentData && !clean) {
      setToastMsg("Message cannot be empty.");
      return;
    }
    try {
      await updateDoc(doc(db, "chats", activeId, "messages", editingMsg.id), {
        text: clean,
        editedAt: serverTimestamp(),
      });
      if (editingMsg.isLatest && clean) {
        await updateDoc(doc(db, "chats", activeId), { lastMessage: clean });
      }
      setEditingMsg(null);
      setToastMsg("Message updated ✓");
    } catch (err: unknown) {
      setToastMsg(String((err as { message?: string })?.message ?? err));
    }
  };

  const deleteGroup = async (chat: ChatDoc) => {
    if (!window.confirm(`Delete group "${chatTitle(chat, myUid)}" and all its messages?`)) return;
    try {
      const msgsSnap = await getDocs(query(collection(db, "chats", chat.id, "messages"), limit(300)));
      const batch = writeBatch(db);
      msgsSnap.forEach((d) => batch.delete(d.ref));
      batch.delete(doc(db, "chats", chat.id));
      await batch.commit();
      if (activeId === chat.id) setActiveId("");
      setToastMsg("Group deleted ✓");
    } catch (err: unknown) {
      setToastMsg(String((err as { message?: string })?.message ?? err));
    }
  };

  const salesmenCount = teammates.filter((u) => u.role === "mr").length;

  return (
    <div className="flex h-[calc(100vh-5.5rem)] overflow-hidden rounded-2xl border border-line bg-white shadow-[var(--shadow-soft)]">
      {/* Left sidebar: Groups, Recent Chats & All Salesmen */}
      <aside className={clsx("flex w-full flex-col border-r border-line bg-slate-50/50 md:w-80 lg:w-96", activeId ? "hidden md:flex" : "flex")}>
        <div className="flex items-center justify-between border-b border-line bg-white px-4 py-3">
          <div>
            <h1 className="text-base font-extrabold text-ink">Team Chat</h1>
            <p className="text-[11px] font-medium text-muted">Groups &amp; {salesmenCount} active salesmen</p>
          </div>
          <button
            type="button"
            onClick={() => setGroupModal({ mode: "create" })}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white shadow-sm hover:bg-emerald-700"
          >
            <Plus className="size-3.5" /> New Group
          </button>
        </div>

        <div className="border-b border-line bg-white px-3 py-2">
          <div className="flex items-center gap-2 rounded-lg border border-line bg-slate-50 px-2.5 py-1.5">
            <Search className="size-3.5 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search groups or salesmen…"
              className="w-full bg-transparent text-xs outline-none"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-4">
          {filteredChats.length > 0 && (
            <div>
              <div className="px-2 pb-1 text-[10px] font-extrabold tracking-wider text-slate-400 uppercase">
                Recent &amp; Groups ({filteredChats.length})
              </div>
              <div className="space-y-1">
                {filteredChats.map((c) => {
                  const title = chatTitle(c, myUid);
                  const unreadCount = unreadCountForChat(c, myUid);
                  const unread = unreadCount > 0;
                  const isSel = c.id === activeId;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setActiveId(c.id)}
                      className={clsx(
                        "flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition",
                        isSel ? "bg-emerald-50 ring-1 ring-emerald-200" : "hover:bg-white",
                      )}
                    >
                      {c.type === "group" ? (
                        <div className="grid size-9 shrink-0 place-items-center rounded-full bg-violet-100 text-violet-700">
                          <Users className="size-4" />
                        </div>
                      ) : (
                        <Avatar name={title} size={36} />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1">
                          <span className={clsx("truncate text-[13px]", unread ? "font-extrabold text-ink" : "font-bold text-slate-800")}>
                            {title}
                          </span>
                          <span className={clsx("shrink-0 text-[10px]", unread ? "font-extrabold text-emerald-700" : "text-slate-400")}>
                            {fmtStamp(c.lastMessageAt)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <p className={clsx("truncate text-[11.5px]", unread ? "font-semibold text-ink" : "text-muted")}>
                            {c.lastMessage
                              ? `${c.lastSenderId === myUid ? "You: " : c.type === "group" && c.lastSenderName ? `${c.lastSenderName}: ` : ""}${c.lastMessage}`
                              : c.type === "group"
                                ? `${(c.memberIds ?? []).length} members`
                                : "Tap to chat"}
                          </p>
                          {unreadCount > 0 && (
                            <span className="grid min-w-4 shrink-0 place-items-center rounded-full bg-rose-600 px-1.5 text-[10px] leading-4 font-extrabold text-white">
                              {unreadCount}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div>
            <div className="px-2 pb-1 text-[10px] font-extrabold tracking-wider text-slate-400 uppercase">
              All Salesmen &amp; Team ({filteredTeammates.length})
            </div>
            <div className="space-y-1">
              {filteredTeammates.map((u) => {
                const dm = dmByPeer.get(u.id);
                const unreadCount = dm ? unreadCountForChat(dm, myUid) : 0;
                const isSel = dm?.id === activeId;
                return (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => openDm(u)}
                    className={clsx(
                      "flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition",
                      isSel ? "bg-emerald-50 ring-1 ring-emerald-200" : "hover:bg-white",
                    )}
                  >
                    <Avatar name={String(u.name || "?")} size={34} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="truncate text-[13px] font-bold text-slate-800">{u.name || u.username}</span>
                        <span
                          className={clsx(
                            "shrink-0 rounded-full px-1.5 py-0.5 text-[9.5px] font-bold uppercase",
                            u.role === "mr" ? "bg-emerald-100 text-emerald-800" : "bg-violet-100 text-violet-700",
                          )}
                        >
                          {u.role === "mr" ? "Salesman" : u.role}
                        </span>
                      </div>
                      <p className="truncate text-[11px] text-muted">
                        {dm?.lastMessage ? dm.lastMessage : u.mobile || "Click to start chat"}
                      </p>
                    </div>
                    {unreadCount > 0 && (
                      <span className="grid min-w-4 shrink-0 place-items-center rounded-full bg-rose-600 px-1.5 text-[10px] leading-4 font-extrabold text-white">
                        {unreadCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </aside>

      {/* Right pane: Active conversation */}
      <section className={clsx("flex flex-1 flex-col bg-slate-50/30", !activeId ? "hidden md:flex" : "flex")}>
        {!activeChat ? (
          <div className="grid flex-1 place-items-center p-6 text-center">
            <div className="max-w-xs space-y-2">
              <div className="mx-auto grid size-12 place-items-center rounded-2xl bg-emerald-50 text-emerald-600">
                <MessageSquare className="size-6" />
              </div>
              <h2 className="text-sm font-extrabold text-ink">Select a salesman or group</h2>
              <p className="text-xs text-muted">
                All salesmen are listed on the left. Click any salesman to send a direct message, or create a group.
              </p>
            </div>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between border-b border-line bg-white px-4 py-3">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setActiveId("")}
                  className="rounded-lg p-1 text-muted hover:bg-slate-100 md:hidden"
                  aria-label="Back to chats"
                >
                  <ArrowLeft className="size-4" />
                </button>
                {activeChat.type === "group" ? (
                  <div className="grid size-9 shrink-0 place-items-center rounded-full bg-violet-100 text-violet-700">
                    <Users className="size-4" />
                  </div>
                ) : (
                  <Avatar name={chatTitle(activeChat, myUid)} size={36} />
                )}
                <div className="min-w-0">
                  <div className="truncate text-sm font-extrabold text-ink">{chatTitle(activeChat, myUid)}</div>
                  <div className="truncate text-[11px] text-muted">
                    {activeChat.type === "group"
                      ? `${(activeChat.memberIds ?? []).length} members · ${Object.values(activeChat.memberNames ?? {}).slice(0, 4).join(", ")}`
                      : "Direct Chat"}
                  </div>
                </div>
              </div>
              {activeChat.type === "group" && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setGroupModal({ mode: "edit", chat: activeChat })}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                  >
                    <Users className="size-3.5" /> Members ({(activeChat.memberIds ?? []).length})
                  </button>
                  {(myRole === "admin" || myRole === "superadmin" || activeChat.createdBy === myUid) && (
                    <button
                      type="button"
                      onClick={() => deleteGroup(activeChat)}
                      title="Delete group"
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-100"
                    >
                      <Trash2 className="size-3.5" /> Delete
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
              {messages.length === 0 ? (
                <div className="py-16 text-center text-xs text-muted">No messages yet. Say hello!</div>
              ) : (
                messages.map((m, idx) => {
                  const mine = m.senderId === myUid;
                  const isEditingThis = editingMsg?.id === m.id;
                  return (
                    <div key={m.id} className={clsx("group flex flex-col", mine ? "items-end" : "items-start")}>
                      <div
                        className={clsx(
                          "max-w-[75%] rounded-2xl px-3.5 py-2 text-[13px] shadow-xs",
                          mine ? "rounded-br-sm bg-emerald-600 text-white" : "rounded-bl-sm border border-line bg-white text-ink",
                        )}
                      >
                        {!mine && activeChat.type === "group" && (
                          <div className="mb-0.5 text-[10.5px] font-extrabold text-emerald-700">{m.senderName}</div>
                        )}
                        {m.type === "image" && m.attachmentData && (
                          <button
                            type="button"
                            onClick={() => setPreviewImg({ src: m.attachmentData!, name: m.attachmentName || "photo.jpg" })}
                            className="mb-1.5 block overflow-hidden rounded-xl border border-black/10"
                          >
                            <img src={m.attachmentData} alt={m.attachmentName || "Attachment"} className="max-h-60 max-w-[260px] object-cover" />
                          </button>
                        )}
                        {m.type === "pdf" && m.attachmentData && (
                          <div
                            className={clsx(
                              "mb-1.5 flex items-center gap-2.5 rounded-xl border px-3 py-2",
                              mine ? "border-emerald-400/50 bg-emerald-700/60" : "border-slate-200 bg-slate-50",
                            )}
                          >
                            <FileText className={clsx("size-6 shrink-0", mine ? "text-white" : "text-rose-600")} />
                            <div className="min-w-0 flex-1">
                              <div className={clsx("truncate text-xs font-bold", mine ? "text-white" : "text-ink")}>
                                {m.attachmentName || "Document.pdf"}
                              </div>
                              <div className={clsx("text-[10px]", mine ? "text-emerald-100" : "text-muted")}>
                                PDF {m.attachmentSize ? `· ${fmtBytes(m.attachmentSize)}` : ""}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => openDataUrl(m.attachmentData!, m.attachmentName || "document.pdf", false)}
                              className={clsx(
                                "rounded-lg px-2 py-1 text-[11px] font-bold",
                                mine ? "bg-white/20 text-white hover:bg-white/30" : "bg-white text-ink shadow-xs ring-1 ring-line hover:bg-slate-100",
                              )}
                            >
                              Open
                            </button>
                            <button
                              type="button"
                              title="Download PDF"
                              onClick={() => openDataUrl(m.attachmentData!, m.attachmentName || "document.pdf", true)}
                              className={clsx("rounded-lg p-1", mine ? "text-white hover:bg-white/20" : "text-muted hover:bg-slate-200")}
                            >
                              <Download className="size-3.5" />
                            </button>
                          </div>
                        )}
                        {isEditingThis ? (
                          <form onSubmit={saveEditedMessage} className="mt-1 space-y-1.5">
                            <input
                              value={editingMsg.text}
                              onChange={(e) => setEditingMsg({ ...editingMsg, text: e.target.value })}
                              autoFocus
                              className="w-full rounded-lg bg-white px-2.5 py-1 text-xs text-ink outline-none"
                            />
                            <div className="flex justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => setEditingMsg(null)}
                                className="rounded bg-white/20 px-2 py-0.5 text-[10.5px] font-bold text-white hover:bg-white/30"
                              >
                                Cancel
                              </button>
                              <button
                                type="submit"
                                className="rounded bg-white px-2 py-0.5 text-[10.5px] font-bold text-emerald-700 hover:bg-emerald-50"
                              >
                                Save
                              </button>
                            </div>
                          </form>
                        ) : (
                          m.text && <div className="whitespace-pre-wrap break-words leading-relaxed">{m.text}</div>
                        )}
                        <div className={clsx("mt-1 flex items-center gap-2 text-[9.5px]", mine ? "justify-end text-emerald-100" : "text-slate-400")}>
                          <span>
                            {fmtMsgStamp(m.createdAt)}
                            {m.editedAt ? " · edited" : ""}
                          </span>
                          {mine && !isEditingThis && (
                            <button
                              type="button"
                              title="Edit message"
                              onClick={() => setEditingMsg({ id: m.id, text: m.text || "", isLatest: idx === messages.length - 1 })}
                              className="rounded p-0.5 text-emerald-100/90 hover:bg-white/20 hover:text-white"
                            >
                              <Pencil className="size-3" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={endRef} />
            </div>

            <form onSubmit={sendMessage} className="flex items-center gap-2 border-t border-line bg-white px-4 py-3">
              <input
                ref={fileRef}
                type="file"
                accept="image/*,.pdf,application/pdf"
                className="hidden"
                onChange={(e) => handleAttachment(e.target.files)}
              />
              <button
                type="button"
                disabled={sending}
                onClick={() => fileRef.current?.click()}
                title="Attach Image or PDF"
                className="inline-flex items-center gap-1 rounded-xl border border-line bg-slate-50 px-2.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-40"
              >
                <Paperclip className="size-4" />
                <ImageIcon className="hidden size-3.5 sm:block" />
                <span className="hidden sm:inline">Image / PDF</span>
              </button>
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Type a message or caption…"
                className="flex-1 rounded-xl border border-line bg-slate-50 px-3.5 py-2 text-sm outline-none focus:border-emerald-500 focus:bg-white"
              />
              <button
                type="submit"
                disabled={!draft.trim() || sending}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-40"
              >
                <Send className="size-4" /> Send
              </button>
            </form>
          </>
        )}
      </section>

      {groupModal && (
        <GroupModal
          mode={groupModal.mode}
          existing={groupModal.chat}
          myUid={myUid}
          myName={myName}
          myRole={myRole}
          teammates={teammates}
          onClose={() => setGroupModal(null)}
          onDone={(id, msg) => {
            setGroupModal(null);
            setActiveId(id);
            setToastMsg(msg);
          }}
        />
      )}

      {previewImg && (
        <div
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-slate-950/80 p-4"
          onClick={() => setPreviewImg(null)}
        >
          <div className="mb-3 flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => openDataUrl(previewImg.src, previewImg.name, true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-ink shadow"
            >
              <Download className="size-3.5" /> Download
            </button>
            <button
              type="button"
              onClick={() => setPreviewImg(null)}
              className="rounded-lg bg-white/15 p-1.5 text-white hover:bg-white/25"
            >
              <X className="size-4" />
            </button>
          </div>
          <img
            src={previewImg.src}
            alt={previewImg.name}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[82vh] max-w-[92vw] rounded-xl object-contain shadow-2xl"
          />
        </div>
      )}

      <Toast message={toastMsg} onDone={() => setToastMsg(null)} />
    </div>
  );
}

function GroupModal({
  mode,
  existing,
  myUid,
  myName,
  myRole,
  teammates,
  onClose,
  onDone,
}: {
  mode: "create" | "edit";
  existing?: ChatDoc;
  myUid: string;
  myName: string;
  myRole: string;
  teammates: Doc[];
  onClose: () => void;
  onDone: (id: string, toast: string) => void;
}) {
  const [name, setName] = useState(existing?.name ?? "");
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<Set<string>>(() => new Set((existing?.memberIds ?? []).filter((id) => id !== myUid)));
  const [busy, setBusy] = useState(false);

  const salesmenIds = useMemo(() => teammates.filter((u) => u.role === "mr").map((u) => u.id), [teammates]);
  const allSalesmenChecked = salesmenIds.length > 0 && salesmenIds.every((id) => selected.has(id));
  const shown = useMemo(
    () =>
      teammates.filter((u) => {
        if (!q.trim()) return true;
        return String(u.name || "").toLowerCase().includes(q.trim().toLowerCase());
      }),
    [teammates, q],
  );

  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || selected.size === 0 || !myUid) return;
    setBusy(true);
    try {
      const idsSet = new Set([myUid, ...selected]);
      const ids = [...idsSet].sort();
      const memberNames: Record<string, string> = { [myUid]: myName };
      const memberRoles: Record<string, string> = { [myUid]: myRole };
      for (const u of teammates) {
        if (idsSet.has(u.id)) {
          memberNames[u.id] = String(u.name || u.username || "Member");
          memberRoles[u.id] = String(u.role || "mr");
        }
      }
      if (mode === "edit" && existing) {
        await updateDoc(doc(db, "chats", existing.id), {
          name: name.trim(),
          memberIds: ids,
          memberNames,
          memberRoles,
        });
        onDone(existing.id, "Group updated ✓");
      } else {
        const ref = await addDoc(collection(db, "chats"), {
          type: "group",
          name: name.trim(),
          memberIds: ids,
          memberNames,
          memberRoles,
          createdBy: myUid,
          createdByName: myName,
          createdAt: serverTimestamp(),
          lastMessage: "",
          lastSenderId: "",
          lastSenderName: "",
          lastReadAt: { [myUid]: serverTimestamp() },
        });
        onDone(ref.id, "Group created ✓");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/35 p-4">
      <form onSubmit={save} className="w-full max-w-md overflow-hidden rounded-2xl border border-line bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <h3 className="text-sm font-extrabold text-ink">{mode === "edit" ? "Manage Group" : "Create New Group"}</h3>
          <button type="button" onClick={onClose} className="rounded-lg p-1 text-muted hover:bg-slate-100">
            <X className="size-4" />
          </button>
        </div>
        <div className="space-y-3 p-4">
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-600">Group Name</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Surat Sales Team"
              required
              className="w-full rounded-xl border border-line px-3 py-2 text-sm outline-none focus:border-emerald-500"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Filter salesmen…"
              className="min-w-0 flex-1 rounded-lg border border-line px-2.5 py-1 text-xs outline-none"
            />
            <button
              type="button"
              onClick={() => {
                const next = new Set(selected);
                if (allSalesmenChecked) salesmenIds.forEach((id) => next.delete(id));
                else salesmenIds.forEach((id) => next.add(id));
                setSelected(next);
              }}
              className={clsx(
                "rounded-lg px-2.5 py-1 text-xs font-bold transition",
                allSalesmenChecked ? "bg-emerald-600 text-white" : "bg-emerald-50 text-emerald-700 hover:bg-emerald-100",
              )}
            >
              {allSalesmenChecked ? "✓ All Salesmen" : `Select All Salesmen (${salesmenIds.length})`}
            </button>
          </div>
          <div className="max-h-64 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-line">
            {shown.map((u) => {
              const checked = selected.has(u.id);
              return (
                <label key={u.id} className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-slate-50">
                  <input type="checkbox" checked={checked} onChange={() => toggle(u.id)} className="sr-only" />
                  <span
                    className={clsx(
                      "grid size-4 place-items-center rounded border",
                      checked ? "border-emerald-600 bg-emerald-600 text-white" : "border-slate-300 bg-white",
                    )}
                  >
                    {checked && <Check className="size-3" />}
                  </span>
                  <Avatar name={String(u.name || "?")} size={28} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-bold text-ink">{u.name || u.username}</div>
                    <div className="text-[10.5px] text-muted uppercase">{u.role === "mr" ? "Salesman" : u.role}</div>
                  </div>
                </label>
              );
            })}
          </div>
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-line bg-slate-50 px-4 py-3">
          <button type="button" onClick={onClose} className="rounded-lg px-3 py-1.5 text-xs font-bold text-muted hover:bg-slate-200">
            Cancel
          </button>
          <button
            type="submit"
            disabled={!name.trim() || selected.size === 0 || busy}
            className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-40"
          >
            {busy ? "Saving…" : mode === "edit" ? `Save (${selected.size})` : `Create Group (${selected.size})`}
          </button>
        </div>
      </form>
    </div>
  );
}
