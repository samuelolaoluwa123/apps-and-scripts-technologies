// app/api/ai/tutor-chat/route.js
// Streams a Claude response for the per-lesson AI tutor widget. Auth + enrollment
// are checked (and the response built) as normal JSON before any streaming starts,
// so failures still come back as a clean error status — only the actual model
// reply is streamed.
//
// Scope note: lessons currently have no stored text content (video-only — see
// lib/courses.js), so context is the lesson/module/course title + description,
// not lesson transcripts. The system prompt is written accordingly.

import Anthropic from '@anthropic-ai/sdk'
import { createSupabaseServerClient } from '../../../../lib/supabaseServer'
import { getCourseById } from '../../../../lib/courses'

export const maxDuration = 60

const client = new Anthropic()

const MAX_MESSAGES = 20
const MAX_MESSAGE_CHARS = 4000

export async function POST(request) {
  const supabase = await createSupabaseServerClient()
  const { data: { user }, error: authErr } = await supabase.auth.getUser()

  if (authErr || !user) {
    return Response.json({ error: 'You must be signed in to use the AI tutor.' }, { status: 401 })
  }

  const body = await request.json().catch(() => null)
  const { lessonId, messages } = body || {}

  if (!lessonId || typeof lessonId !== 'string') {
    return Response.json({ error: 'lessonId is required.' }, { status: 400 })
  }
  if (!Array.isArray(messages) || messages.length === 0) {
    return Response.json({ error: 'messages is required.' }, { status: 400 })
  }

  const trimmedMessages = messages.slice(-MAX_MESSAGES)
  const lastMessage = trimmedMessages[trimmedMessages.length - 1]
  if (!lastMessage || lastMessage.role !== 'user') {
    return Response.json({ error: 'The last message must be from the user.' }, { status: 400 })
  }
  const cleanMessages = trimmedMessages.map(m => ({
    role: m.role === 'assistant' ? 'assistant' : 'user',
    content: String(m.content || '').slice(0, MAX_MESSAGE_CHARS),
  }))

  // Look up the lesson and its course — never trust a client-sent course/topic,
  // derive it server-side from the lessonId so the enrollment check below is real.
  const { data: lesson, error: lessonErr } = await supabase
    .from('lessons')
    .select('id, title, type, module:modules(title, course_id)')
    .eq('id', lessonId)
    .single()

  if (lessonErr || !lesson || !lesson.module) {
    return Response.json({ error: 'Lesson not found.' }, { status: 404 })
  }

  const courseId = lesson.module.course_id
  const course = getCourseById(courseId)
  if (!course) {
    return Response.json({ error: 'Course not found.' }, { status: 404 })
  }

  // Free courses still get an enrollments row on join (see app/courses/page.js),
  // so a single enrollment check covers both free and paid courses correctly.
  const { data: enrollment } = await supabase
    .from('enrollments')
    .select('id')
    .eq('student_id', user.id)
    .eq('course_id', courseId)
    .maybeSingle()

  if (!enrollment) {
    return Response.json({ error: 'You must be enrolled in this course to use the AI tutor.' }, { status: 403 })
  }

  const systemPrompt = `You are a friendly, patient tutor for "${course.title}" (${course.category}, ${course.level} level) at Apps & Scripts Technologies.
Course description: ${course.description}

The student is currently on the lesson "${lesson.title}"${lesson.module.title ? ` in the module "${lesson.module.title}"` : ''}.

You do not have the lesson's video transcript, only its title and the course context above — answer using your own knowledge of the subject at a level appropriate for this course, framed around what this lesson is likely covering.

Rules:
- Keep answers concise, practical, and encouraging — this is a beginner-to-intermediate learner.
- Use short examples where they help.
- If the student asks about something clearly unrelated to this course, gently steer them back rather than answering off-topic questions at length.`

  let stream
  try {
    stream = client.messages.stream({
      model: 'claude-opus-5',
      max_tokens: 4096,
      output_config: { effort: 'medium' },
      system: systemPrompt,
      messages: cleanMessages,
    })
  } catch (err) {
    console.error('tutor-chat: failed to start stream:', err)
    return Response.json({ error: 'Could not reach the AI tutor. Please try again.' }, { status: 502 })
  }

  const encoder = new TextEncoder()
  const readable = new ReadableStream({
    async start(controller) {
      try {
        for await (const event of stream) {
          if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
            controller.enqueue(encoder.encode(event.delta.text))
          }
        }
        controller.close()
      } catch (err) {
        console.error('tutor-chat: stream error:', err)
        // Response has already started — surface a visible marker rather than a
        // silently truncated reply the widget can't distinguish from "just short".
        controller.enqueue(encoder.encode('\n\n[The AI tutor ran into an error. Please try again.]'))
        controller.close()
      }
    },
    cancel() {
      stream.controller?.abort?.()
    },
  })

  return new Response(readable, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  })
}
