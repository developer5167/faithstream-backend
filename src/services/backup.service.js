const { exec } = require('child_process');
const path = require('path');
const fs = require('fs');
const nodemailer = require('nodemailer');
const logger = require('../config/logger');

// Load environment based on NODE_ENV
const envPath = process.env.NODE_ENV === 'production' 
  ? path.join(__dirname, '..', '..', '.env.backup.production')
  : path.join(__dirname, '..', '..', '.env.dev');

if (fs.existsSync(envPath)) {
  require('dotenv').config({ path: envPath });
}

function getTransporter() {
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: process.env.SMTP_PORT,
    secure: process.env.SMTP_PORT === '465', // true for 465, false for 587
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });
}

async function sendBackupEmail(isSuccess, message, filePath = null) {
  try {
    const transporter = getTransporter();
    const toEmail = process.env.SMTP_USER;
    const subject = isSuccess ? '✅ FaithStream Database Backup Successful' : '❌ FaithStream Database Backup Failed';
    const text = `
Hello Admin,

Database Backup Status: ${isSuccess ? 'SUCCESS' : 'FAILED'}
Time: ${new Date().toLocaleString()}

${message}

${filePath ? `Backup File Location: ${filePath}` : ''}

FaithStream System
`;

    await transporter.sendMail({
      from: `"FaithStream Backup" <${process.env.SMTP_USER}>`,
      to: toEmail,
      subject,
      text,
    });
    logger.info(`[BackupService] Email notification sent (${isSuccess ? 'Success' : 'Failure'})`);
  } catch (err) {
    logger.error('[BackupService] Failed to send email notification', { error: err.message });
  }
}

function runBackup() {
  return new Promise((resolve, reject) => {
    // Determine the root directory to place the backups folder
    const projectRoot = path.join(__dirname, '..', '..');
    const backupDir = path.join(projectRoot, 'backups');
    
    // Create backups directory if not exists
    if (!fs.existsSync(backupDir)) {
      fs.mkdirSync(backupDir, { recursive: true });
    }

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const fileName = `faithstream_backup_${timestamp}.backup`;
    const filePath = path.join(backupDir, fileName);

    logger.info(`[BackupService] Starting database backup: ${fileName}`);

    // DATABASE_URL or DB_* (both supported); credentials via the environment.
    const { spawn } = require('child_process');
    const dumpProcess = spawn('pg_dump', ['-F', 'c', '-f', filePath], {
      env: { ...process.env, ...require('../config/dbSsl').pgToolEnv() },
    });

    let stderrData = '';

    dumpProcess.stderr.on('data', (data) => {
      stderrData += data.toString();
    });

    dumpProcess.on('close', async (code) => {
      if (code !== 0) {
        logger.error('[BackupService] Backup failed', { code, stderr: stderrData });
        await sendBackupEmail(false, `Error running pg_dump (exit code ${code})\n\nStderr: ${stderrData}`);
        return reject(new Error(`pg_dump exited with code ${code}`));
      }

      logger.info(`[BackupService] Local backup successful: ${filePath}`);
      let finalMessage = `Database backup completed successfully.`;

      // If in production, push to S3 and clean up locally
      if (process.env.NODE_ENV === 'production') {
        const s3Util = require('../utils/s3.util');
        try {
          logger.info(`[BackupService] Uploading backup to S3...`);
          const s3Key = await s3Util.uploadDatabaseBackup(filePath, fileName);
          logger.info(`[BackupService] Successfully uploaded backup to S3 at: ${s3Key}`);
          
          // No download link in the email: the dump holds every user's data.
          // Restore with `npm run restore -- --s3 latest ...` (docs/RUNBOOKS.md).
          finalMessage += `\n\nUploaded to S3: ${s3Key}`;
          
          fs.unlinkSync(filePath);
          logger.info(`[BackupService] Cleaned up local backup file from server.`);
          finalMessage += `\n\n(Local copy deleted from production server to save space)`;
        } catch (s3Error) {
          logger.error(`[BackupService] Failed to upload backup to S3`, { error: s3Error.message });
          finalMessage += `\n\nWARNING: Failed to upload to AWS S3: ${s3Error.message}`;
        }
      }

      await sendBackupEmail(true, finalMessage, process.env.NODE_ENV === 'production' ? null : filePath);
      resolve(filePath);
    });
  });
}

// Scheduled daily by src/jobs/schedule.js (db-backup).
module.exports = {
  runBackup
};
