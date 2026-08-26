'use client'
import { useState, useRef, useEffect, Fragment } from 'react'

// Minimal markdown renderer for the tutor's replies — handles fenced code blocks,
// inline `code`, and **bold**, which covers what Claude actually produces here.
// Not a general markdown parser; deliberately small rather than pulling in
// react-markdown's dependency chain for a chat bubble.
function renderMarkdownLite(text) {
  if (!text) return null
  const codeBlockRe = /```(?:\w+)?\n?([\s\S]*?)```/g
  const parts = []
  let lastIndex = 0
  let match

  while ((match = codeBlockRe.exec(text)) !== null) {
    if (match.index > lastIndex) parts.push({ type: 'text', content: text.slice(lastIndex, match.index) })
    parts.push({ type: 'code', content: match[1].replace(/\n$/, '') })
    lastIndex = codeBlockRe.lastIndex
  }
  if (lastIndex < text.length) parts.push({ type: 'text', content: text.slice(lastIndex) })

  function renderInline(segment, key) {
    // Split on **bold** and `inline code`, preserving the delimiters' content.
    const tokens = segment.split(/(\*\*[^*]+\*\*|`[^`]+`)/g)
    return (
      <Fragment key={key}>
        {tokens.map((tok, i) => {
          if (tok.startsWith('**') && tok.endsWith('**')) return <strong key={i}>{tok.slice(2, -2)}</strong>
          if (tok.startsWith('`') && tok.endsWith('`')) return <code key={i} style={{ background: 'rgba(0,0,0,0.06)', padding: '1px 5px', borderRadius: 4, fontSize: '0.92em', fontFamily: 'monospace' }}>{tok.slice(1, -1)}</code>
          return tok
        })}
      </Fragment>
    )
  }

  return parts.map((part, i) => {
    if (part.type === 'code') {
      return (
        <pre key={i} style={{ background: '#1a2d45', color: '#e8edf5', padding: '10px 12px', borderRadius: 8, overflowX: 'auto', fontSize: 12.5, fontFamily: 'monospace', margin: '6px 0' }}>
          <code>{part.content}</code>
        </pre>
      )
    }
    // Paragraph breaks within a text segment
    return part.content.split(/\n{2,}/).map((para, pi) => (
      para.trim() ? <p key={`${i}-${pi}`} style={{ margin: '0 0 6px' }}>{renderInline(para, `${i}-${pi}-inline`)}</p> : null
    ))
  })
}

// Per-lesson AI tutor chat. Ephemeral by design — nothing persists, conversation
// resets on tab/lesson change or page reload. Streams the reply token-by-token
// from /api/ai/tutor-chat.
//
// Props: lesson — the current lesson object from the course page, must have `id`.

export default function AITutorChat({ lesson }) {
  const [messages, setMessages] = useState([]) // [{ role: 'user' | 'assistant', content }]
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState(null)
  const scrollRef = useRef(null)

  // Reset the conversation when the student switches lessons — old answers were
  // scoped to a different lesson's context and would be misleading here.
  useEffect(() => {
    setMessages([])
    setError(null)
  }, [lesson?.id])

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight
  }, [messages])

  async function handleSend() {
    const text = input.trim()
    if (!text || sending || !lesson?.id) return

    setError(null)
    const nextMessages = [...messages, { role: 'user', content: text }]
    setMessages([...nextMessages, { role: 'assistant', content: '' }])
    setInput('')
    setSending(true)

    try {
      const res = await fetch('/api/ai/tutor-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lessonId: lesson.id, messages: nextMessages }),
      })

      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        setError(data.error || 'Something went wrong reaching the AI tutor.')
        setMessages(nextMessages) // drop the empty assistant placeholder
        setSending(false)
        return
      }

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let assistantText = ''

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        assistantText += decoder.decode(value, { stream: true })
        setMessages([...nextMessages, { role: 'assistant', content: assistantText }])
      }
    } catch (err) {
      setError('Could not reach the AI tutor. Check your connection and try again.')
      setMessages(nextMessages)
    } finally {
      setSending(false)
    }
  }

  function handleKeyDown(e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }

  return (
    <div>
      <div style={{ marginBottom: 12 }}>
        <div style={{ fontSize: 14.5, fontWeight: 700, color: '#1a1a2e' }}>✨ Ask the AI Tutor</div>
        <div style={{ fontSize: 12, color: '#8a94a6', marginTop: 2 }}>
          Ask questions about "{lesson?.title}" — answers reset if you switch lessons.
        </div>
      </div>

      <div
        ref={scrollRef}
        style={{
          background: '#f7f8fa', border: '1px solid rgba(0,0,0,0.07)', borderRadius: 10,
          padding: 14, height: 320, overflowY: 'auto', marginBottom: 10,
          display: 'flex', flexDirection: 'column', gap: 10,
        }}
      >
        {messages.length === 0 && (
          <div style={{ margin: 'auto', textAlign: 'center', color: '#b0b8c8', fontSize: 12.5, maxWidth: 260 }}>
            No messages yet — ask something about this lesson to get started.
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} style={{ display: 'flex', justifyContent: m.role === 'user' ? 'flex-end' : 'flex-start' }}>
            <div style={{
              maxWidth: '80%', padding: '9px 13px', borderRadius: 12, fontSize: 13, lineHeight: 1.5,
              whiteSpace: 'pre-wrap', wordBreak: 'break-word',
              background: m.role === 'user' ? '#2e87c3' : '#fff',
              color: m.role === 'user' ? '#fff' : '#1a1a2e',
              border: m.role === 'user' ? 'none' : '1px solid rgba(0,0,0,0.07)',
            }}>
              {m.content
                ? (m.role === 'assistant' ? renderMarkdownLite(m.content) : m.content)
                : (sending && i === messages.length - 1 ? '…' : '')}
            </div>
          </div>
        ))}
      </div>

      {error && (
        <div className="anim-fade-in" style={{ marginBottom: 10, background: 'rgba(232,64,64,0.08)', border: '1px solid rgba(232,64,64,0.25)', borderRadius: 8, padding: '9px 13px', fontSize: 12.5, color: '#e84040' }}>
          {error}
        </div>
      )}

      <div style={{ display: 'flex', gap: 8 }}>
        <textarea
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Ask a question about this lesson..."
          rows={1}
          disabled={sending}
          style={{
            flex: 1, resize: 'none', border: '1px solid rgba(0,0,0,0.15)', borderRadius: 8,
            padding: '10px 12px', fontSize: 13, fontFamily: 'Inter, sans-serif', color: '#1a1a2e',
            boxSizing: 'border-box',
          }}
        />
        <button
          onClick={handleSend}
          disabled={sending || !input.trim()}
          className="press-btn"
          style={{
            padding: '0 18px', background: (sending || !input.trim()) ? '#b0b8c8' : '#2e87c3',
            border: 'none', borderRadius: 8, color: '#fff', fontWeight: 700, fontSize: 13,
            cursor: (sending || !input.trim()) ? 'default' : 'pointer',
          }}
        >
          {sending ? '...' : 'Send'}
        </button>
      </div>
    </div>
  )
}
