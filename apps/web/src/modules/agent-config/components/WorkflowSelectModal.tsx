import React, { useEffect, useState, useMemo, useCallback } from 'react';
import { message } from 'antd';
import { useNavigate } from 'react-router-dom';
import { getWorkflowListRemote, type Workflow } from '../../../api/workflows';
import { getCurrentWorkspaceId } from '../../../api/workspace';
import styles from './WorkflowSelectModal.module.css';

interface Props {
  visible: boolean;
  onClose: () => void;
  onSelect: (wf: Workflow) => void;
  onRemove?: (id: string) => void;
  selectedIds?: string[];
}

const STATUS_LABELS: Record<string, string> = {
  DRAFT: '未发布',
  ACTIVE: '已发布',
  ARCHIVED: '已归档',
};

function formatDate(dateStr: string): string {
  const d = new Date(dateStr);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function WorkflowSelectModal({ visible, onClose, onSelect, onRemove, selectedIds }: Props) {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [items, setItems] = useState<Workflow[]>([]);
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState('all');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const workspaceId = await getCurrentWorkspaceId();
      const list = await getWorkflowListRemote(workspaceId);
      setItems(list);
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (visible) {
      load();
      setSearch('');
      setSelectedId(null);
      // 默认展示全部：后端只允许绑定「已发布」的工作流，若默认只列 DRAFT，
      // 用户能勾选的恰恰是必然绑定失败的那批，表现为「工作流加不进去」。
      setStatusFilter('all');
    }
  }, [visible, load]);

  const filtered = useMemo(() => {
    let list = items;
    const keyword = search.trim().toLowerCase();
    if (keyword) {
      list = list.filter(
        (item) =>
          item.name.toLowerCase().includes(keyword) ||
          (item.description && item.description.toLowerCase().includes(keyword)),
      );
    }
    if (statusFilter !== 'all') {
      list = list.filter((item) => (item.status ?? 'DRAFT') === statusFilter);
    }
    return list;
  }, [items, search, statusFilter]);

  const isEmpty = !loading && filtered.length === 0;

  if (!visible) return null;

  return (
    <div className={styles.overlay} onClick={onClose}>
      <div className={styles.dialog} onClick={(e) => e.stopPropagation()}>
        {/* 顶部标题栏 */}
        <div className={styles.header}>
          <h2 className={styles.title}>添加工作流</h2>
          <button className={styles.closeBtn} onClick={onClose}>
            &#x2715;
          </button>
        </div>

        {/* 主区域：左右两栏 */}
        <div className={styles.main}>
          {/* 左侧边栏 */}
          <div className={styles.sidebar}>
            <h3 className={styles.sidebarTitle}>添加工作流</h3>

            <div className={styles.searchWrap}>
              <span className={styles.searchIcon}>
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                  <circle cx="6" cy="6" r="4.5" stroke="currentColor" strokeWidth="1.2" />
                  <path d="M9.5 9.5L12.5 12.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
                </svg>
              </span>
              <input
                className={styles.searchInput}
                placeholder="搜索"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            <div className={styles.sidebarBtns}>
              <button
                className={styles.createWfBtn}
                onClick={() => {
                  onClose();
                  navigate('/workflows');
                }}
              >
                创建工作流
                <span className={styles.createWfBtnArrow}>
                  <svg width="8" height="8" viewBox="0 0 8 8" fill="none">
                    <path d="M2 2.5L4 4.5L6 2.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
                  </svg>
                </span>
              </button>
              <button className={styles.importBtn} disabled title="暂不支持导入工作流">
                <span className={styles.importBtnIcon}>
                  <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                    <path d="M7 2V10M7 10L4 7M7 10L10 7" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
                    <path d="M1.5 9.5V11.5H12.5V9.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
                  </svg>
                </span>
                导入
              </button>
            </div>

            <hr className={styles.sidebarDivider} />

            <ul className={styles.menuList}>
              <li className={`${styles.menuItem} ${styles.menuItemActive}`}>
                <span className={styles.menuIcon}>
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                    <path d="M2 4H14M2 8H14M2 12H10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                  </svg>
                </span>
                <span>资源库工作流</span>
                <span className={styles.menuCount}>{items.length}</span>
              </li>
            </ul>
          </div>

          {/* 右侧内容区 */}
          <div className={styles.content}>
            {/* 顶部筛选栏 */}
            <div className={styles.toolbar}>
              <select
                className={styles.filterSelect}
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                style={{ minWidth: 120 }}
              >
                <option value="all">状态：全部</option>
                <option value="DRAFT">状态：未发布</option>
                <option value="ACTIVE">状态：已发布</option>
              </select>
              <div className={styles.filterSpacer} />
              <button className={styles.addBtn} onClick={() => { onClose(); navigate('/workflows'); }}>添加</button>
            </div>

            {/* 工作流列表 / 空状态 */}
            {loading ? (
              <div className={styles.loading}>加载中...</div>
            ) : isEmpty ? (
              <div className={styles.emptyState}>
                <h4 className={styles.emptyTitle}>暂无工作流</h4>
                <p className={styles.emptyDesc}>请先创建后添加</p>
                <button
                  className={styles.emptyAction}
                  onClick={() => {
                    onClose();
                    navigate('/workflows');
                  }}
                >
                  创建工作流
                </button>
              </div>
            ) : (
              <div className={styles.listBody}>
                {filtered.map((wf) => {
                  const isSelected = selectedId === wf.id;
                  const isAlreadyAdded = (selectedIds ?? []).includes(wf.id);
                  const status = wf.status ?? 'DRAFT';
                  // 后端绑定服务要求工作流已发布（有 currentVersionId），
                  // 未发布草稿勾了也必然 400，这里直接禁止选中并说明原因。
                  const isBindable = status !== 'DRAFT';
                  const statusLabel = isBindable
                    ? (STATUS_LABELS[status] ?? status)
                    : '未发布（需先发布才能绑定）';

                  return (
                    <div
                      key={wf.id}
                      className={`${styles.wfCard} ${isSelected ? styles.wfCardSelected : ''} ${isAlreadyAdded ? styles.wfCardAdded : ''}`}
                      onClick={() => {
                        if (isAlreadyAdded) {
                          onRemove?.(wf.id);
                          return;
                        }
                        if (!isBindable) {
                          message.warning('该工作流尚未发布，请先发布后再添加');
                          return;
                        }
                        setSelectedId(isSelected ? null : wf.id);
                      }}
                    >
                      {/* 左侧：图标 + 信息 */}
                      <div className={styles.wfCardLeft}>
                        <div className={styles.wfIcon}>
                          <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                            <path
                              d="M2 4H14M2 8H14M2 12H10"
                              stroke="currentColor"
                              strokeWidth="1.5"
                              strokeLinecap="round"
                            />
                          </svg>
                        </div>
                        <div className={styles.wfInfo}>
                          <span className={styles.wfName}>{wf.name}</span>
                          <div className={styles.wfMeta}>
                            <span>{statusLabel}</span>
                            <span className={styles.wfMetaDot} />
                            <span>{formatDate(wf.updatedAt)}</span>
                            {wf.description && (
                              <>
                                <span className={styles.wfMetaDot} />
                                <span className={styles.wfDesc}>
                                  {wf.description}
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* 右侧：添加/移除按钮 */}
                      <div className={styles.wfCardRight}>
                        <button
                          className={`${styles.wfAddBtn} ${isAlreadyAdded ? styles.wfRemoveBtn : ''}`}
                          disabled={!isBindable && !isAlreadyAdded}
                          title={
                            !isBindable && !isAlreadyAdded
                              ? '未发布的工作流无法绑定，请先到工作流页发布'
                              : undefined
                          }
                          onClick={(e) => {
                            e.stopPropagation();
                            if (isAlreadyAdded) {
                              onRemove?.(wf.id);
                            } else if (isBindable) {
                              onSelect(wf);
                            } else {
                              message.warning('该工作流尚未发布，请先发布后再添加');
                            }
                          }}
                        >
                          {isAlreadyAdded ? '移除' : isBindable ? '添加' : '未发布'}
                        </button>
                      </div>

                      {/* 选中标记 / 已添加标记 */}
                      {(isSelected || isAlreadyAdded) && (
                        <span className={`${styles.selectedMark} ${isAlreadyAdded ? styles.selectedMarkAdded : ''}`}>
                          <svg
                            width="12"
                            height="12"
                            viewBox="0 0 12 12"
                            fill="none"
                          >
                            <path
                              d="M2.5 6L5 8.5L9.5 3.5"
                              stroke="white"
                              strokeWidth="1.5"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* 底部操作栏 */}
        <div className={styles.footer}>
          <button className={styles.cancelBtn} onClick={onClose}>
            取消
          </button>
          <button
            className={styles.confirmBtn}
            disabled={!selectedId}
            onClick={() => {
              const selected = items.find((item) => item.id === selectedId);
              if (selected) {
                if ((selected.status ?? 'DRAFT') === 'DRAFT') {
                  message.warning('该工作流尚未发布，请先发布后再添加');
                  return;
                }
                onSelect(selected);
                onClose();
              }
            }}
          >
            确定
          </button>
        </div>
      </div>
    </div>
  );
}
