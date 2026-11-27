import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router-dom';
import PasswordInput from '../components/PasswordInput';
import { workspaceService } from '../services/workspaceService';
import type { AdminDepartment } from '../services/workspaceService';
import '../styles/workspace.css';

const initialForm = {
  firstName: '',
  lastName: '',
  email: '',
  password: '',
  confirmPassword: '',
  adminDepartment: 'counselling' as AdminDepartment,
};

function requestErrorMessage(error: unknown) {
  const requestError = error as {
    code?: string;
    response?: { data?: { message?: string } };
  };
  if (requestError.response?.data?.message) return requestError.response.data.message;
  if (requestError.code === 'ERR_NETWORK') return 'Could not reach the server. Check your connection and try again.';
  return 'Could not create the admin account. Please try again.';
}

export default function AdminAccountSignup() {
  const [form, setForm] = useState(initialForm);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    setMessage('');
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
      await workspaceService.createAdminAccount({
        firstName: form.firstName.trim(),
        lastName: form.lastName.trim(),
        email: form.email.trim(),
        password: form.password,
        adminDepartment: form.adminDepartment,
      });
      setForm(initialForm);
      setMessage('Admin account created and ready to sign in. Share the initial password with the new administrator through a secure channel.');
    } catch (createError) {
      setError(requestErrorMessage(createError));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="workspace-shell">
      <main className="workspace-content admin-signup-content">
        <div className="admin-signup-toolbar">
          <Link className="btn btn-outline" to="/dashboard">Back to System Admin dashboard</Link>
        </div>
        <div className="workspace-heading">
          <p className="workspace-eyebrow">IT System Admin</p>
          <h1>Admin Account Signup</h1>
          <p>Create a separate account for an IT System Admin or Counsellor Manager.</p>
        </div>

        <section className="workspace-section admin-signup-form">
          <div className="section-heading">
            <div>
              <p className="workspace-eyebrow">Restricted account provisioning</p>
              <h2>New administrator details</h2>
            </div>
          </div>
          <p className="field-hint admin-signup-notice">
            This is not public registration. Only an IT or unassigned legacy admin can use this page.
            Confirm the staff member’s identity before creating the account. It becomes active and verified immediately;
            share the initial password securely.
          </p>
          {error && <p className="workspace-alert error" role="alert">{error}</p>}
          {message && <p className="workspace-alert success" role="status">{message}</p>}

          <form onSubmit={(event) => void handleSubmit(event)}>
            <div className="admin-signup-form-row">
              <div className="form-group">
                <label htmlFor="admin-first-name">First name</label>
                <input
                  id="admin-first-name"
                  name="firstName"
                  autoComplete="given-name"
                  maxLength={100}
                  required
                  value={form.firstName}
                  onChange={(event) => setForm((current) => ({ ...current, firstName: event.target.value }))}
                />
              </div>
              <div className="form-group">
                <label htmlFor="admin-last-name">Last name</label>
                <input
                  id="admin-last-name"
                  name="lastName"
                  autoComplete="family-name"
                  maxLength={100}
                  required
                  value={form.lastName}
                  onChange={(event) => setForm((current) => ({ ...current, lastName: event.target.value }))}
                />
              </div>
            </div>
            <div className="form-group">
              <label htmlFor="admin-email">Email address</label>
              <input
                id="admin-email"
                name="email"
                type="email"
                autoComplete="email"
                required
                value={form.email}
                onChange={(event) => setForm((current) => ({ ...current, email: event.target.value }))}
              />
              <small className="field-hint">This will be the administrator’s sign-in email.</small>
            </div>
            <div className="form-group">
              <label htmlFor="admin-department">Admin department</label>
              <select
                id="admin-department"
                name="adminDepartment"
                value={form.adminDepartment}
                onChange={(event) => setForm((current) => ({
                  ...current,
                  adminDepartment: event.target.value as AdminDepartment,
                }))}
              >
                <option value="counselling">Counselling — Counsellor Manager</option>
                <option value="it">IT — System Admin</option>
              </select>
            </div>
            <div className="admin-signup-form-row">
              <div className="form-group">
                <label htmlFor="admin-password">Initial password</label>
                <PasswordInput
                  id="admin-password"
                  name="password"
                  autoComplete="new-password"
                  minLength={8}
                  maxLength={72}
                  required
                  value={form.password}
                  onChange={(event) => setForm((current) => ({ ...current, password: event.target.value }))}
                />
              </div>
              <div className="form-group">
                <label htmlFor="admin-confirm-password">Confirm initial password</label>
                <PasswordInput
                  id="admin-confirm-password"
                  name="confirmPassword"
                  autoComplete="new-password"
                  minLength={8}
                  maxLength={72}
                  required
                  value={form.confirmPassword}
                  onChange={(event) => setForm((current) => ({ ...current, confirmPassword: event.target.value }))}
                />
              </div>
            </div>
            <button type="submit" className="btn btn-primary" disabled={loading}>
              {loading ? 'Creating account…' : 'Create Admin Account'}
            </button>
          </form>
        </section>
      </main>
    </div>
  );
}
