import { createContext, useContext, type Dispatch, type SetStateAction } from 'react';
import type { KnowledgeStatusEvent, TokenUsage } from '../../api/agent-runtime';
import type { Conversation } from '../../api/homepage';
import type { ToolCallData } from '../agent-config/components/ToolCallCard';
import type { SendMessageInput } from './hooks/useAgentChat';
import type { ChatItem } from './types';

/** 对话页选用的智能体信息（来自 agent 列表接口）。 */
export interface ChatAgent {
  id: string;
  name: string;
  icon: string;
  persona: string;
  model: string;
  temperature: number;
  orchestration: string;
}

/**
 * 全局会话状态：挂在 ProtectedAppLayout 内、AppLayout 外层，
 * 切路由时 Provider 不卸载，因此会话与运行中的任务都得以保留。
 */
export interface ChatSessionContextValue {
  // 来自 useAgentChat 的消息与运行态
  messages: ChatItem[];
  setMessages: Dispatch<SetStateAction<ChatItem[]>>;
  conversationId: string | null;
  sending: boolean;
  currentRunId: string;
  currentLatency: number;
  currentUsage: TokenUsage | null;
  currentToolCalls: ToolCallData[];
  knowledgeEvent: KnowledgeStatusEvent | null;
  sendMessage: (input: SendMessageInput) => Promise<boolean>;
  stopChat: () => void;
  loadConversationMessages: (id: string) => Promise<void>;
  replaceSession: (conversationId: string | null, messages: ChatItem[]) => void;
  startNewConversation: () => void;

  // 智能体与会话列表
  selectedAgent: ChatAgent | null;
  allAgents: ChatAgent[];
  agentLoadError: boolean;
  loadAgents: () => void;
  conversations: Conversation[];
  loadingConversations: boolean;
  loadConversations: (options?: { autoOpenLatest?: boolean }) => Promise<Conversation[]>;
  handleAgentSwitch: (agentId: string) => void;
}

export const ChatSessionContext = createContext<ChatSessionContextValue | null>(null);

/** 读取全局会话状态，必须在 ChatSessionProvider 内使用。 */
export function useChatSession(): ChatSessionContextValue {
  const context = useContext(ChatSessionContext);
  if (!context) {
    throw new Error('useChatSession 必须在 ChatSessionProvider 内使用');
  }
  return context;
}
