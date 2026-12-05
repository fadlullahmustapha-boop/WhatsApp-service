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
      args: [...chromium.args, '--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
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

app.get('/pair', async (req, res) => {
  const phone = req.query.phone;
  if (!phone) return res.send('<h1>Use: /pair?phone=2348012345678</h1>');
  try {
    const code = await client.requestPairingCode(phone);
    res.send(`<h1>Your Pairing Code: ${code}</h1><p>Open WhatsApp → Linked Devices → Link a Device → Link with phone number instead → Enter this code</p>`);
  } catch (e) {
    res.send(`<h1>Error: ${e.message}</h1>`);
  }
});
app.get('/qr', async (req, res) => {
  if (isReady) return res.send('<h1>WhatsApp already connected ✅</h1>');
  if (!qrCodeData) return res.send('<h1>QR not ready yet, wait 10 seconds and refresh</h1>');
  try {
    const qrImage = await qrcode.toDataURL(qrCodeData);
    res.send(`<html><body style="text-align:center;font-family:sans-serif"><h2>Scan with WhatsApp</h2><img src="${qrImage}" style="width:300px;height:300px"/><p>Refresh if e expire</p></body></html>`);
  } catch (e) {
    res.json({ error: e.message });
  }
});

app.post('/send', async (req, res) => {
  if (!isReady) return res.status(503).json({ error: 'WhatsApp not ready, scan QR first' });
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

app.post('/edit', async (req, res) => {
  if (!isReady) return res.status(503).json({ error: 'WhatsApp not ready' });
  const { phone, message_id, message } = req.body;
  try {
    const chatId = phone.replace('+', '') + '@c.us';
    const chat = await client.getChatById(chatId);
    const msgs = await chat.fetchMessages({ limit: 50 });
    const target = msgs.find(m => m.id._serialized === message_id);
    if (!target) return res.status(404).json({ error: 'Message not found' });
    await target.edit(message);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/delete', async (req, res) => {
  if (!isReady) return res.status(503).json({ error: 'WhatsApp not ready' });
  const { phone, message_id } = req.body;
  try {
    const chatId = phone.replace('+', '') + '@c.us';
    const chat = await client.getChatById(chatId);
    const msgs = await chat.fetchMessages({ limit: 50 });
    const target = msgs.find(m => m.id._serialized === message_id);
    if (!target) return res.status(404).json({ error: 'Message not found' });
    await target.delete(true);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/', (req, res) => {
  res.json({ status: isReady ? 'ready' : 'not ready', message: 'WhatsApp service running' });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`WhatsApp service on port ${PORT}`));