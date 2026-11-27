const config = require('../config');
const { createEmailTransporter } = require('./emailTransporter');

async function testEmail() {
  const recipient = process.argv[2];
  if (!recipient || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
    console.error('Usage: npm run email:test -- recipient@example.com');
    process.exitCode = 1;
    return;
  }

  let transporter;
  try {
    transporter = createEmailTransporter(config.email);
    await transporter.verify();
    const result = await transporter.sendMail({
      from: config.email.from,
      to: recipient,
      subject: 'UCU Tele-Counselling email delivery test',
      text: 'This is a test of the email settings used for student registration verification.',
    });
    const accepted = Array.isArray(result.accepted)
      && result.accepted.some((address) => String(address).toLowerCase() === recipient.toLowerCase());
    if (!accepted) {
      throw new Error('SMTP provider did not accept the test recipient');
    }
    console.log(`SMTP accepted a test email for ${recipient}. Check the inbox and spam folder.`);
  } catch (error) {
    console.error('Email test failed:', {
      code: error.code,
      responseCode: error.responseCode,
      command: error.command,
    });
    process.exitCode = 1;
  } finally {
    if (transporter) transporter.close();
  }
}

testEmail();
