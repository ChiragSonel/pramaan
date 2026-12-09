import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.join(__dirname, '.env') });

const { default: app } = await import('./app.js');

const PORT = Number(process.env.PORT || 5000);

app.listen(PORT, () => {
  const smtpReady = Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
  console.log(`PRAMAAN Backend API running on http://localhost:${PORT} (SMTP: ${smtpReady ? 'configured' : 'dev_preview'})`);
});
