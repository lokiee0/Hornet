import React, { useState, useEffect } from 'react';
import { 
  Activity, 
  Plus, 
  Trash2, 
  RefreshCw, 
  LogOut, 
  User, 
  ExternalLink, 
  Globe, 
  Clock, 
  ShieldAlert, 
  CheckCircle,
  X,
  Key,
  Users,
  CreditCard,
  Link2,
  AlertTriangle,
  ChevronRight,
  Copy,
  Info
} from 'lucide-react';
import { ResponsiveContainer, LineChart, Line, Tooltip } from 'recharts';

const API_BASE = window.location.origin + '/api';

export default function App() {
  // Routing checks
  const isPublicStatusRoute = window.location.pathname.startsWith('/status/');
  const publicMonitorId = isPublicStatusRoute ? window.location.pathname.split('/').pop() : null;

  const urlParams = new URLSearchParams(window.location.search);
  const resetToken = urlParams.get('token');
  const isResetPasswordRoute = window.location.pathname.startsWith('/reset-password') || !!resetToken;

  // Session & UI states
  const [token, setToken] = useState(localStorage.getItem('token') || '');
  const [isLogin, setIsLogin] = useState(true);
  const [authData, setAuthData] = useState({ email: '', password: '', name: '' });
  const [authError, setAuthError] = useState('');
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotMsg, setForgotMsg] = useState('');
  const [forgotError, setForgotError] = useState('');
  const [showForgotForm, setShowForgotForm] = useState(false);

  // Password reset state
  const [newPassword, setNewPassword] = useState('');
  const [resetMsg, setResetMsg] = useState('');
  const [resetError, setResetError] = useState('');

  // Dashboard state
  const [user, setUser] = useState(null);
  const [currentTab, setCurrentTab] = useState('monitors'); // monitors | teams | keys | billing | incidents
  const [stats, setStats] = useState({ totalMonitors: 0, activeMonitors: 0, downMonitors: 0, activeIncidents: 0, overallUptime: 100 });
  const [monitors, setMonitors] = useState([]);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  // Modal State for Monitor Creation
  const [showModal, setShowModal] = useState(false);
  const [newMonitor, setNewMonitor] = useState({ 
    name: '', 
    url: '', 
    check_interval: 300, 
    type: 'HTTP', 
    port: 80, 
    dnsType: 'A', 
    cooldown: 30,
    teamId: ''
  });
  const [modalError, setModalError] = useState('');

  // Teams state
  const [teams, setTeams] = useState([]);
  const [activeTeamId, setActiveTeamId] = useState(null);
  const [newTeamName, setNewTeamName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState('MEMBER');
  const [teamError, setTeamError] = useState('');

  // API Keys state
  const [apiKeys, setApiKeys] = useState([]);
  const [newKeyName, setNewKeyName] = useState('');
  const [generatedKey, setGeneratedKey] = useState(null); // stores raw string returned on creation
  const [apiKeyError, setApiKeyError] = useState('');

  // Billing state
  const [billingInfo, setBillingInfo] = useState({ subscription: null, activeMonitorsCount: 0 });
  const [billingError, setBillingError] = useState('');

  // Incidents state
  const [incidents, setIncidents] = useState([]);

  // Public status state
  const [publicData, setPublicData] = useState(null);
  const [publicError, setPublicError] = useState('');

  // ── 1. Public Status Page View ────────────────────────
  useEffect(() => {
    if (isPublicStatusRoute && publicMonitorId) {
      setLoading(true);
      fetch(`${API_BASE}/public/monitors/${publicMonitorId}`)
        .then(res => {
          if (!res.ok) throw new Error('Status page not found');
          return res.json();
        })
        .then(data => setPublicData(data))
        .catch(err => setPublicError(err.message))
        .finally(() => setLoading(false));
    }
  }, [isPublicStatusRoute, publicMonitorId]);

  // ── 2. Reset Password Submit ─────────────────────────
  const handleResetPassword = async (e) => {
    e.preventDefault();
    setResetError('');
    setResetMsg('');
    try {
      const res = await fetch(`${API_BASE}/auth/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: resetToken, password: newPassword })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Password reset failed');
      setResetMsg(data.message);
      setTimeout(() => {
        window.location.href = window.location.origin; // redirect home
      }, 3000);
    } catch (err) {
      setResetError(err.message);
    }
  };

  // ── 3. Forgot Password Request ───────────────────────
  const handleForgotPassword = async (e) => {
    e.preventDefault();
    setForgotError('');
    setForgotMsg('');
    try {
      const res = await fetch(`${API_BASE}/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: forgotEmail })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Request failed');
      setForgotMsg(data.message);
    } catch (err) {
      setForgotError(err.message);
    }
  };

  // ── 4. Main Authentication Logic ──────────────────────
  const handleAuthChange = (e) => {
    setAuthData({ ...authData, [e.target.name]: e.target.value });
    setAuthError('');
  };

  const handleAuthSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setAuthError('');
    
    const endpoint = isLogin ? '/auth/login' : '/auth/register';
    try {
      const res = await fetch(`${API_BASE}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(authData)
      });
      
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Authentication failed');
      }

      localStorage.setItem('token', data.token);
      setToken(data.token);
      setUser(data.user);
    } catch (err) {
      setAuthError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleLogout = () => {
    localStorage.removeItem('token');
    setToken('');
    setUser(null);
    setMonitors([]);
    setTeams([]);
    setApiKeys([]);
    setIncidents([]);
    setBillingInfo({ subscription: null, activeMonitorsCount: 0 });
  };

  // ── 5. Fetch Dashboard Content Scoped by Tab ────────
  const fetchDashboardData = async (showSpinner = false) => {
    if (!token) return;
    if (showSpinner) setRefreshing(true);
    
    try {
      const headers = { 'Authorization': `Bearer ${token}` };
      
      // Always fetch stats
      const statsRes = await fetch(`${API_BASE}/stats`, { headers });
      const statsData = await statsRes.json();
      if (statsRes.ok) setStats(statsData);
      
      // Fetch specifically for current tab
      if (currentTab === 'monitors') {
        const monitorsRes = await fetch(`${API_BASE}/monitors`, { headers });
        const monitorsData = await monitorsRes.json();
        if (monitorsRes.ok) setMonitors(monitorsData);
      } else if (currentTab === 'teams') {
        const teamsRes = await fetch(`${API_BASE}/teams`, { headers });
        const teamsData = await teamsRes.json();
        if (teamsRes.ok) {
          setTeams(teamsData);
          if (teamsData.length > 0 && !activeTeamId) {
            setActiveTeamId(teamsData[0].id);
          }
        }
      } else if (currentTab === 'keys') {
        const keysRes = await fetch(`${API_BASE}/keys`, { headers });
        const keysData = await keysRes.json();
        if (keysRes.ok) setApiKeys(keysData);
      } else if (currentTab === 'billing') {
        const billingRes = await fetch(`${API_BASE}/billing`, { headers });
        const billingData = await billingRes.json();
        if (billingRes.ok) setBillingInfo(billingData);
      } else if (currentTab === 'incidents') {
        const incidentsRes = await fetch(`${API_BASE}/incidents`, { headers });
        const incidentsData = await incidentsRes.json();
        if (incidentsRes.ok) setIncidents(incidentsData);
      }
    } catch (err) {
      console.error('Failed to fetch dashboard data:', err);
    } finally {
      if (showSpinner) setRefreshing(false);
    }
  };

  // On tab switch, fetch tab data
  useEffect(() => {
    if (token) {
      fetchDashboardData(true);
    }
  }, [token, currentTab]);

  // Fetch User Info on start
  useEffect(() => {
    if (token) {
      fetch(`${API_BASE}/auth/me`, {
        headers: { 'Authorization': `Bearer ${token}` }
      })
      .then(res => {
        if (!res.ok) throw new Error('Session expired');
        return res.json();
      })
      .then(userData => setUser(userData))
      .catch(() => handleLogout());
    }
  }, [token]);

  // Periodic Refresh Dashboard (10 seconds)
  useEffect(() => {
    if (token) {
      fetchDashboardData();
      const interval = setInterval(() => fetchDashboardData(), 10000);
      return () => clearInterval(interval);
    }
  }, [token, currentTab]);

  // ── 6. Monitor CRUD Actions ────────────────────────────
  const handleCreateMonitor = async (e) => {
    e.preventDefault();
    setModalError('');
    
    try {
      const res = await fetch(`${API_BASE}/monitors`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify(newMonitor)
      });
      
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to create monitor');
      }

      setShowModal(false);
      setNewMonitor({ 
        name: '', 
        url: '', 
        check_interval: 300, 
        type: 'HTTP', 
        port: 80, 
        dnsType: 'A', 
        cooldown: 30,
        teamId: ''
      });
      fetchDashboardData(true);
    } catch (err) {
      setModalError(err.message);
    }
  };

  const handleToggleActive = async (monitorId, currentActive) => {
    try {
      const res = await fetch(`${API_BASE}/monitors/${monitorId}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ is_active: !currentActive })
      });
      if (!res.ok) {
        const data = await res.json();
        alert(data.error || 'Failed to toggle status');
      } else {
        fetchDashboardData();
      }
    } catch (err) {
      console.error('Failed to toggle active state:', err);
    }
  };

  const handleDeleteMonitor = async (monitorId) => {
    if (!confirm('Are you sure you want to delete this monitor?')) return;
    
    try {
      const res = await fetch(`${API_BASE}/monitors/${monitorId}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (res.ok) {
        fetchDashboardData(true);
      }
    } catch (err) {
      console.error('Failed to delete monitor:', err);
    }
  };

  // ── 7. Teams Management Actions ────────────────────────
  const handleCreateTeam = async (e) => {
    e.preventDefault();
    setTeamError('');
    try {
      const res = await fetch(`${API_BASE}/teams`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ name: newTeamName })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to create team');
      setNewTeamName('');
      setTeamError('');
      fetchDashboardData(true);
    } catch (err) {
      setTeamError(err.message);
    }
  };

  const handleInviteMember = async (e) => {
    e.preventDefault();
    setTeamError('');
    try {
      const res = await fetch(`${API_BASE}/teams/${activeTeamId}/members`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ email: inviteEmail, role: inviteRole })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Invitation failed');
      setInviteEmail('');
      fetchDashboardData(true);
    } catch (err) {
      setTeamError(err.message);
    }
  };

  const handleRemoveMember = async (userId) => {
    if (!confirm('Are you sure you want to remove this member?')) return;
    setTeamError('');
    try {
      const res = await fetch(`${API_BASE}/teams/${activeTeamId}/members/${userId}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to remove member');
      fetchDashboardData(true);
    } catch (err) {
      setTeamError(err.message);
    }
  };

  // ── 8. API Keys Actions ────────────────────────────────
  const handleCreateApiKey = async (e) => {
    e.preventDefault();
    setApiKeyError('');
    setGeneratedKey(null);
    try {
      const res = await fetch(`${API_BASE}/keys`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ name: newKeyName })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to generate key');
      setNewKeyName('');
      setGeneratedKey(data.key);
      fetchDashboardData(true);
    } catch (err) {
      setApiKeyError(err.message);
    }
  };

  const handleRevokeApiKey = async (keyId) => {
    if (!confirm('Are you sure you want to revoke this API key? Checks using it will fail.')) return;
    setApiKeyError('');
    try {
      const res = await fetch(`${API_BASE}/keys/${keyId}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (!res.ok) throw new Error('Revocation failed');
      fetchDashboardData(true);
    } catch (err) {
      setApiKeyError(err.message);
    }
  };

  // ── 9. Billing Actions ─────────────────────────────────
  const handleUpgradePlan = async () => {
    setBillingError('');
    try {
      const res = await fetch(`${API_BASE}/billing/upgrade`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Upgrade failed');
      fetchDashboardData(true);
    } catch (err) {
      setBillingError(err.message);
    }
  };

  const handleDowngradePlan = async () => {
    if (!confirm('Downgrading will deactivate monitors exceeding the free limit (3 monitors) and reset check intervals to at least 60 seconds. Proceed?')) return;
    setBillingError('');
    try {
      const res = await fetch(`${API_BASE}/billing/downgrade`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Downgrade failed');
      fetchDashboardData(true);
    } catch (err) {
      setBillingError(err.message);
    }
  };

  // ── RENDER — 1. Public Status Page View ───────────────
  if (isPublicStatusRoute) {
    if (loading) return <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh' }}><h3>Loading status page...</h3></div>;
    if (publicError) return <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh', color: 'var(--danger)' }}><h3>Error: {publicError}</h3></div>;

    const data = publicData || { name: 'Monitor', status: 'unknown', uptimePct: 100, avgResponseTime: 0, latestChecks: [] };
    const isUp = data.status === 'up';

    return (
      <div className="public-status-wrapper animate-float">
        <div className="public-status-header">
          <Activity size={48} style={{ color: 'var(--primary)' }} />
          <h1 className="brand-title" style={{ fontSize: '2.2rem' }}>HORNET STATUS</h1>
          <p style={{ color: 'var(--text-secondary)' }}>Public status page for {data.name}</p>
        </div>

        <div className={`public-status-indicator-banner ${isUp ? 'up' : 'down'}`}>
          {isUp ? <CheckCircle size={24} /> : <ShieldAlert size={24} />}
          <span>{data.name} is currently {isUp ? 'Operational' : 'Outage / Down'}</span>
        </div>

        <section className="stats-grid">
          <div className="glass-panel stat-card">
            <div className="stat-header">
              <span>Uptime pct</span>
              <Activity size={16} style={{ color: 'var(--primary)' }} />
            </div>
            <div className="stat-value" style={{ color: 'var(--success)' }}>
              {data.uptimePct}%
            </div>
          </div>
          <div className="glass-panel stat-card">
            <div className="stat-header">
              <span>Avg response time</span>
              <Clock size={16} style={{ color: 'var(--text-secondary)' }} />
            </div>
            <div className="stat-value">{data.avgResponseTime ? `${data.avgResponseTime}ms` : '—'}</div>
          </div>
          <div className="glass-panel stat-card">
            <div className="stat-header">
              <span>Interval</span>
              <Globe size={16} style={{ color: 'var(--text-secondary)' }} />
            </div>
            <div className="stat-value" style={{ fontSize: '1.6rem', marginTop: '0.2rem' }}>{data.checkInterval}s</div>
          </div>
        </section>

        {data.sslExpiry && (
          <div className="glass-panel" style={{ padding: '1rem 1.5rem', marginBottom: '2rem', display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
            <Info size={18} style={{ color: 'var(--success)' }} />
            <span style={{ fontSize: '0.9rem' }}>
              SSL Certificate is valid. Expires: <strong>{new Date(data.sslExpiry).toLocaleDateString()}</strong> 
              ({Math.max(0, Math.round((new Date(data.sslExpiry) - new Date()) / (1000 * 60 * 60 * 24)))} days remaining)
            </span>
          </div>
        )}

        <div className="glass-panel public-status-card">
          <h3 className="section-title">Response Time (Latency)</h3>
          <div style={{ height: '220px', width: '100%' }}>
            {data.latestChecks && data.latestChecks.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={data.latestChecks}>
                  <Tooltip 
                    content={({ active, payload }) => {
                      if (active && payload && payload.length) {
                        return (
                          <div style={{ background: '#111827', border: '1px solid var(--border-glow)', padding: '6px 10px', borderRadius: '4px', fontSize: '12px' }}>
                            <div>Latency: {payload[0].value}ms</div>
                            <div style={{ color: 'var(--text-secondary)' }}>{new Date(payload[0].payload.checkedAt).toLocaleTimeString()}</div>
                          </div>
                        );
                      }
                      return null;
                    }}
                  />
                  <Line 
                    type="monotone" 
                    dataKey="response_time" 
                    stroke="var(--primary)" 
                    strokeWidth={2} 
                    dot={false} 
                  />
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', color: 'var(--text-secondary)' }}>Awaiting metrics...</div>
            )}
          </div>
        </div>

        {data.incidents && data.incidents.length > 0 && (
          <div className="glass-panel incidents-card">
            <h3 className="section-title" style={{ marginBottom: '1rem' }}>Incident History</h3>
            <table className="incidents-table">
              <thead>
                <tr>
                  <th>Status</th>
                  <th>Outage Started</th>
                  <th>Outage Resolved</th>
                  <th>Duration</th>
                </tr>
              </thead>
              <tbody>
                {data.incidents.map((inc) => {
                  const duration = inc.resolvedAt 
                    ? `${Math.round((new Date(inc.resolvedAt) - new Date(inc.startedAt)) / 1000 / 60)} mins`
                    : 'Ongoing';

                  return (
                    <tr key={inc.id}>
                      <td>
                        <span style={{ color: inc.isResolved ? 'var(--success)' : 'var(--danger)', fontWeight: 600 }}>
                          {inc.isResolved ? 'Resolved' : 'Active Outage'}
                        </span>
                      </td>
                      <td>{new Date(inc.startedAt).toLocaleString()}</td>
                      <td>{inc.resolvedAt ? new Date(inc.resolvedAt).toLocaleString() : '—'}</td>
                      <td>{duration}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    );
  }

  // ── RENDER — 2. Reset Password Form View ──────────────
  if (isResetPasswordRoute) {
    return (
      <div className="app-container">
        <div className="auth-wrapper">
          <div className="glass-panel auth-card animate-float">
            <div className="auth-header">
              <div className="auth-logo">HORNET</div>
              <p style={{ color: 'var(--text-secondary)' }}>Password Reset Portal</p>
            </div>
            
            <form onSubmit={handleResetPassword}>
              <div className="form-group">
                <label className="form-label">Establish New Password</label>
                <input 
                  type="password" 
                  value={newPassword} 
                  onChange={(e) => setNewPassword(e.target.value)} 
                  className="form-input" 
                  placeholder="••••••••" 
                  required 
                />
              </div>

              {resetError && <div style={{ color: 'var(--danger)', fontSize: '0.875rem', marginBottom: '1rem', textAlign: 'center' }}>{resetError}</div>}
              {resetMsg && <div style={{ color: 'var(--success)', fontSize: '0.875rem', marginBottom: '1rem', textAlign: 'center' }}>{resetMsg}</div>}

              <button type="submit" className="btn-primary">
                Set New Password
              </button>
            </form>
            <div className="auth-switch">
              <span className="auth-switch-link" onClick={() => window.location.href = window.location.origin}>
                Back to Login
              </span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ── RENDER — 3. Login / Signup View (and Forgot Pwd) ────
  if (!token) {
    return (
      <div className="app-container">
        <div className="auth-wrapper">
          <div className="glass-panel auth-card animate-float">
            <div className="auth-header">
              <div className="auth-logo">HORNET</div>
              <p style={{ color: 'var(--text-secondary)' }}>Futuristic Uptime Monitoring Service</p>
            </div>
            
            {!showForgotForm ? (
              <form onSubmit={handleAuthSubmit}>
                {!isLogin && (
                  <div className="form-group">
                    <label className="form-label">Name</label>
                    <input 
                      type="text" 
                      name="name" 
                      value={authData.name} 
                      onChange={handleAuthChange} 
                      className="form-input" 
                      placeholder="John Doe" 
                      required 
                    />
                  </div>
                )}
                <div className="form-group">
                  <label className="form-label">Email Address</label>
                  <input 
                    type="email" 
                    name="email" 
                    value={authData.email} 
                    onChange={handleAuthChange} 
                    className="form-input" 
                    placeholder="your@email.com" 
                    required 
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Password</label>
                  <input 
                    type="password" 
                    name="password" 
                    value={authData.password} 
                    onChange={handleAuthChange} 
                    className="form-input" 
                    placeholder="••••••••" 
                    required 
                  />
                </div>

                {authError && (
                  <div style={{ color: 'var(--danger)', fontSize: '0.875rem', marginBottom: '1rem', textAlign: 'center' }}>
                    {authError}
                  </div>
                )}

                <button type="submit" className="btn-primary" disabled={loading}>
                  {loading ? 'Processing...' : (isLogin ? 'Sign In' : 'Sign Up')}
                </button>

                {isLogin && (
                  <div style={{ textAlign: 'center', marginTop: '1rem' }}>
                    <span className="auth-switch-link" style={{ fontSize: '0.8rem' }} onClick={() => setShowForgotForm(true)}>
                      Forgot Password?
                    </span>
                  </div>
                )}
              </form>
            ) : (
              <form onSubmit={handleForgotPassword}>
                <div className="form-group">
                  <label className="form-label">Account Email Address</label>
                  <input 
                    type="email" 
                    value={forgotEmail} 
                    onChange={(e) => setForgotEmail(e.target.value)} 
                    className="form-input" 
                    placeholder="your@email.com" 
                    required 
                  />
                </div>

                {forgotError && <div style={{ color: 'var(--danger)', fontSize: '0.875rem', marginBottom: '1rem', textAlign: 'center' }}>{forgotError}</div>}
                {forgotMsg && <div style={{ color: 'var(--success)', fontSize: '0.875rem', marginBottom: '1rem', textAlign: 'center' }}>{forgotMsg}</div>}

                <button type="submit" className="btn-primary">
                  Email Password Reset Link
                </button>
                
                <div className="auth-switch">
                  <span className="auth-switch-link" onClick={() => setShowForgotForm(false)}>
                    Back to Sign In
                  </span>
                </div>
              </form>
            )}

            {!showForgotForm && (
              <div className="auth-switch">
                {isLogin ? "Don't have an account? " : "Already have an account? "}
                <span className="auth-switch-link" onClick={() => setIsLogin(!isLogin)}>
                  {isLogin ? 'Sign Up' : 'Sign In'}
                </span>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ── RENDER — 4. Logged In Core App ───────────────────
  return (
    <div className="app-container animate-float">
      
      {/* ── HEADER ──────────────────────────────────────── */}
      <header className="dashboard-header">
        <div className="brand-wrapper">
          <Activity className="brand-icon" size={28} />
          <h1 className="brand-title">HORNET</h1>
        </div>
        <div className="user-profile">
          <div style={{ textAlign: 'right', display: 'block' }}>
            <div style={{ fontWeight: 600, fontSize: '0.95rem' }}>{user?.name || 'User'}</div>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', textTransform: 'capitalize' }}>
              {user?.role?.toLowerCase()} Account
            </div>
          </div>
          <button className="btn-secondary" onClick={handleLogout} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <LogOut size={16} /> Logout
          </button>
        </div>
      </header>

      {/* ── INCIDENT BANNER ─────────────────────────────── */}
      {stats.downMonitors > 0 && (
        <div className="alert-banner danger">
          <ShieldAlert size={20} />
          <span>Warning: You currently have {stats.downMonitors} monitor(s) offline. Active incidents are open.</span>
        </div>
      )}

      {/* ── STATS DASHBOARD ─────────────────────────────── */}
      <section className="stats-grid">
        <div className="glass-panel stat-card">
          <div className="stat-header">
            <span>Overall Uptime</span>
            <Activity size={16} style={{ color: 'var(--primary)' }} />
          </div>
          <div className="stat-value" style={{ color: stats.overallUptime >= 99 ? 'var(--success)' : stats.overallUptime >= 95 ? 'var(--warning)' : 'var(--danger)' }}>
            {stats.overallUptime}%
          </div>
        </div>
        <div className="glass-panel stat-card">
          <div className="stat-header">
            <span>Total Services</span>
            <Globe size={16} style={{ color: 'var(--text-secondary)' }} />
          </div>
          <div className="stat-value">{stats.totalMonitors}</div>
        </div>
        <div className="glass-panel stat-card">
          <div className="stat-header">
            <span>Active Monitors</span>
            <CheckCircle size={16} style={{ color: 'var(--success)' }} />
          </div>
          <div className="stat-value">{stats.activeMonitors}</div>
        </div>
        <div className="glass-panel stat-card">
          <div className="stat-header">
            <span>Outages / Incidents</span>
            <ShieldAlert size={16} style={{ color: 'var(--danger)' }} />
          </div>
          <div className="stat-value" style={{ color: stats.downMonitors > 0 ? 'var(--danger)' : 'var(--text-primary)' }}>
            {stats.activeIncidents}
          </div>
        </div>
      </section>

      {/* ── TAB NAVIGATION ──────────────────────────────── */}
      <div className="nav-tabs">
        <button className={`nav-tab ${currentTab === 'monitors' ? 'active' : ''}`} onClick={() => setCurrentTab('monitors')}>
          Monitors
        </button>
        <button className={`nav-tab ${currentTab === 'teams' ? 'active' : ''}`} onClick={() => setCurrentTab('teams')}>
          Teams
        </button>
        <button className={`nav-tab ${currentTab === 'keys' ? 'active' : ''}`} onClick={() => setCurrentTab('keys')}>
          API Keys
        </button>
        <button className={`nav-tab ${currentTab === 'billing' ? 'active' : ''}`} onClick={() => setCurrentTab('billing')}>
          Billing
        </button>
        <button className={`nav-tab ${currentTab === 'incidents' ? 'active' : ''}`} onClick={() => setCurrentTab('incidents')}>
          Incidents
        </button>
      </div>

      {/* ── TAB 1 — MONITORS VIEW ───────────────────────── */}
      {currentTab === 'monitors' && (
        <>
          <div className="action-row">
            <h2 className="section-title">
              Monitors Grid
              <button 
                className="btn-icon" 
                onClick={() => fetchDashboardData(true)} 
                disabled={refreshing}
                title="Refresh statistics"
              >
                <RefreshCw size={16} className={refreshing ? 'spin' : ''} style={{ animation: refreshing ? 'spin 1s linear infinite' : 'none' }} />
              </button>
            </h2>
            <button className="btn-primary" onClick={() => setShowModal(true)} style={{ width: 'auto', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <Plus size={16} /> New Monitor
            </button>
          </div>

          <section className="monitors-grid">
            {monitors.length === 0 ? (
              <div className="glass-panel empty-state">
                <Globe className="empty-icon" size={48} />
                <h3 className="empty-title">No Monitors Registered</h3>
                <p>Deploy a new service check to begin monitoring.</p>
              </div>
            ) : (
              monitors.map((monitor) => (
                <div key={monitor.id} className="glass-panel monitor-card">
                  <div className="monitor-info">
                    <div className={`status-indicator ${monitor.is_active ? monitor.status : 'unknown'}`}></div>
                    <div className="monitor-details">
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                        <span className="monitor-name">{monitor.name}</span>
                        <span style={{ fontSize: '0.65rem', background: 'rgba(99, 102, 241, 0.15)', color: '#a5b4fc', border: '1px solid var(--border-glow)', padding: '2px 6px', borderRadius: '4px', textTransform: 'uppercase', fontWeight: 700 }}>
                          {monitor.type}
                        </span>
                        {monitor.team_name && (
                          <span style={{ fontSize: '0.65rem', background: 'rgba(16, 185, 129, 0.15)', color: '#34d399', border: '1px solid rgba(16, 185, 129, 0.2)', padding: '2px 6px', borderRadius: '4px', fontWeight: 600 }}>
                            {monitor.team_name}
                          </span>
                        )}
                      </div>
                      <a href={monitor.type.includes('HTTP') ? monitor.url : '#'} target="_blank" rel="noreferrer" className="monitor-url">
                        {monitor.url} {monitor.type.includes('HTTP') && <ExternalLink size={12} style={{ display: 'inline', marginLeft: '2px' }} />}
                      </a>
                    </div>
                  </div>

                  <div className="monitor-meta">
                    <div className="meta-item">
                      <span className="meta-label">Uptime</span>
                      <span className="meta-value" style={{ color: monitor.uptime_pct >= 99 ? 'var(--success)' : 'var(--warning)' }}>
                        {monitor.uptime_pct}%
                      </span>
                    </div>
                    <div className="meta-item">
                      <span className="meta-label">Ping Interval</span>
                      <span className="meta-value" style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                        <Clock size={13} /> {monitor.check_interval}s
                      </span>
                    </div>
                    <div className="meta-item">
                      <span className="meta-label">Avg Latency</span>
                      <span className="meta-value">
                        {monitor.avg_response_time ? `${monitor.avg_response_time}ms` : '—'}
                      </span>
                    </div>
                    {monitor.ssl_expiry && (
                      <div className="meta-item">
                        <span className="meta-label">SSL Expiry</span>
                        <span className="meta-value" style={{ color: Math.max(0, Math.round((new Date(monitor.ssl_expiry) - new Date()) / (1000 * 60 * 60 * 24))) < 14 ? 'var(--danger)' : 'var(--success)', fontSize: '0.85rem' }}>
                          {Math.max(0, Math.round((new Date(monitor.ssl_expiry) - new Date()) / (1000 * 60 * 60 * 24)))} days left
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Sparkline */}
                  <div className="sparkline-container">
                    {monitor.latest_checks && monitor.latest_checks.length > 0 ? (
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={monitor.latest_checks}>
                          <Tooltip 
                            content={({ active, payload }) => {
                              if (active && payload && payload.length) {
                                return (
                                  <div style={{ background: '#111827', border: '1px solid var(--border-glow)', padding: '4px 8px', borderRadius: '4px', fontSize: '11px' }}>
                                    {payload[0].value}ms
                                  </div>
                                );
                              }
                              return null;
                            }}
                          />
                          <Line 
                            type="monotone" 
                            dataKey="response_time" 
                            stroke={monitor.status === 'down' ? 'var(--danger)' : 'var(--primary)'} 
                            strokeWidth={1.5} 
                            dot={false} 
                          />
                        </LineChart>
                      </ResponsiveContainer>
                    ) : (
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', fontSize: '11px', color: 'var(--text-muted)' }}>
                        Awaiting metrics...
                      </div>
                    )}
                  </div>

                  <div className="monitor-actions">
                    <button 
                      className="btn-secondary" 
                      onClick={() => window.open(`/status/${monitor.id}`, '_blank')}
                      style={{ fontSize: '0.75rem', padding: '0.4rem 0.8rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }}
                    >
                      <Link2 size={12} /> Status
                    </button>
                    <label className="switch">
                      <input 
                        type="checkbox" 
                        checked={monitor.is_active} 
                        onChange={() => handleToggleActive(monitor.id, monitor.is_active)}
                      />
                      <span className="slider"></span>
                    </label>
                    <button className="btn-icon delete" onClick={() => handleDeleteMonitor(monitor.id)} title="Delete Monitor">
                      <Trash2 size={16} />
                    </button>
                  </div>
                </div>
              ))
            )}
          </section>
        </>
      )}

      {/* ── TAB 2 — TEAMS VIEW ───────────────────────────── */}
      {currentTab === 'teams' && (
        <div className="team-grid">
          {/* Teams Sidebar */}
          <div className="team-card-sidebar">
            <h3 className="sub-section-title">Your Teams</h3>
            
            <form onSubmit={handleCreateTeam} style={{ display: 'flex', gap: '0.5rem', marginBottom: '1rem' }}>
              <input 
                type="text" 
                className="form-input" 
                value={newTeamName} 
                onChange={(e) => setNewTeamName(e.target.value)} 
                placeholder="Team Name" 
                required 
              />
              <button type="submit" className="btn-primary" style={{ width: 'auto', whiteSpace: 'nowrap' }}>
                Create
              </button>
            </form>

            {teams.length === 0 ? (
              <div className="glass-panel" style={{ padding: '1rem', textAlign: 'center', color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
                No teams created.
              </div>
            ) : (
              teams.map((t) => (
                <div 
                  key={t.id} 
                  onClick={() => setActiveTeamId(t.id)}
                  className={`glass-panel team-sidebar-item ${activeTeamId === t.id ? 'active' : ''}`}
                >
                  <span style={{ fontWeight: 600 }}>{t.name}</span>
                  <span style={{ fontSize: '0.7rem', padding: '2px 8px', background: 'rgba(255,255,255,0.05)', borderRadius: '4px', textTransform: 'capitalize' }}>
                    {t.userRole.toLowerCase()}
                  </span>
                </div>
              ))
            )}
          </div>

          {/* Team Members List */}
          <div className="glass-panel team-members-card">
            {activeTeamId ? (
              (() => {
                const activeTeam = teams.find(t => t.id === activeTeamId);
                if (!activeTeam) return null;
                const isOwner = activeTeam.userRole === 'OWNER';

                return (
                  <>
                    <h3 className="sub-section-title" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span>{activeTeam.name} Members</span>
                      <span className="plan-badge premium" style={{ fontSize: '0.65rem' }}>Active Team</span>
                    </h3>

                    <div className="team-members-list">
                      {activeTeam.members.map((m) => (
                        <div className="team-member-row" key={m.id}>
                          <div>
                            <div style={{ fontWeight: 600 }}>{m.user.name || 'Invited User'}</div>
                            <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{m.user.email}</div>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                            <span style={{ fontSize: '0.75rem', fontWeight: 700, color: m.role === 'OWNER' ? 'var(--primary)' : 'var(--text-secondary)' }}>
                              {m.role}
                            </span>
                            {isOwner && m.user.id !== user?.id && (
                              <button 
                                className="btn-icon delete" 
                                onClick={() => handleRemoveMember(m.user.id)}
                                title="Remove member"
                              >
                                <Trash2 size={14} />
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>

                    {isOwner && (
                      <div style={{ marginTop: '2rem', borderTop: '1px solid rgba(255,255,255,0.05)', paddingTop: '1.5rem' }}>
                        <h4 style={{ fontSize: '0.95rem', fontWeight: 600, marginBottom: '1rem' }}>Add Team Member</h4>
                        <form onSubmit={handleInviteMember} style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                          <input 
                            type="email" 
                            className="form-input" 
                            value={inviteEmail} 
                            onChange={(e) => setInviteEmail(e.target.value)} 
                            placeholder="member@email.com" 
                            style={{ flex: 1, minWidth: '200px' }}
                            required 
                          />
                          <select 
                            className="form-input" 
                            value={inviteRole} 
                            onChange={(e) => setInviteRole(e.target.value)} 
                            style={{ width: 'auto' }}
                          >
                            <option value="MEMBER">Member</option>
                            <option value="OWNER">Owner</option>
                          </select>
                          <button type="submit" className="btn-primary" style={{ width: 'auto' }}>
                            Add Member
                          </button>
                        </form>
                      </div>
                    )}
                  </>
                );
              })()
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', color: 'var(--text-secondary)' }}>
                <Users size={32} style={{ marginBottom: '1rem', color: 'var(--text-muted)' }} />
                <span>Select a team or create a new one to manage team members.</span>
              </div>
            )}
            {teamError && <div style={{ color: 'var(--danger)', fontSize: '0.85rem', marginTop: '1rem' }}>{teamError}</div>}
          </div>
        </div>
      )}

      {/* ── TAB 3 — API KEYS VIEW ────────────────────────── */}
      {currentTab === 'keys' && (
        <div style={{ maxWidth: '800px', margin: '0 auto' }}>
          <div className="glass-panel key-list-card">
            <h3 className="sub-section-title">Generate Programmatic API Key</h3>
            <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', marginBottom: '1.5rem' }}>
              Authenticate monitor check querying or details retrieval programmatically by passing the key in the <code>X-API-KEY</code> header.
            </p>

            <form onSubmit={handleCreateApiKey} style={{ display: 'flex', gap: '0.5rem', marginBottom: '1rem' }}>
              <input 
                type="text" 
                className="form-input" 
                value={newKeyName} 
                onChange={(e) => setNewKeyName(e.target.value)} 
                placeholder="Key Name (e.g., CI/CD Integration)" 
                required 
              />
              <button type="submit" className="btn-primary" style={{ width: 'auto', whiteSpace: 'nowrap' }}>
                Generate Key
              </button>
            </form>
            {apiKeyError && <div style={{ color: 'var(--danger)', fontSize: '0.85rem', marginBottom: '1rem' }}>{apiKeyError}</div>}

            {generatedKey && (
              <div className="key-token-display">
                <div>
                  <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', textTransform: 'uppercase', marginBottom: '0.25rem' }}>
                    Copy Key Now (shown only once)
                  </div>
                  <strong>{generatedKey}</strong>
                </div>
                <button 
                  className="btn-icon" 
                  onClick={() => {
                    navigator.clipboard.writeText(generatedKey);
                    alert('API Key copied to clipboard!');
                  }}
                  title="Copy to Clipboard"
                >
                  <Copy size={16} />
                </button>
              </div>
            )}

            <h3 className="sub-section-title" style={{ marginTop: '2rem' }}>Active API Keys</h3>
            {apiKeys.length === 0 ? (
              <div style={{ padding: '1rem', color: 'var(--text-secondary)', textAlign: 'center', fontSize: '0.9rem' }}>
                No API keys generated.
              </div>
            ) : (
              apiKeys.map((key) => (
                <div className="key-row" key={key.id}>
                  <div className="key-details">
                    <span style={{ fontWeight: 600 }}>{key.name}</span>
                    <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                      Created at {new Date(key.createdAt).toLocaleString()}
                    </span>
                  </div>
                  <button 
                    className="btn-icon delete" 
                    onClick={() => handleRevokeApiKey(key.id)}
                    title="Revoke Key"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ── TAB 4 — BILLING VIEW ─────────────────────────── */}
      {currentTab === 'billing' && (
        <div style={{ maxWidth: '800px', margin: '0 auto' }}>
          <div className="billing-grid">
            {/* Plan Info Card */}
            <div className="glass-panel billing-card">
              <div>
                <h3 className="sub-section-title">Current Plan Details</h3>
                <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', marginTop: '1rem' }}>
                  <span style={{ fontSize: '1.25rem', fontWeight: 700 }}>Hornet Cloud</span>
                  <span className={`plan-badge ${billingInfo.subscription?.plan === 'PREMIUM' ? 'premium' : 'free'}`}>
                    {billingInfo.subscription?.plan || 'FREE'}
                  </span>
                </div>
              </div>

              <div>
                <div className="billing-limit-stat">
                  <span>Active Monitors Limit</span>
                  <strong>{billingInfo.activeMonitorsCount} / {billingInfo.subscription?.monitorLimit || 3}</strong>
                </div>
                <div className="progress-bar">
                  <div 
                    className="progress-fill" 
                    style={{ width: `${(billingInfo.activeMonitorsCount / (billingInfo.subscription?.monitorLimit || 3)) * 100}%` }}
                  ></div>
                </div>
              </div>

              <div>
                <div className="billing-limit-stat">
                  <span>Minimum Check Interval</span>
                  <strong>{billingInfo.subscription?.intervalLimit || 60} seconds</strong>
                </div>
              </div>

              {billingError && <div style={{ color: 'var(--danger)', fontSize: '0.85rem' }}>{billingError}</div>}

              {billingInfo.subscription?.plan === 'PREMIUM' ? (
                <button className="btn-secondary" onClick={handleDowngradePlan} style={{ alignSelf: 'flex-start' }}>
                  Downgrade to Free
                </button>
              ) : (
                <button className="btn-primary" onClick={handleUpgradePlan} style={{ width: 'auto', alignSelf: 'flex-start' }}>
                  Upgrade to Premium ($19/mo Mock)
                </button>
              )}
            </div>

            {/* Plan Differences list */}
            <div className="glass-panel billing-card" style={{ background: 'rgba(31, 41, 55, 0.4)' }}>
              <h3 className="sub-section-title">Feature Comparison</h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', fontSize: '0.9rem' }}>
                <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                  <CheckCircle size={16} style={{ color: 'var(--success)' }} />
                  <span><strong>Free:</strong> Max 3 active monitors</span>
                </div>
                <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                  <CheckCircle size={16} style={{ color: 'var(--success)' }} />
                  <span><strong>Free:</strong> 60s minimum monitoring frequency</span>
                </div>
                <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                  <CheckCircle size={16} style={{ color: 'var(--success)' }} />
                  <span><strong>Premium:</strong> Up to 100 active monitors</span>
                </div>
                <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                  <CheckCircle size={16} style={{ color: 'var(--success)' }} />
                  <span><strong>Premium:</strong> 10s high-frequency checks</span>
                </div>
                <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                  <CheckCircle size={16} style={{ color: 'var(--success)' }} />
                  <span><strong>Premium:</strong> Shared Team monitors</span>
                </div>
                <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                  <CheckCircle size={16} style={{ color: 'var(--success)' }} />
                  <span><strong>Premium:</strong> SMS & email instant recovery alerts</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── TAB 5 — INCIDENTS VIEW ───────────────────────── */}
      {currentTab === 'incidents' && (
        <div className="glass-panel incidents-card">
          <h3 className="sub-section-title">Recent Downtime History</h3>
          {incidents.length === 0 ? (
            <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
              No incidents reported. All services operating smoothly!
            </div>
          ) : (
            <table className="incidents-table">
              <thead>
                <tr>
                  <th>Monitor Name</th>
                  <th>Status</th>
                  <th>Downtime Started</th>
                  <th>Downtime Resolved</th>
                  <th>Total Outage</th>
                </tr>
              </thead>
              <tbody>
                {incidents.map((inc) => {
                  const duration = inc.resolvedAt 
                    ? `${Math.round((new Date(inc.resolvedAt) - new Date(inc.startedAt)) / 1000 / 60)} minutes`
                    : 'Ongoing Outage';

                  return (
                    <tr key={inc.id}>
                      <td>
                        <strong>{inc.monitor.name}</strong>
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{inc.monitor.url}</div>
                      </td>
                      <td>
                        <span style={{ color: inc.isResolved ? 'var(--success)' : 'var(--danger)', fontWeight: 700 }}>
                          {inc.isResolved ? 'Resolved' : 'Active Outage'}
                        </span>
                      </td>
                      <td>{new Date(inc.startedAt).toLocaleString()}</td>
                      <td>{inc.resolvedAt ? new Date(inc.resolvedAt).toLocaleString() : '—'}</td>
                      <td style={{ color: inc.isResolved ? 'var(--text-primary)' : 'var(--danger)', fontWeight: inc.isResolved ? 500 : 700 }}>
                        {duration}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* ── CREATE MONITOR MODAL ────────────────────────── */}
      {showModal && (
        <div className="modal-overlay">
          <div className="glass-panel modal-content" style={{ maxHeight: '90vh', overflowY: 'auto' }}>
            <div className="modal-header">
              <h3 className="modal-title">New Monitor Setup</h3>
              <button className="btn-icon" onClick={() => setShowModal(false)}>
                <X size={20} />
              </button>
            </div>
            
            <form onSubmit={handleCreateMonitor}>
              <div className="form-group">
                <label className="form-label">Service Name</label>
                <input 
                  type="text" 
                  value={newMonitor.name}
                  onChange={(e) => setNewMonitor({ ...newMonitor, name: e.target.value })}
                  placeholder="Production API" 
                  className="form-input" 
                  required 
                />
              </div>

              <div className="form-group">
                <label className="form-label">Check Type</label>
                <select 
                  className="form-input"
                  value={newMonitor.type}
                  onChange={(e) => setNewMonitor({ ...newMonitor, type: e.target.value })}
                >
                  <option value="HTTP">HTTP (Uptime & latency)</option>
                  <option value="HTTPS">HTTPS (Uptime, latency & SSL check)</option>
                  <option value="TCP">TCP port connection check</option>
                  <option value="DNS">DNS resolver check</option>
                </select>
              </div>

              <div className="form-group">
                <label className="form-label">Target URL / Hostname / IP</label>
                <input 
                  type="text" 
                  value={newMonitor.url}
                  onChange={(e) => setNewMonitor({ ...newMonitor, url: e.target.value })}
                  placeholder={newMonitor.type.includes('HTTP') ? "https://api.service.com/health" : "12.34.56.78"} 
                  className="form-input" 
                  required 
                />
              </div>

              {newMonitor.type === 'TCP' && (
                <div className="form-group">
                  <label className="form-label">Port</label>
                  <input 
                    type="number" 
                    value={newMonitor.port}
                    onChange={(e) => setNewMonitor({ ...newMonitor, port: parseInt(e.target.value) || 80 })}
                    placeholder="22, 80, 443, 5432" 
                    className="form-input" 
                    required 
                  />
                </div>
              )}

              {newMonitor.type === 'DNS' && (
                <div className="form-group">
                  <label className="form-label">DNS Record Type</label>
                  <select 
                    className="form-input"
                    value={newMonitor.dnsType}
                    onChange={(e) => setNewMonitor({ ...newMonitor, dnsType: e.target.value })}
                  >
                    <option value="A">A Record (IPv4)</option>
                    <option value="AAAA">AAAA Record (IPv6)</option>
                    <option value="MX">MX Record (Mail Exchange)</option>
                    <option value="CNAME">CNAME (Alias)</option>
                    <option value="TXT">TXT (Text)</option>
                    <option value="NS">NS (Name Server)</option>
                  </select>
                </div>
              )}

              <div className="form-group">
                <label className="form-label">Ping Frequency (seconds)</label>
                <select 
                  value={newMonitor.check_interval}
                  onChange={(e) => setNewMonitor({ ...newMonitor, check_interval: parseInt(e.target.value) })}
                  className="form-input"
                >
                  <option value={10}>10 seconds (Developer test - Premium)</option>
                  <option value={30}>30 seconds (Premium)</option>
                  <option value={60}>1 minute (Free & Premium)</option>
                  <option value={300}>5 minutes (Free & Premium)</option>
                  <option value={900}>15 minutes (Free & Premium)</option>
                  <option value={3600}>1 hour (Free & Premium)</option>
                </select>
              </div>

              <div className="form-group">
                <label className="form-label">Alert Cooldown (minutes)</label>
                <select 
                  value={newMonitor.cooldown}
                  onChange={(e) => setNewMonitor({ ...newMonitor, cooldown: parseInt(e.target.value) })}
                  className="form-input"
                >
                  <option value={1}>1 minute</option>
                  <option value={5}>5 minutes</option>
                  <option value={15}>15 minutes</option>
                  <option value={30}>30 minutes</option>
                  <option value={60}>1 hour</option>
                  <option value={120}>2 hours</option>
                </select>
              </div>

              <div className="form-group">
                <label className="form-label">Monitor Context / Scope</label>
                <select 
                  className="form-input"
                  value={newMonitor.teamId}
                  onChange={(e) => setNewMonitor({ ...newMonitor, teamId: e.target.value })}
                >
                  <option value="">Personal Monitor</option>
                  {teams.map((t) => (
                    <option key={t.id} value={t.id}>Team: {t.name}</option>
                  ))}
                </select>
              </div>

              {modalError && (
                <div style={{ color: 'var(--danger)', fontSize: '0.875rem', marginBottom: '1rem' }}>
                  {modalError}
                </div>
              )}

              <div className="modal-actions">
                <button type="button" className="btn-secondary" onClick={() => setShowModal(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary" style={{ width: 'auto' }}>
                  Launch Check
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CSS spin animation */}
      <style>{`
        @keyframes spin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
      `}</style>
    </div>
  );
}
