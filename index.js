const express = require('express');
const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode');
const qrcodeTerminal = require('qrcode-terminal');
const chromium = require('@sparticuz/chromium');

const app = express();
app.use(express.json());

let qrCodeData = null;
let isReady = false;
let client;

async function startClient() {
  const executablePath = await chromium.executablePath();
  client = new Client({
    authStrategy: new LocalAuth({ dataPath: './auth' }),
    puppeteer: {
      headless: true,
      executablePath: executablePath,
      args: [...chromium.args, '--no-sandbox', '--disable-setuid-sandbox']
    }
  });

  client.on('qr', (qr) => {
    qrCodeData = qr;
    qrcodeTerminal.generate(qr, { small: true });
    console.log('QR received, scan with WhatsApp');
  });

  client.on('ready', () => {
    isReady = true;
    console.log('WhatsApp ready ✅');
  });

  client.on('authenticated', () => {
    console.log('Authenticated ✅');
  });

  client.on('auth_failure', (msg) => {
    console.log('Auth failure:', msg);
  });

  client.on('disconnected', (reason) => {
    console.log('Disconnected:', reason);
    isReady = false;
    qrCodeData = null;
    startClient();
  });

  client.initialize();
}

startClient();

app.get('/qr', async (req, res) => {
  if (isReady) return res.json({ ready: true, message: 'WhatsApp already connected' });
  if (!qrCodeData) return res.json({ ready: false, message: 'QR not ready yet, wait 10 seconds and refresh' });
  try {
    const qrImage = await qrcode.toDataURL(qrCodeData);
    res.json({ ready: false, qr: qrImage });
  } catch (e) {
    res.json({ error: e.message });
  }
});

app.post('/send', async (req, res) => {
  if (!isReady) return res.status(503).json({ error: 'WhatsApp not ready, scan QR first' });
  const { phone, message } = req.body;
  if (!phone || !message)