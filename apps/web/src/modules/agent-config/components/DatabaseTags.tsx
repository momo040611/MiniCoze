import React, { useEffect, useState, useMemo } from 'react'
import { type KnowledgeBase, type KnowledgeBaseType } from '../../../api/knowledge-base'
import { fetchKnowledgeBases } from './knowledge-base-helpers'
import styles from './DatabaseTags.module.css'

interface Props {
  ids: string[]
  onRemove: (id: string) => void
  onAdd: () => void
  kbType?: KnowledgeBaseType
}

export function DatabaseTags({ ids, onRemove, onAdd, kbType }: Props) {
  const [allKbs, setAllKbs] = useState<KnowledgeBase[]>([])

  useEffect(() => {
    fetchKnowledgeBases().then(setAllKbs).catch(() => setAllKbs([]))
  }, [])

  const visibleKbs = useMemo(
    () => (kbType ? allKbs.filter((kb) => kb.kbType === kbType) : allKbs),
    [allKbs, kbType],
  )

  const selectedKbs = useMemo(
    () => visibleKbs.filter((kb) => (ids ?? []).includes(kb.id)),
    [visibleKbs, ids],
  )

  return (
    <div className={styles.wrap}>
      {selectedKbs.map((kb) => (
        <span key={kb.id} className={styles.tag}>
          <span className={styles.tagIcon}>{kb.icon?.trim() || '📚'}</span>
          <span className={styles.tagName}>{kb.name}</span>
          <button
            className={styles.tagRemove}
            onClick={(e) => {
              e.stopPropagation()
              onRemove(kb.id)
            }}
          >
            ×
          </button>
        </span>
      ))}
      <button className={styles.tagAdd} onClick={onAdd}>
        +
      </button>
    </div>
  )
}
