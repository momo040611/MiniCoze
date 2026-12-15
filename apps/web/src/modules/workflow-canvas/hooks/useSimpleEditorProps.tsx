import { useEffect, useMemo, useRef, useSyncExternalStore, type MouseEvent as ReactMouseEvent } from 'react'
import { DeleteOutlined } from '@ant-design/icons'
import {
    WorkflowNodeRenderer,
    useNodeRender,
} from '@flowgram.ai/free-layout-editor'
import type {
    WorkflowNodeProps,
    FreeLayoutProps,
    WorkflowJSON,
    WorkflowNodeRegistry,
    WorkflowNodeEntity,
} from '@flowgram.ai/free-layout-editor'

import styles from './useSimpleEditorProps.module.css'

import {
    renderStartNode,
    renderEndNode,
    renderLLMNode,
    renderInputNode,
    renderOutputNode,
    renderConditionNode,
    renderPluginNode,
    renderKnowledgeNode,
    renderCodeNode,
    renderHttpNode,
    renderVariableNode,
    renderAnnotationNode,
    renderGenericNode,
} from '../nodeRenders'

import {
    DEFAULT_WORKFLOW_CANVAS_DATA,
    normalizeWorkflowCanvasData,
    saveWorkflowDraftRemote,
    type WorkflowCanvasData,
} from '../../../api/workflows'
import type { NodeValidationError } from '../utils/validateWorkflow'

let validationErrorSnapshot: Record<string, NodeValidationError[]> = {}
const validationErrorListeners = new Set<() => void>()

function setValidationErrorSnapshot(nextSnapshot: Record<string, NodeValidationError[]> = {}) {
    validationErrorSnapshot = nextSnapshot
    validationErrorListeners.forEach((listener) => listener())
}

function subscribeValidationErrors(listener: () => void) {
    validationErrorListeners.add(listener)
    return () => {
        validationErrorListeners.delete(listener)
    }
}

function getValidationErrorSnapshot() {
    return validationErrorSnapshot
}

function ErrorAwareNodeRenderer({
    node,
    onSelectNode,
    onNodeDeleted,
}: {
    node: WorkflowNodeEntity
    onSelectNode?: (node: WorkflowNodeEntity) => void
    onNodeDeleted?: (node: WorkflowNodeEntity) => void
}) {
    const { form, deleteNode, selected } = useNodeRender()
    const errorsByNodeId = useSyncExternalStore(
        subscribeValidationErrors,
        getValidationErrorSnapshot,
        getValidationErrorSnapshot,
    )
    const nodeJson = node.toJSON?.() as { id?: string } | undefined
    const nodeId = nodeJson?.id ?? String((node as unknown as { id?: string }).id ?? '')
    const nodeErrors = nodeId ? errorsByNodeId[nodeId] : undefined
    const hasError = Boolean(nodeErrors?.length)
    const isAnnotation = String(node.flowNodeType ?? '') === 'annotation'

    // 与 nodeRegistries 的 deleteDisable 保持一致：开始/结束节点不可删除。
    // 官方 useNodeRender().deleteNode 内部就是 node.dispose()，与 DELETE_NODES 快捷键等价，
    // 但不依赖「焦点必须落在 playground 根节点」这个被自定义渲染层破坏的条件。
    const nodeMeta = (
        node as unknown as { getNodeMeta?: () => { deleteDisable?: boolean } }
    ).getNodeMeta?.()
    const nodeType = String(node.flowNodeType ?? '')
    const canDelete =
        !nodeMeta?.deleteDisable && nodeType !== 'start' && nodeType !== 'end'

    const handleDelete = (event: ReactMouseEvent<HTMLButtonElement>) => {
        event.stopPropagation()
        event.preventDefault()

        if (String(node.flowNodeType ?? '') === 'start' || String(node.flowNodeType ?? '') === 'end') {
            return
        }

        // 删除后必须让外层清掉 selectedNode，否则配置面板会继续持有已销毁的节点实体。
        onNodeDeleted?.(node)
        deleteNode()
    }

    const deleteButton = canDelete ? (
        <button
            type="button"
            className={`${styles.nodeDeleteButton}${selected ? ` ${styles.nodeDeleteButtonVisible}` : ''}`}
            title="删除节点"
            aria-label="删除节点"
            onClick={handleDelete}
            onMouseDown={(event) => event.stopPropagation()}
        >
            <DeleteOutlined />
        </button>
    ) : null

    if (isAnnotation) {
        return (
            <div className={styles.annotationShell}>
                <WorkflowNodeRenderer
                    node={node}
                    className={styles.annotationWorkflowNode}
                >
                    {form?.render()}
                </WorkflowNodeRenderer>
                {deleteButton}
            </div>
        )
    }

    return (
        <div
            onClick={(event) => {
                event.stopPropagation()
                onSelectNode?.(node)
            }}
            className={styles.nodeShell}
        >
            <WorkflowNodeRenderer
                node={node}
                className={`${styles.workflowNode} ${hasError ? styles.workflowNodeError : ''}`}
            >
                {hasError && (
                    <div className={styles.errorBadge} title={nodeErrors?.map((item) => item.message).join('\n')}>
                        !
                    </div>
                )}
                {form?.render()}
            </WorkflowNodeRenderer>
            {deleteButton}
        </div>
    )
}

// 节点注册配置
const nodeRegistries: WorkflowNodeRegistry[] = [
    {
        type: 'start',
        meta: {
            isStart: true,
            deleteDisable: true,
            copyDisable: true,
            defaultPorts: [{ type: 'output' }],
        },
    },
    {
        type: 'llm',
        meta: {
            defaultPorts: [{ type: 'input' }, { type: 'output' }],
        },
    },
    {
        type: 'condition',
        meta: {
            defaultPorts: [{ type: 'input' }, { type: 'output' }],
        },
    },
    {
        type: 'plugin',
        meta: {
            defaultPorts: [{ type: 'input' }, { type: 'output' }],
        },
    },
    {
        type: 'knowledge',
        meta: {
            defaultPorts: [{ type: 'input' }, { type: 'output' }],
        },
    },
    {
        type: 'code',
        meta: {
            defaultPorts: [{ type: 'input' }, { type: 'output' }],
        },
    },
    {
        type: 'http',
        meta: {
            defaultPorts: [{ type: 'input' }, { type: 'output' }],
        },
    },
    {
        type: 'variable',
        meta: {
            defaultPorts: [{ type: 'input' }, { type: 'output' }],
        },
    },
    {
        type: 'end',
        meta: {
            deleteDisable: true,
            copyDisable: true,
            defaultPorts: [{ type: 'input' }],
        },
    },
    {
        type: 'input',
        meta: {
            defaultPorts: [{ type: 'input' }],
        },
    },
    {
        type: 'output',
        meta: {
            defaultPorts: [{ type: 'output' }],
        },
    },
    {
        type: 'annotation',
        meta: {
            defaultPorts: [],
        },
    },
]

type UseSimpleEditorPropsParams = {
    workflowId?: string
    canvasData?: WorkflowCanvasData
    onSelectNode?: (node: WorkflowNodeEntity) => void
    onNodeDeleted?: (node: WorkflowNodeEntity) => void
    onCanvasChange?: (canvasData: WorkflowCanvasData) => void
    onDirty?: () => void
    onSaveStart?: () => void
    onSaveSuccess?: (workflow: Awaited<ReturnType<typeof saveWorkflowDraftRemote>>) => void
    onSaveError?: (error: unknown) => void
    validationErrorsByNodeId?: Record<string, NodeValidationError[]>
}

export const useSimpleEditorProps = ({
    workflowId,
    canvasData,
    onSelectNode,
    onNodeDeleted,
    onCanvasChange,
    onDirty,
    onSaveStart,
    onSaveSuccess,
    onSaveError,
    validationErrorsByNodeId,
}: UseSimpleEditorPropsParams) => {
    const saveTimerRef = useRef<number | null>(null)
    const safeCanvasData = useMemo(
        () => normalizeWorkflowCanvasData(canvasData),
        [canvasData],
    )

    useEffect(() => {
        setValidationErrorSnapshot(validationErrorsByNodeId)
    }, [validationErrorsByNodeId])

    useEffect(() => () => {
        if (saveTimerRef.current) {
            window.clearTimeout(saveTimerRef.current)
        }
        setValidationErrorSnapshot({})
    }, [])

    return useMemo<FreeLayoutProps>(
        () => ({
            background: false,
            readonly: false,

            initialData:
                safeCanvasData.nodes.length > 0
                    ? (safeCanvasData as WorkflowJSON)
                    : (DEFAULT_WORKFLOW_CANVAS_DATA as WorkflowJSON),

            nodeRegistries,

            getNodeDefaultRegistry(type) {
                return {
                    type,
                    formMeta: {
                        render: () => {
                            if (type === 'llm') {
                                return renderLLMNode()
                            }

                            if (type === 'start') {
                                return renderStartNode()
                            }

                            if (type === 'end') {
                                return renderEndNode()
                            }

                            if (type === 'condition' || type === 'selector') {
                                return renderConditionNode()
                            }

                            if (type === 'plugin') {
                                return renderPluginNode()
                            }

                            if (type === 'knowledge') {
                                return renderKnowledgeNode()
                            }

                            if (type === 'code') {
                                return renderCodeNode()
                            }

                            if (type === 'http') {
                                return renderHttpNode()
                            }

                            if (type === 'variable') {
                                return renderVariableNode()
                            }

                            if (type === 'input') {
                                return renderInputNode()
                            }

                            if (type === 'output') {
                                return renderOutputNode()
                            }

                            if (type === 'annotation') {
                                return renderAnnotationNode()
                            }

                            return renderGenericNode()
                        },
                    },
                }
            },

            materials: {
                renderDefaultNode: (props: WorkflowNodeProps) => {
                    return (
                        <ErrorAwareNodeRenderer
                            node={props.node}
                            onSelectNode={onSelectNode}
                            onNodeDeleted={onNodeDeleted}
                        />
                    )
                },
            },

            nodeEngine: {
                enable: true,
            },

            history: {
                enable: true,
                enableChangeNode: true,
            },

            onContentChange(ctx) {
                const nextCanvasData = ctx.document.toJSON() as WorkflowCanvasData
                onCanvasChange?.(nextCanvasData)
                onDirty?.()

                if (!workflowId) {
                    return
                }

                if (saveTimerRef.current) {
                    window.clearTimeout(saveTimerRef.current)
                }

                saveTimerRef.current = window.setTimeout(() => {
                    onSaveStart?.()
                    saveWorkflowDraftRemote(workflowId, nextCanvasData)
                        .then((savedWorkflow) => {
                            onSaveSuccess?.(savedWorkflow)
                        })
                        .catch((error) => {
                            onSaveError?.(error)
                        })
                }, 500)
            },
        }),
        [
            workflowId,
            safeCanvasData,
            onSelectNode,
            onNodeDeleted,
            onCanvasChange,
            onDirty,
            onSaveStart,
            onSaveSuccess,
            onSaveError,
        ],
    )
}
