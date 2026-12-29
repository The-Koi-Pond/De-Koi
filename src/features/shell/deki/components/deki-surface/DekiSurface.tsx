import "../../../../../styles/globals/08-deki-pond.css";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  CircleUser,
  Link2,
  Loader2,
  Paperclip,
  Plus,
  SendHorizontal,
  SlidersHorizontal,
  X,
} from "lucide-react";
import {
  dekiApprovalHistoryEntry,
  type DekiAttachment,
  type DekiChatAccessGrant,
  type DekiChatAccessScope,
  type DekiMessage,
  type DekiPersonaContext,
  type DekiWebResearchGrant,
  type DekiWorkspaceHistoryEntry,
  type DekiWorkspacePendingApproval,
} from "../../../../../engine/deki/deki-entry";
import {
  EMPTY_DEKI_COMPACTION,
  isDekiResetCommand,
  type DekiCompactionState,
} from "../../../../../engine/deki/deki-history";
import { useConnections } from "../../../../catalog/connections/index";
import { PersonaAvatarImage, usePersonaSummaries } from "../../../../catalog/personas/index";
import { ConversationMessage } from "../../../../modes/conversation/message-shell";
import type { CharacterMap, PersonaInfo } from "../../../../modes/shared/chat-ui/types";
import { connectionCatalogApi } from "../../../../../shared/api/connection-catalog-api";
import { dekiApi, type DekiPreferences } from "../../../../../shared/api/deki-api";
import { llmApi } from "../../../../../shared/api/llm-api";
import { filterLanguageGenerationConnections } from "../../../../../shared/lib/connection-filters";
import { toUserMessage } from "../../../../../shared/lib/error-message";
import { isSendShortcut } from "../../../../../shared/lib/send-shortcuts";
import { cn, normalizeAvatarCropValue } from "../../../../../shared/lib/utils";
import { useUIStore } from "../../../../../shared/stores/ui.store";
import { DEKI_HAPPY_HOP_MS } from "../../lib/deki-scene";
import { dekiRuntimeSessionId, runDetachedDekiSend } from "../../lib/deki-send";
import {
  EMPTY_DEKI_LIVE_ACTIVITY,
  reduceDekiLiveActivity,
  type DekiLiveActivity,
} from "../../lib/deki-workspace-activity";
import { DekiDataApprovalCard, type DekiApprovalAvailability } from "../DekiDataApprovalCard";
import { DekiLiveActivityPanel, DekiTraceDisclosure } from "../DekiWorkspaceActivity";
import { DekiActionCard } from "./DekiActionCard";
import { DekiContextMenu, type DekiContextMenuMode } from "./DekiContextMenu";
import { DekiPondScene } from "./DekiPondScene";
import {
  buildChatAccessResumePrompt,
  DEKI_AVATAR_URL_DARK,
  DEKI_AVATAR_URL_LIGHT,
  DEKI_CHARACTER_ID,
  DEKI_CHARACTER_NAME,
  DEKI_CHARACTER_STATUS,
  DEKI_CHAT_ACCESS_DECLINED_RESULT_ID,
  DEKI_INPUT_PLACEHOLDER,
  DEKI_LOADING_COPY,
  DEKI_NO_CONNECTION_SELECTED_ERROR,
  DEKI_NO_CONNECTIONS_COPY,
  DEKI_WEB_RESEARCH_DECLINED_RESULT_ID,
  DEKI_WELCOME_CONTENT,
  DEKI_WELCOME_MESSAGE_ID,
  deriveChatAccessGrantsFromMessages,
  findPrecedingUserMessage,
  formatDaySeparatorLabel,
  formatDekiErrorMessage,
  formatWorkspaceApprovalError,
  invalidateDekiLibraryQueries,
  isDifferentCalendarDay,
  mergeHistoryEntryFromRuntime,
  normalizeDekiMessagesForSurface,
  readDekiAttachmentFile,
  sessionRunKey,
  shouldGroupDekiMessages,
  toConversationMessage,
  unclaimedPendingApprovals,
} from "./deki-surface-helpers";

type DekiSurfaceProps = {
  sessionId: string | null;
  onCreateSession?: () => void | Promise<void>;
  onSessionsChanged?: () => void | Promise<void>;
  onAssistantMessagePersisted?: (assistant: DekiMessage, sessionId: string | null) => void;
};

type SessionApprovalState = {
  availability: DekiApprovalAvailability;
  pending: DekiWorkspacePendingApproval[];
  history: DekiWorkspaceHistoryEntry[];
};

const EMPTY_APPROVAL_STATE: SessionApprovalState = {
  availability: "loading",
  pending: [],
  history: [],
};

const DETACHED_RUN_POLL_INTERVAL_MS = 3000;
const DEFAULT_DARK_GRADIENT = { from: "#0a0a0e", to: "#1c2133" };
const DEFAULT_LIGHT_GRADIENT = { from: "#f2eff7", to: "#eae6f0" };

function buildPersonaContext(
  persona: ReturnType<typeof usePersonaSummaries>["data"] extends (infer T)[] | undefined ? T | null : never,
): DekiPersonaContext | null {
  if (!persona) return null;
  return {
    id: persona.id,
    name: persona.name ?? null,
    comment: persona.comment ?? null,
    description: persona.description ?? null,
    personality: persona.personality ?? null,
    scenario: persona.scenario ?? null,
    backstory: persona.backstory ?? null,
    appearance: persona.appearance ?? null,
  };
}

export function DekiSurface({
  sessionId,
  onCreateSession,
  onSessionsChanged,
  onAssistantMessagePersisted,
}: DekiSurfaceProps) {
  const queryClient = useQueryClient();
  const theme = useUIStore((state) => state.theme);
  const convoGradient = useUIStore((state) => state.convoGradient);
  const openRightPanel = useUIStore((state) => state.openRightPanel);
  const onAssistantMessagePersistedRef = useRef(onAssistantMessagePersisted);
  onAssistantMessagePersistedRef.current = onAssistantMessagePersisted;
  const onSessionsChangedRef = useRef(onSessionsChanged);
  onSessionsChangedRef.current = onSessionsChanged;

  const { data: rawConnections } = useConnections();
  const { data: rawPersonas } = usePersonaSummaries();

  const connections = useMemo(
    () =>
      filterLanguageGenerationConnections(rawConnections).sort((left, right) =>
        (left.name || left.id).localeCompare(right.name || right.id),
      ),
    [rawConnections],
  );
  const personas = useMemo(
    () => [...(rawPersonas ?? [])].sort((left, right) => (left.name || "").localeCompare(right.name || "")),
    [rawPersonas],
  );

  const currentSessionKey = sessionRunKey(sessionId);

  const [historyLoad, setHistoryLoad] = useState(() => ({
    sessionKey: currentSessionKey,
    generation: 0,
    completed: false,
  }));
  const [messages, setMessages] = useState<DekiMessage[]>([]);
  const [compaction, setCompaction] = useState<DekiCompactionState>(EMPTY_DEKI_COMPACTION);
  const [chatAccessGrants, setChatAccessGrants] = useState<DekiChatAccessGrant[]>([]);
  const [sendError, setSendError] = useState<string | null>(null);
  const [justReplied, setJustReplied] = useState(false);

  // Synchronously reset visible state when sessionId changes so the hero never flashes stale content.
  if (historyLoad.sessionKey !== currentSessionKey) {
    setHistoryLoad((prev) => ({
      sessionKey: currentSessionKey,
      generation: prev.generation + 1,
      completed: false,
    }));
    setMessages([]);
    setCompaction(EMPTY_DEKI_COMPACTION);
    setChatAccessGrants([]);
    setSendError(null);
    setJustReplied(false);
  }

  const [selectedConnectionId, setSelectedConnectionId] = useState<string | null>(null);
  const [selectedPersonaId, setSelectedPersonaId] = useState<string | null>(null);
  const [preferencesLoaded, setPreferencesLoaded] = useState(false);
  const connectionSelectionTouchedRef = useRef(false);
  const personaSelectionTouchedRef = useRef(false);
  const lastPersistedPrefsRef = useRef<DekiPreferences | null>(null);

  const [sendingSessionKeys, setSendingSessionKeys] = useState<ReadonlySet<string>>(() => new Set());
  const sendingSessionKeysRef = useRef<ReadonlySet<string>>(sendingSessionKeys);
  const [stoppingSessionKeys, setStoppingSessionKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [detachedRunKeys, setDetachedRunKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [liveActivities, setLiveActivities] = useState<Record<string, DekiLiveActivity>>({});
  const [approvalsBySession, setApprovalsBySession] = useState<Record<string, SessionApprovalState>>({});

  const [busyActionIds, setBusyActionIds] = useState<ReadonlySet<string>>(() => new Set());
  const [actionErrors, setActionErrors] = useState<Record<string, string>>({});
  const [decidingApprovalIds, setDecidingApprovalIds] = useState<ReadonlySet<string>>(() => new Set());
  const [approvalErrors, setApprovalErrors] = useState<Record<string, string>>({});

  const [draft, setDraft] = useState("");
  const [attachments, setAttachments] = useState<DekiAttachment[]>([]);
  const [openMenu, setOpenMenu] = useState<DekiContextMenuMode | null>(null);
  const [showNoConnectionsPrompt, setShowNoConnectionsPrompt] = useState(false);

  const mountedRef = useRef(true);
  const sessionIdRef = useRef<string | null>(sessionId);
  sessionIdRef.current = sessionId;

  const liveRunIdsRef = useRef<Record<string, number>>({});
  const nextRunIdRef = useRef(0);
  const happyHopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const isVisibleSession = useCallback(
    (targetSessionId: string | null) => mountedRef.current && sessionIdRef.current === (targetSessionId ?? null),
    [],
  );

  const clearHappyHopTimer = useCallback(() => {
    if (happyHopTimerRef.current !== null) {
      clearTimeout(happyHopTimerRef.current);
      happyHopTimerRef.current = null;
    }
  }, []);

  const triggerHappyHop = useCallback(() => {
    clearHappyHopTimer();
    setJustReplied(true);
    happyHopTimerRef.current = setTimeout(() => {
      happyHopTimerRef.current = null;
      if (mountedRef.current) setJustReplied(false);
    }, DEKI_HAPPY_HOP_MS);
  }, [clearHappyHopTimer]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearHappyHopTimer();
    };
  }, [clearHappyHopTimer]);

  useEffect(() => {
    clearHappyHopTimer();
  }, [currentSessionKey, clearHappyHopTimer]);

  // Close context menu on outside click or Escape.
  useEffect(() => {
    if (!openMenu) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(event.target as Node)) {
        setOpenMenu(null);
      }
    };
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setOpenMenu(null);
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [openMenu]);

  // Preferences load on mount.
  useEffect(() => {
    let cancelled = false;
    dekiApi.preferences
      .get()
      .then((prefs) => {
        if (cancelled) return;
        lastPersistedPrefsRef.current = prefs;
        if (!connectionSelectionTouchedRef.current) {
          setSelectedConnectionId(prefs.selectedConnectionId);
        }
        if (!personaSelectionTouchedRef.current) {
          setSelectedPersonaId(prefs.selectedPersonaId);
        }
      })
      .catch(() => {
        // Keep defaults if preferences fail to load.
      })
      .finally(() => {
        if (!cancelled) setPreferencesLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Reconcile selected connection with available connections and default connection.
  useEffect(() => {
    if (rawConnections === undefined) return;
    if (selectedConnectionId && !connections.some((c) => c.id === selectedConnectionId)) {
      setSelectedConnectionId(null);
      return;
    }
    if (preferencesLoaded && !selectedConnectionId && !connectionSelectionTouchedRef.current) {
      const defaultId = connectionCatalogApi.selectDefaultTextConnectionId(rawConnections);
      if (defaultId) setSelectedConnectionId(defaultId);
    }
  }, [connections, preferencesLoaded, rawConnections, selectedConnectionId]);

  // Reconcile selected persona with available personas.
  useEffect(() => {
    if (rawPersonas === undefined) return;
    if (selectedPersonaId && !personas.some((p) => p.id === selectedPersonaId)) {
      setSelectedPersonaId(null);
    }
  }, [personas, rawPersonas, selectedPersonaId]);

  // Persist preference changes once loaded.
  useEffect(() => {
    if (!preferencesLoaded) return;
    const prev = lastPersistedPrefsRef.current;
    if (prev && prev.selectedConnectionId === selectedConnectionId && prev.selectedPersonaId === selectedPersonaId) {
      return;
    }
    const nextPrefs: DekiPreferences = { selectedConnectionId, selectedPersonaId };
    lastPersistedPrefsRef.current = nextPrefs;
    dekiApi.preferences.save(nextPrefs).catch(() => {
      // Non-fatal; next change will retry.
    });
  }, [preferencesLoaded, selectedConnectionId, selectedPersonaId]);

  const refreshWorkspaceApprovals = useCallback(async (targetSessionId: string | null) => {
    if (!dekiApi.workspace?.status) return null;
    const key = sessionRunKey(targetSessionId);
    try {
      const status = await dekiApi.workspace.status(dekiRuntimeSessionId(targetSessionId));
      if (!mountedRef.current) return status;
      setApprovalsBySession((prev) => ({
        ...prev,
        [key]: {
          availability: "ready",
          pending: status.pendingApprovals,
          history: status.history,
        },
      }));
      setDetachedRunKeys((prev) => {
        const shouldBeDetached = status.active && !sendingSessionKeysRef.current.has(key);
        const hasKey = prev.has(key);
        if (shouldBeDetached === hasKey) return prev;
        const next = new Set(prev);
        if (shouldBeDetached) next.add(key);
        else next.delete(key);
        return next;
      });
      return status;
    } catch {
      if (!mountedRef.current) return null;
      setApprovalsBySession((prev) => ({
        ...prev,
        [key]: {
          availability: "unavailable",
          pending: prev[key]?.pending ?? [],
          history: prev[key]?.history ?? [],
        },
      }));
      return null;
    }
  }, []);

  // Load history when session changes or reload is triggered.
  useEffect(() => {
    let cancelled = false;
    const loadSessionId = sessionId;
    const loadSessionKey = currentSessionKey;
    const loadGeneration = historyLoad.generation;

    setMessages([]);
    setCompaction(EMPTY_DEKI_COMPACTION);
    setChatAccessGrants([]);
    setSendError(null);

    dekiApi.history
      .get(loadSessionId)
      .then((snapshot) => {
        if (cancelled || !isVisibleSession(loadSessionId)) return;
        const normalized = normalizeDekiMessagesForSurface(snapshot.messages);
        setMessages(normalized);
        setCompaction(snapshot.compaction);
        setChatAccessGrants(deriveChatAccessGrantsFromMessages(normalized));
        setSendError(null);
        void refreshWorkspaceApprovals(loadSessionId);
      })
      .catch((error) => {
        if (cancelled || !isVisibleSession(loadSessionId)) return;
        setSendError(toUserMessage(error, "dekiHistoryLoad"));
      })
      .finally(() => {
        if (cancelled) return;
        setHistoryLoad((prev) =>
          prev.sessionKey === loadSessionKey && prev.generation === loadGeneration
            ? { ...prev, completed: true }
            : prev,
        );
      });

    return () => {
      cancelled = true;
    };
  }, [currentSessionKey, historyLoad.generation, isVisibleSession, refreshWorkspaceApprovals, sessionId]);

  const historyLoaded = historyLoad.sessionKey === currentSessionKey && historyLoad.completed;
  const visibleMessages = useMemo(() => (historyLoaded ? messages : []), [historyLoaded, messages]);
  const sending = sendingSessionKeys.has(currentSessionKey);
  const stopping = stoppingSessionKeys.has(currentSessionKey);
  const detachedRun = !sending && detachedRunKeys.has(currentSessionKey);
  const liveActivity = liveActivities[currentSessionKey] ?? null;
  const currentApprovals = approvalsBySession[currentSessionKey] ?? EMPTY_APPROVAL_STATE;

  // Poll detached server runs until finished, then reload history.
  useEffect(() => {
    if (!detachedRun || !dekiApi.workspace?.status) return;
    const targetSessionId = sessionId;
    const key = currentSessionKey;
    const timer = setInterval(() => {
      dekiApi.workspace
        .status(dekiRuntimeSessionId(targetSessionId))
        .then((status) => {
          if (!mountedRef.current) return;
          setApprovalsBySession((prev) => ({
            ...prev,
            [key]: {
              availability: "ready",
              pending: status.pendingApprovals,
              history: status.history,
            },
          }));
          if (!status.active) {
            setDetachedRunKeys((prev) => {
              if (!prev.has(key)) return prev;
              const next = new Set(prev);
              next.delete(key);
              return next;
            });
            setStoppingSessionKeys((prev) => {
              if (!prev.has(key)) return prev;
              const next = new Set(prev);
              next.delete(key);
              return next;
            });
            void onSessionsChanged?.();
            if (isVisibleSession(targetSessionId)) {
              setHistoryLoad((prev) => ({
                sessionKey: key,
                generation: prev.generation + 1,
                completed: false,
              }));
            }
          }
        })
        .catch(() => {
          // Keep polling until status succeeds or user switches away.
        });
    }, DETACHED_RUN_POLL_INTERVAL_MS);

    return () => clearInterval(timer);
  }, [currentSessionKey, detachedRun, isVisibleSession, onSessionsChanged, sessionId]);

  const hasModelConnections = connections.length > 0;
  const selectedConnection = useMemo(
    () => connections.find((c) => c.id === selectedConnectionId) ?? null,
    [connections, selectedConnectionId],
  );
  const selectedPersona = useMemo(
    () => personas.find((p) => p.id === selectedPersonaId) ?? null,
    [personas, selectedPersonaId],
  );

  useEffect(() => {
    if (hasModelConnections && showNoConnectionsPrompt) {
      setShowNoConnectionsPrompt(false);
    }
  }, [hasModelConnections, showNoConnectionsPrompt]);

  const runLiveDekiSend = useCallback(
    async (params: {
      targetSessionId: string | null;
      userMessage: string;
      existingUser?: DekiMessage;
      baseMessages: DekiMessage[];
      baseCompaction: DekiCompactionState;
      attachments: DekiAttachment[];
      grants?: DekiChatAccessGrant[];
      webResearchGrants?: DekiWebResearchGrant[];
    }) => {
      if (!selectedConnection) {
        throw new Error(DEKI_NO_CONNECTION_SELECTED_ERROR);
      }
      const key = sessionRunKey(params.targetSessionId);
      const runId = ++nextRunIdRef.current;
      liveRunIdsRef.current[key] = runId;

      setSendingSessionKeys((prev) => {
        const next = new Set(prev);
        next.add(key);
        sendingSessionKeysRef.current = next;
        return next;
      });
      setDetachedRunKeys((prev) => {
        if (!prev.has(key)) return prev;
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
      setStoppingSessionKeys((prev) => {
        if (!prev.has(key)) return prev;
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
      setLiveActivities((prev) => ({ ...prev, [key]: EMPTY_DEKI_LIVE_ACTIVITY }));

      try {
        return await runDetachedDekiSend({
          sessionId: params.targetSessionId,
          userMessage: params.userMessage,
          existingUser: params.existingUser,
          messages: params.baseMessages,
          compaction: params.baseCompaction,
          connection: selectedConnection,
          persona: buildPersonaContext(selectedPersona),
          attachments: params.attachments,
          chatAccessGrants: params.grants ?? chatAccessGrants,
          webResearchGrants: params.webResearchGrants ?? [],
          history: dekiApi.history,
          llm: llmApi,
          gateway: dekiApi,
          onUserMessagePersisted: (_user, messagesWithUser) => {
            if (isVisibleSession(params.targetSessionId)) {
              setMessages(normalizeDekiMessagesForSurface(messagesWithUser));
            }
          },
          onCompactionSaved: (savedCompaction) => {
            if (isVisibleSession(params.targetSessionId)) {
              setCompaction(savedCompaction);
            }
          },
          onAssistantMessagePersisted: (assistant, messagesWithAssistant) => {
            if (isVisibleSession(params.targetSessionId)) {
              setMessages(normalizeDekiMessagesForSurface(messagesWithAssistant));
              triggerHappyHop();
            }
            onAssistantMessagePersistedRef.current?.(assistant, params.targetSessionId);
            void onSessionsChangedRef.current?.();
          },
          onWorkspaceEvent: (event) => {
            if (liveRunIdsRef.current[key] !== runId) return;
            setLiveActivities((prev) => ({
              ...prev,
              [key]: reduceDekiLiveActivity(prev[key] ?? EMPTY_DEKI_LIVE_ACTIVITY, event),
            }));
          },
        });
      } finally {
        setSendingSessionKeys((prev) => {
          const next = new Set(prev);
          next.delete(key);
          sendingSessionKeysRef.current = next;
          return next;
        });
        if (liveRunIdsRef.current[key] === runId) {
          setLiveActivities((prev) => {
            const next = { ...prev };
            delete next[key];
            return next;
          });
          setStoppingSessionKeys((prev) => {
            if (!prev.has(key)) return prev;
            const next = new Set(prev);
            next.delete(key);
            return next;
          });
        }
        void refreshWorkspaceApprovals(params.targetSessionId);
      }
    },
    [
      chatAccessGrants,
      isVisibleSession,
      refreshWorkspaceApprovals,
      selectedConnection,
      selectedPersona,
      triggerHappyHop,
    ],
  );

  const stopDeki = useCallback(async () => {
    if (!dekiApi.workspace?.abort) return;
    const targetSessionId = sessionIdRef.current;
    const key = sessionRunKey(targetSessionId);
    setStoppingSessionKeys((prev) => {
      const next = new Set(prev);
      next.add(key);
      return next;
    });
    try {
      const result = await dekiApi.workspace.abort(dekiRuntimeSessionId(targetSessionId));
      if (!result.aborted) {
        setStoppingSessionKeys((prev) => {
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
        if (isVisibleSession(targetSessionId)) {
          setSendError("This step can't be stopped. Deki-senpai will finish shortly.");
        }
      }
    } catch (error) {
      setStoppingSessionKeys((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
      if (isVisibleSession(targetSessionId)) {
        setSendError(toUserMessage(error, "dekiStop"));
      }
    }
  }, [isVisibleSession]);

  const ensureConnectionReady = useCallback((): boolean => {
    if (!hasModelConnections) {
      setShowNoConnectionsPrompt(true);
      return false;
    }
    if (!selectedConnection) {
      setSendError(DEKI_NO_CONNECTION_SELECTED_ERROR);
      setOpenMenu("connections");
      return false;
    }
    return true;
  }, [hasModelConnections, selectedConnection]);

  const handleSend = useCallback(async () => {
    const trimmed = draft.trim();
    if (!historyLoaded || sending || (!trimmed && attachments.length === 0)) return;

    if (isDekiResetCommand(trimmed)) {
      setDraft("");
      setAttachments([]);
      setSendError(null);
      setOpenMenu(null);
      try {
        if (onCreateSession) {
          await onCreateSession();
        } else {
          await dekiApi.history.reset(sessionId);
          await onSessionsChanged?.();
        }
        setMessages([]);
        setCompaction(EMPTY_DEKI_COMPACTION);
        setChatAccessGrants([]);
      } catch (error) {
        setSendError(toUserMessage(error, "createDekiChat"));
      }
      return;
    }

    if (!ensureConnectionReady()) return;

    const targetSessionId = sessionId;
    const submittedDraft = draft;
    const submittedAttachments = attachments;
    setDraft("");
    setAttachments([]);
    setSendError(null);
    setOpenMenu(null);

    try {
      await runLiveDekiSend({
        targetSessionId,
        userMessage: trimmed,
        baseMessages: messages,
        baseCompaction: compaction,
        attachments: submittedAttachments,
      });
    } catch (error) {
      if (isVisibleSession(targetSessionId)) {
        setDraft(submittedDraft);
        setAttachments(submittedAttachments);
        setSendError(formatDekiErrorMessage(error, "dekiSend"));
      }
    }
  }, [
    attachments,
    compaction,
    draft,
    ensureConnectionReady,
    historyLoaded,
    isVisibleSession,
    messages,
    onCreateSession,
    onSessionsChanged,
    runLiveDekiSend,
    sending,
    sessionId,
  ]);

  const handleRegenerate = useCallback(
    async (messageId: string) => {
      if (!historyLoaded || sending) return;
      if (!ensureConnectionReady()) return;
      const targetIndex = messages.findIndex((m) => m.id === messageId);
      if (targetIndex < 0) return;

      let userTurnIndex = targetIndex;
      while (userTurnIndex >= 0 && messages[userTurnIndex]?.role !== "user") {
        userTurnIndex -= 1;
      }
      if (userTurnIndex < 0) return;

      const targetSessionId = sessionId;
      const retained = messages.slice(0, userTurnIndex + 1);
      const targetUser = retained[userTurnIndex]!;
      setSendError(null);

      try {
        const replaced = await dekiApi.history.replaceMessages({
          sessionId: targetSessionId,
          messages: retained,
          compaction,
        });
        const normalizedReplaced = normalizeDekiMessagesForSurface(replaced.messages);
        if (isVisibleSession(targetSessionId)) {
          setMessages(normalizedReplaced);
          setCompaction(replaced.compaction);
        }
        await runLiveDekiSend({
          targetSessionId,
          userMessage: targetUser.content,
          existingUser: targetUser,
          baseMessages: normalizedReplaced,
          baseCompaction: replaced.compaction,
          attachments: [],
          grants: chatAccessGrants,
        });
      } catch (error) {
        if (isVisibleSession(targetSessionId)) {
          setSendError(formatDekiErrorMessage(error, "dekiRetry"));
        }
      }
    },
    [
      chatAccessGrants,
      compaction,
      ensureConnectionReady,
      historyLoaded,
      isVisibleSession,
      messages,
      runLiveDekiSend,
      sending,
      sessionId,
    ],
  );

  const handleEditMessage = useCallback(
    async (messageId: string, content: string) => {
      const targetSessionId = sessionId;
      const updated = await dekiApi.history.updateMessage({
        sessionId: targetSessionId,
        messageId,
        content,
      });
      if (isVisibleSession(targetSessionId)) {
        setMessages((prev) => prev.map((m) => (m.id === messageId ? updated : m)));
      }
      void onSessionsChanged?.();
    },
    [isVisibleSession, onSessionsChanged, sessionId],
  );

  const setActionBusy = useCallback((messageId: string, busy: boolean) => {
    setBusyActionIds((prev) => {
      const next = new Set(prev);
      if (busy) next.add(messageId);
      else next.delete(messageId);
      return next;
    });
  }, []);

  const handleApplyRecordAction = useCallback(
    async (message: DekiMessage) => {
      if (!message.action || message.action.type === "none") return;
      const targetSessionId = sessionId;
      setActionBusy(message.id, true);
      setActionErrors((prev) => {
        const next = { ...prev };
        delete next[message.id];
        return next;
      });
      try {
        const result = await dekiApi.actions.apply(message.action, {
          actionId: message.id,
          messageId: message.id,
          sessionId: targetSessionId,
        });
        if (isVisibleSession(targetSessionId)) {
          if (result.messages) {
            setMessages(normalizeDekiMessagesForSurface(result.messages));
          } else if (result.application) {
            setMessages((prev) =>
              prev.map((m) => (m.id === message.id ? { ...m, actionApplication: result.application } : m)),
            );
          }
          if (result.compaction) {
            setCompaction(result.compaction);
          }
        }
        await invalidateDekiLibraryQueries(queryClient, [result.entity, result.storageEntity]);
        void onSessionsChanged?.();
      } catch (error) {
        if (isVisibleSession(targetSessionId)) {
          setActionErrors((prev) => ({ ...prev, [message.id]: toUserMessage(error, "applyDekiAction") }));
        }
      } finally {
        setActionBusy(message.id, false);
      }
    },
    [isVisibleSession, onSessionsChanged, queryClient, sessionId, setActionBusy],
  );

  const handleApproveWebResearch = useCallback(
    async (message: DekiMessage) => {
      if (message.action?.type !== "request_web_research") return;
      if (!ensureConnectionReady()) return;
      const targetSessionId = sessionId;
      const appliedAt = new Date().toISOString();
      const grantId = `deki-web-research-grant-${message.id}`;
      const application = { status: "applied" as const, appliedAt, resultId: grantId };
      const grant: DekiWebResearchGrant = {
        id: grantId,
        actionMessageId: message.id,
        scope: message.action.scope,
        grantedAt: appliedAt,
      };

      setActionBusy(message.id, true);
      setActionErrors((prev) => {
        const next = { ...prev };
        delete next[message.id];
        return next;
      });
      try {
        const updatedMessages = messages.map((m) =>
          m.id === message.id ? { ...m, actionApplication: application } : m,
        );
        await dekiApi.history.replaceMessages({
          sessionId: targetSessionId,
          messages: updatedMessages,
          compaction,
        });
        await dekiApi.history.markActionApplied(message.id, application, targetSessionId);
        if (isVisibleSession(targetSessionId)) {
          setMessages(updatedMessages);
        }
        const precedingUser = findPrecedingUserMessage(updatedMessages, message.id);
        await runLiveDekiSend({
          targetSessionId,
          userMessage: precedingUser?.content ?? message.action.scope.query,
          existingUser: precedingUser ?? undefined,
          baseMessages: updatedMessages,
          baseCompaction: compaction,
          attachments: [],
          webResearchGrants: [grant],
        });
      } catch (error) {
        if (isVisibleSession(targetSessionId)) {
          setActionErrors((prev) => ({ ...prev, [message.id]: formatDekiErrorMessage(error, "dekiSend") }));
        }
      } finally {
        setActionBusy(message.id, false);
      }
    },
    [compaction, ensureConnectionReady, isVisibleSession, messages, runLiveDekiSend, sessionId, setActionBusy],
  );

  const handleDeclineWebResearch = useCallback(
    async (message: DekiMessage) => {
      if (message.action?.type !== "request_web_research") return;
      const targetSessionId = sessionId;
      const application = {
        status: "applied" as const,
        appliedAt: new Date().toISOString(),
        resultId: DEKI_WEB_RESEARCH_DECLINED_RESULT_ID,
      };
      setActionBusy(message.id, true);
      try {
        const updatedMessages = messages.map((m) =>
          m.id === message.id ? { ...m, actionApplication: application } : m,
        );
        await dekiApi.history.replaceMessages({
          sessionId: targetSessionId,
          messages: updatedMessages,
          compaction,
        });
        await dekiApi.history.markActionApplied(message.id, application, targetSessionId);
        if (isVisibleSession(targetSessionId)) {
          setMessages(updatedMessages);
        }
      } catch (error) {
        if (isVisibleSession(targetSessionId)) {
          setActionErrors((prev) => ({ ...prev, [message.id]: toUserMessage(error, "applyDekiAction") }));
        }
      } finally {
        setActionBusy(message.id, false);
      }
    },
    [compaction, isVisibleSession, messages, sessionId, setActionBusy],
  );

  const handleGrantChatAccess = useCallback(
    async (message: DekiMessage, selection: { scope: DekiChatAccessScope; window: { messageCount: number } }) => {
      if (message.action?.type !== "request_chat_access") return;
      if (!ensureConnectionReady()) return;
      const targetSessionId = sessionId;
      const appliedAt = new Date().toISOString();
      const grantId = `chat-grant-${message.id}`;
      const application = { status: "applied" as const, appliedAt, resultId: grantId };
      const updatedAction = {
        ...message.action,
        scope: selection.scope,
        window: selection.window,
      };
      const grant: DekiChatAccessGrant = {
        id: grantId,
        actionMessageId: message.id,
        scope: selection.scope,
        window: selection.window,
        grantedAt: appliedAt,
      };

      setActionBusy(message.id, true);
      setActionErrors((prev) => {
        const next = { ...prev };
        delete next[message.id];
        return next;
      });
      try {
        const updatedMessages = messages.map((m) =>
          m.id === message.id ? { ...m, action: updatedAction, actionApplication: application } : m,
        );
        await dekiApi.history.replaceMessages({
          sessionId: targetSessionId,
          messages: updatedMessages,
          compaction,
        });
        await dekiApi.history.markActionApplied(message.id, application, targetSessionId);
        const nextGrants = [...chatAccessGrants.filter((g) => g.actionMessageId !== message.id), grant];
        if (isVisibleSession(targetSessionId)) {
          setMessages(updatedMessages);
          setChatAccessGrants(nextGrants);
        }
        const precedingUser = findPrecedingUserMessage(updatedMessages, message.id);
        await runLiveDekiSend({
          targetSessionId,
          userMessage: buildChatAccessResumePrompt(precedingUser?.content ?? ""),
          existingUser: precedingUser ?? undefined,
          baseMessages: updatedMessages,
          baseCompaction: compaction,
          attachments: [],
          grants: nextGrants,
        });
      } catch (error) {
        if (isVisibleSession(targetSessionId)) {
          setActionErrors((prev) => ({ ...prev, [message.id]: formatDekiErrorMessage(error, "dekiSend") }));
        }
      } finally {
        setActionBusy(message.id, false);
      }
    },
    [
      chatAccessGrants,
      compaction,
      ensureConnectionReady,
      isVisibleSession,
      messages,
      runLiveDekiSend,
      sessionId,
      setActionBusy,
    ],
  );

  const handleDeclineChatAccess = useCallback(
    async (message: DekiMessage) => {
      if (message.action?.type !== "request_chat_access") return;
      const targetSessionId = sessionId;
      const application = {
        status: "applied" as const,
        appliedAt: new Date().toISOString(),
        resultId: DEKI_CHAT_ACCESS_DECLINED_RESULT_ID,
      };
      setActionBusy(message.id, true);
      try {
        const updatedMessages = messages.map((m) =>
          m.id === message.id ? { ...m, actionApplication: application } : m,
        );
        await dekiApi.history.replaceMessages({
          sessionId: targetSessionId,
          messages: updatedMessages,
          compaction,
        });
        await dekiApi.history.markActionApplied(message.id, application, targetSessionId);
        if (isVisibleSession(targetSessionId)) {
          setMessages(updatedMessages);
        }
      } catch (error) {
        if (isVisibleSession(targetSessionId)) {
          setActionErrors((prev) => ({ ...prev, [message.id]: toUserMessage(error, "applyDekiAction") }));
        }
      } finally {
        setActionBusy(message.id, false);
      }
    },
    [compaction, isVisibleSession, messages, sessionId, setActionBusy],
  );

  const decideDataApproval = useCallback(
    async (owner: DekiMessage | null, entry: DekiWorkspaceHistoryEntry, approve: boolean) => {
      if (!dekiApi.workspace?.approve || !dekiApi.workspace?.reject) return;
      const targetSessionId = sessionId;
      const runtimeId = dekiRuntimeSessionId(targetSessionId);
      setDecidingApprovalIds((prev) => {
        const next = new Set(prev);
        next.add(entry.id);
        return next;
      });
      setApprovalErrors((prev) => {
        const next = { ...prev };
        delete next[entry.id];
        return next;
      });

      try {
        const result = approve
          ? await dekiApi.workspace.approve(runtimeId, entry.id)
          : await dekiApi.workspace.reject(runtimeId, entry.id);

        const mappedStatus: DekiWorkspaceHistoryEntry["status"] =
          result.status === "not_found" ? "timed_out" : result.status;
        const runtimeEntry = result.history.find((item) => item.id === entry.id);
        const nextEntry: DekiWorkspaceHistoryEntry = runtimeEntry ?? { ...entry, status: mappedStatus };

        if (owner && nextEntry.status !== entry.status) {
          const updatedMessages = await dekiApi.history.updateWorkspaceHistoryEntry({
            sessionId: targetSessionId,
            messageId: owner.id,
            entry: nextEntry,
          });
          if (isVisibleSession(targetSessionId)) {
            setMessages(normalizeDekiMessagesForSurface(updatedMessages));
          }
        }

        if (result.status === "approved") {
          const affected = [...Object.keys(entry.affectedEntities), ...(result.applied ? [result.applied.entity] : [])];
          await invalidateDekiLibraryQueries(queryClient, affected);
        }

        await refreshWorkspaceApprovals(targetSessionId);
      } catch (error) {
        const message = formatWorkspaceApprovalError(error);
        if (isVisibleSession(targetSessionId)) {
          setApprovalErrors((prev) => ({ ...prev, [entry.id]: message }));
        }
        const status = await refreshWorkspaceApprovals(targetSessionId);
        if (owner && status) {
          const runtimeEntry = mergeHistoryEntryFromRuntime(entry, status.history);
          if (runtimeEntry.status !== entry.status) {
            try {
              const updatedMessages = await dekiApi.history.updateWorkspaceHistoryEntry({
                sessionId: targetSessionId,
                messageId: owner.id,
                entry: runtimeEntry,
              });
              if (isVisibleSession(targetSessionId)) {
                setMessages(normalizeDekiMessagesForSurface(updatedMessages));
              }
            } catch {
              // Keep the error banner visible even if history update fails.
            }
          }
        }
      } finally {
        setDecidingApprovalIds((prev) => {
          const next = new Set(prev);
          next.delete(entry.id);
          return next;
        });
      }
    },
    [isVisibleSession, queryClient, refreshWorkspaceApprovals, sessionId],
  );

  const handleFilesSelected = useCallback(async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (files.length === 0) return;
    try {
      const read = await Promise.all(files.map(readDekiAttachmentFile));
      setAttachments((prev) => [...prev, ...read]);
    } catch (error) {
      setSendError(toUserMessage(error, "dekiSend"));
    }
  }, []);

  const handleTextareaChange = useCallback((event: ChangeEvent<HTMLTextAreaElement>) => {
    setDraft(event.target.value);
    const el = event.target;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, []);

  const handleTextareaKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (isSendShortcut(event, true)) {
        event.preventDefault();
        void handleSend();
      }
    },
    [handleSend],
  );

  // Auto-scroll when messages or live activity update.
  useEffect(() => {
    if (!historyLoaded) return;
    const raf = window.requestAnimationFrame(() => {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    });
    return () => {
      if (typeof window.cancelAnimationFrame === "function") {
        window.cancelAnimationFrame(raf);
      }
    };
  }, [historyLoaded, visibleMessages.length, liveActivity?.steps.length, liveActivity?.answer]);

  const gradientStyle = useMemo<CSSProperties>(() => {
    const active = theme === "light" ? convoGradient?.light : convoGradient?.dark;
    const defaults = theme === "light" ? DEFAULT_LIGHT_GRADIENT : DEFAULT_DARK_GRADIENT;
    if (!active || (active.from === defaults.from && active.to === defaults.to)) {
      return { background: "var(--convo-background, var(--secondary))" };
    }
    return { background: `linear-gradient(135deg, ${active.from}, ${active.to})` };
  }, [convoGradient, theme]);

  const characterMap = useMemo<CharacterMap>(() => {
    const map: CharacterMap = new Map();
    map.set(DEKI_CHARACTER_ID, {
      name: DEKI_CHARACTER_NAME,
      avatarUrl: theme === "light" ? DEKI_AVATAR_URL_LIGHT : DEKI_AVATAR_URL_DARK,
      conversationStatus: DEKI_CHARACTER_STATUS,
    });
    return map;
  }, [theme]);

  const personaInfo = useMemo<PersonaInfo | undefined>(() => {
    if (!selectedPersona) return undefined;
    return {
      id: selectedPersona.id,
      name: selectedPersona.name?.trim() || "You",
      description: selectedPersona.description,
      personality: selectedPersona.personality,
      backstory: selectedPersona.backstory,
      appearance: selectedPersona.appearance,
      scenario: selectedPersona.scenario,
      avatarUrl: selectedPersona.avatarPath ?? undefined,
      avatarFilePath: selectedPersona.avatarFilePath ?? null,
      avatarFilename: selectedPersona.avatarFilename ?? null,
      avatarCrop: normalizeAvatarCropValue(selectedPersona.avatarCrop),
      nameColor: selectedPersona.nameColor,
      dialogueColor: selectedPersona.dialogueColor,
      boxColor: selectedPersona.boxColor,
    };
  }, [selectedPersona]);

  const dekiHeroState = !historyLoaded ? "loading" : visibleMessages.length > 0 ? "compact" : "welcome";

  const welcomeMessage = useMemo<DekiMessage>(
    () => ({
      id: DEKI_WELCOME_MESSAGE_ID,
      role: "assistant",
      content: DEKI_WELCOME_CONTENT,
      createdAt: new Date().toISOString(),
    }),
    [],
  );

  const pendingById = useMemo(() => {
    const map = new Map<string, DekiWorkspacePendingApproval>();
    for (const approval of currentApprovals.pending) {
      map.set(approval.id, approval);
    }
    return map;
  }, [currentApprovals.pending]);

  const unclaimedApprovals = useMemo(
    () => unclaimedPendingApprovals(visibleMessages, currentApprovals.pending),
    [currentApprovals.pending, visibleMessages],
  );

  const hasSelectedPersonaAvatar = Boolean(
    selectedPersona && (selectedPersona.avatarPath || selectedPersona.avatarFilePath || selectedPersona.avatarFilename),
  );

  const canSend = historyLoaded && !sending && (draft.trim().length > 0 || attachments.length > 0);

  return (
    <section
      className="mari-chat-area relative flex h-full flex-col overflow-hidden"
      style={gradientStyle}
      aria-busy={!historyLoaded || sending}
    >
      <div className="flex-1 overflow-y-auto px-2 pb-4 pt-2 sm:px-4">
        <div
          className="deki-hero flex flex-col items-center justify-center py-3 transition-all"
          data-state={dekiHeroState}
        >
          <DekiPondScene sending={sending} justReplied={justReplied} />
          {!historyLoaded && (
            <div className="mt-2 flex items-center gap-2 text-xs text-[var(--muted-foreground)]">
              <Loader2 size="0.875rem" className="animate-spin" />
              <span>{DEKI_LOADING_COPY}</span>
            </div>
          )}
        </div>

        {historyLoaded && visibleMessages.length === 0 && (
          <div className="mx-auto max-w-3xl">
            <ConversationMessage
              message={toConversationMessage(welcomeMessage)}
              characterMap={characterMap}
              personaInfo={personaInfo}
              hideActions={true}
              blockExternalImages={true}
            />
          </div>
        )}

        {historyLoaded && visibleMessages.length > 0 && (
          <div className="mx-auto max-w-3xl">
            {visibleMessages.map((message, index) => {
              const prev = index > 0 ? visibleMessages[index - 1] : undefined;
              const showDaySeparator = !prev || isDifferentCalendarDay(prev.createdAt, message.createdAt);
              const isGrouped = shouldGroupDekiMessages(prev, message);
              const validWorkspaceHistory = (message.workspaceHistory ?? []).filter(
                (item): item is DekiWorkspaceHistoryEntry => item.status !== "unknown" && item.status !== "malformed",
              );

              return (
                <div key={message.id}>
                  {showDaySeparator && (
                    <div className="my-3 flex items-center gap-3 px-4 text-[0.6875rem] font-medium text-[var(--muted-foreground)]">
                      <span className="h-px flex-1 bg-[var(--border)]/60" />
                      <span>{formatDaySeparatorLabel(message.createdAt)}</span>
                      <span className="h-px flex-1 bg-[var(--border)]/60" />
                    </div>
                  )}

                  <ConversationMessage
                    message={toConversationMessage(message)}
                    characterMap={characterMap}
                    personaInfo={personaInfo}
                    isGrouped={isGrouped}
                    isLastAssistantMessage={message.role === "assistant" && index === visibleMessages.length - 1}
                    forceCanRegenerate={message.role === "user"}
                    regenerateButtonTitle={message.role === "user" ? "Resend" : undefined}
                    onRegenerate={handleRegenerate}
                    onEdit={handleEditMessage}
                    blockExternalImages={true}
                  />

                  {message.action && message.action.type !== "none" && (
                    <DekiActionCard
                      message={message}
                      busy={busyActionIds.has(message.id) || sending}
                      error={actionErrors[message.id]}
                      onApplyRecordAction={handleApplyRecordAction}
                      onApproveWebResearch={handleApproveWebResearch}
                      onDeclineWebResearch={handleDeclineWebResearch}
                      onGrantChatAccess={handleGrantChatAccess}
                      onDeclineChatAccess={handleDeclineChatAccess}
                    />
                  )}

                  {message.role === "assistant" && <DekiTraceDisclosure trace={message.workspaceTrace} />}

                  {validWorkspaceHistory.map((entry) => {
                    const runtimeEntry = mergeHistoryEntryFromRuntime(entry, currentApprovals.history);
                    return (
                      <DekiDataApprovalCard
                        key={entry.id}
                        entry={runtimeEntry}
                        pending={pendingById.get(entry.id) ?? null}
                        availability={currentApprovals.availability}
                        deciding={decidingApprovalIds.has(entry.id)}
                        error={approvalErrors[entry.id]}
                        onDecide={(approve) => void decideDataApproval(message, runtimeEntry, approve)}
                      />
                    );
                  })}
                </div>
              );
            })}
          </div>
        )}

        <div className="mx-auto max-w-3xl">
          {unclaimedApprovals.map((approval) => {
            const entry = dekiApprovalHistoryEntry(approval);
            return (
              <DekiDataApprovalCard
                key={approval.id}
                entry={entry}
                pending={approval}
                availability={currentApprovals.availability}
                deciding={decidingApprovalIds.has(approval.id)}
                error={approvalErrors[approval.id]}
                onDecide={(approve) => void decideDataApproval(null, entry, approve)}
              />
            );
          })}

          {detachedRun && (
            <DekiLiveActivityPanel
              activity={{ ...EMPTY_DEKI_LIVE_ACTIVITY, narration: "Still working on your last message..." }}
              stopping={stopping}
              onStop={() => void stopDeki()}
            />
          )}

          {sending && (
            <DekiLiveActivityPanel
              activity={liveActivity ?? EMPTY_DEKI_LIVE_ACTIVITY}
              stopping={stopping}
              onStop={() => void stopDeki()}
            />
          )}

          {showNoConnectionsPrompt && (
            <div className="mb-3 ml-[4.5rem] mr-4 mt-2 rounded-xl border border-amber-400/35 bg-[var(--card)] px-3.5 py-3 text-xs text-[var(--foreground)] shadow-sm">
              <p className="leading-relaxed">{DEKI_NO_CONNECTIONS_COPY}</p>
              <div className="mt-2.5 flex justify-end">
                <button
                  type="button"
                  onClick={() => openRightPanel("connections")}
                  className="inline-flex h-8 items-center justify-center rounded-lg bg-[var(--primary)] px-3 font-semibold text-[var(--primary-foreground)] transition-opacity hover:opacity-90"
                >
                  Take me there!
                </button>
              </div>
            </div>
          )}

          {sendError && (
            <div
              role="alert"
              className="mb-3 ml-[4.5rem] mr-4 mt-2 flex items-start gap-2 rounded-xl border border-red-400/35 bg-red-500/10 px-3 py-2 text-xs text-red-400"
            >
              <AlertCircle size="0.875rem" className="mt-0.5 shrink-0" />
              <span className="min-w-0 flex-1">{sendError}</span>
              <button
                type="button"
                aria-label="Dismiss error"
                onClick={() => setSendError(null)}
                className="shrink-0 rounded p-0.5 hover:bg-red-500/15"
              >
                <X size="0.75rem" />
              </button>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>
      </div>

      <div className="shrink-0 border-t border-[var(--border)]/60 bg-[var(--card)]/75 px-2 py-2.5 backdrop-blur-sm sm:px-4">
        <div className="relative mx-auto max-w-3xl" ref={menuContainerRef}>
          {openMenu && (
            <DekiContextMenu
              mode={openMenu}
              connections={connections}
              selectedConnectionId={selectedConnectionId}
              onSelectConnection={(id) => {
                connectionSelectionTouchedRef.current = true;
                setSelectedConnectionId(id);
                setSendError(null);
              }}
              personas={personas}
              selectedPersonaId={selectedPersonaId}
              onSelectPersona={(id) => {
                personaSelectionTouchedRef.current = true;
                setSelectedPersonaId(id);
              }}
              onClose={() => setOpenMenu(null)}
            />
          )}

          {attachments.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-1.5">
              {attachments.map((attachment, index) => (
                <span
                  key={attachment.id ?? `${attachment.name}-${index}`}
                  className="inline-flex max-w-[14rem] items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-2 py-1 text-[0.6875rem] text-[var(--foreground)]"
                >
                  <Paperclip size="0.6875rem" className="shrink-0 text-[var(--muted-foreground)]" />
                  <span className="truncate">{attachment.name}</span>
                  <button
                    type="button"
                    aria-label={`Remove ${attachment.name}`}
                    onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== index))}
                    className="shrink-0 rounded p-0.5 text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                  >
                    <X size="0.6875rem" />
                  </button>
                </span>
              ))}
            </div>
          )}

          <div className="flex items-end gap-1.5 rounded-2xl border border-[var(--border)] bg-[var(--background)]/85 px-2 py-1.5 shadow-sm">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(event) => void handleFilesSelected(event)}
            />

            <button
              type="button"
              aria-label="Attach files"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
            >
              <Plus size="1rem" />
            </button>

            <button
              type="button"
              aria-label={hasModelConnections ? "Quick Connection Switcher" : "Set up a model connection"}
              onClick={() => {
                if (!hasModelConnections) {
                  setShowNoConnectionsPrompt(true);
                  return;
                }
                setOpenMenu((prev) => (prev === "connections" ? null : "connections"));
              }}
              className={cn(
                "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl transition-colors hover:bg-[var(--accent)]",
                selectedConnection
                  ? "text-[var(--primary)]"
                  : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]",
              )}
              title={selectedConnection ? `Connection: ${selectedConnection.name}` : "Select connection"}
            >
              <Link2 size="1rem" />
            </button>

            <button
              type="button"
              aria-label="Quick Persona Switcher"
              onClick={() => setOpenMenu((prev) => (prev === "personas" ? null : "personas"))}
              className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-xl text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)] sm:flex"
              title={selectedPersona?.name ? `Persona: ${selectedPersona.name}` : "Select persona"}
            >
              {selectedPersona && hasSelectedPersonaAvatar ? (
                <PersonaAvatarImage
                  persona={selectedPersona}
                  thumbnailSize={64}
                  className="h-6 w-6 rounded-full object-cover"
                />
              ) : (
                <CircleUser size="1rem" />
              )}
            </button>

            <button
              type="button"
              aria-label="Quick Switcher"
              onClick={() => setOpenMenu((prev) => (prev === "both" ? null : "both"))}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)] sm:hidden"
            >
              <SlidersHorizontal size="1rem" />
            </button>

            <textarea
              ref={textareaRef}
              rows={1}
              value={draft}
              onChange={handleTextareaChange}
              onKeyDown={handleTextareaKeyDown}
              placeholder={DEKI_INPUT_PLACEHOLDER}
              className="max-h-40 min-h-[2rem] flex-1 resize-none bg-transparent py-1.5 text-sm text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
            />

            <button
              type="button"
              aria-label="Send"
              disabled={!canSend}
              onClick={() => void handleSend()}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--primary)] text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <SendHorizontal size="0.9375rem" />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
