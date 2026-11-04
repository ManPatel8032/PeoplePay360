import { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../../auth/AuthContext.jsx';
import AuthLayout from './AuthLayout.jsx';
import { api } from '../../api.js';

/** Server messages are already user-safe; this only adds guidance per status. */
function hintFor(status) {
  if (status === 423) return 'Too many failed attempts locked the account temporarily.';
  if (status === 429) return 'Slow down for a moment, then try again.';
  if (status === 403) return 'Contact an administrator to reactivate this account.';
  return null;
}

export default function LoginPage() {
  const { login, loginDemo } = useAuth();
  const [profiles, setProfiles] = useState([]);
  const [selectedDemo, setSelectedDemo] = useState(null);

  useEffect(() => {
    let alive = true;
    api.get('/auth/demo', { skipCache: true }).then(data => {
      if (alive) setProfiles(data.profiles || []);
    }).catch(() => {});
    return () => { alive = false; };
  }, []);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(null);

  async function openDemo(profile) {
    setSubmitting(true);
    setSelectedDemo(profile);
    setError(null);
    try {
      await loginDemo(profile);
      setDone('/');
    } catch (err) {
      setError({ message: err.message, hint: hintFor(err.status) });
    } finally {
      setSubmitting(false);
      setSelectedDemo(null);
    }
  }

  function validate() {
    const errs = {};
    if (!email.trim()) errs.email = 'Email is required';
    else if (!/^\S+@\S+\.\S+$/.test(email.trim())) errs.email = 'Enter a valid email address';
    if (!password) errs.password = 'Password is required';
    setFieldErrors(errs);
    return Object.keys(errs).length === 0;
  }

  async function onSubmit(e) {
    e.preventDefault();
    setError(null);
    if (!validate()) return;

    setSubmitting(true);
    try {
      await login(email.trim(), password);
      setDone('/');
    } catch (err) {
      setError({ message: err.message, hint: hintFor(err.status) });
      setPassword('');
    } finally {
      setSubmitting(false);
    }
  }

  if (done) return <Navigate to={done} replace />;

  return (
    <AuthLayout
      title={profiles.length ? 'Your people. One place.' : 'Sign in'}
      subtitle={profiles.length ? 'Explore PeoplePay360 from two perspectives.' : 'HR and payroll operations for your organisation.'}
      footer={profiles.length ? 'Demo profiles use fictional data. Your organisation account stays separate.' : 'Need an account? Contact your HR administrator.'}
    >
      {profiles.length > 0 && (
        <section className="demo-access" aria-label="Try the demo">
          <div className="demo-access-heading"><span>TRY THE LIVE EXPERIENCE</span><span className="demo-readonly">Read-only</span></div>
          <div className="demo-profiles">
            {profiles.map(profile => (
              <button key={profile.id} type="button" className={`demo-profile demo-profile-${profile.id}`}
                disabled={submitting} onClick={() => openDemo(profile.id)}>
                <span className="demo-profile-mark" aria-hidden="true">{profile.id === 'admin' ? 'A' : 'R'}</span>
                <strong>{selectedDemo === profile.id ? 'Opening demo…' : profile.label}</strong>
                <span>{profile.description}</span>
                <span className="demo-profile-cta">Explore {profile.id === 'admin' ? 'workspace' : 'my profile'} <span aria-hidden="true">→</span></span>
              </button>
            ))}
          </div>
          <p className="demo-access-note">No signup. No password. Sample data ready to explore.</p>
          <div className="auth-divider"><span>or sign in to your account</span></div>
        </section>
      )}
      <form onSubmit={onSubmit} noValidate>
        {error && (
          <div className="alert alert-error" role="alert" style={{ marginBottom: 16, display: 'block' }}>
            <strong>{error.message}</strong>
            {error.hint && <div style={{ marginTop: 4, fontWeight: 400 }}>{error.hint}</div>}
          </div>
        )}

        <div className="field" style={{ marginBottom: 16 }}>
          <label htmlFor="email">Work email</label>
          <input
            id="email"
            className="input"
            type="email"
            name="email"
            autoComplete="email"
            autoFocus
            placeholder="you@company.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={!!fieldErrors.email}
          />
          {fieldErrors.email && <span className="err">{fieldErrors.email}</span>}
        </div>

        <div className="field" style={{ marginBottom: 24 }}>
          <label htmlFor="password">Password</label>
          <div className="input-group">
            <input
              id="password"
              className="input"
              type={showPassword ? 'text' : 'password'}
              name="password"
              autoComplete="current-password"
              placeholder="Your password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-invalid={!!fieldErrors.password}
            />
            <button
              type="button"
              className="input-adornment"
              onClick={() => setShowPassword((s) => !s)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
            >
              {showPassword ? 'Hide' : 'Show'}
            </button>
          </div>
          {fieldErrors.password && <span className="err">{fieldErrors.password}</span>}
        </div>

        <button className="btn btn-primary" type="submit" disabled={submitting} style={{ width: '100%', justifyContent: 'center' }}>
          {submitting && !selectedDemo ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </AuthLayout>
  );
}
