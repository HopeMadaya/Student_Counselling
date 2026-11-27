import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

export default function VerifyEmail() {
  const { verifyEmail, loading } = useAuth();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token');
  const [status, setStatus] = useState<'checking' | 'verified' | 'error'>('checking');
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    if (loading || !token) return () => { active = false; };

    void verifyEmail(token)
      .then(() => {
        if (active) setStatus('verified');
      })
      .catch((verificationError: unknown) => {
        const message = (verificationError as { response?: { data?: { message?: string } } })?.response?.data?.message;
        if (active) {
          setError(message || 'This verification link is invalid or expired.');
          setStatus('error');
        }
      });

    return () => { active = false; };
  }, [loading, token, verifyEmail]);

  const displayStatus = !token ? 'error' : status;
  const displayError = token ? error : 'This verification link is missing its token.';

  return (
    <div className="center-page" style={{ background: 'linear-gradient(135deg, #002147 0%, #003366 100%)', padding: '2rem 1rem' }}>
      <div className="card" style={{ width: '100%', maxWidth: 520, textAlign: 'center' }}>
        {displayStatus === 'checking' && (
          <>
            <h1>Confirming your email</h1>
            <p role="status">Please wait while we verify your registration.</p>
          </>
        )}
        {displayStatus === 'verified' && (
          <>
            <h1>Email verified</h1>
            <p role="status">Your registration is confirmed. You can now continue to your account.</p>
            <Link className="btn btn-primary" to="/dashboard">Continue to dashboard</Link>
          </>
        )}
        {displayStatus === 'error' && (
          <>
            <h1>Could not verify email</h1>
            <p className="alert alert-error" role="alert">{displayError}</p>
            <p>Sign in to request a new verification link.</p>
            <Link className="btn btn-primary" to="/login">Go to sign in</Link>
          </>
        )}
      </div>
    </div>
  );
}
