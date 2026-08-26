// app/api/payments/initialize/route.js
// Starts a Paystack transaction for a paid course. Authenticates the caller,
// looks up the price server-side (never trusts a client-sent amount), records
// a pending row in `transactions`, then asks Paystack to open a checkout.

import { createSupabaseServerClient } from '../../../../lib/supabaseServer'
import { getSupabaseAdmin } from '../../../../lib/supabaseAdmin'

export async function POST(request) {
  try {
    const supabase = await createSupabaseServerClient()
    const supabaseAdmin = getSupabaseAdmin()
    const { data: { user }, error: authErr } = await supabase.auth.getUser()

    if (authErr || !user) {
      return Response.json({ error: 'You must be signed in to enrol.' }, { status: 401 })
    }

    const { courseId } = await request.json()
    if (!courseId) {
      return Response.json({ error: 'courseId is required.' }, { status: 400 })
    }

    // Courses are publicly readable, so the session client is fine here —
    // the point is just that we read the price from the DB, not the request.
    const { data: course, error: courseErr } = await supabase
      .from('courses')
      .select('id, title, price')
      .eq('id', courseId)
      .single()

    if (courseErr || !course) {
      return Response.json({ error: 'Course not found.' }, { status: 404 })
    }

    if (course.price <= 0) {
      return Response.json(
        { error: 'This course is free — enrol directly, no payment needed.' },
        { status: 400 }
      )
    }

    // Already enrolled? Don't let them pay twice.
    const { data: existingEnrollment } = await supabase
      .from('enrollments')
      .select('id')
      .eq('student_id', user.id)
      .eq('course_id', courseId)
      .maybeSingle()

    if (existingEnrollment) {
      return Response.json({ error: 'You are already enrolled in this course.' }, { status: 409 })
    }

    if (!user.email) {
      return Response.json({ error: 'No email on file for this account.' }, { status: 400 })
    }

    const reference = `wissa_${courseId.slice(0, 8)}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`

    // Pending transaction row — this is what verifyAndProcessPayment looks up
    // by reference, and what students have no direct INSERT access to.
    const { error: txnErr } = await supabaseAdmin
      .from('transactions')
      .insert({
        student_id: user.id,
        course_id: courseId,
        amount_kobo: course.price,
        paystack_ref: reference,
        status: 'pending',
      })

    if (txnErr) {
      console.error('Failed to create pending transaction:', txnErr)
      return Response.json({ error: 'Could not start payment. Please try again.' }, { status: 500 })
    }

    const origin = request.headers.get('origin') || new URL(request.url).origin

    const paystackRes = await fetch('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: user.email,
        amount: course.price, // kobo
        reference,
        callback_url: `${origin}/payment/callback`,
        metadata: { student_id: user.id, course_id: courseId },
      }),
    })

    const paystackData = await paystackRes.json()

    if (!paystackRes.ok || !paystackData.status) {
      console.error('Paystack initialize error:', paystackData)
      // Don't leave a dead pending row behind if Paystack never picked it up.
      await supabaseAdmin.from('transactions').update({ status: 'failed' }).eq('paystack_ref', reference)
      return Response.json({ error: 'Could not initialize payment with Paystack.' }, { status: 502 })
    }

    return Response.json({
      authorization_url: paystackData.data.authorization_url,
      reference,
    })
  } catch (err) {
    console.error('payments/initialize error:', err)
    return Response.json({ error: 'Something went wrong starting payment.' }, { status: 500 })
  }
}
