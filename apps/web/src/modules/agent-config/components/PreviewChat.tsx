import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
} from 'react';
import { Button, Tag, message } from 'antd';
import {
  BookOutlined,
  CheckCircleFilled,
  CloseCircleFilled,
  CloseOutlined,
  HistoryOutlined,
  LoadingOutlined,
  PaperClipOutlined,
} from '@ant-design/icons';
import {
  toRuntimeModelName,
  toWorkspaceModelId,
} from '../../../api/agent-config/model-options';
import type { OpeningConfig } from '../agent-detail';
import { ChatAttachmentList } from '../../chat/components/ChatAttachmentList';
import { useAgentChat } from '../../chat/hooks/useAgentChat';
import {
  CHAT_ATTACHMENT_ACCEPT,
  MAX_CHAT_ATTACHMENTS,
  useChatAttachments,
} from '../../chat/hooks/useChatAttachments';
import type {
  ChatMessage,
  DebugMessage,
  KnowledgeMessage,
  ToolCallMessage,
} from '../../chat/types';
import { DebugInfoPanel } from './DebugInfoPanel';
import { KnowledgeStatus } from './KnowledgeStatus';
import { ToolCallCard } from './ToolCallCard';
import { AgentRunHistoryModal } from './AgentRunHistoryModal';
import styles from './PreviewChat.module.css';

interface Props {
  agentId: string;
  agentName: string;
  avatar: string;
  persona: string;
  model: string;
  temperature: number;
  openingConfig: OpeningConfig;
  knowledgeBaseId?: string;
}

const STORAGE_PREFIX = 'preview_chat_';

function renderStatusIcon(status: ChatMessage['status']) {
  switch (status) {
    case 'sending':
      return <LoadingOutlined style={{ fontSize: 12, color: '#6b7280' }} />;
    case 'streaming':
      return <LoadingOutlined spin style={{ fontSize: 12, color: '#7c3aed' }} />;
    case 'success':
      return <CheckCircleFilled style={{ fontSize: 12, color: '#22c55e' }} />;
    case 'failed':
      return <CloseCircleFilled style={{ fontSize: 12, color: '#ef4444' }} />;
  }
}

export function PreviewChat({
  agentId,
  agentName,
  avatar,
  persona,
  model,
  temperature,
  openingConfig,
  knowledgeBaseId,
}: Props) {
  const [inputValue, setInputValue] = useState('');
  const [runHistoryOpen, setRunHistoryOpen] = useState(false);
  const [knowledgeDismissed, setKnowledgeDismissed] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);

  // model 传进来的是「模型下拉的选中值」，可能是内部占位值（__system_default__）
  // 或工作区模型 ID，两者都不能直接当模型名发给上游：
  // - 工作区模型 ID → 走 workspaceModelId 字段
  // - 内部占位值 → 两个都不传，由后端按已保存配置解析
  const runtimeWorkspaceModelId = toWorkspaceModelId(model) ?? undefined;
  const runtimeModel = runtimeWorkspaceModelId ? undefined : toRuntimeModelName(model);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragCounterRef = useRef(0);
  const {
    selectedAttachments,
    readyAttachments,
    selectFiles,
    clearAttachments,
    removeAttachment,
    uploading,
    failed: attachmentFailed,
  } = useChatAttachments();
  const {
    items,
    conversationId,
    sending,
    knowledgeEvent,
    sendMessage,
    stop,
    loadConversation,
    startNewConversation,
    deleteCurrentConversation,
  } = useAgentChat({
    agentId,
    preview: true,
    model: runtimeModel,
    workspaceModelId: runtimeWorkspaceModelId,
    systemPrompt: persona,
    temperature,
    knowledgeBaseId,
    agentName,
    agentIcon: avatar,
    appendKnowledgeItems: true,
    appendDebugItems: true,
  });

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [items]);

  useEffect(() => {
    const storageKey = STORAGE_PREFIX + agentId;
    const cachedConversationId = sessionStorage.getItem(storageKey);
    startNewConversation();
    clearAttachments();
    setInputValue('');
    setKnowledgeDismissed(false);

    if (cachedConversationId) {
      void loadConversation(cachedConversationId).catch(() => {
        sessionStorage.removeItem(storageKey);
        startNewConversation();
      });
    }
  }, [agentId, clearAttachments, loadConversation, startNewConversation]);

  useEffect(() => {
    const storageKey = STORAGE_PREFIX + agentId;
    if (conversationId) sessionStorage.setItem(storageKey, conversationId);
    else sessionStorage.removeItem(storageKey);
  }, [agentId, conversationId]);

  const doSend = useCallback(async (text: string) => {
    const normalized = text.trim();
    if (!normalized || uploading || attachmentFailed) return;
    const sent = await sendMessage({ content: normalized, attachments: readyAttachments });
    if (sent) {
      setInputValue('');
      clearAttachments();
      setKnowledgeDismissed(false);
    }
  }, [attachmentFailed, clearAttachments, readyAttachments, sendMessage, uploading]);

  const handleClear = useCallback(async () => {
    clearAttachments();
    setInputValue('');
    setKnowledgeDismissed(false);
    sessionStorage.removeItem(STORAGE_PREFIX + agentId);
    await deleteCurrentConversation();
  }, [agentId, clearAttachments, deleteCurrentConversation]);

  const handleFileChange = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    // FileList 是「活」的：必须先把文件快照成数组，再重置 input。
    // 否则 value='' 会同步清空 FileList，selectFiles 拿到空数组，表现就是「选完文件毫无反应」。
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (files.length > 0) void selectFiles(files);
  }, [selectFiles]);

  // 支持直接拖拽文件到调试框，省去点回形针再选文件。
  const handleDragEnter = useCallback((event: DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    dragCounterRef.current += 1;
    if (event.dataTransfer.types.includes('Files')) {
      setIsDragging(true);
    }
  }, []);

  const handleDragLeave = useCallback((event: DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    dragCounterRef.current -= 1;
    if (dragCounterRef.current <= 0) {
      dragCounterRef.current = 0;
      setIsDragging(false);
    }
  }, []);

  const handleDragOver = useCallback((event: DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
  }, []);

  const handleDrop = useCallback(
    (event: DragEvent) => {
      event.preventDefault();
      event.stopPropagation();
      dragCounterRef.current = 0;
      setIsDragging(false);

      const files = Array.from(event.dataTransfer.files);
      if (files.length === 0) return;

      const { rejectedCount } = selectFiles(files);
      if (rejectedCount > 0) {
        message.warning(
          `单条消息最多添加 ${MAX_CHAT_ATTACHMENTS} 个附件，已忽略超出的 ${rejectedCount} 个`,
        );
      }
    },
    [selectFiles],
  );

  // 支持直接粘贴图片/文件（截图后 Ctrl+V）。
  const handlePaste = useCallback(
    (event: ClipboardEvent<HTMLInputElement>) => {
      const files = Array.from(event.clipboardData?.files ?? []);
      if (files.length === 0) return;
      event.preventDefault();
      selectFiles(files);
    },
    [selectFiles],
  );

  const renderMessage = (message: ChatMessage) => {
    const isUser = message.sender === 'user';
    return (
      <div
        key={message.id}
        className={`${styles.previewBubble} ${isUser ? styles.previewBubbleUser : ''}`}
      >
        {!isUser && <img src={avatar} alt='' className={styles.previewAvatarSmall} />}
        <div style={{ maxWidth: '80%', minWidth: 0, flex: isUser ? undefined : 1 }}>
          <ChatAttachmentList
            attachments={message.attachments}
            listClassName={styles.messageAttachments}
            itemClassName={styles.messageAttachment}
            imageClassName={styles.messageAttachmentThumb}
            iconClassName={styles.messageAttachmentIcon}
            infoClassName={styles.messageAttachmentInfo}
            nameClassName={styles.messageAttachmentName}
            sizeClassName={styles.messageAttachmentSize}
          />
          <div className={styles.previewMsg}>
            {message.text ||
              (message.status === 'sending'
                ? '准备中...'
                : message.status === 'streaming'
                  ? '思考中...'
                  : message.status === 'failed'
                    ? message.errorText || '请求失败'
                    : '无法获取回复')}
          </div>
          <div className={styles.previewMeta}>
            <span>{message.time}</span>
            {renderStatusIcon(message.status)}
          </div>
        </div>
      </div>
    );
  };

  const renderItem = (item: typeof items[number]) => {
    switch (item.kind) {
      case 'message':
        return renderMessage(item);
      case 'tool-call':
        return (
          <div key={item.id} style={{ paddingLeft: 38, marginBottom: 4 }}>
            <ToolCallCard data={(item as ToolCallMessage).toolData} />
          </div>
        );
      case 'knowledge':
        if (knowledgeDismissed) return null;
        return (
          <div key={item.id} style={{ paddingLeft: 38, marginBottom: 4 }}>
            <KnowledgeStatus
              knowledgeEvent={(item as KnowledgeMessage).knowledgeEvent}
              onClose={() => setKnowledgeDismissed(true)}
            />
          </div>
        );
      case 'debug': {
        const debug = item as DebugMessage;
        return (
          <div key={item.id} style={{ paddingLeft: 38, marginBottom: 4 }}>
            <DebugInfoPanel
              runId={debug.runId}
              model={debug.model}
              latency={debug.latency}
              usage={debug.usage}
              toolCalls={debug.toolCalls}
            />
          </div>
        );
      }
      case 'error':
        return null;
    }
  };

  const showKnowledgeHint = !knowledgeBaseId && !knowledgeEvent;

  return (
    <div
      className={styles.previewBox}
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      {isDragging && (
        <div className={styles.dragOverlay}>
          <PaperClipOutlined style={{ fontSize: 24, color: '#565fe2' }} />
          <span>释放文件以上传</span>
        </div>
      )}
      <div className={styles.previewToolbar}>
        <span className={styles.previewToolbarText}>预览与调试</span>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {model && (
            <Tag color='purple' style={{ margin: 0, fontSize: 11 }}>
              {runtimeWorkspaceModelId ? '工作区模型' : (runtimeModel || '系统默认')}
            </Tag>
          )}
          <button
            className={styles.previewClearBtn}
            type='button'
            onClick={() => void handleClear()}
            disabled={items.length === 0 && !conversationId}
          >
            清除
          </button>
        </div>
      </div>

      {showKnowledgeHint && !knowledgeDismissed && (
        <div style={{ padding: '8px 14px', background: '#fffbeb', borderBottom: '1px solid rgba(245, 158, 11, 0.15)', display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: '#92400e' }}>
          <BookOutlined style={{ color: '#f59e0b' }} />
          未绑定知识库，调试时无法进行知识召回。
        </div>
      )}

      <div className={styles.previewChat}>
        {openingConfig.openingMessage && items.length === 0 && (
          <div className={styles.previewBubble}>
            <img src={avatar} alt='' className={styles.previewAvatarSmall} />
            <div className={styles.previewMsg}>{openingConfig.openingMessage}</div>
          </div>
        )}
        {openingConfig.openingQuestionsEnabled && items.length === 0 && (
          <div className={styles.openingQuestions}>
            {(openingConfig.openingQuestions ?? []).map((question) => (
              <span key={question} onClick={() => void doSend(question)}>
                {question}
              </span>
            ))}
          </div>
        )}
        {items.map(renderItem)}
        <div ref={chatEndRef} />
      </div>

      {selectedAttachments.length > 0 && (
        <div className={styles.filePreviewBar}>
          {selectedAttachments.map((item) => (
            <div key={item.id} className={styles.filePreviewItem}>
              {item.isImage && item.previewUrl ? (
                <img src={item.previewUrl} alt={item.file.name} className={styles.filePreviewThumb} />
              ) : (
                <span className={styles.previewDocIcon}>TXT</span>
              )}
              <div className={styles.filePreviewInfo}>
                <span className={styles.filePreviewName}>{item.file.name}</span>
                <span className={styles.filePreviewSize}>
                  {item.sizeText} · {item.uploadStatus === 'uploading' ? '上传中' : item.uploadStatus === 'success' ? '已上传' : item.errorText ?? '上传失败'}
                </span>
              </div>
              <Button icon={<CloseOutlined />} size='small' type='text' danger onClick={() => removeAttachment(item.id)} />
            </div>
          ))}
        </div>
      )}

      <input
        type='file'
        ref={fileInputRef}
        accept={CHAT_ATTACHMENT_ACCEPT}
        multiple
        style={{ display: 'none' }}
        onChange={handleFileChange}
      />
      <div className={styles.previewInputRow}>
        <Button
          icon={<HistoryOutlined />}
          type='text'
          title='运行历史'
          onClick={() => setRunHistoryOpen(true)}
          className={styles.previewAttachBtn}
        />
        <Button
          icon={<PaperClipOutlined />}
          type='text'
          onClick={() => fileInputRef.current?.click()}
          className={styles.previewAttachBtn}
          disabled={sending || uploading}
        />
        <input
          className={styles.previewInput}
          placeholder='输入消息调试智能体...'
          value={inputValue}
          onChange={(event) => setInputValue(event.target.value)}
          onPaste={handlePaste}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) void doSend(inputValue);
          }}
          disabled={sending}
        />
        <button
          className={sending ? styles.previewStopBtn : styles.previewSendBtn}
          onClick={() => {
            if (sending) {
              // useAgentChat.stop() 会先通知后端取消运行，再 abort SSE。
              stop();
              return;
            }
            void doSend(inputValue);
          }}
          disabled={!sending && (uploading || attachmentFailed)}
        >
          {sending ? '停止' : uploading ? '上传中' : '发送'}
        </button>
      </div>

      <AgentRunHistoryModal
        open={runHistoryOpen}
        agentId={agentId}
        onClose={() => setRunHistoryOpen(false)}
      />
    </div>
  );
}
