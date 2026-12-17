import { useEffect, useState } from 'react';
import { Button, Input, Modal, Select, Space, message } from 'antd';
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import type { AgentVariableConfig, AgentVariableType } from '../agent-detail/types';

interface Props {
  visible: boolean;
  variables: AgentVariableConfig[];
  onClose: () => void;
  onSave: (variables: AgentVariableConfig[]) => void;
}

const VARIABLE_NAME_PATTERN = /^[A-Za-z_\u4e00-\u9fa5][A-Za-z0-9_\u4e00-\u9fa5]*$/;

const TYPE_OPTIONS: Array<{ value: AgentVariableType; label: string }> = [
  { value: 'text', label: '文本' },
  { value: 'number', label: '数字' },
  { value: 'boolean', label: '布尔' },
];

interface EditableVariable {
  key: string;
  name: string;
  type: AgentVariableType;
  defaultValue: string;
  scope?: string;
  description?: string;
}

let rowSeed = 0;
function toEditable(variable: AgentVariableConfig): EditableVariable {
  rowSeed += 1;
  return {
    key: `var-${Date.now()}-${rowSeed}`,
    name: variable.name,
    type: variable.type,
    defaultValue: variable.defaultValue,
    scope: variable.scope,
    description: variable.description,
  };
}

let keySeed = 0;
function nextKey() {
  keySeed += 1;
  return `var-new-${Date.now()}-${keySeed}`;
}

export function VariableModal({ visible, variables, onClose, onSave }: Props) {
  const [rows, setRows] = useState<EditableVariable[]>([]);

  useEffect(() => {
    if (visible) {
      setRows(variables.map(toEditable));
    }
  }, [visible, variables]);

  const updateRow = (key: string, patch: Partial<EditableVariable>) => {
    setRows((current) =>
      current.map((row) => (row.key === key ? { ...row, ...patch } : row)),
    );
  };

  const addRow = () => {
    setRows((current) => [
      ...current,
      { key: nextKey(), name: '', type: 'text', defaultValue: '' },
    ]);
  };

  const removeRow = (key: string) => {
    setRows((current) => current.filter((row) => row.key !== key));
  };

  const handleOk = () => {
    const seen = new Set<string>();
    const next: AgentVariableConfig[] = [];
    for (const row of rows) {
      const name = row.name.trim();
      if (!name) {
        message.warning('变量名不能为空');
        return;
      }
      if (!VARIABLE_NAME_PATTERN.test(name)) {
        message.warning(`变量名「${name}」不合法：需以字母、中文或下划线开头，仅包含字母、数字、中文、下划线`);
        return;
      }
      if (seen.has(name)) {
        message.warning(`变量名重复：${name}`);
        return;
      }
      seen.add(name);
      next.push({
        name,
        type: row.type,
        defaultValue: row.defaultValue,
        ...(row.scope ? { scope: row.scope } : {}),
        ...(row.description ? { description: row.description } : {}),
      });
    }
    onSave(next);
    onClose();
  };

  return (
    <Modal
      open={visible}
      title="变量"
      onCancel={onClose}
      onOk={handleOk}
      okText="保存"
      cancelText="取消"
      width={720}
      destroyOnHidden
    >
      <p style={{ color: '#8c8c8c', marginTop: 0 }}>
        变量可在人设与回复逻辑中用 {'{{变量名}}'} 引用，运行时自动替换为默认值。
      </p>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {rows.length === 0 && (
          <div style={{ color: '#8c8c8c', padding: '12px 0' }}>暂无变量，点击下方按钮添加</div>
        )}
        {rows.map((row) => (
          <Space key={row.key} align="start" style={{ display: 'flex' }}>
            <Input
              placeholder="变量名"
              value={row.name}
              maxLength={50}
              onChange={(e) => updateRow(row.key, { name: e.target.value })}
              style={{ width: 180 }}
            />
            <Select<AgentVariableType>
              value={row.type}
              options={TYPE_OPTIONS}
              onChange={(type) => updateRow(row.key, { type })}
              style={{ width: 100 }}
            />
            <Input
              placeholder="默认值"
              value={row.defaultValue}
              maxLength={1000}
              onChange={(e) => updateRow(row.key, { defaultValue: e.target.value })}
              style={{ width: 260 }}
            />
            <Button
              type="text"
              danger
              icon={<DeleteOutlined />}
              aria-label="删除变量"
              onClick={() => removeRow(row.key)}
            />
          </Space>
        ))}
      </div>
      <Button
        type="dashed"
        icon={<PlusOutlined />}
        onClick={addRow}
        style={{ marginTop: 12, width: '100%' }}
      >
        添加变量
      </Button>
    </Modal>
  );
}
