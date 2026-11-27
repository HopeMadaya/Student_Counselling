import { useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import AdminWorkspace from '../components/AdminWorkspace';
import CounsellorWorkspace from '../components/CounsellorWorkspace';
import StudentWorkspace from '../components/StudentWorkspace';
import '../styles/workspace.css';

export default function Dashboard() {
  const { user, logout, loading } = useAuth();
  const [logoutError, setLogoutError] = useState('');

  if (loading) {
    return (
      <div className="center-page">
        <div className="spinner" />
      </div>
    );
  }

  if (!user) return <Navigate to="/login" replace />;

  const handleLogout = async () => {
    try {
      await logout();
    } catch {
      setLogoutError('Could not sign out. Please try again.');
    }
  };

  return (
    <div className="workspace-shell">
      <header className="workspace-header">
        <div className="workspace-brand">
          <img className="workspace-brand-mark" src="/ucu-logo.png" alt="" />
          <div>
            <strong>UCU Tele-Counselling</strong>
            <span>Student Appointment System · Mukono</span>
          </div>
        </div>
        <div className="workspace-account">
          <span>{user.firstName} {user.lastName}</span>
          <button className="btn btn-gold" onClick={handleLogout}>Sign out</button>
        </div>
      </header>
      <main className="workspace-content">
        {logoutError && <p className="workspace-alert error">{logoutError}</p>}
        {user.role === 'student' && <StudentWorkspace />}
        {user.role === 'counsellor' && <CounsellorWorkspace />}
        {user.role === 'admin' && <AdminWorkspace key={user.adminDepartment ?? 'legacy'} department={user.adminDepartment ?? null} />}
      </main>
    </div>
  );
}
