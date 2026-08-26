import { getSupabaseAdmin } from './supabaseAdmin'

// Verifies a transaction reference directly with Paystack (never trusts a
// client's own claim of success) and, if genuinely successful, records the
// payment split and grants enrollment. Shared by two independent callers —
// the callback page (immediate, user-facing) and the webhook (Paystack's own
// server-to-server notification, the real source of truth if the student
// closes their browser before the callback page loads). Both funnel through
// here so the actual granting logic exists in exactly one place.
//
// Returns { status: 'success' | 'failed' | 'already_processed', message? }
export async function verifyAndProcessPayment(reference) {
  const supabaseAdmin = getSupabaseAdmin()
  const { data: txn, error: txnErr } = await supabaseAdmin
    .from('transactions')
    .select('*')
    .eq('paystack_ref', reference)
    .single()

  if (txnErr || !txn) {
    return { status: 'failed', message: 'Transaction not found for this reference.' }
  }

  // Idempotent — the callback and the webhook can both fire for the same
  // payment; whichever arrives second should just confirm, not double-process.
  if (txn.status === 'success') {
    return { status: 'already_processed' }
  }

  const verifyRes = await fetch(
    `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
    { headers: { Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}` } }
  )
  const verifyData = await verifyRes.json()

  if (!verifyRes.ok || !verifyData.status) {
    console.error('Paystack verify error:', verifyData)
    return { status: 'failed', message: 'Could not verify payment with Paystack.' }
  }

  if (verifyData.data.status !== 'success') {
    await supabaseAdmin.from('transactions').update({ status: 'failed' }).eq('id', txn.id)
    return { status: 'failed', message: 'Payment was not successful.' }
  }

  // Guard against amount tampering — confirm Paystack actually charged at
  // least what we asked for, before granting access. We use >= rather than
  // strict equality because when the Paystack account is set to pass its
  // transaction fee on to the customer, the amount Paystack verifies is the
  // base price PLUS that fee markup, not the exact figure we sent at
  // initialize. The tutor/platform/developer split below still uses the
  // original amount_kobo, so the fee difference is never mis-split — it's
  // just Paystack's own cut, invisible to our accounting.
  if (verifyData.data.amount < txn.amount_kobo) {
    console.error('Amount mismatch on verify:', verifyData.data.amount, 'expected at least', txn.amount_kobo)
    return { status: 'failed', message: 'Payment amount did not match. Contact support.' }
  }

  const tutorAmount     = Math.round(txn.amount_kobo * (txn.tutor_pct / 100))
  const platformAmount  = Math.round(txn.amount_kobo * (txn.platform_pct / 100))
  const developerAmount = txn.amount_kobo - tutorAmount - platformAmount // remainder avoids rounding drift

  await supabaseAdmin
    .from('transactions')
    .update({
      status: 'success',
      paid_at: new Date().toISOString(),
      tutor_amount: tutorAmount,
      platform_amount: platformAmount,
      developer_amount: developerAmount,
    })
    .eq('id', txn.id)

  const { error: enrollErr } = await supabaseAdmin
    .from('enrollments')
    .insert({ student_id: txn.student_id, course_id: txn.course_id, status: 'active' })

  // 23505 = unique_violation — the (student_id, course_id) constraint means this
  // is just the callback and webhook racing each other, not a real failure.
  if (enrollErr && enrollErr.code !== '23505') {
    console.error('Failed to create enrollment after successful payment:', enrollErr)
    return { status: 'failed', message: `Payment succeeded but enrollment failed. Reference: ${reference}. Contact support.` }
  }

  return { status: 'success' }
}