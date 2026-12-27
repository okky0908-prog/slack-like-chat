import { useQuery } from '@tanstack/react-query'
import { use, useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { listChannelMembers, listMembers, type Member } from '../lib/api/client'
import { pastedFiles } from '../lib/attachments'
import { channelMembersKey } from '../lib/channels'
import { membersKey } from '../lib/dms'
import { isConverting } from '../lib/keyboard'
import { insertMention, mentionQuery, suggestMembers } from '../lib/mentions'
import { BODY_MAX, bodyLength } from '../lib/postBody'
import styles from './BodyField.module.css'
import { MentionContext } from './MentionContext'

/** 残りがこの文字数を切ったら、数を出す（docs/screens.md 3.3） */
const SHOW_REST_BELOW = 200

/** メンションの候補。参加者は、初めて @ を打ったときに読む。DM では相手だけ */
function useSuggestions(query: string | null): Member[] {
  const { conversationId, workspaceId, partnerId, meId } = use(MentionContext)!
  const isDm = partnerId !== undefined
  const members = useQuery({
    queryKey: isDm ? membersKey(workspaceId) : channelMembersKey(conversationId),
    queryFn: () => (isDm ? listMembers(workspaceId) : listChannelMembers(conversationId)),
    enabled: query !== null,
  }).data
  if (query === null || members === undefined || meId === undefined) {
    return []
  }
  return suggestMembers(isDm ? members.filter((m) => m.id === partnerId) : members, query, meId)
}

/**
 * 投稿の本文を書く欄。投稿と編集で使う。Enter で決め、Shift + Enter で改行する。
 * @ を打つとメンションの候補を出し、出ている間の上下・Enter・Tab・Esc は、候補の操作になる（AC-F37-1）
 */
export function BodyField({
  inputRef,
  label,
  value,
  onChange,
  onEnter,
  onEscape,
  onPasteFiles,
  inlineCandidates = false,
}: {
  inputRef: RefObject<HTMLTextAreaElement | null>
  label: string
  value: string
  onChange: (value: string) => void
  onEnter: () => void
  onEscape?: () => void
  /** 画像などを貼り付けたとき。渡さなければ、ファイルは貼り付けられない */
  onPasteFiles?: (files: File[]) => void
  /** 候補を、上に重ねずに欄の中に出す。スクロールする一覧の中では、重ねると端で切れるため */
  inlineCandidates?: boolean
}) {
  const listId = useId()
  /** 最後に打ったときのカーソルの位置。打たずに動かしたら null（候補を閉じる） */
  const [caret, setCaret] = useState<number | null>(null)
  /** Esc で閉じた @ の位置。同じ @ の続きを打っても、開き直さない */
  const [dismissed, setDismissed] = useState<number | null>(null)
  const [active, setActive] = useState(0)
  /** 候補を入れたあとに、カーソルを置く位置 */
  const nextCaret = useRef<number | null>(null)
  const activeOption = useRef<HTMLDivElement>(null)

  const typing = caret === null ? null : mentionQuery(value, caret)
  const query = typing === null || typing.start === dismissed ? null : typing.query
  const suggestions = useSuggestions(query)
  const isOpen = suggestions.length > 0
  // 読み直しで候補が減っても、外れた所を指さない
  const activeIndex = Math.min(active, suggestions.length - 1)
  const optionId = (member: Member) => `${listId}-${member.id}`

  // 中身に合わせて高さを伸ばす。上限は CSS の max-height
  useLayoutEffect(() => {
    const input = inputRef.current!
    input.style.height = 'auto'
    input.style.height = `${input.scrollHeight}px`
    if (nextCaret.current !== null) {
      input.setSelectionRange(nextCaret.current, nextCaret.current)
      nextCaret.current = null
    }
  })
  useEffect(() => {
    activeOption.current?.scrollIntoView({ block: 'nearest' })
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- 選んでいる候補が替わったことを知るため
  }, [isOpen, activeIndex])

  function choose(member: Member) {
    const inserted = insertMention(value, typing!.start, caret!, member.username)
    nextCaret.current = inserted.caret
    setCaret(null)
    onChange(inserted.text)
    inputRef.current!.focus()
  }

  /** 候補の操作なら true */
  function handleCandidateKey(key: string) {
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      const step = key === 'ArrowDown' ? 1 : -1
      setActive((activeIndex + step + suggestions.length) % suggestions.length)
    } else if (key === 'Enter' || key === 'Tab') {
      choose(suggestions[activeIndex])
    } else if (key === 'Escape') {
      setDismissed(typing!.start)
    } else {
      return false
    }
    return true
  }

  return (
    <div className={styles.wrap}>
      {isOpen && (
        <div
          id={listId}
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- select では、入力欄にフォーカスを置いたまま選べない
          role="listbox"
          aria-label="メンションの候補"
          className={inlineCandidates ? styles.candidates : `${styles.candidates} ${styles.above}`}
        >
          {suggestions.map((member, i) => (
            // oxlint-disable-next-line jsx-a11y/click-events-have-key-events -- キーは入力欄で受ける
            <div
              key={member.id}
              ref={i === activeIndex ? activeOption : undefined}
              id={optionId(member)}
              // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
              role="option"
              aria-selected={i === activeIndex}
              tabIndex={-1}
              // 押しても、入力欄からフォーカスを動かさない
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(member)}
            >
              <span className={styles.candidateName}>{member.displayName}</span>
              <span className={styles.username}>@{member.username}</span>
            </div>
          ))}
        </div>
      )}
      <textarea
        ref={inputRef}
        className={styles.field}
        rows={1}
        aria-label={label}
        aria-autocomplete="list"
        aria-controls={isOpen ? listId : undefined}
        aria-activedescendant={isOpen ? optionId(suggestions[activeIndex]) : undefined}
        placeholder={label}
        value={value}
        onChange={(event) => {
          const { value: text, selectionStart } = event.target
          setCaret(selectionStart)
          setActive(0)
          if (mentionQuery(text, selectionStart)?.start !== dismissed) {
            setDismissed(null)
          }
          onChange(text)
        }}
        onSelect={(event) => {
          if (event.currentTarget.selectionStart !== caret) {
            setCaret(null)
          }
        }}
        onBlur={() => setCaret(null)}
        onPaste={(event) => {
          const files = onPasteFiles ? pastedFiles(event.clipboardData) : []
          if (files.length > 0) {
            event.preventDefault()
            onPasteFiles?.(files)
          }
        }}
        onKeyDown={(event) => {
          if (isConverting(event)) {
            return
          }
          if (isOpen && !event.shiftKey && handleCandidateKey(event.key)) {
            event.preventDefault()
            // 外側（編集・スレッド）まで一緒に閉じない
            event.stopPropagation()
          } else if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault()
            onEnter()
          } else if (event.key === 'Escape' && onEscape) {
            // 外側（スレッド）まで一緒に閉じない
            event.stopPropagation()
            onEscape()
          }
        }}
      />
    </div>
  )
}

/** 残りの文字数。余裕があれば何も出さない */
export function BodyRest({ body }: { body: string }) {
  const rest = BODY_MAX - bodyLength(body)
  return (
    <p className={rest < 0 ? `${styles.rest} ${styles.over}` : styles.rest} aria-live="polite">
      {rest < 0 ? `${-rest}文字多すぎます` : rest < SHOW_REST_BELOW && `残り${rest}文字`}
    </p>
  )
}
