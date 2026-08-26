// app/api/payments/webhook/route.js
// Paystack's server-to-server notification — the real source of truth for
// payment success, independent of whether the student's browser ever made it
// back to /payment/callback. Not covered by middleware.js's matcher, so it's
// reachable with no session/cookie requirement, which is correct: Paystack's
// servers call this directly and carry no user session.

import crypto from 'crypto'
import { verifyAndProcessPayment } from '../../../../lib/paystack'

export async function POST(request) {
  const rawBody = await request.text()
  const signature = request.headers.get('x-paystack-signature')

  if (!signature || !process.env.PAYSTACK_SECRET_KEY) {
    return new Response('Missing signature', { status: 400 })
  }

  const expectedHex = crypto
    .createHmac('sha512', process.env.PAYSTACK_SECRET_KEY)
    .update(rawBody)
    .digest('hex')

  // Timing-safe comparison — a plain !== leaks timing information an
  // attacker could use to forge a valid signature byte by byte.
  const expectedBuf = Buffer.from(expectedHex, 'hex')
  const signatureBuf = Buffer.from(signature, 'hex')
  const signatureValid =
    expectedBuf.length === signatureBuf.length &&
    crypto.timingSafeEqual(expectedBuf, signatureBuf)

  if (!signatureValid) {
    console.error('Paystack webhook signature mismatch')
    return new Response('Invalid signature', { status: 401 })
  }

  let event
  try {
    event = JSON.parse(rawBody)
  } catch {
    return new Response('Invalid payload', { status: 400 })
  }

  if (event.event === 'charge.success') {
    const reference = event.data?.reference
    if (reference) {
      // verifyAndProcessPayment re-verifies with Paystack directly rather
      // than trusting this payload, and is idempotent against the callback
      // route racing it for the same reference.
      await verifyAndProcessPayment(reference)
    }
  }

  // Ack quickly regardless of event type so Paystack doesn't retry unrelated events.
  return new Response('OK', { status: 200 })
}
