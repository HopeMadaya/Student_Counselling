import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router-dom';
import PasswordInput from '../components/PasswordInput';
import { authService } from '../services/authService';

export default function CounsellorRegister() {
  const [form, setForm] = useState({
    firstName: '',
    lastName: '',
    email: '',
    department: '',
    jobSpecialisation: '',
    password: '',
    confirmPassword: '',
  });
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    if (form.password !== form.confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    if (form.password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }

    setLoading(true);
    try {
      await authService.requestCounsellorAccount({
        firstName: form.firstName.trim(),
        lastName: form.lastName.trim(),
        email: form.email.trim(),
        department: form.department.trim(),
        jobSpecialisation: form.jobSpecialisation.trim(),
        password: form.password,
      });
      setSubmitted(true);
    } catch (requestError) {
      const message = (requestError as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setError(message || 'Could not submit the request. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="center-page auth-page">
      <div className="card auth-card" style={{ maxWidth: 560 }}>
        <div style={{ textAlign: 'center', marginBottom: '1.25rem' }}>
          <img className="auth-page-logo" src="/ucu-logo.png" alt="Uganda Christian University" />
          <h1 style={{ color: 'var(--navy)', fontSize: '1.35rem' }}>Counsellor Account Request</h1>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem' }}>UCU Tele-Counselling</p>
        </div>

        {submitted ? (
          <>
            <div className="alert" role="status">
              Your request has been submitted for authorized UCU staff review. Your account will not be active until it is approved. After approval, sign in with the email and password you provided.
            </div>
            <p style={{ textAlign: 'center', marginTop: '1rem' }}><Link to="/login">Back to sign in</Link></p>
          </>
        ) : (
          <>
            <p className="field-hint">
              Provide your counsellor details below. UCU staff must approve the request before a counsellor account is created.
            </p>
            {error && <div className="alert alert-error" role="alert">{error}</div>}
            <form onSubmit={handleSubmit}>
              <div className="form-two-column">
                <div className="form-group">
                  <label htmlFor="counsellor-first-name">First name</label>
                  <input id="counsellor-first-name" value={form.firstName} onChange={(event) => setForm({ ...form, firstName: event.target.value })} maxLength={100} autoComplete="given-name" required />
                </div>
                <div className="form-group">
                  <label htmlFor="counsellor-last-name">Last name</label>
                  <input id="counsellor-last-name" value={form.lastName} onChange={(event) => setForm({ ...form, lastName: event.target.value })} maxLength={100} autoComplete="family-name" required />
                </div>
              </div>
              <div className="form-group">
                <label htmlFor="counsellor-email">Email</label>
                <input id="counsellor-email" type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} autoComplete="email" required />
              </div>
              <div className="form-group">
                <label htmlFor="counsellor-department">Department</label>
                <input id="counsellor-department" value={form.department} onChange={(event) => setForm({ ...form, department: event.target.value })} maxLength={150} placeholder="e.g. Student Counselling" required />
              </div>
              <div className="form-group">
                <label htmlFor="counsellor-specialisation">Job specialisation</label>
                <input id="counsellor-specialisation" value={form.jobSpecialisation} onChange={(event) => setForm({ ...form, jobSpecialisation: event.target.value })} maxLength={80} placeholder="e.g. Academic Stress" required />
              </div>
              <div className="form-two-column">
                <div className="form-group">
                  <label htmlFor="counsellor-password">Password</label>
                  <PasswordInput id="counsellor-password" value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} minLength={8} autoComplete="new-password" required />
                </div>
                <div className="form-group">
                  <label htmlFor="counsellor-confirm-password">Confirm password</label>
                  <PasswordInput id="counsellor-confirm-password" value={form.confirmPassword} onChange={(event) => setForm({ ...form, confirmPassword: event.target.value })} autoComplete="new-password" required />
                </div>
              </div>
              <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={loading}>
                {loading ? 'Submitting request…' : 'Submit account request'}
              </button>
            </form>
            <p style={{ textAlign: 'center', marginTop: '1rem', fontSize: '0.9rem' }}>
              Already have an account? <Link to="/login">Sign in</Link>
            </p>
          </>
        )}
      </div>
    </div>
  );
}
