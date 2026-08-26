'use client'
import { useState, useEffect } from 'react'
import { supabase } from '../../lib/supabase'

// Drop into instructor/dashboard/page.js, alongside the other manager components.
// Props:
//   courses: the tutor's own courses — array of { id, title, study_guide, ... }
//     (the dashboard already fetches this with select('*'), so study_guide comes along).

export default function AIStudyGuideGenerator({ courses }) {
  const [width, setWidth] = useState(1200)
  const [selectedCourseId, setSelectedCourseId] = useState('')
  const [draftText, setDraftText] = useState('')
  const [generating, setGenerating] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const [error, setError] = useState(null)
  const [publishedOk, setPublishedOk] = useState(false)

  useEffect(() => {
    setWidth(window.innerWidth)
    const onResize = () => setWidth(window.innerWidth)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const isMobile = width <= 768
  const selectedCourse = courses.find(c => c.id === selectedCourseId)

  function handleSelectCourse(id) {
    setSelectedCourseId(id)
    setError(null)
    setPublishedOk(false)
    const course = courses.find(c => c.id === id)
    setDraftText(course?.study_guide || '')
  }

  async function handleGenerate() {
    if (!selectedCourseId) {
      setError('Choose a course first.')
      return
    }
    setError(null)
    setPublishedOk(false)
    setGenerating(true)
    try {
      const res = await fetch('/api/ai/generate-study-guide', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ courseId: selectedCourseId }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error || 'Something went wrong generating the study guide.')
        return
      }
      setDraftText(data.studyGuide)
    } catch (err) {
      setError('Could not reach the AI service. Check your connection and try again.')
    } finally {
      setGenerating(false)
    }
  }

  async function handlePublish() {
    if (!selectedCourseId || !draftText.trim()) {
      setError('Generate (or write) a study guide before publishing.')
      return
    }
    setPublishing(true)
    setError(null)
    try {
      const { error: updateError } = await supabase
        .from('courses')
        .update({ study_guide: draftText.trim() })
        .eq('id', selectedCourseId)
      if (updateError) throw updateError
      setPublishedOk(true)
    } catch (err) {
      setError('Could not save the study guide. ' + (err.message || ''))
    } finally {
      setPublishing(false)
    }
  }

  const inputStyle = {
    width: '100%', boxSizing: 'border-box', border: '1px solid rgba(0,0,0,0.15)',
    borderRadius: 8, padding: '9px 12px', fontSize: 13, color: '#1a1a2e',
    fontFamily: 'Inter, sans-serif',
  }

  return (
    <div>
      <h2 style={{ fontSize: 18, fontWeight: 700, color: '#1a1a2e', marginBottom: 4 }}>
        AI Study Guide Generator
      </h2>
      <p style={{ fontSize: 12.5, color: '#8a94a6', marginBottom: 16 }}>
        Generates a study guide from the course's curriculum outline (module &amp; lesson titles). Review and edit before publishing — students see it on the course Overview tab.
      </p>

      <div style={{ backgroundColor: '#ffffff', border: '1px solid rgba(0,0,0,0.07)', borderRadius: 12, padding: isMobile ? 16 : 20, marginBottom: 16 }}>
        <label style={{ fontSize: 12.5, fontWeight: 600, color: '#1a1a2e', display: 'block', marginBottom: 6 }}>
          Which course?
        </label>
        <select
          value={selectedCourseId}
          onChange={e => handleSelectCourse(e.target.value)}
          style={{ ...inputStyle, marginBottom: 14, cursor: 'pointer' }}
        >
          <option value="">Select a course...</option>
          {courses.map(c => (
            <option key={c.id} value={c.id}>{c.title}{c.study_guide ? ' (has a study guide)' : ''}</option>
          ))}
        </select>

        <div style={{ display: 'flex', gap: 10, marginBottom: 14 }}>
          <button
            onClick={handleGenerate}
            disabled={generating || !selectedCourseId}
            className={generating ? 'anim-pulse press-btn' : 'press-btn'}
            style={{
              background: '#2e87c3', color: '#fff', border: 'none',
              borderRadius: 8, padding: '10px 22px', fontWeight: 700, fontSize: 13.5,
              cursor: (generating || !selectedCourseId) ? 'default' : 'pointer',
              opacity: (generating || !selectedCourseId) ? 0.6 : 1,
            }}
          >
            {generating ? 'Generating...' : (selectedCourse?.study_guide ? '✨ Regenerate' : '✨ Generate')}
          </button>
        </div>

        {(draftText || selectedCourseId) && (
          <>
            <label style={{ fontSize: 12.5, fontWeight: 600, color: '#1a1a2e', display: 'block', marginBottom: 6 }}>
              Study guide (editable before publishing)
            </label>
            <textarea
              value={draftText}
              onChange={e => setDraftText(e.target.value)}
              placeholder="Generate one above, or write your own..."
              rows={10}
              style={{ ...inputStyle, marginBottom: 14, resize: 'vertical', fontFamily: 'Inter, sans-serif', lineHeight: 1.5 }}
            />
            <button
              onClick={handlePublish}
              disabled={publishing || !draftText.trim()}
              className="press-btn"
              style={{
                width: '100%', padding: 13, background: publishing ? '#8fb8e8' : 'linear-gradient(135deg,#3ee87a,#1ab55c)',
                border: 'none', borderRadius: 10, color: '#fff', fontWeight: 700, fontSize: 14,
                cursor: (publishing || !draftText.trim()) ? 'default' : 'pointer',
              }}
            >
              {publishing ? 'Publishing...' : 'Publish Study Guide →'}
            </button>
          </>
        )}

        {error && (
          <div className="anim-fade-in" style={{ marginTop: 12, background: 'rgba(232,64,64,0.08)', border: '1px solid rgba(232,64,64,0.25)', borderRadius: 8, padding: '10px 14px', fontSize: 12.5, color: '#e84040' }}>
            {error}
          </div>
        )}
        {publishedOk && (
          <div className="anim-fade-in" style={{ marginTop: 12, background: 'rgba(62,232,122,0.1)', border: '1px solid rgba(62,232,122,0.3)', borderRadius: 8, padding: '10px 14px', fontSize: 12.5, color: '#1a9c4e' }}>
            ✓ Study guide published — students will see it on the course Overview tab.
          </div>
        )}
      </div>
    </div>
  )
}
