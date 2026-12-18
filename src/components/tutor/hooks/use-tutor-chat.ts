import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import type {
  TutorChatSessionSummary,
  TutorMessage,
  TutorChatSession,
  TutorOverview,
} from "../tutor-chat-types";

type UseTutorChatProps = {
  courseId: string;
  initialSessionId?: string;
  onNewChat?: () => void;
  onSessionChange?: (sessionId: string) => void;
  input: string;
  setInput: (value: string) => void;
};

export function useTutorChat({
  courseId,
  initialSessionId,
  onNewChat,
  onSessionChange,
  input,
  setInput,
}: UseTutorChatProps) {
  const [overview, setOverview] = useState<TutorOverview | null>(null);
  const [chatSessions, setChatSessions] = useState<TutorChatSessionSummary[]>([]);
  const [activeSession, setActiveSession] = useState<TutorChatSession | null>(null);

  const activeSessionIdRef = useRef<string | null>(null);
  const activeSessionRef = useRef<TutorChatSession | null>(null);
  const chatSessionsRef = useRef<TutorChatSessionSummary[]>([]);
  const readyMaterialsRef = useRef<TutorOverview["readyMaterials"]>([]);
  const loadingSessionRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const loadSessionRequestIdRef = useRef(0);
  const refreshInFlightRef = useRef(false);

  useEffect(() => {
    activeSessionIdRef.current = activeSession?.id ?? null;
    activeSessionRef.current = activeSession;
  }, [activeSession]);

  const [loadingOverview, setLoadingOverview] = useState(true);
  const [loadingSession, setLoadingSession] = useState(false);
  const [creatingChat] = useState(false);
  const [sending, setSending] = useState(false);
  const [progressLabel, setProgressLabel] = useState("Sedang menyiapkan permintaan");
  const [savingContext, setSavingContext] = useState(false);

  const sendingRef = useRef(false);
  useEffect(() => {
    sendingRef.current = sending;
  }, [sending]);

  // Rename state
  const [renamingSessionId, setRenamingSessionId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [savingRename, setSavingRename] = useState(false);

  // Delete state
  const [deleteSessionId, setDeleteSessionId] = useState<string | null>(null);
  const [deletingSession, setDeletingSession] = useState(false);

  const readyMaterials = useMemo(() => overview?.readyMaterials ?? [], [overview?.readyMaterials]);
  useEffect(() => {
    chatSessionsRef.current = chatSessions;
  }, [chatSessions]);

  useEffect(() => {
    readyMaterialsRef.current = readyMaterials;
  }, [readyMaterials]);

  useEffect(() => {
    loadingSessionRef.current = loadingSession;
  }, [loadingSession]);

  const selectedMaterialIds = useMemo(
    () => activeSession?.selectedMaterialIds ?? [],
    [activeSession]
  );
  const selectedMaterialSet = useMemo(
    () => new Set(selectedMaterialIds),
    [selectedMaterialIds]
  );

  const isNewChatDisabled =
    creatingChat || sending || activeSession === null || activeSession.messages.length === 0;

  const loadSession = useCallback(
    async (sessionId: string, refresh = false) => {
      if (sendingRef.current) {
        toast("Harap tunggu Tutor AI membalas sebelum pindah chat");
        return;
      }

      // Poll berikutnya menunggu permintaan sebelumnya selesai. Jika setiap
      // respons lebih lambat dari interval, requestId baru tidak boleh terus
      // membuang hasil respons yang sudah berisi balasan Tutor AI.
      if (refresh && refreshInFlightRef.current) return;
      if (refresh) refreshInFlightRef.current = true;

      if (activeSessionIdRef.current === sessionId && !loadingSessionRef.current && !refresh) return;

      const requestId = loadSessionRequestIdRef.current + 1;
      loadSessionRequestIdRef.current = requestId;
      const previousSession = activeSessionRef.current;
      const sessionSummary = chatSessionsRef.current.find((session) => session.id === sessionId);

      if (!refresh) {
        onSessionChange?.(sessionId);
        setActiveSession({
          id: sessionId,
          courseId,
          selectedMaterialIds: readyMaterialsRef.current.map((material) => material.id),
          startedAt: sessionSummary?.startedAt ?? new Date().toISOString(),
          lastActiveAt: sessionSummary?.lastActiveAt ?? new Date().toISOString(),
          messages: [],
        });
        setLoadingSession(true);
      }

      try {
        const response = await fetch(`/api/courses/${courseId}/tutor/sessions/${sessionId}`, {
          cache: "no-store",
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error ?? "Gagal memuat chat");
        if (loadSessionRequestIdRef.current === requestId) {
          setActiveSession(data);
        }
      } catch (err) {
        if (loadSessionRequestIdRef.current === requestId) {
          setActiveSession(previousSession ?? null);
          toast.error(err instanceof Error ? err.message : "Gagal memuat chat");
          if (refresh) return;
          if (previousSession) {
            onSessionChange?.(previousSession.id);
          } else {
            onNewChat?.();
          }
        }
      } finally {
        if (refresh) refreshInFlightRef.current = false;
        if (loadSessionRequestIdRef.current === requestId) {
          if (!refresh) setLoadingSession(false);
        }
      }
    },
    [courseId, onNewChat, onSessionChange]
  );

  const loadOverview = useCallback(async (silent = false) => {
    if (!silent) setLoadingOverview(true);
    try {
      const response = await fetch(`/api/courses/${courseId}/tutor`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Gagal memuat Tutor AI");

      chatSessionsRef.current = data.chatSessions;
      readyMaterialsRef.current = data.readyMaterials;
      setOverview(data);
      setChatSessions(data.chatSessions);

      const sessionToOpen = initialSessionId || data.welcomeSessionId;
      if (!data.pretestRequired && sessionToOpen && !activeSessionIdRef.current) {
        void loadSession(sessionToOpen);
      } else if (silent && data.welcomeSessionId === activeSessionIdRef.current) {
        // Ganti pesan pending dengan jawaban LLM tanpa mengosongkan area chat.
        void loadSession(data.welcomeSessionId, true);
      }
    } catch (err) {
      if (!silent) {
        toast.error(err instanceof Error ? err.message : "Gagal memuat Tutor AI");
        setOverview(null);
      }
    } finally {
      if (!silent) setLoadingOverview(false);
    }
  }, [courseId, initialSessionId, loadSession]);

  async function createNewChat() {
    onNewChat?.();

    if (activeSession && activeSession.messages.length === 0) {
      return activeSession;
    }

    const dummyId = `new-${Date.now()}`;
    const newSession: TutorChatSession = {
      id: dummyId,
      courseId: courseId as string,
      startedAt: new Date().toISOString(),
      lastActiveAt: new Date().toISOString(),
      messages: [],
      selectedMaterialIds: overview?.readyMaterials.map((m) => m.id) || [],
    };
    setActiveSession(newSession);

    setChatSessions((prev) => prev.filter((s) => !s.id.startsWith("new-")));

    return newSession;
  }

  async function updateContext(nextSelectedMaterialIds: string[]) {
    if (!activeSession) return;

    const previousSession = activeSession;
    setActiveSession({
      ...activeSession,
      selectedMaterialIds: nextSelectedMaterialIds,
    });

    if (activeSession.id.startsWith("new-")) {
      return;
    }

    setSavingContext(true);

    try {
      const response = await fetch(
        `/api/courses/${courseId}/tutor/sessions/${activeSession.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ selectedMaterialIds: nextSelectedMaterialIds }),
        }
      );
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Gagal menyimpan konteks");
      setActiveSession(data);
    } catch (err) {
      setActiveSession(previousSession);
      toast.error(err instanceof Error ? err.message : "Gagal menyimpan konteks");
    } finally {
      setSavingContext(false);
    }
  }

  async function handleMaterialToggle(materialId: string, checked: boolean) {
    const nextIds = checked
      ? Array.from(new Set([...selectedMaterialIds, materialId]))
      : selectedMaterialIds.filter((id) => id !== materialId);

    await updateContext(nextIds);
  }

  async function handleMaterialToggleAll(checked: boolean) {
    const nextIds = checked ? readyMaterialsRef.current.map((m) => m.id) : [];
    await updateContext(nextIds);
  }

  async function handleRenameSession() {
    if (!renamingSessionId || savingRename) return;
    const trimmed = renameValue.trim();
    if (!trimmed) {
      setRenamingSessionId(null);
      return;
    }

    setSavingRename(true);
    try {
      const response = await fetch(
        `/api/courses/${courseId}/tutor/sessions/${renamingSessionId}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: trimmed }),
        }
      );
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Gagal mengubah nama");

      setChatSessions((sessions) =>
        sessions.map((s) =>
          s.id === renamingSessionId ? { ...s, title: trimmed } : s
        )
      );
      toast.success("Nama chat berhasil diubah");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal mengubah nama");
    } finally {
      setSavingRename(false);
      setRenamingSessionId(null);
    }
  }

  async function handleDeleteSession() {
    if (!deleteSessionId || deletingSession) return;

    setDeletingSession(true);
    try {
      const response = await fetch(
        `/api/courses/${courseId}/tutor/sessions/${deleteSessionId}`,
        { method: "DELETE" }
      );
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Gagal menghapus chat");

      setChatSessions((sessions) => sessions.filter((s) => s.id !== deleteSessionId));

      if (activeSession?.id === deleteSessionId) {
        const remaining = chatSessions.filter((s) => s.id !== deleteSessionId);
        if (remaining.length > 0) {
          await loadSession(remaining[0].id);
        } else {
          await createNewChat();
        }
      }

      toast.success("Chat berhasil dihapus");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal menghapus chat");
    } finally {
      setDeletingSession(false);
      setDeleteSessionId(null);
    }
  }

  function handleStop() {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
  }

  async function handleSend() {
    if (overview?.pretestRequired) {
      toast("Kerjakan pre-test melalui tombol di atas sebelum memulai pembelajaran.");
      return;
    }
    const question = input.trim();
    if (!question || sending) return;
    if (loadingSessionRef.current) {
      toast("Harap tunggu chat selesai dimuat sebelum mengirim pesan");
      return;
    }

    let session = activeSession;
    if (!session) {
      session = await createNewChat();
      if (!session) return;
    }

    setInput("");
    setProgressLabel("Sedang menyiapkan permintaan");
    setSending(true);

    const abortController = new AbortController();
    abortControllerRef.current = abortController;

    const pendingMessage: TutorMessage = {
      id: `pending-${Date.now()}`,
      senderType: "user",
      content: question,
      ragSources: null,
      responseTimeMs: null,
      createdAt: new Date().toISOString(),
    };

    const streamingAiMessage: TutorMessage = {
      id: `streaming-${Date.now()}`,
      senderType: "ai",
      content: "",
      ragSources: null,
      responseTimeMs: null,
      createdAt: new Date().toISOString(),
    };

    setActiveSession({
      ...session,
      messages: [...session.messages, pendingMessage, streamingAiMessage],
    });

    requestAnimationFrame(() => {
      const el = document.getElementById(`msg-${pendingMessage.id}`);
      if (el) {
        el.scrollIntoView({ block: "start", behavior: "smooth" });
      }
    });

    let realSessionId = session.id;
    const isNewSession = session.id.startsWith("new-");

    if (isNewSession) {
      try {
        const response = await fetch(`/api/courses/${courseId}/tutor/sessions`, {
          method: "POST",
          signal: abortController.signal,
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error ?? "Gagal membuat sesi baru");
        
        realSessionId = data.id;
        setActiveSession((current) => current?.id === session.id
          ? { ...current, id: realSessionId } : current);
        onSessionChange?.(realSessionId);
        
        const contextResponse = await fetch(`/api/courses/${courseId}/tutor/sessions/${realSessionId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ selectedMaterialIds: session.selectedMaterialIds }),
          signal: abortController.signal,
        });
        if (!contextResponse.ok) {
          const contextError = await contextResponse.json().catch(() => ({}));
          throw new Error(contextError.error ?? "Gagal menyimpan konteks materi chat baru");
        }
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Gagal membuat sesi baru");
        setInput(question);
        setSending(false);
        setActiveSession({ ...session, id: realSessionId });
        return;
      }
    }

    try {
      const response = await fetch(
        `/api/courses/${courseId}/tutor/sessions/${realSessionId}/messages`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ content: question }),
          signal: abortController.signal,
        }
      );

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error ?? "Tutor AI gagal menjawab");
      }

      const reader = response.body?.getReader();
      if (!reader) throw new Error("Stream tidak tersedia");

      const decoder = new TextDecoder();
      let buffer = "";
      let accumulatedText = "";
      let ragSources: unknown = null;
      let responseTimeMs: number | null = null;
      let savedAiMessageId: string | null = null;
      let savedUserMessageId: string | null = null;
      let posttest: TutorChatSession["posttest"];
      let streamDone = false;
      let eventType = "";

      const finalizeStream = () => {
        streamDone = true;
        setActiveSession((prev) => {
          if (!prev) return prev;
          const sessionId = isNewSession ? realSessionId : prev.id;
          const messages = prev.messages.map((msg) => {
            if (msg.id === pendingMessage.id) {
              return { ...msg, id: savedUserMessageId ?? `user-${Date.now()}` };
            }
            if (msg.id === streamingAiMessage.id) {
              return {
                ...msg,
                id: savedAiMessageId ?? `ai-${Date.now()}`,
                content: accumulatedText,
                ragSources,
                responseTimeMs,
              };
            }
            return msg;
          });
          return { ...prev, id: sessionId, messages, posttest: posttest ?? prev.posttest };
        });
        setChatSessions((sessions) => {
          const sid = isNewSession ? realSessionId : session.id;
          const summary: TutorChatSessionSummary = {
            id: sid,
            title: question.slice(0, 72),
            messageCount: (session.messages.length || 0) + 2,
            startedAt: session.startedAt,
            lastActiveAt: new Date().toISOString(),
          };
          const others = sessions.filter(
            (item) => item.id !== sid && item.id !== session.id
          );
          return [summary, ...others];
        });
      };

      const handleStreamEvent = (type: string, rawData: string) => {
        let data: {
          text?: string;
          label?: string;
          ragSources?: unknown;
          responseTimeMs?: number | null;
          aiMessageId?: string;
          userMessageId?: string;
          posttest?: TutorChatSession["posttest"];
          error?: string;
        };

        try {
          data = JSON.parse(rawData);
        } catch {
          throw new Error("Respons Tutor AI tidak valid");
        }

        if (type === "progress" && data.label) {
          setProgressLabel(data.label);
          return;
        }

        if (type === "text") {
          accumulatedText += data.text ?? "";
          setActiveSession((prev) => {
            if (!prev) return prev;
            const messages = [...prev.messages];
            const lastMsg = messages[messages.length - 1];
            if (lastMsg && lastMsg.id === streamingAiMessage.id) {
              messages[messages.length - 1] = {
                ...lastMsg,
                content: accumulatedText,
              };
            }
            return { ...prev, messages };
          });
          return;
        }

        if (type === "metadata") {
          ragSources = data.ragSources;
          responseTimeMs = data.responseTimeMs ?? null;
          savedAiMessageId = data.aiMessageId ?? null;
          savedUserMessageId = data.userMessageId ?? null;
          posttest = data.posttest;
          return;
        }

        if (type === "done") {
          finalizeStream();
          return;
        }

        if (type === "error") {
          throw new Error(data.error ?? "Tutor AI gagal menjawab");
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          if (line.startsWith("event: ")) {
            eventType = line.slice(7).trim();
          } else if (line.startsWith("data: ") && eventType) {
            handleStreamEvent(eventType, line.slice(6));
            eventType = "";
          }
        }
      }

      if (!streamDone && accumulatedText.trim()) {
        finalizeStream();
      }
    } catch (err) {
      const isAborted = err instanceof DOMException && err.name === "AbortError";
      setActiveSession((prev) => {
        if (!prev) return prev;
        if (isAborted) {
          const messages = prev.messages.map((msg) => {
            if (msg.id === streamingAiMessage.id) {
              return msg.content
                ? { ...msg, id: `ai-stopped-${Date.now()}` }
                : null;
            }
            return msg;
          }).filter((msg): msg is TutorMessage => msg !== null);
          return { ...prev, id: isNewSession ? realSessionId : prev.id, messages };
        }
        const messages = prev.messages.filter(
          (msg) => msg.id !== streamingAiMessage.id
        );
        return { ...prev, id: isNewSession ? realSessionId : prev.id, messages };
      });
      if (!isAborted) {
        setInput(question);
        toast.error(err instanceof Error ? err.message : "Tutor AI gagal menjawab");
      }
    } finally {
      abortControllerRef.current = null;
      setSending(false);
    }
  }

  return {
    overview,
    chatSessions,
    activeSession,
    loadingOverview,
    loadingSession,
    creatingChat,
    sending,
    progressLabel,
    savingContext,
    
    renamingSessionId,
    setRenamingSessionId,
    renameValue,
    setRenameValue,
    savingRename,
    
    deleteSessionId,
    setDeleteSessionId,
    deletingSession,

    readyMaterials,
    selectedMaterialSet,
    isNewChatDisabled,

    loadOverview,
    loadSession,
    createNewChat,
    handleMaterialToggle,
    handleMaterialToggleAll,
    handleRenameSession,
    handleDeleteSession,
    handleStop,
    handleSend,
  };
}
