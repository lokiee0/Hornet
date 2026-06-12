const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const nodemailer = require('nodemailer');
const { initDb, prisma } = require('./db');
const { startScheduler } = require('./scheduler');

const app = express();
const PORT = process.env.PORT || 4000;
const JWT_SECRET = process.env.JWT_SECRET || 'change_this_jwt_secret_456';

app.use(cors());
app.use(express.json());

// ── SMTP Transporter Configuration ────────────────────
const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST || 'smtp.gmail.com',
  port: parseInt(process.env.SMTP_PORT) || 587,
  auth: {
    user: process.env.SMTP_USER || 'your_email@gmail.com',
    pass: process.env.SMTP_PASS || 'your_gmail_app_password',
  },
});

async function sendPasswordResetEmail(email, name, token) {
  const resetUrl = `${process.env.FRONTEND_URL || 'http://localhost'}/reset-password?token=${token}`;
  const mailOptions = {
    from: `"Hornet Uptime" <${process.env.SMTP_USER || 'your_email@gmail.com'}>`,
    to: email,
    subject: '[Hornet] Reset Your Password',
    text: `Hi ${name || 'there'},\n\nYou requested a password reset. Click the link below to set a new password:\n\n${resetUrl}\n\nThis link expires in 1 hour.\n\nBest,\nHornet Team`,
    html: `
      <div style="font-family: sans-serif; max-width: 600px; margin: auto; padding: 20px; border: 1px solid #eee; border-radius: 8px;">
        <h2 style="color: #6366f1;">Hornet Uptime Monitor</h2>
        <p>Hi ${name || 'there'},</p>
        <p>You requested to reset your password. Click the button below to establish a new one:</p>
        <a href="${resetUrl}" style="display: inline-block; background-color: #6366f1; color: white; padding: 10px 20px; text-decoration: none; border-radius: 5px; font-weight: bold; margin: 15px 0;">Reset Password</a>
        <p style="font-size: 0.85em; color: #666;">This link will expire in 1 hour. If you did not request this, please ignore this email.</p>
        <hr style="border: 0; border-top: 1px solid #eee; margin: 20px 0;"/>
        <p style="font-size: 0.8em; color: #999;">Hornet Uptime Monitoring Service</p>
      </div>
    `,
  };

  console.log(`[Email Mock] Password reset link for ${email}: ${resetUrl}`);
  if (process.env.SMTP_USER && process.env.SMTP_USER !== 'your_email@gmail.com') {
    try {
      await transporter.sendMail(mailOptions);
      console.log(`Password reset email sent to ${email}`);
    } catch (err) {
      console.error('Failed to send SMTP email:', err.message);
    }
  }
}

// ── Authentication Middleware (JWT & API Keys) ────────
async function authenticateToken(req, res, next) {
  // 1. API Key Auth check
  const apiKeyHeader = req.headers['x-api-key'] || 
    (req.headers['authorization'] && req.headers['authorization'].startsWith('Api-Key ') 
      ? req.headers['authorization'].split(' ')[1] 
      : null);

  if (apiKeyHeader) {
    try {
      const apiKey = await prisma.apiKey.findUnique({
        where: { key: apiKeyHeader },
        include: { user: true }
      });
      if (!apiKey) {
        return res.status(401).json({ error: 'Invalid API Key' });
      }
      req.user = { id: apiKey.user.id, email: apiKey.user.email, role: apiKey.user.role };
      return next();
    } catch (err) {
      console.error(err);
      return res.status(500).json({ error: 'API Key authentication failure' });
    }
  }

  // 2. JWT Auth check
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ error: 'Access token or API Key required' });
  }

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) {
      return res.status(403).json({ error: 'Invalid or expired token' });
    }
    req.user = user;
    next();
  });
}

// ── Auth Endpoints ────────────────────────────────────

// Register
app.post('/api/auth/register', async (req, res) => {
  const { email, password, name } = req.body;
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required' });
  }

  try {
    const emailLower = email.toLowerCase().trim();
    const passwordHash = await bcrypt.hash(password, 10);

    const user = await prisma.user.create({
      data: {
        email: emailLower,
        passwordHash,
        name: name || '',
        subscription: {
          create: {
            plan: 'FREE',
            status: 'active',
            monitorLimit: 3,
            intervalLimit: 60,
          }
        }
      },
      include: { subscription: true }
    });

    const token = jwt.sign({ id: user.id, email: user.email, role: user.role }, JWT_SECRET, { expiresIn: '7d' });

    res.status(201).json({
      user: { id: user.id, email: user.email, name: user.name, role: user.role, created_at: user.createdAt },
      token
    });
  } catch (err) {
    if (err.code === 'P2002') { // Prisma unique constraint error
      return res.status(400).json({ error: 'Email already registered' });
    }
    console.error(err);
    res.status(500).json({ error: 'Registration failed' });
  }
});

// Login
app.post('/api/auth/login', async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required' });
  }

  try {
    const emailLower = email.toLowerCase().trim();
    const user = await prisma.user.findUnique({
      where: { email: emailLower }
    });

    if (!user) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const validPassword = await bcrypt.compare(password, user.passwordHash);
    if (!validPassword) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const token = jwt.sign({ id: user.id, email: user.email, role: user.role }, JWT_SECRET, { expiresIn: '7d' });

    res.json({
      user: { id: user.id, email: user.email, name: user.name, role: user.role, created_at: user.createdAt },
      token
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Login failed' });
  }
});

// Get User Profile
app.get('/api/auth/me', authenticateToken, async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: { id: true, email: true, name: true, role: true, createdAt: true }
    });
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }
    res.json({
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      created_at: user.createdAt,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch user' });
  }
});

// Forgot Password
app.post('/api/auth/forgot-password', async (req, res) => {
  const { email } = req.body;
  if (!email) {
    return res.status(400).json({ error: 'Email is required' });
  }

  try {
    const user = await prisma.user.findUnique({
      where: { email: email.toLowerCase().trim() }
    });

    if (user) {
      const token = crypto.randomBytes(24).toString('hex');
      const expires = new Date(Date.now() + 3600000); // 1 hour expiry

      await prisma.user.update({
        where: { id: user.id },
        data: {
          resetPasswordToken: token,
          resetPasswordExpires: expires
        }
      });

      await sendPasswordResetEmail(user.email, user.name, token);
    }

    res.json({ message: 'If the email exists, a password reset link has been dispatched.' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Forgot password process failed' });
  }
});

// Reset Password
app.post('/api/auth/reset-password', async (req, res) => {
  const { token, password } = req.body;
  if (!token || !password) {
    return res.status(400).json({ error: 'Token and new password are required' });
  }

  try {
    const user = await prisma.user.findFirst({
      where: {
        resetPasswordToken: token,
        resetPasswordExpires: { gt: new Date() }
      }
    });

    if (!user) {
      return res.status(400).json({ error: 'Invalid or expired reset token' });
    }

    const passwordHash = await bcrypt.hash(password, 10);

    await prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash,
        resetPasswordToken: null,
        resetPasswordExpires: null
      }
    });

    res.json({ message: 'Password has been successfully updated.' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Reset password failed' });
  }
});

// ── API Key Endpoints ─────────────────────────────────
app.get('/api/keys', authenticateToken, async (req, res) => {
  try {
    const keys = await prisma.apiKey.findMany({
      where: { userId: req.user.id },
      orderBy: { createdAt: 'desc' }
    });
    res.json(keys);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch API keys' });
  }
});

app.post('/api/keys', authenticateToken, async (req, res) => {
  const { name } = req.body;
  if (!name) {
    return res.status(400).json({ error: 'Name is required for API keys' });
  }

  try {
    const keyString = 'hrn_' + crypto.randomBytes(30).toString('hex');
    const newKey = await prisma.apiKey.create({
      data: {
        userId: req.user.id,
        name,
        key: keyString
      }
    });
    res.status(201).json(newKey); // sends back raw key (visible only once)
  } catch (err) {
    res.status(500).json({ error: 'Failed to create API key' });
  }
});

app.delete('/api/keys/:id', authenticateToken, async (req, res) => {
  const { id } = req.params;
  try {
    const key = await prisma.apiKey.findFirst({
      where: { id, userId: req.user.id }
    });
    if (!key) {
      return res.status(404).json({ error: 'API key not found' });
    }
    await prisma.apiKey.delete({ where: { id } });
    res.json({ message: 'API key revoked successfully' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete API key' });
  }
});

// ── Teams Endpoints ───────────────────────────────────
app.get('/api/teams', authenticateToken, async (req, res) => {
  try {
    const memberships = await prisma.teamMember.findMany({
      where: { userId: req.user.id },
      include: {
        team: {
          include: {
            members: {
              include: {
                user: {
                  select: { id: true, name: true, email: true }
                }
              }
            }
          }
        }
      }
    });
    const teams = memberships.map(m => ({
      ...m.team,
      userRole: m.role
    }));
    res.json(teams);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch teams' });
  }
});

app.post('/api/teams', authenticateToken, async (req, res) => {
  const { name } = req.body;
  if (!name) {
    return res.status(400).json({ error: 'Team name is required' });
  }

  try {
    const team = await prisma.team.create({
      data: {
        name,
        members: {
          create: {
            userId: req.user.id,
            role: 'OWNER'
          }
        }
      }
    });
    res.status(201).json(team);
  } catch (err) {
    res.status(500).json({ error: 'Failed to create team' });
  }
});

app.post('/api/teams/:id/members', authenticateToken, async (req, res) => {
  const { id } = req.params;
  const { email, role } = req.body;

  if (!email) {
    return res.status(400).json({ error: 'Member email is required' });
  }

  try {
    // Check permission: user must be OWNER of the team
    const membership = await prisma.teamMember.findFirst({
      where: { teamId: id, userId: req.user.id, role: 'OWNER' }
    });

    if (!membership) {
      return res.status(403).json({ error: 'Only team owners can add members' });
    }

    const targetUser = await prisma.user.findUnique({
      where: { email: email.toLowerCase().trim() }
    });

    if (!targetUser) {
      return res.status(404).json({ error: 'User with this email does not exist' });
    }

    const newMember = await prisma.teamMember.create({
      data: {
        teamId: id,
        userId: targetUser.id,
        role: role || 'MEMBER'
      }
    });

    res.status(201).json(newMember);
  } catch (err) {
    if (err.code === 'P2002') {
      return res.status(400).json({ error: 'User is already a member of this team' });
    }
    res.status(500).json({ error: 'Failed to add team member' });
  }
});

app.delete('/api/teams/:id/members/:userId', authenticateToken, async (req, res) => {
  const { id, userId } = req.params;

  try {
    // Owner check
    const membership = await prisma.teamMember.findFirst({
      where: { teamId: id, userId: req.user.id, role: 'OWNER' }
    });

    if (!membership && req.user.id !== userId) {
      return res.status(403).json({ error: 'Only owners can remove members (except leaving the team)' });
    }

    // Prevent leaving if owner is last owner
    if (req.user.id === userId && membership) {
      const owners = await prisma.teamMember.findMany({
        where: { teamId: id, role: 'OWNER' }
      });
      if (owners.length === 1) {
        return res.status(400).json({ error: 'Cannot leave. You are the sole Owner. Transfer ownership or delete team.' });
      }
    }

    await prisma.teamMember.deleteMany({
      where: { teamId: id, userId }
    });

    res.json({ message: 'Team member removed successfully' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to remove team member' });
  }
});

// ── Billing & Subscriptions ───────────────────────────
app.get('/api/billing', authenticateToken, async (req, res) => {
  try {
    const sub = await prisma.subscription.findUnique({
      where: { userId: req.user.id }
    });
    const activeMonitorsCount = await prisma.monitor.count({
      where: { userId: req.user.id, isActive: true }
    });

    res.json({
      subscription: sub,
      activeMonitorsCount
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch billing info' });
  }
});

app.post('/api/billing/upgrade', authenticateToken, async (req, res) => {
  try {
    const updatedSub = await prisma.subscription.update({
      where: { userId: req.user.id },
      data: {
        plan: 'PREMIUM',
        monitorLimit: 100,
        intervalLimit: 10
      }
    });
    res.json({ message: 'Successfully upgraded to PREMIUM plan.', subscription: updatedSub });
  } catch (err) {
    res.status(500).json({ error: 'Upgrade failed' });
  }
});

app.post('/api/billing/downgrade', authenticateToken, async (req, res) => {
  try {
    const updatedSub = await prisma.subscription.update({
      where: { userId: req.user.id },
      data: {
        plan: 'FREE',
        monitorLimit: 3,
        intervalLimit: 60
      }
    });

    // Deactivate monitors exceeding the FREE limit of 3
    const activeMonitors = await prisma.monitor.findMany({
      where: { userId: req.user.id, isActive: true },
      orderBy: { createdAt: 'asc' }
    });

    if (activeMonitors.length > 3) {
      const toDeactivate = activeMonitors.slice(3).map(m => m.id);
      await prisma.monitor.updateMany({
        where: { id: { in: toDeactivate } },
        data: { isActive: false }
      });
    }

    // Force interval to at least 60 seconds on FREE
    await prisma.monitor.updateMany({
      where: { userId: req.user.id, checkInterval: { lt: 60 } },
      data: { checkInterval: 60 }
    });

    res.json({ message: 'Downgraded to FREE plan. Monitors exceeding limits deactivated.', subscription: updatedSub });
  } catch (err) {
    res.status(500).json({ error: 'Downgrade failed' });
  }
});

app.get('/api/incidents', authenticateToken, async (req, res) => {
  try {
    const teamIds = await getAccessibleTeamIds(req.user.id);
    const incidents = await prisma.incident.findMany({
      where: {
        monitor: {
          OR: [
            { userId: req.user.id },
            { teamId: { in: teamIds } }
          ]
        }
      },
      include: {
        monitor: {
          select: { name: true, url: true }
        }
      },
      orderBy: { startedAt: 'desc' },
      take: 50
    });
    res.json(incidents);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch incidents list' });
  }
});

// Helper: Get user accessible teams
async function getAccessibleTeamIds(userId) {
  const memberships = await prisma.teamMember.findMany({
    where: { userId },
    select: { teamId: true }
  });
  return memberships.map(m => m.teamId);
}

// ── Monitors Endpoints ────────────────────────────────

// Get All Monitors for User & their Teams
app.get('/api/monitors', authenticateToken, async (req, res) => {
  try {
    const teamIds = await getAccessibleTeamIds(req.user.id);
    const monitors = await prisma.monitor.findMany({
      where: {
        OR: [
          { userId: req.user.id },
          { teamId: { in: teamIds } }
        ]
      },
      include: {
        checks: {
          orderBy: { checkedAt: 'desc' },
          take: 20
        },
        team: {
          select: { id: true, name: true }
        }
      },
      orderBy: { createdAt: 'desc' }
    });

    const enriched = monitors.map(monitor => {
      const totalChecks = monitor.checks.length;
      const upChecks = monitor.checks.filter(c => c.status === 'up').length;
      const uptimePct = totalChecks > 0 ? parseFloat(((upChecks * 100) / totalChecks).toFixed(2)) : 100.0;
      
      const totalTime = monitor.checks.reduce((acc, c) => acc + (c.responseTime || 0), 0);
      const avgResponseTime = totalChecks > 0 ? Math.round(totalTime / totalChecks) : null;

      // Sparkline needs chronological order (oldest to newest)
      const latest_checks = [...monitor.checks].reverse();

      return {
        id: monitor.id,
        user_id: monitor.userId,
        team_id: monitor.teamId,
        team_name: monitor.team?.name || null,
        name: monitor.name,
        url: monitor.url,
        type: monitor.type,
        port: monitor.port,
        dns_type: monitor.dnsType,
        check_interval: monitor.checkInterval,
        is_active: monitor.isActive,
        status: monitor.status,
        ssl_expiry: monitor.sslExpiry,
        last_checked_at: monitor.lastCheckedAt,
        alert_cooldown: monitor.alertCooldown,
        uptime_pct: uptimePct,
        avg_response_time: avgResponseTime,
        latest_checks
      };
    });

    res.json(enriched);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch monitors' });
  }
});

// Create Monitor
app.post('/api/monitors', authenticateToken, async (req, res) => {
  const { name, url, check_interval, type, port, dnsType, cooldown, teamId } = req.body;
  if (!name || !url) {
    return res.status(400).json({ error: 'Name and Target are required' });
  }

  // 1. Subscription Check
  const sub = await prisma.subscription.findUnique({
    where: { userId: req.user.id }
  });
  if (!sub) {
    return res.status(500).json({ error: 'Subscription limits details missing' });
  }

  const activeCount = await prisma.monitor.count({
    where: { userId: req.user.id, isActive: true }
  });

  if (activeCount >= sub.monitorLimit) {
    return res.status(400).json({
      error: `Monitor limit reached (${sub.monitorLimit}). Upgrade your plan to launch more checkers.`
    });
  }

  const interval = parseInt(check_interval) || 300;
  if (interval < sub.intervalLimit) {
    return res.status(400).json({ error: `Interval must be at least ${sub.intervalLimit} seconds on your plan.` });
  }

  // 2. Validate Type & Content
  const checkType = type || 'HTTP';
  if (checkType === 'HTTP' || checkType === 'HTTPS') {
    try {
      new URL(url);
    } catch (e) {
      return res.status(400).json({ error: 'Invalid URL format. Please include http:// or https://' });
    }
  }

  // 3. Team membership check if provided
  let monitorTeamId = null;
  if (teamId) {
    const mem = await prisma.teamMember.findFirst({
      where: { teamId, userId: req.user.id }
    });
    if (!mem) {
      return res.status(403).json({ error: 'You do not belong to this team' });
    }
    monitorTeamId = teamId;
  }

  try {
    const monitor = await prisma.monitor.create({
      data: {
        userId: req.user.id,
        teamId: monitorTeamId,
        name,
        url,
        type: checkType,
        port: port ? parseInt(port) : null,
        dnsType: dnsType || null,
        checkInterval: interval,
        alertCooldown: cooldown ? parseInt(cooldown) : 30,
        status: 'unknown',
        isActive: true,
      }
    });

    res.status(201).json(monitor);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to create monitor' });
  }
});

// Update Monitor
app.put('/api/monitors/:id', authenticateToken, async (req, res) => {
  const { id } = req.params;
  const { name, url, check_interval, type, port, dnsType, cooldown, is_active, teamId } = req.body;

  try {
    // Scope check
    const teamIds = await getAccessibleTeamIds(req.user.id);
    const monitor = await prisma.monitor.findFirst({
      where: {
        id,
        OR: [
          { userId: req.user.id },
          { teamId: { in: teamIds } }
        ]
      }
    });

    if (!monitor) {
      return res.status(404).json({ error: 'Monitor not found' });
    }

    // Subscription Limit Check if activating
    if (is_active === true && !monitor.isActive) {
      const sub = await prisma.subscription.findUnique({
        where: { userId: req.user.id }
      });
      const activeCount = await prisma.monitor.count({
        where: { userId: req.user.id, isActive: true }
      });
      if (activeCount >= sub.monitorLimit) {
        return res.status(400).json({ error: `Cannot activate. Plan limit reached (${sub.monitorLimit}).` });
      }
    }

    // Team check if changing team
    let finalTeamId = monitor.teamId;
    if (teamId !== undefined) {
      if (teamId === null) {
        finalTeamId = null;
      } else {
        const mem = await prisma.teamMember.findFirst({
          where: { teamId, userId: req.user.id }
        });
        if (!mem) {
          return res.status(403).json({ error: 'You are not in the selected team' });
        }
        finalTeamId = teamId;
      }
    }

    const updated = await prisma.monitor.update({
      where: { id },
      data: {
        name: name !== undefined ? name : monitor.name,
        url: url !== undefined ? url : monitor.url,
        type: type !== undefined ? type : monitor.type,
        port: port !== undefined ? (port ? parseInt(port) : null) : monitor.port,
        dnsType: dnsType !== undefined ? dnsType : monitor.dnsType,
        checkInterval: check_interval !== undefined ? parseInt(check_interval) : monitor.checkInterval,
        alertCooldown: cooldown !== undefined ? parseInt(cooldown) : monitor.alertCooldown,
        isActive: is_active !== undefined ? is_active : monitor.isActive,
        teamId: finalTeamId,
        // Reset check times if reactivating
        lastCheckedAt: (is_active === true && !monitor.isActive) ? null : monitor.lastCheckedAt
      }
    });

    res.json(updated);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update monitor' });
  }
});

// Delete Monitor
app.delete('/api/monitors/:id', authenticateToken, async (req, res) => {
  const { id } = req.params;

  try {
    const teamIds = await getAccessibleTeamIds(req.user.id);
    const monitor = await prisma.monitor.findFirst({
      where: {
        id,
        OR: [
          { userId: req.user.id },
          { teamId: { in: teamIds } }
        ]
      }
    });

    if (!monitor) {
      return res.status(404).json({ error: 'Monitor not found' });
    }

    await prisma.monitor.delete({ where: { id } });
    res.json({ message: 'Monitor deleted successfully' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to delete monitor' });
  }
});

// Get detailed checks
app.get('/api/monitors/:id/checks', authenticateToken, async (req, res) => {
  const { id } = req.params;
  const limit = parseInt(req.query.limit) || 100;

  try {
    const teamIds = await getAccessibleTeamIds(req.user.id);
    const monitor = await prisma.monitor.findFirst({
      where: {
        id,
        OR: [
          { userId: req.user.id },
          { teamId: { in: teamIds } }
        ]
      }
    });

    if (!monitor) {
      return res.status(404).json({ error: 'Monitor not found' });
    }

    const checks = await prisma.monitorCheck.findMany({
      where: { monitorId: id },
      orderBy: { checkedAt: 'desc' },
      take: limit
    });

    res.json(checks);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch checks' });
  }
});

// ── Public Status Page Route (NO AUTH) ─────────────────
app.get('/api/public/monitors/:id', async (req, res) => {
  const { id } = req.params;
  try {
    const monitor = await prisma.monitor.findUnique({
      where: { id },
      include: {
        checks: {
          orderBy: { checkedAt: 'desc' },
          take: 100
        },
        incidents: {
          orderBy: { startedAt: 'desc' },
          take: 10
        }
      }
    });

    if (!monitor || !monitor.isActive) {
      return res.status(404).json({ error: 'Public monitor status page not found' });
    }

    const total = monitor.checks.length;
    const up = monitor.checks.filter(c => c.status === 'up').length;
    const uptime = total > 0 ? parseFloat(((up * 100) / total).toFixed(2)) : 100.0;
    const avgResponseTime = total > 0 ? Math.round(monitor.checks.reduce((acc, c) => acc + (c.responseTime || 0), 0) / total) : null;

    res.json({
      name: monitor.name,
      status: monitor.status,
      type: monitor.type,
      url: monitor.url,
      checkInterval: monitor.checkInterval,
      sslExpiry: monitor.sslExpiry,
      uptimePct: uptime,
      avgResponseTime,
      latestChecks: [...monitor.checks].reverse(),
      incidents: monitor.incidents
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load public status metrics' });
  }
});

// ── Overall Stats Endpoint ────────────────────────────
app.get('/api/stats', authenticateToken, async (req, res) => {
  try {
    const teamIds = await getAccessibleTeamIds(req.user.id);
    const monitors = await prisma.monitor.findMany({
      where: {
        OR: [
          { userId: req.user.id },
          { teamId: { in: teamIds } }
        ]
      },
      include: {
        checks: {
          select: { status: true }
        }
      }
    });

    const total = monitors.length;
    const active = monitors.filter(m => m.isActive).length;
    const down = monitors.filter(m => m.isActive && m.status === 'down').length;

    // Active incidents
    const monitorIds = monitors.map(m => m.id);
    const activeIncidents = await prisma.incident.count({
      where: {
        monitorId: { in: monitorIds },
        isResolved: false
      }
    });

    // Uptime percentage
    let totalChecks = 0;
    let upChecks = 0;
    for (const m of monitors) {
      totalChecks += m.checks.length;
      upChecks += m.checks.filter(c => c.status === 'up').length;
    }
    const overallUptime = totalChecks > 0 ? parseFloat(((upChecks * 100) / totalChecks).toFixed(2)) : 100.0;

    res.json({
      totalMonitors: total,
      activeMonitors: active,
      downMonitors: down,
      activeIncidents,
      overallUptime,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch dashboard metrics' });
  }
});

// Start Server & Scheduler
async function main() {
  await initDb();
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Backend API Server running on port ${PORT}`);
  });
  startScheduler();
}

main();
