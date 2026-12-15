import { useEffect, useState } from 'react';
import { LoadingOutlined, ArrowUpOutlined, ArrowDownOutlined, CloseOutlined } from '@ant-design/icons';
import { getAgentList } from '../../../api/agent-config';
import type { SubAgentRef, SessionScope, OnEmptyOutput } from '../agent-detail/types';
import styles from './SubAgentPicker.module.css';

interface AvailableAgent {
  id: string;
  name: string;
}

interface Props {
  currentAgentId: string;
  value: SubAgentRef[];
  sessionScope: SessionScope;
  onEmptyOutput: OnEmptyOutput;
  maxUpstreamChars: number;
  onChange: (subAgents: SubAgentRef[]) => void;
  onSessionScopeChange: (v: SessionScope) => void;
  onEmptyOutputChange: (v: OnEmptyOutput) => void;
  onMaxUpstreamCharsChange: (v: number) => void;
}

/** 从工作区已有 Agent 中选择并排序子 Agent，写回编排配置。 */
export function SubAgentPicker({
  currentAgentId,
  value,
  sessionScope,
  onEmptyOutput,
  maxUpstreamChars,
  onChange,
  onSessionScopeChange,
  onEmptyOutputChange,
  onMaxUpstreamCharsChange,
}: Props) {
  const [available, setAvailable] = useState<AvailableAgent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    getAgentList()
      .then((list) => {
        if (!active) return;
        setAvailable(
          list
            .filter((a) => a.id !== currentAgentId)
            .map((a) => ({ id: a.id, name: a.name })),
        );
      })
      .catch(() => {
        if (active) setError('加载 Agent 列表失败');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [currentAgentId]);

  const selectedIds = new Set(value.map((v) => v.agentId));
  const nameOf = (id: string) => available.find((a) => a.id === id)?.name || id;
  const notSelected = available.filter((a) => !selectedIds.has(a.id));

  const add = (agentId: string) => {
    onChange([...value, { agentId, order: value.length }]);
  };
  const remove = (agentId: string) => {
    onChange(value.filter((v) => v.agentId !== agentId).map((v, i) => ({ ...v, order: i })));
  };
  const move = (index: number, delta: number) => {
    const next = [...value];
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next.map((v, i) => ({ ...v, order: i })));
  };

  return (
    <div className={styles.wrap}>
      <div className={styles.hint}>按顺序执行，前一个的输出作为下一个的输入。运行态引用各 Agent 已发布的配置。</div>

      {loading && <div className={styles.muted}><LoadingOutlined /> 加载 Agent 列表…</div>}
      {error && <div className={styles.error}>{error}</div>}

      <div className={styles.selectedList}>
        {value.map((ref, index) => (
          <div key={ref.agentId} className={styles.row}>
            <span className={styles.order}>{index + 1}</span>
            <span className={styles.name}>{nameOf(ref.agentId)}</span>
            <button type="button" className={styles.iconBtn} disabled={index === 0} onClick={() => move(index, -1)} title="上移"><ArrowUpOutlined /></button>
            <button type="button" className={styles.iconBtn} disabled={index === value.length - 1} onClick={() => move(index, 1)} title="下移"><ArrowDownOutlined /></button>
            <button type="button" className={styles.iconBtn} onClick={() => remove(ref.agentId)} title="移除"><CloseOutlined /></button>
          </div>
        ))}
        {value.length === 0 && !loading && <div className={styles.muted}>尚未选择子 Agent</div>}
      </div>

      {notSelected.length > 0 && (
        <select
          className={styles.addSelect}
          value=""
          onChange={(e) => e.target.value && add(e.target.value)}
        >
          <option value="">+ 添加子 Agent…</option>
          {notSelected.map((a) => (
            <option key={a.id} value={a.id}>{a.name}</option>
          ))}
        </select>
      )}

      <div className={styles.divider} />

      <div className={styles.settingRow}>
        <span className={styles.settingLabel}>会话策略</span>
        <select className={styles.addSelect} value={sessionScope} onChange={(e) => onSessionScopeChange(e.target.value as SessionScope)}>
          <option value="isolated">隔离（默认，上下文可控）</option>
          <option value="shared">共享（继承主控多轮历史）</option>
        </select>
      </div>
      <div className={styles.settingRow}>
        <span className={styles.settingLabel}>空输出处理</span>
        <select className={styles.addSelect} value={onEmptyOutput} onChange={(e) => onEmptyOutputChange(e.target.value as OnEmptyOutput)}>
          <option value="skip">跳过并继续（默认）</option>
          <option value="fail">失败并终止</option>
        </select>
      </div>
      <div className={styles.settingRow}>
        <span className={styles.settingLabel}>上游输出上限</span>
        <input
          className={styles.numberInput}
          type="number"
          min={500}
          max={20000}
          step={500}
          value={maxUpstreamChars}
          onChange={(e) => {
            const n = Number(e.target.value);
            if (Number.isFinite(n) && n > 0) onMaxUpstreamCharsChange(Math.min(20000, Math.floor(n)));
          }}
        />
        <span className={styles.unit}>字符</span>
      </div>
    </div>
  );
}
