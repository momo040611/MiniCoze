import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { message } from 'antd';
import { getConversations } from '../../api/homepage';
import type { Conversation } from '../../api/homepage';
import { getAgentList } from '../../api/agent-config';
import { useAgentChat } from './hooks/useAgentChat';
import { ChatSessionContext, type ChatAgent, type ChatSessionContextValue } from './chat-session-store';
import type { ChatItem } from './types';

// 正式对话页的会话持久化：按 agent 维度记住「上一次会话」，
// 供刷新/重新进入时恢复，避免无条件新建。与 PreviewChat（preview 场景）使用不同前缀，互不干扰。
const CHAT_SESSION_STORAGE_PREFIX = 'minicoze:formal-chat:';
const ACTIVE_AGENT_STORAGE_KEY = `${CHAT_SESSION_STORAGE_PREFIX}active-agent`;
const conversationStorageKey = (agentId: string) => `${CHAT_SESSION_STORAGE_PREFIX}conv:${agentId}`;

function getAgentKnowledgeBaseId(orchestration: string) {
  try {
    const parsed = JSON.parse(orchestration || '{}') as {
      planner?: { databases?: unknown };
    };
    return Array.isArray(parsed.planner?.databases) && parsed.planner.databases.length > 0
      ? String(parsed.planner.databases[0])
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 全局会话 Provider。
 * 挂载于 ProtectedAppLayout 内、AppLayout 外层：切路由时本组件不卸载，
 * 因此对话消息、conversationId 与运行中的 SSE 任务都能跨页面保留。
 */
export function ChatSessionProvider({ children }: { children: ReactNode }) {
  const [searchParams, setSearchParams] = useSearchParams();
  // 用 ref 持有最新 searchParams，恢复逻辑读取 URL 但不依赖它，避免 URL 写入触发会话重建。
  const searchParamsRef = useRef(searchParams);
  searchParamsRef.current = searchParams;

  const [allAgents, setAllAgents] = useState<ChatAgent[]>([]);
  const [selectedAgent, setSelectedAgent] = useState<ChatAgent | null>(null);
  const [agentLoadError, setAgentLoadError] = useState(false);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loadingConversations, setLoadingConversations] = useState(true);
  const agentSessionsRef = useRef<Map<string, { conversationId: string | null; messages: ChatItem[] }>>(new Map());
  const loadConversationsRef = useRef<() => void>(() => undefined);
  // 记录已恢复过会话的 agentId，防止 StrictMode 双挂载或异步重复加载导致重复恢复、误清 URL。
  const restoredForAgentRef = useRef<string | null>(null);

  const handleRunFinished = useCallback(() => {
    loadConversationsRef.current();
  }, []);

  // conversationId 变化（新建/切换/首次生成）时用 replace 写回 URL，并持久化到 sessionStorage。
  // URL 便于分享/刷新，sessionStorage 用于菜单 navigate 冲掉 query 后仍能恢复上一次会话。
  const activeAgentIdRef = useRef<string | null>(null);
  const handleConversationIdChange = useCallback((id: string | null) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (id) next.set('conversationId', id);
        else next.delete('conversationId');
        return next;
      },
      { replace: true },
    );
    const agentId = activeAgentIdRef.current;
    if (agentId) {
      if (id) sessionStorage.setItem(conversationStorageKey(agentId), id);
      else sessionStorage.removeItem(conversationStorageKey(agentId));
    }
  }, [setSearchParams]);

  const {
    items: messages,
    setItems: setMessages,
    conversationId,
    sending,
    currentRunId,
    currentLatency,
    currentUsage,
    currentToolCalls,
    knowledgeEvent,
    sendMessage,
    stop: stopChat,
    loadConversation: loadChatConversation,
    replaceSession,
    startNewConversation,
  } = useAgentChat({
    agentId: selectedAgent?.id ?? null,
    preview: false,
    model: selectedAgent?.model,
    systemPrompt: selectedAgent?.persona,
    temperature: selectedAgent?.temperature,
    maxTokens: 4096,
    knowledgeBaseId: selectedAgent ? getAgentKnowledgeBaseId(selectedAgent.orchestration) : undefined,
    agentName: selectedAgent?.name,
    agentIcon: selectedAgent?.icon,
    appendErrorItems: true,
    onRunFinished: handleRunFinished,
    onConversationIdChange: handleConversationIdChange,
  });

  const loadConversationMessages = useCallback(async (id: string) => {
    await loadChatConversation(id);
  }, [loadChatConversation]);

  const loadConversations = useCallback((options?: { autoOpenLatest?: boolean }) => {
    if (!selectedAgent) return Promise.resolve([] as Conversation[]);
    setLoadingConversations(true);
    return getConversations(selectedAgent.id)
      .then(async (data) => {
        const list = Array.isArray(data) ? data : [];
        setConversations(list);
        if (options?.autoOpenLatest) {
          const latest = list[0];
          if (latest) await loadConversationMessages(latest.id);
          else startNewConversation();
        }
        return list;
      })
      .catch((err) => {
        console.error(err);
        message.error('加载历史对话失败，请稍后重试');
        return [];
      })
      .finally(() => {
        setLoadingConversations(false);
      });
  }, [loadConversationMessages, selectedAgent, startNewConversation]);

  loadConversationsRef.current = () => {
    void loadConversations();
  };

  const loadAgents = useCallback(() => {
    setAgentLoadError(false);
    getAgentList({ status: 'ACTIVE' }).then((list) => {
      const onlineAgents = list.filter((a) => String(a.status).toUpperCase() === 'ACTIVE');
      const agents = onlineAgents.map((a) => ({
        id: a.id,
        name: a.name,
        icon: a.avatar || '',
        persona: a.persona,
        model: a.model || '',
        temperature: a.temperature ?? 0.7,
        orchestration: a.orchestration || '',
      }));
      setAllAgents(agents);
      if (agents.length > 0) {
        // 恢复上次选中的智能体：URL 优先（分享场景），其次 sessionStorage，最后兜底第一个。
        const agentIdFromUrl = searchParamsRef.current.get('agentId');
        const agentIdFromStorage = sessionStorage.getItem(ACTIVE_AGENT_STORAGE_KEY);
        const preferredId = agentIdFromUrl ?? agentIdFromStorage;
        const foundAgent = preferredId ? agents.find((a) => a.id === preferredId) : null;
        setSelectedAgent(foundAgent ?? agents[0]);
      }
    }).catch((err) => {
      console.error('加载智能体列表失败', err);
      setAgentLoadError(true);
      message.error('加载智能体列表失败');
    });
  }, []);

  useEffect(() => {
    loadAgents();
  }, [loadAgents]);

  // 同步「当前智能体」到 ref（供会话 ID 持久化使用）与 sessionStorage（供刷新恢复选中项）。
  // 必须声明在下方「恢复 effect」之前：切换 agent 时先更新 ref，恢复逻辑触发的
  // conversationId 写入才会落到新 agent 的 key 上，而不是旧 agent 的。
  useEffect(() => {
    activeAgentIdRef.current = selectedAgent?.id ?? null;
    if (selectedAgent) sessionStorage.setItem(ACTIVE_AGENT_STORAGE_KEY, selectedAgent.id);
  }, [selectedAgent]);

  // 恢复会话：仅在 selectedAgent 变化时执行。切页面时 selectedAgent 不变，
  // 因此本 effect 不重跑，会话与运行中的任务原样保留。
  useEffect(() => {
    if (!selectedAgent) return;
    // 同一 agentId 只恢复一次：防 StrictMode 双挂载/异步重复 setSelectedAgent 误清 URL。
    // 切换到别的 agent 再切回时 id 不同，仍会正常恢复其缓存会话。
    if (restoredForAgentRef.current === selectedAgent.id) return;
    restoredForAgentRef.current = selectedAgent.id;

    // 恢复上一次会话，优先级：同页内的内存缓存 > URL > sessionStorage。
    // 只有三者都没有（或校验失败）时才新建，避免刷新/切页后丢失上次会话。
    const cached = agentSessionsRef.current.get(selectedAgent.id);
    const conversationIdFromUrl = searchParamsRef.current.get('conversationId');
    const conversationIdFromStorage = sessionStorage.getItem(conversationStorageKey(selectedAgent.id));
    const restoreId = conversationIdFromUrl ?? conversationIdFromStorage;

    if (cached) {
      replaceSession(cached.conversationId, cached.messages);
      void loadConversations();
      return;
    }

    void loadConversations().then((list) => {
      const belongsToAgent = restoreId ? list.some((c) => c.id === restoreId) : false;
      if (restoreId && belongsToAgent) {
        void loadConversationMessages(restoreId).catch(() => startNewConversation());
      } else {
        // 缓存里的会话可能已被删除或属于别的智能体，回退到新会话。
        startNewConversation();
      }
    });
  }, [selectedAgent, loadConversations, loadConversationMessages, replaceSession, startNewConversation]);

  // 切换智能体：保存当前会话快照，中止当前流，切换后由上面的 effect 恢复目标会话。
  const handleAgentSwitch = useCallback((agentId: string) => {
    const agent = allAgents.find((a) => a.id === agentId);
    if (!agent || agent.id === selectedAgent?.id) return;
    if (selectedAgent) {
      agentSessionsRef.current.set(selectedAgent.id, { conversationId, messages });
    }
    stopChat();
    // 清掉 URL 里上一个 Agent 的会话 ID，否则恢复逻辑会拿它去校验新 Agent 的会话列表。
    // 新 Agent 的上次会话由恢复 effect 从 sessionStorage（或同页内存缓存）恢复。
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('conversationId');
      next.set('agentId', agentId);
      return next;
    }, { replace: true });
    setSelectedAgent(agent);
  }, [allAgents, selectedAgent, conversationId, messages, stopChat, setSearchParams]);

  const value = useMemo<ChatSessionContextValue>(() => ({
    messages,
    setMessages,
    conversationId,
    sending,
    currentRunId,
    currentLatency,
    currentUsage,
    currentToolCalls,
    knowledgeEvent,
    sendMessage,
    stopChat,
    loadConversationMessages,
    replaceSession,
    startNewConversation,
    selectedAgent,
    allAgents,
    agentLoadError,
    loadAgents,
    conversations,
    loadingConversations,
    loadConversations,
    handleAgentSwitch,
  }), [
    messages, setMessages, conversationId, sending, currentRunId, currentLatency,
    currentUsage, currentToolCalls, knowledgeEvent, sendMessage, stopChat,
    loadConversationMessages, replaceSession, startNewConversation, selectedAgent,
    allAgents, agentLoadError, loadAgents, conversations, loadingConversations,
    loadConversations, handleAgentSwitch,
  ]);

  return <ChatSessionContext.Provider value={value}>{children}</ChatSessionContext.Provider>;
}
