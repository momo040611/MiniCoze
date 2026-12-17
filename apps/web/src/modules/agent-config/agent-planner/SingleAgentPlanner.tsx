import React, { useState, useCallback } from 'react'
import styles from '../agent-detail/agent-detail.module.css'
import plannerStyles from './SingleAgentPlanner.module.css'
import type { AgentDetailData, PlannerConfig, OpeningConfig } from '../agent-detail'
import type { ModelOption } from '../../../api/agent-config/model-options'
import { OpeningMessageEditor } from '../components/OpeningMessageEditor'
import { PreviewChat } from '../components/PreviewChat'
import { KnowledgeSelectModal } from '../components/KnowledgeSelectModal'
import { DatabaseTags } from '../components/DatabaseTags'
import { WorkflowSelectModal } from '../components/WorkflowSelectModal'
import { WorkflowTags } from '../components/WorkflowTags'
import { AddPluginModal } from '../components/AddPluginModal'
import { VariableModal } from '../components/VariableModal'
import type { KnowledgeBaseType } from '../../../api/knowledge-base'
import type { IPlugin } from '../../../api/plugins'

interface Props {
  agent: AgentDetailData
  persona: string
  setPersona: (v: string) => void
  model: string
  modelOptions: ModelOption[]
  onModelChange: (v: string) => void
  temperature: number
  onTemperatureChange: (v: number) => void
  contextLimit: number
  onContextLimitChange: (v: number) => void
  config: PlannerConfig
  onConfigChange: (config: PlannerConfig) => void
  openingConfig: OpeningConfig
  onOpeningChange: (config: OpeningConfig) => void
}

// 统一的线性图标集（stroke=currentColor，无 emoji、无填充块），供配置行与分组标题复用
const ICONS: Record<string, React.ReactNode> = {
  settings: <path d="M2 4h12M2 8h12M2 12h12M5 2.5v3M9 6.5v3M6.5 10.5v3" />,
  temperature: <><path d="M7 9V3a1.5 1.5 0 0 1 3 0v6a3 3 0 1 1-3 0Z" /><path d="M8.5 6v4" /></>,
  chat: <path d="M2.5 3.5h9v6h-5L3 12V9.5h-.5Z" />,
  puzzle: <path d="M6 2h2.5v2a1.25 1.25 0 1 0 2.5 0V2H13v2.5h-2a1.25 1.25 0 1 0 0 2.5h2V12h-2.5v-2a1.25 1.25 0 1 0-2.5 0v2H6V9.5H3.5V7h2a1.25 1.25 0 1 0 0-2.5h-2V2H6Z" />,
  flow: <><rect x="1.5" y="2" width="4" height="3" rx="1" /><rect x="10" y="2" width="4" height="3" rx="1" /><rect x="6" y="11" width="4" height="3" rx="1" /><path d="M3.5 5v3h4.5v3M11.5 5v3H8" /></>,
  doc: <><path d="M4 2h5l3 3v9H4Z" /><path d="M9 2v3h3M6 8h4M6 10.5h4" /></>,
  grid: <><rect x="2" y="2.5" width="12" height="11" rx="1.5" /><path d="M2 6h12M2 9.5h12M6.5 6v7.5M10 6v7.5" /></>,
  image: <><rect x="2" y="2.5" width="12" height="11" rx="1.5" /><circle cx="6" cy="6" r="1.1" /><path d="M2.5 11l3.5-3 2.5 2 2-1.5 3 3" /></>,
  braces: <path d="M6 2.5c-2 0-2 1.5-2 2.5s0 2-1.5 2c1.5 0 1.5 1 1.5 2s0 2.5 2 2.5M10 2.5c2 0 2 1.5 2 2.5s0 2 1.5 2c-1.5 0-1.5 1-1.5 2s0 2.5-2 2.5" />,
  database: <><ellipse cx="8" cy="4" rx="5" ry="2" /><path d="M3 4v8c0 1.1 2.24 2 5 2s5-.9 5-2V4M3 8c0 1.1 2.24 2 5 2s5-.9 5-2" /></>,
  memory: <><path d="M6 2.5a2 2 0 0 0-2 2 2 2 0 0 0-1 3.5A2 2 0 0 0 4.5 11 2 2 0 0 0 8 13.5V4a2 2 0 0 0-2-1.5Z" /><path d="M10 2.5a2 2 0 0 1 2 2 2 2 0 0 1 1 3.5A2 2 0 0 1 11.5 11 2 2 0 0 1 8 13.5" /></>,
  folder: <path d="M2 4.5h4l1.5-2h5A1.5 1.5 0 0 1 14 4v8a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 12Z" />,
  message: <path d="M2.5 3.5h11v7h-6l-3 2.5V10.5h-2Z" />,
  book: <><path d="M2.5 3.5c2 0 3.5.5 5.5 1.5 2-1 3.5-1.5 5.5-1.5v9c-2 0-3.5.5-5.5 1.5-2-1-3.5-1.5-5.5-1.5Z" /><path d="M8 5v9" /></>,
  flag: <><path d="M3 2.5v11" /><path d="M3 3.5h8l-1.5 2.5L11 8.5H3" /></>,
  cpu: <><rect x="5" y="5" width="6" height="6" rx="1" /><path d="M6.5 2v3M9.5 2v3M6.5 11v3M9.5 11v3M2 6.5h3M2 9.5h3M11 6.5h3M11 9.5h3" /></>,
}

function RowIcon({ name, size = 15 }: { name: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ICONS[name] ?? ICONS.doc}
    </svg>
  )
}

function CollapsePanel({ title, icon, defaultOpen = true, children }: { title: string; icon?: string; defaultOpen?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <div className={styles.collapsePanel}>
      <div className={styles.collapseHeader} onClick={() => setOpen(!open)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(!open) } }}>
        <span className={styles.collapseTitle}>
          {icon && <span className={styles.collapseIcon}><RowIcon name={icon} size={14} /></span>}
          {title}
        </span>
        <span className={`${styles.collapseArrow} ${open ? styles.collapseArrowOpen : ''}`}>
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
            <path d="M4.5 3L7.5 6L4.5 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
      </div>
      <div className={`${styles.collapseContent} ${open ? styles.collapseContentOpen : ''}`}>{children}</div>
    </div>
  )
}

export function SingleAgentPlanner({
  agent,
  persona,
  setPersona,
  model,
  modelOptions,
  onModelChange,
  temperature,
  onTemperatureChange,
  contextLimit,
  onContextLimitChange,
  config,
  onConfigChange,
  openingConfig,
  onOpeningChange,
}: Props) {
  const [modelOpen, setModelOpen] = useState(false)
  const [knowledgeModalOpen, setKnowledgeModalOpen] = useState(false)
  const [knowledgeModalType, setKnowledgeModalType] = useState<KnowledgeBaseType | undefined>(undefined)
  const openKnowledgeModal = useCallback((type?: KnowledgeBaseType) => {
    setKnowledgeModalType(type)
    setKnowledgeModalOpen(true)
  }, [])
  const [workflowModalOpen, setWorkflowModalOpen] = useState(false)
  const [pluginModalOpen, setPluginModalOpen] = useState(false)
  const [variableModalOpen, setVariableModalOpen] = useState(false)
  const { plugins, fileBoxEnabled, longMemoryEnabled, variables, databases } = config

  const updateConfig = useCallback(
    (patch: Partial<PlannerConfig>) => onConfigChange({ ...config, ...patch }),
    [config, onConfigChange],
  )
  return (
    <>
      <div className={styles.col} style={{ flex: '0 0 340px', minWidth: 280 }}>
        <div className={styles.colHeader}>
          <h3 className={styles.colTitle}>人设与回复逻辑</h3>
          <div className={styles.colToolbar}>
            <button className={styles.toolbarBtn} title="编辑">
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                <path d="M2 10.5V12H3.5L10.35 5.15L8.85 3.65L2 10.5Z" fill="currentColor" />
                <path d="M11.5 2.5L11.3 2.3C11.1 2.1 10.9 2 10.7 2C10.5 2 10.3 2.1 10.1 2.3L9.15 3.25L10.75 4.85L11.7 3.9C12.1 3.5 12.1 2.9 11.7 2.5H11.5Z" fill="currentColor" />
              </svg>
            </button>
            <button className={styles.toolbarBtn} title="清空">
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                <path d="M2 4H12M5 4V2.5C5 2.22386 5.22386 2 5.5 2H8.5C8.77614 2 9 2.22386 9 2.5V4M11 4V12C11 12.5523 10.5523 13 10 13H4C3.44772 13 3 12.5523 3 12V4H11Z" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
            <button className={styles.toolbarBtn} title="格式刷">
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                <path d="M2 12L5 9L9 13L6.5 13.5L2 12Z" fill="currentColor" opacity="0.3" />
                <rect x="3" y="1" width="8" height="8" rx="1" transform="rotate(-45 7 5)" stroke="currentColor" strokeWidth="1.2" fill="none" />
              </svg>
            </button>
            <button className={styles.toolbarBtn} title="收藏">
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                <path d="M7 1L9 5.5L14 6L10.5 9.5L11.5 14.5L7 12L2.5 14.5L3.5 9.5L0 6L5 5.5L7 1Z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
              </svg>
            </button>
          </div>
        </div>
        <div className={styles.colBody}>
          <textarea
            className={styles.panelTextarea}
            placeholder={`例如：\n你是一个专业的客服助手，名叫${agent.name}。你需要：\n1. 始终保持礼貌和耐心\n2. 用简洁清晰的语言回复\n3. 遇到无法解决的问题时，引导用户提供更多信息`}
            value={persona}
            onChange={(e) => setPersona(e.target.value)}
            rows={20}
            style={{ height: '100%', minHeight: 300 }}
          />
          <span className={styles.charCount}>{persona.length} 字</span>
        </div>
      </div>

      <div className={styles.col} style={{ flex: '0 0 340px', minWidth: 280 }}>
        <div className={styles.colHeader}>
          <h3 className={styles.colTitle}>编排</h3>
        </div>
        <div className={styles.colBody}>
          <CollapsePanel title="模型设置" icon="settings">
            <div className={plannerStyles.modelSelector}>
              <div
                className={plannerStyles.modelTrigger}
                onClick={() => setModelOpen((v) => !v)}
              >
                <span className={plannerStyles.modelIcon}><RowIcon name="cpu" size={14} /></span>
                <span className={plannerStyles.modelName}>{modelOptions.find(m => m.value === model)?.label ?? model}</span>
                <span className={`${plannerStyles.modelArrow} ${modelOpen ? plannerStyles.modelArrowOpen : ''}`}>
                  <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                    <path d="M2.5 3.5L5 6.5L7.5 3.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </span>
              </div>
              {modelOpen && (
                <div className={plannerStyles.modelDropdown}>
                  {modelOptions.map((m) => (
                    <button
                      key={m.value}
                      className={`${plannerStyles.modelOption} ${m.value === model ? plannerStyles.modelOptionActive : ''}`}
                      onClick={() => {
                        onModelChange(m.value)
                        setModelOpen(false)
                      }}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className={styles.configRow}>
              <div className={styles.configRowInfo}>
                <span className={styles.configRowIcon}><RowIcon name="temperature" /></span>
                <div className={styles.configRowText}>
                  <span className={styles.configRowName}>Temperature</span>
                  <span className={styles.configRowDesc}>随机性越高越发散</span>
                </div>
              </div>
              <div className={styles.configRowRight}>
                <div className={styles.paramControl}>
                <input
                  className={styles.paramRange}
                  type="range"
                  min={0}
                  max={2}
                  step={0.1}
                  value={temperature}
                  onChange={(event) => onTemperatureChange(Number(event.target.value))}
                />
                <input
                  className={styles.paramNumber}
                  type="number"
                  min={0}
                  max={2}
                  step={0.1}
                  value={temperature}
                  onChange={(event) => {
                    const next = Math.min(2, Math.max(0, Number(event.target.value) || 0))
                    onTemperatureChange(Number(next.toFixed(1)))
                  }}
                />
                </div>
              </div>
            </div>
            <div className={styles.configRow}>
              <div className={styles.configRowInfo}>
                <span className={styles.configRowIcon}><RowIcon name="chat" /></span>
                <div className={styles.configRowText}>
                  <span className={styles.configRowName}>上下文轮数</span>
                  <span className={styles.configRowDesc}>携带历史消息条数</span>
                </div>
              </div>
              <div className={styles.configRowRight}>
                <div className={styles.paramControl}>
                <select
                  className={styles.paramSelect}
                  value={contextLimit}
                  onChange={(event) => onContextLimitChange(Number(event.target.value))}
                >
                  <option value={0}>不携带</option>
                  <option value={5}>5 条</option>
                  <option value={10}>10 条</option>
                  <option value={20}>20 条</option>
                  <option value={50}>50 条</option>
                  <option value={100}>100 条</option>
                </select>
                </div>
              </div>
            </div>
          </CollapsePanel>

          <CollapsePanel title="技能" icon="puzzle">
            <div className={styles.configRow}>
              <div className={styles.configRowInfo}>
                <span className={styles.configRowIcon}><RowIcon name="puzzle" /></span>
                <div className={styles.configRowText}>
                  <span className={styles.configRowName}>插件</span>
                  <span className={styles.configRowDesc}>添加 AI 能力插件</span>
                </div>
              </div>
              <div className={styles.configRowRight}>
                {plugins.length > 0 && (
                  <span className={styles.configRowCount}>{plugins.length} 个插件</span>
                )}
                <button className={styles.addBtn} aria-label="添加插件" onClick={() => setPluginModalOpen(true)}>
                  <span>+</span>
                </button>
              </div>
            </div>
            <div className={styles.configRow}>
            <div className={styles.configRowInfo}>
              <span className={styles.configRowIcon}><RowIcon name="flow" /></span>
              <div className={styles.configRowText}>
                <span className={styles.configRowName}>工作流</span>
                <span className={styles.configRowDesc}>配置对话流程</span>
              </div>
            </div>
            <div className={styles.configRowRight}>
              <WorkflowTags
                ids={config.workflows}
                onRemove={(id) => updateConfig({ workflows: config.workflows.filter(w => w !== id) })}
                onAdd={() => setWorkflowModalOpen(true)}
              />
            </div>
          </div>
          </CollapsePanel>

          <CollapsePanel title="知识" icon="book">
            <div className={styles.configRow}>
              <div className={styles.configRowInfo}>
                <span className={`${styles.configRowIcon} ${styles.toneIndigo}`}><RowIcon name="doc" /></span>
                <div className={styles.configRowText}>
                  <span className={styles.configRowName}>文本知识库</span>
                  <span className={styles.configRowDesc}>基于文档内容的语义检索</span>
                </div>
              </div>
              <div className={styles.configRowRight}>
                <DatabaseTags
                  ids={databases}
                  kbType="TEXT"
                  onRemove={(id) => updateConfig({ databases: databases.filter(d => d !== id) })}
                  onAdd={() => openKnowledgeModal('TEXT')}
                />
              </div>
            </div>
            <div className={styles.configRow}>
              <div className={styles.configRowInfo}>
                <span className={`${styles.configRowIcon} ${styles.toneTeal}`}><RowIcon name="grid" /></span>
                <div className={styles.configRowText}>
                  <span className={styles.configRowName}>表格知识库</span>
                  <span className={styles.configRowDesc}>按行列结构化的数据检索</span>
                </div>
              </div>
              <div className={styles.configRowRight}>
                <DatabaseTags
                  ids={databases}
                  kbType="TABLE"
                  onRemove={(id) => updateConfig({ databases: databases.filter(d => d !== id) })}
                  onAdd={() => openKnowledgeModal('TABLE')}
                />
              </div>
            </div>
            <div className={styles.configRow}>
              <div className={styles.configRowInfo}>
                <span className={`${styles.configRowIcon} ${styles.toneAmber}`}><RowIcon name="image" /></span>
                <div className={styles.configRowText}>
                  <span className={styles.configRowName}>照片知识库</span>
                  <span className={styles.configRowDesc}>图片内容的图文检索</span>
                </div>
              </div>
              <div className={styles.configRowRight}>
                <DatabaseTags
                  ids={databases}
                  kbType="IMAGE"
                  onRemove={(id) => updateConfig({ databases: databases.filter(d => d !== id) })}
                  onAdd={() => openKnowledgeModal('IMAGE')}
                />
              </div>
            </div>
          </CollapsePanel>

          <CollapsePanel title="记忆" icon="memory">
            <div className={styles.configRow}>
              <div className={styles.configRowInfo}>
                <span className={styles.configRowIcon}><RowIcon name="braces" /></span>
                <div className={styles.configRowText}>
                  <span className={styles.configRowName}>变量</span>
                  <span className={styles.configRowDesc}>在对话中可引用的自定义变量</span>
                </div>
              </div>
              <div className={styles.configRowRight}>
                {variables.length > 0 && (
                  <span
                    className={styles.configRowCount}
                    title={variables.map((v) => v.name).join('、')}
                  >
                    {variables.length} 个变量
                  </span>
                )}
                <button
                  className={styles.addBtn}
                  aria-label="添加变量"
                  onClick={() => setVariableModalOpen(true)}
                >
                  <span>+</span>
                </button>
              </div>
            </div>
            <div className={styles.configRow}>
              <div className={styles.configRowInfo}>
                <span className={styles.configRowIcon}><RowIcon name="memory" /></span>
                <div className={styles.configRowText}>
                  <span className={styles.configRowName}>长期记忆</span>
                  <span className={styles.configRowDesc}>超出上下文的历史消息将自动摘要，跨轮次保留上下文</span>
                </div>
              </div>
              <div className={styles.configRowRight}>
                <label className={styles.toggleSwitch}>
                  <input
                    type="checkbox"
                    checked={longMemoryEnabled}
                    onChange={(e) => updateConfig({ longMemoryEnabled: e.target.checked })}
                  />
                  <span className={styles.toggleSlider} />
                </label>
              </div>
            </div>
          </CollapsePanel>

          <CollapsePanel title="文件盒子" icon="folder">
            <div className={styles.configRow}>
              <div className={styles.configRowInfo}>
                <span className={styles.configRowIcon}><RowIcon name="folder" /></span>
                <div className={styles.configRowText}>
                  <span className={styles.configRowName}>文件盒子</span>
                  <span className={styles.configRowDesc}>允许上传文件进行处理</span>
                </div>
              </div>
              <div className={styles.configRowRight}>
                <label className={styles.toggleSwitch}>
                  <input
                    type="checkbox"
                    checked={fileBoxEnabled}
                    onChange={(e) => updateConfig({ fileBoxEnabled: e.target.checked })}
                  />
                  <span className={styles.toggleSlider} />
                </label>
              </div>
            </div>
          </CollapsePanel>

          <CollapsePanel title="对话体验" icon="message">
            <OpeningMessageEditor
              agentName={agent.name}
              config={openingConfig}
              onChange={onOpeningChange}
              defaultOpen={!!openingConfig.openingMessage}
            />
          </CollapsePanel>
        </div>
      </div>

      <div className={styles.col} style={{ flex: 1, minWidth: 320 }}>
        <div className={styles.colHeader}>
          <h3 className={styles.colTitle}>预览与调试</h3>
        </div>
        <div className={styles.colBody} style={{ padding: 0, display: 'flex', flexDirection: 'column' }}>
          <PreviewChat
            agentId={agent.id}
            agentName={agent.name}
            avatar={agent.avatar}
            persona={persona}
            model={model}
            temperature={temperature}
            openingConfig={openingConfig}
            knowledgeBaseId={databases[0]}
          />
        </div>
      </div>
      <WorkflowSelectModal
        visible={workflowModalOpen}
        onClose={() => setWorkflowModalOpen(false)}
        selectedIds={config.workflows}
        onRemove={(id) => updateConfig({ workflows: config.workflows.filter(w => w !== id) })}
        onSelect={(wf) => {
          if (!config.workflows.includes(wf.id)) {
            updateConfig({ workflows: [...config.workflows, wf.id] })
          }
        }}
      />
      <AddPluginModal
        visible={pluginModalOpen}
        onClose={() => setPluginModalOpen(false)}
        selectedIds={config.plugins}
        onSelect={(selectedPlugins: IPlugin[]) => {
          updateConfig({ plugins: selectedPlugins.map((p) => p.id) })
        }}
      />
      <VariableModal
        visible={variableModalOpen}
        variables={variables}
        onClose={() => setVariableModalOpen(false)}
        onSave={(next) => updateConfig({ variables: next })}
      />
      <KnowledgeSelectModal
        visible={knowledgeModalOpen}
        kbType={knowledgeModalType}
        onClose={() => setKnowledgeModalOpen(false)}
        selectedIds={config.databases}
        onRemove={(id) => updateConfig({ databases: config.databases.filter(d => d !== id) })}
        onSelect={(kb) => {
          if (!config.databases.includes(kb.id)) {
            onConfigChange({ ...config, databases: [...config.databases, kb.id] })
          }
        }}
      />
    </>
  )
}
