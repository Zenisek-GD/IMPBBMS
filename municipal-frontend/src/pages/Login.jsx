import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { ArrowRight, AlertCircle, MailWarning } from 'lucide-react'
import { useAuth } from '../context/useAuth'
import { landingRouteForRole } from '../config/roleLanding'
import { canReadRecordPage, deliveryRecordPath } from '../config/recordAccess'
import { loginSchema } from '../config/validation'
import AuthLayout from '../layouts/AuthLayout'
import FormField from '../components/ui/FormField'
import MfaChallenge from './MfaChallenge'

export default function Login() {
  const { login, setUser, authNotice } = useAuth()
  const navigate = useNavigate()
  const { state } = useLocation()
  const destination = (user) => (canReadRecordPage('/deliveries', user.permissions) && deliveryRecordPath(state?.deliveryId)) || landingRouteForRole(user.role)
  const [serverError, setServerError] = useState('')

  // A bidder who has not yet activated needs different advice from someone who
  // mistyped their password: the fix is the invitation email, not a reset. The
  // server distinguishes the two (403 with status "pendingActivation"), and it
  // only does so once the correct password has been supplied, so saying it here
  // discloses nothing to someone guessing.
  const [needsActivation, setNeedsActivation] = useState(false)

  // Set by the shell when a sign-out could not reach the server. The browser is
  // signed out either way, but the session cookie is httpOnly so it could not be
  // cleared from here — on a shared machine that difference matters, and saying
  // nothing would let the officer walk away believing it was fully ended.
  //
  // Read once, during the initial state computation, and cleared immediately so
  // it shows on this visit to the sign-in screen and not the next one.
  const [logoutWarning] = useState(() => {
    try {
      const flagged = sessionStorage.getItem('logout.serverUnreachable')
      if (flagged) sessionStorage.removeItem('logout.serverUnreachable')
      return Boolean(flagged)
    } catch {
      return false
    }
  })

  const [challenge, setChallenge] = useState(null)

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({ resolver: zodResolver(loginSchema), mode: 'onBlur' })

  const onSubmit = async ({ email, password }) => {
    setServerError('')
    setNeedsActivation(false)
    try {
      const user = await login(email, password)
      // The password was right but it is not enough on its own. Hand over to
      // the second-factor step rather than navigating anywhere — there is no
      // session yet, so every protected route would bounce straight back.
      if (user?.mfaRequired) {
        setChallenge(user)
        return
      }
      navigate(destination(user), { replace: true })
    } catch (err) {
      setNeedsActivation(err.response?.data?.status === 'pendingActivation')
      setServerError(err.response?.status >= 500
        ? 'The sign-in service is temporarily unavailable. Please wait a moment and try again.'
        : err.response?.data?.message ?? 'Could not reach the sign-in service. Check your connection and try again.')
    }
  }

  // ── Second factor ──────────────────────────────────────────────────────────
  // Rendered instead of the password form once the password has been accepted.
  if (challenge) {
    return (
      <MfaChallenge
        challenge={challenge}
        onCancel={() => setChallenge(null)}
        onVerified={(user) => {
          setUser(user)
          navigate(destination(user), { replace: true })
        }}
      />
    )
  }

  return (
    <AuthLayout plain title="Log in" subtitle="Use the email and password for your municipal or bidder account.">
      {logoutWarning && (
        <p
          role="status"
          className="mb-4 flex items-start gap-2 rounded-md border border-warning/25 bg-warning/10 px-3.5 py-2.5 text-[12.5px] leading-relaxed text-warning"
        >
          <AlertCircle size={15} className="mt-0.5 shrink-0" />
          <span>
            You were signed out of this browser, but the server could not be reached to end the
            session there. If this is a shared computer, close the browser to be certain.
          </span>
        </p>
      )}

      {authNotice && (
        <p
          role="status"
          className="mb-4 flex items-start gap-2 rounded-md border border-border-muted bg-chip px-3.5 py-2.5 text-[12.5px] leading-relaxed text-text-secondary"
        >
          <AlertCircle size={15} className="mt-0.5 shrink-0" />
          <span>{authNotice}</span>
        </p>
      )}

      <form
        onSubmit={handleSubmit(onSubmit)}
        noValidate
        className="flex flex-col gap-5 dark:[&_input]:bg-canvas dark:[&_input[aria-invalid=false]:not(:focus)]:border-text-faint/60"
      >
        <FormField
          label="Email"
          type="email"
          autoComplete="username"
          error={errors.email?.message}
          registration={register('email')}
        />

        <FormField
          label="Password"
          type="password"
          autoComplete="current-password"
          error={errors.password?.message}
          registration={register('password')}
          labelAction={(
            <Link
              to="/forgot-password"
              className="-mt-1 mb-1 inline-flex min-h-6 items-center rounded-sm text-xs font-semibold text-text-secondary transition-colors hover:text-navy hover:underline"
            >
              Forgot password?
            </Link>
          )}
        />

        {serverError && (
          <p
            role="alert"
            className={`flex items-start gap-2 rounded-md border px-3 py-2 text-[12.5px] ${
              needsActivation
                ? 'border-warning/25 bg-warning/10 text-warning'
                : 'border-danger/25 bg-danger/10 text-danger'
            }`}
          >
            {needsActivation ? (
              <MailWarning size={14} className="mt-0.5 shrink-0" />
            ) : (
              <AlertCircle size={14} className="mt-0.5 shrink-0" />
            )}
            <span className="leading-relaxed">{serverError}</span>
          </p>
        )}

        <button
          type="submit"
          disabled={isSubmitting}
          className="mt-1 flex min-h-12 w-full items-center justify-center gap-2.5 rounded-xl bg-accent px-4 py-2.5 text-sm font-semibold text-accent-fg shadow-sm transition-colors hover:bg-accent/90 disabled:opacity-60"
        >
          {isSubmitting ? 'Logging in…' : 'Log in'}
          {!isSubmitting && <ArrowRight size={16} aria-hidden="true" />}
        </button>
      </form>
    </AuthLayout>
  )
}
