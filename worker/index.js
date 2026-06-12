const { Worker } = require('bullmq');
const { PrismaClient } = require('@prisma/client');
const nodemailer = require('nodemailer');
const tls = require('tls');
const net = require('net');
const dns = require('dns').promises;

const prisma = new PrismaClient();

const redisUrl = process.env.REDIS_URL || 'redis://redis:6379';
let connectionOpts = {};
try {
  const parsed = new URL(redisUrl);
  connectionOpts = {
    host: parsed.hostname,
    port: parseInt(parsed.port) || 6379,
  };
  if (parsed.password) {
    connectionOpts.password = parsed.password;
  }
} catch (e) {
  connectionOpts = { host: 'redis', port: 6379 };
}

// SMTP Transport Config
const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST || 'smtp.gmail.com',
  port: parseInt(process.env.SMTP_PORT) || 587,
  auth: {
    user: process.env.SMTP_USER || 'your_email@gmail.com',
    pass: process.env.SMTP_PASS || 'your_gmail_app_password',
  },
});

async function sendEmailAlert(monitorId, subject, isDown, details) {
  try {
    const monitor = await prisma.monitor.findUnique({
      where: { id: monitorId },
      include: { user: true }
    });

    if (!monitor) return;
    const { user, name: monitorName, url, type } = monitor;
    const email = user.email;

    const statusColor = isDown ? '#ef4444' : '#10b981';
    const statusText = isDown ? 'DOWN' : 'RECOVERED';
    
    const mailOptions = {
      from: `"Hornet Uptime" <${process.env.SMTP_USER || 'your_email@gmail.com'}>`,
      to: email,
      subject: `[${statusText}] ${monitorName}: ${subject}`,
      text: `Hi ${user.name || 'there'},\n\nMonitor: ${monitorName}\nTarget: ${url}\nType: ${type}\nStatus: ${statusText}\nDetails: ${details}\n\nBest,\nHornet Monitoring Team`,
      html: `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: auto; padding: 24px; border: 1px solid #e5e7eb; border-radius: 12px; background-color: #ffffff; color: #1f2937;">
          <div style="text-align: center; margin-bottom: 24px;">
            <span style="font-weight: 800; font-size: 24px; letter-spacing: 0.05em; color: #6366f1;">HORNET UPTIME</span>
          </div>
          
          <div style="background-color: ${statusColor}15; border-left: 4px solid ${statusColor}; padding: 16px; border-radius: 6px; margin-bottom: 24px;">
            <h3 style="color: ${statusColor}; margin: 0 0 4px 0; font-size: 18px; font-weight: 700;">Service is ${statusText}!</h3>
            <p style="margin: 0; font-size: 14px; color: #4b5563;">Your monitor <strong>${monitorName}</strong> is currently ${statusText.toLowerCase()}.</p>
          </div>

          <table style="width: 100%; border-collapse: collapse; margin-bottom: 24px; font-size: 14px;">
            <tr style="border-bottom: 1px solid #f3f4f6;">
              <td style="padding: 8px 0; color: #6b7280; font-weight: 500;">Monitor Name</td>
              <td style="padding: 8px 0; color: #1f2937; text-align: right; font-weight: 600;">${monitorName}</td>
            </tr>
            <tr style="border-bottom: 1px solid #f3f4f6;">
              <td style="padding: 8px 0; color: #6b7280; font-weight: 500;">Check Type</td>
              <td style="padding: 8px 0; color: #1f2937; text-align: right; font-weight: 600; text-transform: uppercase;">${type}</td>
            </tr>
            <tr style="border-bottom: 1px solid #f3f4f6;">
              <td style="padding: 8px 0; color: #6b7280; font-weight: 500;">Target / Endpoint</td>
              <td style="padding: 8px 0; color: #1f2937; text-align: right; font-weight: 600; word-break: break-all;">${url}</td>
            </tr>
            <tr style="border-bottom: 1px solid #f3f4f6;">
              <td style="padding: 8px 0; color: #6b7280; font-weight: 500;">Details</td>
              <td style="padding: 8px 0; color: #1f2937; text-align: right; font-weight: 600;">${details}</td>
            </tr>
          </table>

          <div style="text-align: center;">
            <a href="${process.env.FRONTEND_URL || 'http://localhost'}" style="display: inline-block; background-color: #6366f1; color: #ffffff; padding: 12px 24px; font-weight: 600; border-radius: 8px; text-decoration: none; font-size: 14px;">Go to Dashboard</a>
          </div>

          <hr style="border: 0; border-top: 1px solid #e5e7eb; margin: 24px 0;" />
          <p style="font-size: 11px; color: #9ca3af; text-align: center; margin: 0;">This email is sent automatically from your Hornet instance. Alert Cooldown configured for ${monitor.alertCooldown} minutes.</p>
        </div>
      `,
    };

    console.log(`[Email Mock] Sending to: ${email} | Subject: ${subject}`);
    if (process.env.SMTP_USER && process.env.SMTP_USER !== 'your_email@gmail.com') {
      await transporter.sendMail(mailOptions);
      console.log(`Email alert sent successfully to ${email}`);
    } else {
      console.log(`Skipping real email delivery (using mock logs). Configure SMTP_USER and SMTP_PASS to enable real emails.`);
    }
  } catch (err) {
    console.error('Failed to send email alert:', err.message);
  }
}

function getSslDetails(hostname, port = 443) {
  return new Promise((resolve) => {
    const socket = tls.connect(port, hostname, { servername: hostname, rejectUnauthorized: false }, () => {
      const cert = socket.getPeerCertificate();
      socket.end();
      if (cert && cert.valid_to) {
        resolve({
          validTo: new Date(cert.valid_to),
        });
      } else {
        resolve(null);
      }
    });
    socket.on('error', () => {
      resolve(null);
    });
    socket.setTimeout(5000);
    socket.on('timeout', () => {
      socket.destroy();
      resolve(null);
    });
  });
}

async function checkHttpOrHttps(urlStr, type, timeoutMs = 5000) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  const startTime = performance.now();
  try {
    const res = await fetch(urlStr, {
      signal: controller.signal,
      headers: { 'User-Agent': 'HornetUptimeMonitor/1.0' }
    });
    const endTime = performance.now();
    clearTimeout(timeoutId);

    const success = res.status >= 200 && res.status < 400;
    let sslExpiry = null;
    if (success && type === 'HTTPS') {
      try {
        const hostname = new URL(urlStr).hostname;
        const ssl = await getSslDetails(hostname);
        if (ssl) {
          sslExpiry = ssl.validTo;
        }
      } catch (sslErr) {
        console.error('Failed parsing SSL info:', sslErr.message);
      }
    }

    return {
      success,
      statusCode: res.status,
      responseTime: Math.round(endTime - startTime),
      sslExpiry,
      error: success ? null : `Status Code ${res.status}`
    };
  } catch (err) {
    const endTime = performance.now();
    clearTimeout(timeoutId);
    return {
      success: false,
      statusCode: 0,
      responseTime: Math.round(endTime - startTime),
      error: err.message
    };
  }
}

function checkTcp(host, port, timeoutMs = 5000) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    const startTime = performance.now();
    socket.setTimeout(timeoutMs);

    let cleanHost = host;
    try {
      if (host.includes('://')) {
        cleanHost = new URL(host).hostname;
      }
    } catch (e) {}

    socket.connect(port, cleanHost, () => {
      const endTime = performance.now();
      socket.destroy();
      resolve({
        success: true,
        statusCode: 200,
        responseTime: Math.round(endTime - startTime)
      });
    });

    socket.on('error', (err) => {
      const endTime = performance.now();
      socket.destroy();
      resolve({
        success: false,
        statusCode: 0,
        responseTime: Math.round(endTime - startTime),
        error: err.message
      });
    });

    socket.on('timeout', () => {
      const endTime = performance.now();
      socket.destroy();
      resolve({
        success: false,
        statusCode: 0,
        responseTime: Math.round(endTime - startTime),
        error: 'Connection timed out'
      });
    });
  });
}

async function checkDns(host, dnsType = 'A', timeoutMs = 5000) {
  const startTime = performance.now();
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  let cleanHost = host;
  try {
    if (host.includes('://')) {
      cleanHost = new URL(host).hostname;
    }
  } catch (e) {}

  try {
    const records = await dns.resolve(cleanHost, dnsType || 'A');
    const endTime = performance.now();
    clearTimeout(timeoutId);
    return {
      success: Array.isArray(records) ? records.length > 0 : !!records,
      statusCode: 200,
      responseTime: Math.round(endTime - startTime)
    };
  } catch (err) {
    const endTime = performance.now();
    clearTimeout(timeoutId);
    return {
      success: false,
      statusCode: 0,
      responseTime: Math.round(endTime - startTime),
      error: err.message
    };
  }
}

const worker = new Worker(
  'uptime-checks',
  async (job) => {
    const { monitorId, url, name, type, port, dnsType } = job.data;
    console.log(`[Job ${job.id}] Checking monitor: ${name} (${url}) | Type: ${type}`);

    let result;
    if (type === 'TCP') {
      result = await checkTcp(url, port || 80);
    } else if (type === 'DNS') {
      result = await checkDns(url, dnsType || 'A');
    } else {
      result = await checkHttpOrHttps(url, type || 'HTTP');
    }

    const status = result.success ? 'up' : 'down';

    // Transaction to update records
    try {
      await prisma.$transaction(async (tx) => {
        // 1. Insert monitor check record
        await tx.monitorCheck.create({
          data: {
            monitorId,
            status,
            responseTime: result.responseTime,
            statusCode: result.statusCode,
            error: result.error || null,
          }
        });

        // 2. Fetch current status & cooldown info
        const monitor = await tx.monitor.findUnique({
          where: { id: monitorId },
        });

        if (!monitor) return;
        const oldStatus = monitor.status;

        // 3. Update monitor status (and ssl expiry if fetched)
        await tx.monitor.update({
          where: { id: monitorId },
          data: {
            status,
            sslExpiry: result.sslExpiry || monitor.sslExpiry
          }
        });

        // 4. State Change or Cooldown Alerting Logic
        if (status === 'down') {
          // Verify if we should create an incident
          const activeIncident = await tx.incident.findFirst({
            where: { monitorId, isResolved: false }
          });
          
          if (!activeIncident) {
            await tx.incident.create({
              data: { monitorId, isResolved: false }
            });
          }

          // Cooldown verification for down alert email
          const now = new Date();
          const shouldAlert = !monitor.lastAlertedAt || 
            (now.getTime() - new Date(monitor.lastAlertedAt).getTime()) >= monitor.alertCooldown * 60 * 1000;

          if (shouldAlert) {
            await tx.monitor.update({
              where: { id: monitorId },
              data: { lastAlertedAt: now }
            });

            sendEmailAlert(
              monitorId,
              'Downtime Encountered!',
              true,
              `The check returned: ${result.error || 'Connection Failed'}. Response Time: ${result.responseTime}ms.`
            );
          } else {
            console.log(`[Job ${job.id}] Down email skipped due to Alert Cooldown. Last alerted at: ${monitor.lastAlertedAt}`);
          }
        } else if (status === 'up' && oldStatus === 'down') {
          // Resolve incidents
          await tx.incident.updateMany({
            where: { monitorId, isResolved: false },
            data: { resolvedAt: new Date(), isResolved: true }
          });

          // Reset lastAlertedAt to allow immediate notification next time it goes down
          await tx.monitor.update({
            where: { id: monitorId },
            data: { lastAlertedAt: null }
          });

          // Send recovery email immediately
          sendEmailAlert(
            monitorId,
            'Recovery Detected!',
            false,
            `The check successfully returned status code ${result.statusCode}. Response Time: ${result.responseTime}ms.`
          );
        }
      });
      console.log(`[Job ${job.id}] Finished check for ${name}: Status = ${status}, RT = ${result.responseTime}ms`);
    } catch (err) {
      console.error(`Error saving check for monitor ${monitorId}:`, err.message);
      throw err;
    }
  },
  {
    connection: connectionOpts,
    concurrency: 5,
  }
);

worker.on('failed', (job, err) => {
  console.error(`Worker: Job ${job.id} failed with error:`, err.message);
});

console.log('Uptime Monitor Worker started and listening for jobs...');
