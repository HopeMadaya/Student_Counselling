const nodemailer = require('nodemailer');

function createEmailTransporter(emailConfig) {
  const credentials = [emailConfig.host, emailConfig.user, emailConfig.pass];
  const hasMissingSettings = credentials.some((value) => !value || /^your_|^change_this/i.test(String(value).trim()));
  if (hasMissingSettings) {
    const error = new Error('SMTP settings are missing or still use example placeholders');
    error.code = 'SMTP_NOT_CONFIGURED';
    throw error;
  }

  return nodemailer.createTransport({
    host: emailConfig.host,
    port: emailConfig.port,
    secure: emailConfig.secure,
    auth: {
      user: emailConfig.user,
      pass: emailConfig.pass,
    },
  });
}

module.exports = { createEmailTransporter };
