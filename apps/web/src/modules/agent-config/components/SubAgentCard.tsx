import { useState } from 'react';
import {
  LoadingOutlined,
  CheckCircleFilled,
  CloseCircleFilled,
  MinusCircleOutlined,
  RightOutlined,
  DownOutlined,
} from '@ant-design/icons';
import type { SubAgentMessage } from '../../chat/types';
import styles from './SubAgentCard.module.css';

/** 多 Agent 管线中单个子 Agent 的执行进度卡片。 */
export function SubAgentCard({ data }: { data: SubAgentMessage }) {
  const [expanded, setExpanded] = useState(false);

  const statusIcon = {
    running: <LoadingOutlined className={styles.iconRunning} spin />,
    success: <CheckCircleFilled className={styles.iconSuccess} />,
    failed: <CloseCircleFilled className={styles.iconFailed} />,
    skipped: <MinusCircleOutlined className={styles.iconSkipped} />,
  }[data.status];

  const statusLabel = {
    running: '执行中',
    success: '已完成',
    failed: '失败',
    skipped: '已跳过',
  }[data.status];

  const hasBody = !!(data.content || data.error);

  return (
    <div className={`${styles.card} ${styles[`status_${data.status}`]}`}>
      <button
        type="button"
        className={styles.header}
        onClick={() => hasBody && setExpanded((v) => !v)}
        disabled={!hasBody}
      >
        <span className={styles.step}>{data.order + 1}/{data.total}</span>
        {statusIcon}
        <span className={styles.name}>{data.name}</span>
        <span className={styles.statusLabel}>{statusLabel}</span>
        {hasBody && (
          <span className={styles.chevron}>
            {expanded ? <DownOutlined /> : <RightOutlined />}
          </span>
        )}
      </button>
      {expanded && data.content && (
        <div className={styles.body}>{data.content}</div>
      )}
      {expanded && data.error && (
        <div className={styles.errorBody}>{data.error}</div>
      )}
      {data.truncated && (
        <div className={styles.truncatedHint}>输出已按上限截断后传递给下游</div>
      )}
    </div>
  );
}
