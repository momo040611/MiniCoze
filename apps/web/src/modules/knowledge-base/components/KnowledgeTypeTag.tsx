import { FileTextOutlined, PictureOutlined, TableOutlined } from '@ant-design/icons';
import type { KnowledgeBaseType } from '../../../api/knowledge-base';
import { kbTypeText } from './labels';
import styles from '../document/document.module.css';

const TYPE_META: Record<KnowledgeBaseType, { icon: typeof FileTextOutlined; cls: string; short: string }> = {
  TEXT: { icon: FileTextOutlined, cls: styles.typeText, short: '文本' },
  TABLE: { icon: TableOutlined, cls: styles.typeTable, short: '表格' },
  IMAGE: { icon: PictureOutlined, cls: styles.typeImage, short: '照片' },
};

type KnowledgeTypeTagProps = {
  type: KnowledgeBaseType;
  /** 只显示图标 + 短标签，用于卡片徽标 */
  compact?: boolean;
};

/** 知识库类型徽标：线性 SVG 图标 + 类型名，按 TEXT/TABLE/IMAGE 着色 */
function KnowledgeTypeTag({ type, compact = false }: KnowledgeTypeTagProps) {
  const meta = TYPE_META[type] ?? TYPE_META.TEXT;
  const Icon = meta.icon;
  return (
    <span className={`${styles.typeTag} ${meta.cls}`}>
      <Icon />
      <span>{compact ? meta.short : kbTypeText[type]}</span>
    </span>
  );
}

export { KnowledgeTypeTag, TYPE_META };
