// app/api/ai/generate-study-guide/route.js
// Generates a course-level study guide from the curriculum outline (module +
// lesson titles, course description) — not lesson transcripts, which don't
// exist yet (see lib/courses.js / the AI tutor route for the same constraint).
//
// Returns the generated text only. Saving it into courses.study_guide happens
// client-side under RLS ("Tutors can update their own courses"), same publish
// pattern as the AI Quiz Generator — this route never writes to the DB itself.

import Anthropic from '@anthropic-ai/sdk'
import { createSupabaseServerClient } from '../../../../lib/supabaseServer'

export const maxDuration = 60

const client = new Anthropic()

export async function POST(request) {
  const supabase = await createSupabaseServerClient()
  const { data: { user }, error: authErr } = await supabase.auth.getUser()

  if (authErr || !user) {
    return Response.json({ error: 'You must be signed in to generate a study guide.' }, { status: 401 })
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .single()

  if (profile?.role !== 'instructor') {
    return Response.json({ error: 'Only instructors can generate a study guide.' }, { status: 403 })
  }

  const body = await request.json().catch(() => null)
  const courseId = body?.courseId
  if (!courseId || typeof courseId !== 'string') {
    return Response.json({ error: 'courseId is required.' }, { status: 400 })
  }

  const { data: course, error: courseErr } = await supabase
    .from('courses')
    .select('id, title, description, category, level')
    .eq('id', courseId)
    .single()

  if (courseErr || !course) {
    return Response.json({ error: 'Course not found.' }, { status: 404 })
  }

  // Curriculum outline — modules in order, each with its lessons in order.
  const { data: groupsData } = await supabase
    .from('course_groups')
    .select('id, position')
    .eq('course_id', courseId)
  const groupPositionById = {}
  ;(groupsData || []).forEach(g => { groupPositionById[g.id] = g.position })

  const { data: modulesData } = await supabase
    .from('modules')
    .select('id, title, position, group_id')
    .eq('course_id', courseId)
  const orderedModules = [...(modulesData || [])].sort((a, b) => {
    const ga = a.group_id ? (groupPositionById[a.group_id] ?? -1) : -1
    const gb = b.group_id ? (groupPositionById[b.group_id] ?? -1) : -1
    if (ga !== gb) return ga - gb
    return a.position - b.position
  })

  const moduleIds = orderedModules.map(m => m.id)
  let lessonsByModule = {}
  if (moduleIds.length > 0) {
    const { data: lessonsData } = await supabase
      .from('lessons')
      .select('id, module_id, title, position')
      .in('module_id', moduleIds)
      .order('position', { ascending: true })
    lessonsByModule = (lessonsData || []).reduce((acc, l) => {
      ;(acc[l.module_id] ||= []).push(l)
      return acc
    }, {})
  }

  if (orderedModules.length === 0) {
    return Response.json({ error: 'This course has no modules yet — add curriculum before generating a study guide.' }, { status: 400 })
  }

  const outline = orderedModules
    .map(m => {
      const lessons = (lessonsByModule[m.id] || []).map(l => `  - ${l.title}`).join('\n')
      return `${m.title}\n${lessons}`
    })
    .join('\n\n')

  const systemPrompt = `You write a concise study guide for an online course, based only on its curriculum outline (module and lesson titles) — you do not have the actual lesson content or transcripts.

Rules:
- Structure the guide by module, briefly explaining what each module likely covers and why it matters, based on its title and lesson titles.
- Keep it encouraging and practical for a beginner-to-intermediate learner.
- End with a short "How to use this guide" tip (e.g. treat it as a study map, not a replacement for watching the lessons).
- Plain text with clear paragraph breaks and a heading per module. No markdown tables. Aim for 350-600 words total.`

  const userPrompt = `Course: ${course.title}
Category: ${course.category} — Level: ${course.level}
Description: ${course.description || '(none provided)'}

Curriculum outline:
${outline}`

  try {
    const response = await client.messages.create({
      model: 'claude-opus-5',
      max_tokens: 2000,
      output_config: { effort: 'medium' },
      system: systemPrompt,
      messages: [{ role: 'user', content: userPrompt }],
    })

    const text = response.content.find(b => b.type === 'text')?.text || ''
    if (!text.trim()) {
      return Response.json({ error: 'The AI did not return any content. Please try again.' }, { status: 502 })
    }

    return Response.json({ studyGuide: text.trim() })
  } catch (err) {
    if (err instanceof Anthropic.BadRequestError) {
      return Response.json({ error: 'The AI request was invalid. Please try again.' }, { status: 400 })
    }
    if (err instanceof Anthropic.AuthenticationError) {
      console.error('Anthropic auth error — check ANTHROPIC_API_KEY:', err.message)
      return Response.json({ error: 'The AI service is not configured correctly. Contact support.' }, { status: 500 })
    }
    if (err instanceof Anthropic.RateLimitError) {
      return Response.json({ error: 'The AI service is busy right now. Please try again in a moment.' }, { status: 429 })
    }
    if (err instanceof Anthropic.APIError) {
      console.error('Anthropic API error:', err.status, err.message)
      return Response.json({ error: 'The AI service returned an error. Please try again.' }, { status: 502 })
    }
    console.error('generate-study-guide route error:', err)
    return Response.json({ error: 'Something went wrong generating the study guide. Please try again.' }, { status: 500 })
  }
}
