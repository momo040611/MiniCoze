// 设置页 — 模型服务 / 模型管理区
//
// 后端 ModelProviderController + WorkspaceModelController 的前端接线。
// 用户在这里配置自己的模型服务与模型；配置好的模型会出现在 Agent 配置页的
// 模型下拉里。「系统默认（DeepSeek）」是内置项，不在此处管理。
import { useCallback, useEffect, useState } from 'react';
import {
  Button,
  Empty,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Spin,
  Switch,
  Table,
  Tag,
  Tooltip,
  message,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  ApiOutlined,
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
  ReloadOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import {
  createModelProvider,
  createWorkspaceModel,
  deleteModelProvider,
  deleteWorkspaceModel,
  getModelReferences,
  listModelProviders,
  listWorkspaceModels,
  setDefaultWorkspaceModel,
  syncProviderModels,
  testModelProvider,
  updateModelProvider,
  updateWorkspaceModel,
  type ModelConnectionStatus,
  type ModelProvider,
  type ModelProviderType,
  type WorkspaceModelInfo,
} from '../../api/model-management';
import { listCredentials, type WorkspaceCredential } from '../../api/settings';
import styles from './index.module.css';

const PROVIDER_TYPES: Array<{ value: ModelProviderType; label: string }> = [
  { value: 'OPENAI_COMPATIBLE', label: 'OpenAI Compatible（通用 /models）' },
  { value: 'OPENAI', label: 'OpenAI' },
  { value: 'DEEPSEEK', label: 'DeepSeek' },
  { value: 'ANTHROPIC', label: 'Anthropic' },
  { value: 'GEMINI', label: 'Gemini' },
];

const CONNECTION_LABELS: Record<ModelConnectionStatus, string> = {
  UNTESTED: '未测试',
  AVAILABLE: '可用',
  UNAVAILABLE: '不可用',
};

const CONNECTION_COLORS: Record<ModelConnectionStatus, string> = {
  UNTESTED: 'default',
  AVAILABLE: 'green',
  UNAVAILABLE: 'red',
};

function errorMessage(err: unknown): string {
  return err instanceof Error && err.message ? err.message : '操作失败';
}

function formatDateTime(value: string | null): string {
  return value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '—';
}

interface ProviderFormState {
  name: string;
  providerType: ModelProviderType;
  baseUrl: string;
  credentialId: string;
  enabled: boolean;
}

interface ModelFormState {
  providerId: string;
  modelId: string;
  displayName: string;
  enabled: boolean;
  contextWindow?: number;
  maxOutputTokens?: number;
}

function emptyProviderForm(): ProviderFormState {
  return {
    name: '',
    providerType: 'OPENAI_COMPATIBLE',
    baseUrl: '',
    credentialId: '',
    enabled: true,
  };
}

function emptyModelForm(providers: ModelProvider[]): ModelFormState {
  return {
    providerId: providers[0]?.id ?? '',
    modelId: '',
    displayName: '',
    enabled: true,
  };
}

export function ModelManagementSection() {
  const [providers, setProviders] = useState<ModelProvider[]>([]);
  const [models, setModels] = useState<WorkspaceModelInfo[]>([]);
  const [credentials, setCredentials] = useState<WorkspaceCredential[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // null 表示弹窗关闭；非 null 时即为表单内容。
  const [providerForm, setProviderForm] = useState<ProviderFormState | null>(null);
  const [modelForm, setModelForm] = useState<ModelFormState | null>(null);
  const [editingProviderId, setEditingProviderId] = useState<string | null>(null);
  const [editingModelId, setEditingModelId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [providerList, modelList, credentialList] = await Promise.all([
        listModelProviders(),
        listWorkspaceModels(),
        listCredentials(),
      ]);
      setProviders(providerList);
      setModels(modelList);
      setCredentials(credentialList);
    } catch (err) {
      message.error(`加载模型配置失败：${errorMessage(err)}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const withBusy = useCallback(async (key: string, task: () => Promise<void>) => {
    setBusyKey(key);
    try {
      await task();
    } finally {
      setBusyKey(null);
    }
  }, []);

  // ── Provider 操作 ──

  const openProviderModal = useCallback((provider?: ModelProvider) => {
    setEditingProviderId(provider?.id ?? null);
    setProviderForm(
      provider
        ? {
            name: provider.name,
            providerType: provider.providerType,
            baseUrl: provider.baseUrl,
            credentialId: provider.credentialId,
            enabled: provider.enabled,
          }
        : emptyProviderForm(),
    );
  }, []);

  const handleSaveProvider = useCallback(async () => {
    if (!providerForm) return;
    if (!providerForm.name.trim() || !providerForm.baseUrl.trim() || !providerForm.credentialId) {
      message.warning('请填写名称、服务地址并选择密钥');
      return;
    }
    setSubmitting(true);
    try {
      const payload = {
        name: providerForm.name.trim(),
        providerType: providerForm.providerType,
        baseUrl: providerForm.baseUrl.trim(),
        credentialId: providerForm.credentialId,
        enabled: providerForm.enabled,
      };
      if (editingProviderId) {
        await updateModelProvider(editingProviderId, payload);
        message.success('模型服务已更新');
      } else {
        await createModelProvider(payload);
        message.success('模型服务已创建');
      }
      setProviderForm(null);
      await load();
    } catch (err) {
      message.error(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }, [providerForm, editingProviderId, load]);

  const handleTestProvider = useCallback(
    (providerId: string) =>
      withBusy(`test-${providerId}`, async () => {
        try {
          const result = await testModelProvider(providerId);
          if (result.connectionStatus === 'AVAILABLE') {
            message.success('连接成功');
          } else {
            message.error(`连接失败：${result.lastTestMessage ?? '未知原因'}`);
          }
          await load();
        } catch (err) {
          message.error(`测试失败：${errorMessage(err)}`);
        }
      }),
    [load, withBusy],
  );

  const handleSyncModels = useCallback(
    (providerId: string) =>
      withBusy(`sync-${providerId}`, async () => {
        try {
          const synced = await syncProviderModels(providerId);
          message.success(`已同步 ${synced.length} 个模型`);
          await load();
        } catch (err) {
          message.error(`同步失败：${errorMessage(err)}`);
        }
      }),
    [load, withBusy],
  );

  const handleDeleteProvider = useCallback(
    async (providerId: string) => {
      try {
        await deleteModelProvider(providerId);
        message.success('模型服务已删除');
        await load();
      } catch (err) {
        message.error(errorMessage(err));
      }
    },
    [load],
  );

  const handleToggleProvider = useCallback(
    async (providerId: string, enabled: boolean) => {
      try {
        if (!enabled) {
          const affected = models.filter(
            (m) => m.providerId === providerId && m.enabled,
          ).length;
          if (affected > 0) {
            message.warning(
              `该服务下仍有 ${affected} 个启用中的模型，停用后引用它们的 Agent 将无法运行。`,
              6,
            );
          }
        }
        await updateModelProvider(providerId, { enabled });
        await load();
      } catch (err) {
        message.error(errorMessage(err));
      }
    },
    [load, models],
  );

  // ── 模型操作 ──

  const openModelModal = useCallback(
    (model?: WorkspaceModelInfo) => {
      setEditingModelId(model?.id ?? null);
      setModelForm(
        model
          ? {
              providerId: model.providerId,
              modelId: model.modelId,
              displayName: model.displayName,
              enabled: model.enabled,
              contextWindow: model.contextWindow ?? undefined,
              maxOutputTokens: model.maxOutputTokens ?? undefined,
            }
          : emptyModelForm(providers),
      );
    },
    [providers],
  );

  const handleSaveModel = useCallback(async () => {
    if (!modelForm) return;
    if (!modelForm.providerId || !modelForm.modelId.trim() || !modelForm.displayName.trim()) {
      message.warning('请选择模型服务并填写模型 ID 与显示名称');
      return;
    }
    setSubmitting(true);
    try {
      const payload = {
        modelId: modelForm.modelId.trim(),
        displayName: modelForm.displayName.trim(),
        enabled: modelForm.enabled,
        contextWindow: modelForm.contextWindow,
        maxOutputTokens: modelForm.maxOutputTokens,
      };
      if (editingModelId) {
        await updateWorkspaceModel(editingModelId, payload);
        message.success('模型已更新');
      } else {
        await createWorkspaceModel({ ...payload, providerId: modelForm.providerId });
        message.success('模型已创建');
      }
      setModelForm(null);
      await load();
    } catch (err) {
      message.error(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }, [modelForm, editingModelId, load]);

  const handleSetDefault = useCallback(
    async (modelId: string) => {
      try {
        await setDefaultWorkspaceModel(modelId);
        message.success('已设为工作区默认模型');
        await load();
      } catch (err) {
        message.error(errorMessage(err));
      }
    },
    [load],
  );

  const handleToggleModel = useCallback(
    async (modelId: string, enabled: boolean) => {
      try {
        if (!enabled) {
          // 运行时会拒绝停用模型（ensureSelectableModel），先提示影响范围再执行。
          const refs = await getModelReferences(modelId);
          const used = refs.agents.length + refs.workflowNodes.length;
          if (used > 0 || refs.isDefault) {
            message.warning(
              `该模型仍被 ${used} 处引用${refs.isDefault ? '，且是工作区默认模型' : ''}；停用后相关 Agent / 工作流将无法运行。`,
              6,
            );
          }
        }
        await updateWorkspaceModel(modelId, { enabled });
        await load();
      } catch (err) {
        message.error(errorMessage(err));
      }
    },
    [load],
  );

  const handleDeleteModel = useCallback(
    async (modelId: string) => {
      try {
        // 先查引用，给出可操作的提示，而不是让后端抛一个笼统的 400。
        const refs = await getModelReferences(modelId);
        const blockers: string[] = [];
        if (refs.isDefault) blockers.push('当前是工作区默认模型');
        if (refs.agents.length > 0) {
          const names = refs.agents.slice(0, 3).map((a) => a.name).join('、');
          blockers.push(`被 ${refs.agents.length} 个 Agent 引用（${names}${refs.agents.length > 3 ? ' 等' : ''}）`);
        }
        if (refs.workflowNodes.length > 0) {
          blockers.push(`被 ${refs.workflowNodes.length} 个工作流节点引用`);
        }
        if (blockers.length > 0) {
          message.error(`无法删除：${blockers.join('；')}。请先改为其他模型或解除引用。`);
          return;
        }
        await deleteWorkspaceModel(modelId);
        message.success('模型已删除');
        await load();
      } catch (err) {
        message.error(errorMessage(err));
      }
    },
    [load],
  );

  const providerColumns: ColumnsType<ModelProvider> = [
    {
      title: '名称',
      dataIndex: 'name',
      key: 'name',
      render: (value: string, record) => (
        <Space size={6}>
          <ApiOutlined style={{ color: '#1d4ed8' }} />
          <span style={{ fontWeight: 500 }}>{value}</span>
          <Tag color={record.enabled ? 'green' : 'default'}>
            {record.enabled ? '已启用' : '已停用'}
          </Tag>
        </Space>
      ),
    },
    {
      title: '类型',
      dataIndex: 'providerType',
      key: 'providerType',
      width: 170,
      render: (value: ModelProviderType) =>
        PROVIDER_TYPES.find((t) => t.value === value)?.label ?? value,
    },
    {
      title: '服务地址',
      dataIndex: 'baseUrl',
      key: 'baseUrl',
      ellipsis: true,
      render: (value: string) => <code style={{ fontSize: 12 }}>{value}</code>,
    },
    {
      title: '连接状态',
      key: 'connection',
      width: 130,
      render: (_, record) => (
        <Tooltip title={record.lastTestMessage ?? undefined}>
          <Tag color={CONNECTION_COLORS[record.connectionStatus]}>
            {CONNECTION_LABELS[record.connectionStatus]}
          </Tag>
        </Tooltip>
      ),
    },
    {
      title: '最近测试',
      dataIndex: 'lastTestedAt',
      key: 'lastTestedAt',
      width: 165,
      render: (value: string | null) => formatDateTime(value),
    },
    {
      title: '操作',
      key: 'actions',
      width: 190,
      render: (_, record) => (
        <Space size={2}>
          <Tooltip title="测试连接">
            <Button
              type="text"
              size="small"
              icon={<ThunderboltOutlined />}
              loading={busyKey === `test-${record.id}`}
              onClick={() => void handleTestProvider(record.id)}
            />
          </Tooltip>
          <Tooltip title="同步可用模型">
            <Button
              type="text"
              size="small"
              icon={<ReloadOutlined />}
              loading={busyKey === `sync-${record.id}`}
              onClick={() => void handleSyncModels(record.id)}
            />
          </Tooltip>
          <Tooltip title={record.enabled ? '停用' : '启用'}>
            <Switch
              size="small"
              checked={record.enabled}
              onChange={(checked) => void handleToggleProvider(record.id, checked)}
            />
          </Tooltip>
          <Tooltip title="编辑">
            <Button
              type="text"
              size="small"
              icon={<EditOutlined />}
              onClick={() => openProviderModal(record)}
            />
          </Tooltip>
          <Popconfirm
            title="确认删除"
            description="删除后该服务下的模型将无法运行，确定删除吗？"
            onConfirm={() => void handleDeleteProvider(record.id)}
            okText="删除"
            cancelText="取消"
            okButtonProps={{ danger: true }}
          >
            <Button type="text" danger size="small" icon={<DeleteOutlined />} />
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const modelColumns: ColumnsType<WorkspaceModelInfo> = [
    {
      title: '显示名称',
      dataIndex: 'displayName',
      key: 'displayName',
      render: (value: string, record) => (
        <Space size={6}>
          <span style={{ fontWeight: 500 }}>{value}</span>
          {record.isDefault && <Tag color="blue">工作区默认</Tag>}
          {!record.enabled && <Tag color="default">已停用</Tag>}
        </Space>
      ),
    },
    {
      title: '模型 ID',
      dataIndex: 'modelId',
      key: 'modelId',
      ellipsis: true,
      render: (value: string) => <code style={{ fontSize: 12, color: '#64748b' }}>{value}</code>,
    },
    {
      title: '所属服务',
      dataIndex: 'providerId',
      key: 'providerId',
      width: 160,
      render: (value: string) =>
        providers.find((p) => p.id === value)?.name ?? '未知服务',
    },
    {
      title: '上下文窗口',
      dataIndex: 'contextWindow',
      key: 'contextWindow',
      width: 120,
      render: (value: number | null) => (value ? value.toLocaleString() : '—'),
    },
    {
      title: '操作',
      key: 'actions',
      width: 210,
      render: (_, record) => (
        <Space size={2}>
          {!record.isDefault && (
            <Tooltip title="设为工作区默认">
              <Button type="text" size="small" onClick={() => void handleSetDefault(record.id)}>
                设默认
              </Button>
            </Tooltip>
          )}
          <Tooltip title={record.enabled ? '停用' : '启用'}>
            <Switch
              size="small"
              checked={record.enabled}
              onChange={(checked) => void handleToggleModel(record.id, checked)}
            />
          </Tooltip>
          <Tooltip title="编辑">
            <Button
              type="text"
              size="small"
              icon={<EditOutlined />}
              onClick={() => openModelModal(record)}
            />
          </Tooltip>
          <Popconfirm
            title="确认删除"
            description="将先检查该模型是否仍被 Agent 或工作流引用。"
            onConfirm={() => void handleDeleteModel(record.id)}
            okText="删除"
            cancelText="取消"
            okButtonProps={{ danger: true }}
          >
            <Button type="text" danger size="small" icon={<DeleteOutlined />} />
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <section id="model-management" className={styles.modelSection}>
      <div className={styles.sectionHeader}>
        <div>
          <h2 className={styles.sectionTitle}>模型管理</h2>
          <p className={styles.sectionDesc}>
            配置自己的模型服务与模型。添加后可在智能体的「模型设置」下拉中选择；
            不选择时使用系统内置的 DeepSeek 默认模型。
          </p>
        </div>
        <Space>
          <Button icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>
            刷新
          </Button>
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => openProviderModal()}
          >
            新建模型服务
          </Button>
          <Button icon={<PlusOutlined />} onClick={() => openModelModal()} disabled={providers.length === 0}>
            新建模型
          </Button>
        </Space>
      </div>

      {loading ? (
        <div style={{ textAlign: 'center', padding: 32 }}>
          <Spin />
        </div>
      ) : (
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          <div className={styles.tablePanel}>
            <h3 className={styles.tableTitle}>模型服务（Provider）</h3>
            {providers.length === 0 ? (
              <Empty
                description="暂无模型服务，先在上方「新建密钥」创建凭证，再新建模型服务"
                image={Empty.PRESENTED_IMAGE_SIMPLE}
              />
            ) : (
              <Table<ModelProvider>
                rowKey="id"
                columns={providerColumns}
                dataSource={providers}
                pagination={false}
                size="middle"
                scroll={{ x: 900 }}
              />
            )}
          </div>

          <div className={styles.tablePanel}>
            <h3 className={styles.tableTitle}>可用模型</h3>
            {models.length === 0 ? (
              <Empty
                description="暂无模型，可点击「同步可用模型」自动拉取，或手动新建"
                image={Empty.PRESENTED_IMAGE_SIMPLE}
              />
            ) : (
              <Table<WorkspaceModelInfo>
                rowKey="id"
                columns={modelColumns}
                dataSource={models}
                pagination={false}
                size="middle"
                scroll={{ x: 860 }}
              />
            )}
          </div>
        </Space>
      )}

      <Modal
        title={editingProviderId ? '编辑模型服务' : '新建模型服务'}
        open={providerForm !== null}
        onCancel={() => setProviderForm(null)}
        footer={null}
        destroyOnClose
      >
        {providerForm && (
          <div className={styles.createForm}>
            <div className={styles.formItem}>
              <label className={styles.formLabel}>名称</label>
              <Input
                value={providerForm.name}
                onChange={(e) => setProviderForm({ ...providerForm, name: e.target.value })}
                placeholder="例如：本地 vLLM 服务"
                maxLength={100}
              />
            </div>
            <div className={styles.formItem}>
              <label className={styles.formLabel}>服务类型</label>
              <Select
                value={providerForm.providerType}
                options={PROVIDER_TYPES}
                onChange={(value) => setProviderForm({ ...providerForm, providerType: value })}
                style={{ width: '100%' }}
              />
            </div>
            <div className={styles.formItem}>
              <label className={styles.formLabel}>服务地址（Base URL）</label>
              <Input
                value={providerForm.baseUrl}
                onChange={(e) => setProviderForm({ ...providerForm, baseUrl: e.target.value })}
                placeholder="例如：http://127.0.0.1:8000/v1"
                maxLength={500}
              />
            </div>
            <div className={styles.formItem}>
              <label className={styles.formLabel}>认证密钥</label>
              <Select
                value={providerForm.credentialId || undefined}
                options={credentials.map((c) => ({ value: c.id, label: c.name }))}
                onChange={(value) => setProviderForm({ ...providerForm, credentialId: value })}
                placeholder={credentials.length === 0 ? '请先到上方「密钥管理」新建密钥' : '选择工作区密钥'}
                style={{ width: '100%' }}
              />
            </div>
            <div className={styles.formItem}>
              <label className={styles.formLabel}>启用</label>
              <Switch
                checked={providerForm.enabled}
                onChange={(checked) => setProviderForm({ ...providerForm, enabled: checked })}
              />
            </div>
            <div className={styles.formActions}>
              <Button onClick={() => setProviderForm(null)}>取消</Button>
              <Button type="primary" loading={submitting} onClick={() => void handleSaveProvider()}>
                保存
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        title={editingModelId ? '编辑模型' : '新建模型'}
        open={modelForm !== null}
        onCancel={() => setModelForm(null)}
        footer={null}
        destroyOnClose
      >
        {modelForm && (
          <div className={styles.createForm}>
            <div className={styles.formItem}>
              <label className={styles.formLabel}>所属模型服务</label>
              <Select
                value={modelForm.providerId || undefined}
                options={providers.map((p) => ({ value: p.id, label: p.name }))}
                onChange={(value) => setModelForm({ ...modelForm, providerId: value })}
                disabled={editingModelId !== null}
                placeholder="选择模型服务"
                style={{ width: '100%' }}
              />
            </div>
            <div className={styles.formItem}>
              <label className={styles.formLabel}>模型 ID（调用时传给服务方的名称）</label>
              <Input
                value={modelForm.modelId}
                onChange={(e) => setModelForm({ ...modelForm, modelId: e.target.value })}
                placeholder="例如：qwen2.5-72b-instruct"
                maxLength={120}
                disabled={editingModelId !== null}
              />
            </div>
            <div className={styles.formItem}>
              <label className={styles.formLabel}>显示名称</label>
              <Input
                value={modelForm.displayName}
                onChange={(e) => setModelForm({ ...modelForm, displayName: e.target.value })}
                placeholder="展示在智能体模型下拉中的名称"
                maxLength={120}
              />
            </div>
            <div className={styles.formItem}>
              <label className={styles.formLabel}>上下文窗口（可选）</label>
              <InputNumber
                value={modelForm.contextWindow}
                onChange={(value) => setModelForm({ ...modelForm, contextWindow: value ?? undefined })}
                min={1}
                style={{ width: '100%' }}
                placeholder="例如：128000"
              />
            </div>
            <div className={styles.formItem}>
              <label className={styles.formLabel}>最大输出 Token（可选）</label>
              <InputNumber
                value={modelForm.maxOutputTokens}
                onChange={(value) => setModelForm({ ...modelForm, maxOutputTokens: value ?? undefined })}
                min={1}
                style={{ width: '100%' }}
                placeholder="例如：4096"
              />
            </div>
            <div className={styles.formItem}>
              <label className={styles.formLabel}>启用</label>
              <Switch
                checked={modelForm.enabled}
                onChange={(checked) => setModelForm({ ...modelForm, enabled: checked })}
              />
            </div>
            <div className={styles.formActions}>
              <Button onClick={() => setModelForm(null)}>取消</Button>
              <Button type="primary" loading={submitting} onClick={() => void handleSaveModel()}>
                保存
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </section>
  );
}
