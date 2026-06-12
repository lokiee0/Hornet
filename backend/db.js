const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient({
  log: process.env.NODE_ENV === 'development' ? ['query', 'info', 'warn', 'error'] : ['error'],
});

async function initDb() {
  let retries = 5;
  while (retries > 0) {
    try {
      console.log('Connecting to database via Prisma...');
      await prisma.$connect();
      console.log('Successfully connected to database via Prisma.');
      break;
    } catch (err) {
      console.error(`Database connection failed. Retries left: ${retries - 1}. Error:`, err.message);
      retries--;
      if (retries === 0) {
        console.error('Database connection failed. Exiting.');
        process.exit(1);
      }
      await new Promise(resolve => setTimeout(resolve, 5000));
    }
  }
}

module.exports = {
  prisma,
  initDb,
};
