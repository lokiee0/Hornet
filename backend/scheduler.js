const { Queue } = require('bullmq');
const { prisma } = require('./db');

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

const checkQueue = new Queue('uptime-checks', { connection: connectionOpts });

async function checkAndEnqueueMonitors() {
  try {
    // 1. Get all active monitors
    const activeMonitors = await prisma.monitor.findMany({
      where: { isActive: true }
    });

    if (activeMonitors.length === 0) return;

    const now = new Date();
    const dueMonitors = activeMonitors.filter(monitor => {
      if (!monitor.lastCheckedAt) return true;
      const elapsedSeconds = (now.getTime() - new Date(monitor.lastCheckedAt).getTime()) / 1000;
      return elapsedSeconds >= monitor.checkInterval;
    });

    if (dueMonitors.length === 0) return;

    console.log(`Scheduler: Found ${dueMonitors.length} monitors due for checking.`);

    for (const monitor of dueMonitors) {
      // Update lastCheckedAt immediately to avoid double enqueuing
      await prisma.monitor.update({
        where: { id: monitor.id },
        data: { lastCheckedAt: now }
      });

      // Add check job to the queue
      await checkQueue.add(
        'check-url',
        {
          monitorId: monitor.id,
          url: monitor.url,
          name: monitor.name,
          type: monitor.type,
          port: monitor.port,
          dnsType: monitor.dnsType,
        },
        {
          jobId: `${monitor.id}-${Date.now()}`,
          removeOnComplete: true,
          removeOnFail: true,
        }
      );
      console.log(`Enqueued monitor check: ${monitor.name} (${monitor.url}) | Type: ${monitor.type}`);
    }
  } catch (err) {
    console.error('Scheduler Error:', err.message);
  }
}

function startScheduler() {
  console.log('Uptime Monitor Scheduler started. Running every 10 seconds...');
  // Run check every 10 seconds
  setInterval(checkAndEnqueueMonitors, 10000);
  // Also run immediately on startup
  checkAndEnqueueMonitors();
}

module.exports = {
  startScheduler,
};
