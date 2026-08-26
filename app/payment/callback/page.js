'use client'
import { useState, useEffect, Suspense } from 'react'
import { useSearchParams, useRouter } from 'next/navigation'
import Link from 'next/link'

export default function PaymentCallbackPage() {
  return (
    <Suspense fallback={<StatusCard state="verifying" />}>
      <PaymentCallbackContent />
    </Suspense>
  )
}

function PaymentCallbackContent() {
  const searchParams = useSearchParams()
  const router = useRouter()
  // Paystack appends both on redirect; either can be present depending on
  // how checkout was initiated, so accept whichever shows up.
  const reference = searchParams.get('reference') || searchParams.get('trxref')

  const [state, setState] = useState('verifying') // verifying | success | failed
  const [message, setMessage] = useState('')
  const [courseId, setCourseId] = useState(null)

  useEffect(() => {
    if (!reference) {
      setState('failed')
      setMessage('No payment reference was found in the URL.')
      return
    }
    verify(reference)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reference])

  async function verify(ref) {
    try {
      const res = await fetch('/api/payments/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reference: ref }),
      })
      const data = await res.json()

      if (!res.ok) {
        setState('failed')
        setMessage(data.error || data.message || 'Payment verification failed.')
        return
      }

      if (data.status === 'success' || data.status === 'already_processed') {
        setState('success')
        setCourseId(data.courseId)
        setTimeout(() => {
          if (data.courseId) router.push(`/student/course/${data.courseId}`)
        }, 2000)
      } else {
        setState('failed')
        setMessage(data.message || 'Payment was not successful.')
      }
    } catch (err) {
      console.error('Verify error:', err)
      setState('failed')
      setMessage('Something went wrong verifying your payment. Please contact support.')
    }
  }

  return <StatusCard state={state} message={message} courseId={courseId} />
}

function StatusCard({ state, message, courseId }) {
  const content = {
    verifying: {
      icon: '⏳',
      title: 'Verifying your payment...',
      body: "Hang tight — we're confirming this with Paystack. This only takes a moment.",
      color: '#2e87c3',
    },
    success: {
      icon: '✅',
      title: 'Payment successful!',
      body: "You're enrolled. Taking you to your course now...",
      color: '#3ee87a',
    },
    failed: {
      icon: '⚠️',
      title: 'We couldn’t confirm this payment',
      body: message || 'Something went wrong. If you were charged, contact support with your reference.',
      color: '#e8543e',
    },
  }[state]

  return (
    <div style={{ minHeight: '100vh', background: '#eef1f6', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'Inter, sans-serif', padding: '20px' }}>
      <div style={{ background: '#fff', borderRadius: '16px', padding: '40px 32px', maxWidth: '420px', width: '100%', textAlign: 'center', boxShadow: '0 8px 32px rgba(0,0,0,0.08)' }}>
        <div style={{ fontSize: '44px', marginBottom: '16px' }}>{content.icon}</div>
        <h1 style={{ fontSize: '19px', fontWeight: 800, color: '#1a1a2e', margin: '0 0 10px' }}>{content.title}</h1>
        <p style={{ fontSize: '14px', color: '#666', lineHeight: 1.6, margin: '0 0 24px' }}>{content.body}</p>

        {state === 'verifying' && (
          <div style={{ width: '28px', height: '28px', border: '3px solid #e2e6ed', borderTopColor: content.color, borderRadius: '50%', margin: '0 auto', animation: 'spin 0.8s linear infinite' }} />
        )}

        {state === 'success' && courseId && (
          <Link href={`/student/course/${courseId}`} style={{ textDecoration: 'none' }}>
            <button style={{ padding: '12px 24px', background: '#3ee87a', border: 'none', borderRadius: '10px', color: '#0f1b2d', fontWeight: 700, fontSize: '14px', cursor: 'pointer' }}>
              Go to course now
            </button>
          </Link>
        )}

        {state === 'failed' && (
          <Link href="/courses" style={{ textDecoration: 'none' }}>
            <button style={{ padding: '12px 24px', background: '#2e87c3', border: 'none', borderRadius: '10px', color: '#fff', fontWeight: 700, fontSize: '14px', cursor: 'pointer' }}>
              Back to courses
            </button>
          </Link>
        )}

        <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
      </div>
    </div>
  )
}
