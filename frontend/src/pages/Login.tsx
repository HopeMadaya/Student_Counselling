import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import PasswordInput from '../components/PasswordInput';

export default function Login() {
  const { login, resendVerification } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<'student' | 'counsellor' | 'admin'>('student');
  const [verificationRequired, setVerificationRequired] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    setVerificationRequired(false);
    setLoading(true);
    try {
      await login({ email, password });
      navigate('/dashboard');
    } catch (err: any) {
      if (err.response?.data?.verificationRequired) {
        setVerificationRequired(true);
      }
      setError(err.response?.data?.message || 'Login failed. Please check your credentials.');
    } finally {
      setLoading(false);
    }
  };

  const handleResendVerification = async () => {
    setError('');
    setMessage('');
    setLoading(true);
    try {
      await resendVerification(email, password);
      setMessage(`A verification link was sent to ${email}. Open that email and click the link to confirm your account.`);
    } catch (err: any) {
      setError(err.response?.data?.message || 'Could not send another verification link.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="auth-shell">
      <section className="auth-brand-panel" aria-label="UCU Tele-Counselling">
        <img className="auth-brand-mark" src="/ucu-logo.png" alt="Uganda Christian University" />
        <p className="auth-campus">Uganda Christian University · Mukono</p>
        <h1>Confidential support, when you need it.</h1>
        <p className="auth-brand-copy">
          Request appointments, join secure sessions, and stay connected with UCU counsellors.
        </p>
        <div className="auth-trust-list">
          <span>Private appointments</span>
          <span>Secure voice &amp; video</span>
          <span>Email reminders</span>
        </div>
      </section>

      <section className="auth-card-panel">
        <div className="auth-card">
          <div className="auth-card-heading">
            <p className="auth-eyebrow">Welcome back</p>
            <h2>Sign in to your account</h2>
            <p>Use your UCU system credentials to continue.</p>
          </div>

          {error && <div className="alert alert-error" role="alert">{error}</div>}
          {message && <div className="alert alert-success" role="status">{message}</div>}

          <form onSubmit={handleSubmit} className="auth-form">
            <div className="form-group">
              <label htmlFor="role">Account type</label>
              <select id="role" value={role} onChange={(e) => setRole(e.target.value as 'student' | 'counsellor' | 'admin')}>
                <option value="student">Student</option>
                <option value="counsellor">Counsellor</option>
                <option value="admin">Administrator</option>
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="email">Email address</label>
              <input
                id="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                placeholder={role === 'counsellor' ? 'name@ucu.ac.ug' : 'name@student.ucu.ac.ug'}
                autoComplete="email"
              />
            </div>
            <div className="form-group">
              <label htmlFor="password">Password</label>
              <PasswordInput
                id="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                placeholder="Enter your password"
                autoComplete="current-password"
              />
            </div>
            <button type="submit" className="btn btn-primary auth-submit" disabled={loading}>
              {loading ? 'Signing in…' : 'Sign in'}
            </button>
          </form>

          {verificationRequired && (
            <div className="verification-panel">
              <p>Confirm your email using the link sent to {email}. If it has expired or did not arrive, request a new one.</p>
              <button type="button" className="text-button" onClick={() => void handleResendVerification()} disabled={loading}>
                Resend verification link
              </button>
            </div>
          )}

          <div className="auth-links">
            <p>New student? <Link to="/register">Create an account</Link></p>
            <p>Are you a counsellor? <Link to="/counsellor-register">Request access</Link></p>
          </div>
        </div>
      </section>
    </main>
  );
}
