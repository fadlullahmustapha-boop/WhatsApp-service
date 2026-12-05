const express = require('express');
const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode');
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
      args: [
        ...chromium.args,
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--disable-extensions',
        '--disable-background-networking',
        '--disable-default-apps',
        '--disable-sync',
        '--no-first-run',
        '--single-process',
        '--no-zygote'
      ]
    },
    webVersionCache: { type: 'local' }
  });

  client.on('qr', (qr) => {
    qrCodeData = qr;
    console.log('QR received');
  });

  client.on('ready', () => {
    isReady = true;
    qrCodeData = null;
    console.log('WhatsApp ready ✅');
  });

  client.on('disconnected', (reason) => {
    console.log('Disconnected:', reason);
    isReady = false;
    qrCodeData = null;
    setTimeout(startClient, 5000);
  });

  client.initialize();
}

startClient();

app.get('/pair', async (req, res) => {
  const phone = req.query.phone;
  if (!phone) return res.send('<h1>Use: /pair?phone=2348012345678</h1>');
  try {
    const code = await client.requestPairingCode(phone);
    res.send(`<h1>Your Pairing Code: ${code}</h1><p>WhatsApp → Linked Devices → Link a Device → Link with phone number instead → Enter code</p>`);
  } catch (e) {
    res.send(`<h1>Error: ${e.message}</h1>`);
  }
});

app.get('/qr', async (req, res) => {
  if (isReady) return res.send('<h1>WhatsApp already connected ✅</h1>');
  if (!qrCodeData) return res.send('<h1>QR not ready yet, wait 10 seconds and refresh</h1>');
  const qrImage = await qrcode.toDataURL(qrCodeData);
  res.send(`<html><body style="text-align:center;font-family:sans-serif"><h2>Scan with WhatsApp</h2><img src="${qrImage}" style="width:300px;height:300px"/></body></html>`);
});

app.post('/send', async (req, res) => {
  if (!isReady) return res.status(503).json({ error: 'WhatsApp not ready' });
  const { phone, message } = req.body;
  if (!phone || !message) return res.status(400).json({ error: 'phone and message required' });
  try {
    const chatId = phone.replace('+', '') + '@c.us';
    const sent = await client.sendMessage(chatId, message);
    res.json({ success: true, message_id: sent.id._serialized });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/', (req, res) => {
  res.json({ status: isReady ? 'ready' : 'not ready', message: 'WhatsApp service running' });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`WhatsApp service on port ${PORT}`));