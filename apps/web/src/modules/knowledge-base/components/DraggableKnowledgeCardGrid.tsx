import { DeleteOutlined, DragOutlined, EditOutlined, EllipsisOutlined } from '@ant-design/icons';
import { Button, Card, Dropdown, Tag } from 'antd';
import { useRef, useState } from 'react';
import { type KnowledgeBase, type KnowledgeBaseType } from '../../../api/knowledge-base';
import { KnowledgeIcon } from './KnowledgeIcon';
import { KnowledgeTypeTag } from './KnowledgeTypeTag';
import { indexModeText, retrievalModeText } from './labels';
import { StatusBadge } from './StatusBadge';
import styles from '../document/document.module.css';

type DraggableKnowledgeCardGridProps = {
  items: KnowledgeBase[];
  onOrderChange: (items: KnowledgeBase[]) => void;
  onOpen: (item: KnowledgeBase) => void;
  onEdit: (item: KnowledgeBase) => void;
  onDelete: (item: KnowledgeBase) => void;
};

function formatTime(value: string) {
  return new Date(value).toLocaleString('zh-CN', { hour12: false });
}

/** 按知识库类型把同一组计数字段翻译成对应语义标签（不新增后端字段） */
function getTypeMetrics(item: KnowledgeBase): Array<{ label: string; value: number }> {
  const type: KnowledgeBaseType = item.kbType ?? 'TEXT';
  const vectors = item.vectorCount ?? item.chunkCount;
  if (type === 'TABLE') {
    return [
      { label: '数据表', value: item.documentCount },
      { label: '分段', value: item.chunkCount },
      { label: '向量', value: vectors },
    ];
  }
  if (type === 'IMAGE') {
    return [
      { label: '图片', value: item.documentCount },
      { label: '描述片段', value: item.chunkCount },
      { label: '向量', value: vectors },
    ];
  }
  return [
    { label: '文档', value: item.documentCount },
    { label: '分段', value: item.chunkCount },
    { label: '向量', value: vectors },
  ];
}

function DraggableKnowledgeCardGrid({
  items,
  onOrderChange,
  onOpen,
  onEdit,
  onDelete,
}: DraggableKnowledgeCardGridProps) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const suppressClickRef = useRef(false);

  const suppressNextClick = () => {
    suppressClickRef.current = true;
    window.setTimeout(() => {
      suppressClickRef.current = false;
    }, 0);
  };

  const moveItem = (fromId: string, toId: string) => {
    if (fromId === toId) return;
    const fromIndex = items.findIndex((item) => item.id === fromId);
    const toIndex = items.findIndex((item) => item.id === toId);
    if (fromIndex < 0 || toIndex < 0) return;
    const next = [...items];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    onOrderChange(next);
  };

  return (
    <div className={styles.grid}>
      {items.map((item, index) => (
        <Card
          className={`${styles.kbCard} ${draggingId === item.id ? styles.draggingCard : ''} ${overId === item.id ? styles.dropTarget : ''}`}
          style={{ animationDelay: `${0.26 + index * 0.06}s` }}
          draggable
          key={item.id}
          onClick={() => {
            if (!suppressClickRef.current) onOpen(item);
          }}
          onDragStart={(event) => {
            setDraggingId(item.id);
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('text/plain', item.id);
          }}
          onDragOver={(event) => {
            event.preventDefault();
            setOverId(item.id);
          }}
          onDrop={(event) => {
            event.preventDefault();
            const fromId = event.dataTransfer.getData('text/plain');
            moveItem(fromId, item.id);
            setDraggingId(null);
            setOverId(null);
            suppressNextClick();
          }}
          onDragEnd={() => {
            setDraggingId(null);
            setOverId(null);
            suppressNextClick();
          }}
        >
          <DragOutlined className={styles.dragHandle} aria-label="拖拽排序" />
          <div className={styles.cardHead}>
            <KnowledgeIcon value={item} />
            <div className={styles.cardHeading}>
              <h2 className={styles.cardTitle}>{item.name}</h2>
              <div className={styles.cardBadges}>
                <KnowledgeTypeTag type={item.kbType ?? 'TEXT'} compact />
                <StatusBadge status={item.status} compact />
              </div>
            </div>
          </div>
          <p className={styles.cardDesc}>{item.description}</p>
          <div className={styles.metrics}>
            {getTypeMetrics(item).map((metric) => (
              <div className={styles.metric} key={metric.label}>
                <span>{metric.label}</span>
                <strong>{metric.value}</strong>
              </div>
            ))}
          </div>
          <div className={styles.metaLine}>
            <Tag color="blue">{retrievalModeText[item.retrievalConfig.retrievalMode]}</Tag>
            <Tag>{indexModeText[item.indexMode]}</Tag>
            {item.tags?.map((tag) => <Tag key={tag}>{tag}</Tag>)}
          </div>
          <div className={styles.cardFoot}>
            <span className={styles.footTime}>更新 {formatTime(item.updatedAt)}</span>
            <div className={styles.cardActions} onClick={(event) => event.stopPropagation()}>
              <Button type="link" className={styles.openLink} onClick={() => onOpen(item)}>
                进入详情 →
              </Button>
              <Dropdown
                trigger={['click']}
                menu={{
                  items: [
                    { key: 'edit', icon: <EditOutlined />, label: '编辑', onClick: () => onEdit(item) },
                    { type: 'divider' },
                    { key: 'delete', icon: <DeleteOutlined />, label: '删除', danger: true, onClick: () => onDelete(item) },
                  ],
                }}
              >
                <Button type="text" icon={<EllipsisOutlined />} aria-label="更多操作" />
              </Dropdown>
            </div>
          </div>
        </Card>
      ))}
    </div>
  );
}

export { DraggableKnowledgeCardGrid };
