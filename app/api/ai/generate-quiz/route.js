// app/api/ai/generate-quiz/route.js
// Server-only route — the ANTHROPIC_API_KEY never reaches the browser.
// Requires ANTHROPIC_API_KEY to be set in your project's environment variables
// (.env.local for dev, and your hosting provider's env settings for production).
//
// Uses the official Anthropic SDK's structured-output support (client.messages.parse
// + a Zod schema) so the response shape is validated by the API itself, rather than
// asking the model to emit raw JSON and hoping it doesn't wrap it in prose or
// markdown fences.

import Anthropic from '@anthropic-ai/sdk'
import { z } from 'zod'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { createSupabaseServerClient } from '../../../../lib/supabaseServer'

// AI generation can comfortably exceed Vercel's default serverless timeout (10s on
// Hobby). This raises the ceiling for this route specifically. Still bounded — a
// hung request fails after 60s rather than hanging indefinitely.
export const maxDuration = 60

const client = new Anthropic()

const QuizQuestionSchema = z.object({
  question: z.string(),
  options: z.array(z.string()).length(4),
  correct_index: z.number().int().min(0).max(3),
  explanation: z.string(),
})

export async function POST(request) {
  try {
    // Each call spends real Anthropic credits, so this can't be left open —
    // require a signed-in instructor rather than just "some session exists".
    const supabase = await createSupabaseServerClient()
    const { data: { user }, error: authErr } = await supabase.auth.getUser()

    if (authErr || !user) {
      return Response.json({ error: 'You must be signed in to generate quiz questions.' }, { status: 401 })
    }

    const { data: profile } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .single()

    if (profile?.role !== 'instructor') {
      return Response.json({ error: 'Only instructors can generate quiz questions.' }, { status: 403 })
    }

    const { lessonContent, topic, numQuestions } = await request.json()

    if (!lessonContent || lessonContent.trim().length < 20) {
      return Response.json(
        { error: 'Please provide more lesson content to generate meaningful questions from (at least a few sentences).' },
        { status: 400 }
      )
    }

    const count = Math.min(Math.max(parseInt(numQuestions) || 20, 1), 30)

    // Built per-request so the schema itself enforces the exact question count,
    // rather than trusting the prompt and truncating/padding after the fact.
    const QuizOutputSchema = z.object({
      questions: z.array(QuizQuestionSchema).length(count),
    })

    const systemPrompt = `You are an assistant that writes multiple-choice quiz questions for an online course.
Given lesson content, generate exactly ${count} multiple-choice questions that test understanding of that material.

Rules:
- Each question must have exactly 4 answer options.
- Exactly one option must be correct.
- Include a short explanation (1-2 sentences) for why the correct answer is right.
- Questions should be clear, unambiguous, and appropriate for a beginner-to-intermediate learner.
- Do not include questions that require seeing an image, diagram, or code the student cannot see.
- Vary question difficulty and phrasing style across the set.`

    const userPrompt = `Topic: ${topic || 'General lesson content'}\n\nLesson content:\n${lessonContent}`

    const response = await client.messages.parse({
      model: 'claude-opus-5',
      max_tokens: 16000,
      // Structured extraction from provided text, not open-ended reasoning —
      // medium effort keeps latency reasonable for a request-response UI flow
      // while still using the requested model.
      output_config: { effort: 'medium', format: zodOutputFormat(QuizOutputSchema) },
      system: systemPrompt,
      messages: [{ role: 'user', content: userPrompt }],
    })

    if (!response.parsed_output) {
      console.error('generate-quiz: structured output failed to parse. stop_reason:', response.stop_reason)
      return Response.json({ error: 'The AI response could not be read. Please try generating again.' }, { status: 502 })
    }

    return Response.json({ questions: response.parsed_output.questions })
  } catch (err) {
    // Most-specific-first — a single broad catch loses the distinction between
    // retryable (rate limit, transient API error) and non-retryable (bad input) failures.
    if (err instanceof Anthropic.BadRequestError) {
      console.error('Anthropic bad request:', err.message)
      return Response.json({ error: 'The AI request was invalid. Please try again.' }, { status: 400 })
    }
    if (err instanceof Anthropic.AuthenticationError) {
      console.error('Anthropic auth error — check ANTHROPIC_API_KEY:', err.message)
      return Response.json({ error: 'The AI service is not configured correctly. Contact support.' }, { status: 500 })
    }
    if (err instanceof Anthropic.RateLimitError) {
      console.error('Anthropic rate limit hit:', err.message)
      return Response.json({ error: 'The AI service is busy right now. Please try again in a moment.' }, { status: 429 })
    }
    if (err instanceof Anthropic.APIError) {
      console.error('Anthropic API error:', err.status, err.message)
      return Response.json({ error: 'The AI service returned an error. Please try again.' }, { status: 502 })
    }
    console.error('generate-quiz route error:', err)
    return Response.json({ error: 'Something went wrong generating questions. Please try again.' }, { status: 500 })
  }
}
