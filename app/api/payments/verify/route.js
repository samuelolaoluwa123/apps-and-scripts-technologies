// app/api/payments/verify/route.js
// Thin, user-facing wrapper around lib/paystack.js's verifyAndProcessPayment.
// Called by the callback page right after Paystack redirects the student back.
// The webhook (app/api/payments/webhook/route.js) is the real source of truth —
// this route exists so the student sees an immediate result in the browser.

import { createSupabaseServerClient } from '../../../../lib/supabaseServer'
import { getSupabaseAdmin } from '../../../../lib/supabaseAdmin'
import { verifyAndProcessPayment } from '../../../../lib/paystack'

export async function POST(request) {
  try {
    const supabase = await createSupabaseServerClient()
    const supabaseAdmin = getSupabaseAdmin()
    const { data: { user }, error: authErr } = await supabase.auth.getUser()

    if (authErr || !user) {
      return Response.json({ error: 'You must be signed in.' }, { status: 401 })
    }

    const { reference } = await request.json()
    if (!reference) {
      return Response.json({ error: 'reference is required.' }, { status: 400 })
    }

    // Confirm this reference actually belongs to the caller before doing
    // anything — a student should never be able to verify/trigger processing
    // of someone else's transaction just by guessing a reference string.
    const { data: txn, error: txnErr } = await supabaseAdmin
      .from('transactions')
      .select('id, student_id, course_id')
      .eq('paystack_ref', reference)
      .single()

    if (txnErr || !txn) {
      return Response.json({ error: 'Transaction not found for this reference.' }, { status: 404 })
    }

    if (txn.student_id !== user.id) {
      return Response.json({ error: 'This transaction does not belong to you.' }, { status: 403 })
    }

    const result = await verifyAndProcessPayment(reference)
    const statusCode = result.status === 'failed' ? 402 : 200

    return Response.json({ ...result, courseId: txn.course_id }, { status: statusCode })
  } catch (err) {
    console.error('payments/verify error:', err)
    return Response.json({ error: 'Something went wrong verifying payment.' }, { status: 500 })
  }
}
