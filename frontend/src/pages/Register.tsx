import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import PasswordInput from '../components/PasswordInput';

function registrationErrorMessage(error: unknown) {
  const requestError = error as {
    code?: string;
    response?: {
      data?: {
        message?: string;
        errors?: { msg?: string }[];
      };
    };
  };
  const data = requestError.response?.data;
  if (data?.message) return data.message;
  if (data?.errors?.length) {
    return data.errors.map((item) => item.msg).filter(Boolean).join('. ');
  }
  if (requestError.code === 'ERR_NETWORK') {
    return 'Could not reach the server. Check your connection and try again.';
  }
  return 'Registration failed. Check the highlighted fields and try again.';
}

export default function Register() {
  const { register, resendVerification } = useAuth();
  const [form, setForm] = useState({
    firstName: '',
    lastName: '',
    email: '',
    password: '',
    confirmPassword: '',
  });
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [verificationPending, setVerificationPending] = useState(false);
  const [verificationEmail, setVerificationEmail] = useState('');
  const [loading, setLoading] = useState(false);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setForm({ ...form, [e.target.name]: e.target.value });
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (form.password !== form.confirmPassword) {
      setError('Passwords do not match');
      return;
    }
    if (form.password.length < 8) {
      setError('Password must be at least 8 characters');
      return;
    }
    setLoading(true);
    try {
      await register({
        role: 'student',
        firstName: form.firstName,
        lastName: form.lastName,
        email: form.email,
        password: form.password,
      });
      setVerificationEmail(form.email);
      setVerificationPending(true);
      setMessage(`A verification link has been sent to ${form.email}. Open the email and click the link to confirm your registration.`);
    } catch (err: unknown) {
      const errorData = (err as {
        response?: { data?: { verificationPending?: boolean; email?: string } };
      })?.response?.data;
      if (errorData?.verificationPending) {
        setVerificationEmail(errorData.email || form.email);
        setVerificationPending(true);
      }
      setError(registrationErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async () => {
    setError('');
    setMessage('');
    setLoading(true);
    try {
      await resendVerification(verificationEmail, form.password);
      setMessage(`A new verification link has been sent to ${verificationEmail}.`);
    } catch (err: any) {
      setError(err.response?.data?.message || 'Could not send another verification link.');
    } finally {
      setLoading(false);
    }
  };

  if (verificationPending) {
    return (
      <div className="center-page auth-page">
        <div className="card auth-card" style={{ maxWidth: 520 }}>
          <div style={{ textAlign: 'center', marginBottom: '1.25rem' }}>
            <img className="auth-page-logo" src="/ucu-logo.png" alt="Uganda Christian University" />
            <h1 style={{ color: 'var(--navy)', fontSize: '1.35rem' }}>Check your email</h1>
            <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem' }}>
              Open the verification email sent to {verificationEmail} and click its link. The link expires in 24 hours.
            </p>
          </div>
          {error && <div className="alert alert-error" role="alert">{error}</div>}
          {message && <div className="alert" role="status">{message}</div>}
          <button type="button" className="btn btn-primary" style={{ width: '100%' }} onClick={() => void handleResend()} disabled={loading}>
            {loading ? 'Sending…' : 'Resend verification link'}
          </button>
          <p style={{ textAlign: 'center', marginTop: '1rem', fontSize: '0.9rem' }}>
            <Link to="/login">Back to sign in</Link>
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="center-page auth-page">
      <div className="card auth-card" style={{ maxWidth: 520 }}>
        <div style={{ textAlign: 'center', marginBottom: '1.25rem' }}>
          <img className="auth-page-logo" src="/ucu-logo.png" alt="Uganda Christian University" />
          <h1 style={{ color: 'var(--navy)', fontSize: '1.35rem' }}>Student Registration</h1>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem' }}>UCU Mukono Main Campus</p>
        </div>

        {error && <div className="alert alert-error">{error}</div>}

        <form onSubmit={handleSubmit}>
          <div className="form-group"><label>Account type</label><input value="Student" disabled /></div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
            <div className="form-group">
              <label>First Name</label>
              <input name="firstName" value={form.firstName} onChange={handleChange} required />
            </div>
            <div className="form-group">
              <label>Last Name</label>
              <input name="lastName" value={form.lastName} onChange={handleChange} required />
            </div>
          </div>
          <div className="form-group">
            <label>Email</label>
            <input
              name="email"
              type="email"
              value={form.email}
              onChange={handleChange}
              required
              placeholder="you@gmail.com"
            />
            <small className="field-hint">Use an inbox you can access. It will be your login email and receive your confirmation link.</small>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
            <div className="form-group">
              <label>Password</label>
              <PasswordInput
                name="password"
                value={form.password}
                onChange={handleChange}
                required
                minLength={8}
              />
            </div>
            <div className="form-group">
              <label>Confirm Password</label>
              <PasswordInput
                name="confirmPassword"
                value={form.confirmPassword}
                onChange={handleChange}
                required
              />
            </div>
          </div>
          <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={loading}>
            {loading ? 'Creating account…' : 'Register'}
          </button>
        </form>
        <p style={{ textAlign: 'center', marginTop: '1rem', fontSize: '0.9rem' }}>
          Already have an account? <Link to="/login">Sign in</Link>
        </p>
      </div>
    </div>
  );
}
