const express = require('express');
const { default: makeWASocket, useMultiFileAuthState, fetchLatestBaileysVersion, DisconnectReason } = require('@whiskeysockets/baileys');
const qrcode = require('qrcode');
const pino = require('pino');
const fs = require('fs');
const path = require('path');

const app = express();
app.use(express.json());
let sock, qrCode = null, isReady = false, isStarting = false;

// Use Render Persistent Disk if available, else local auth
const AUTH_DIR = process.env.PERSIST_DIR ? path.join(process.env.PERSIST_DIR, 'wa_auth') : 'auth';
console.log('Auth folder:', AUTH_DIR);

async function start() {
  if (isStarting) return;
  isStarting = true;
  try {
    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    const { version } = await fetchLatestBaileysVersion();
    sock = makeWASocket({ version, auth: state, logger: pino({level:'silent'}) });
    sock.ev.on('creds.update', saveCreds);
    sock.ev.on('connection.update', async (u) => {
      console.log('Connection update:', JSON.stringify(u));
      if (u.qr) qrCode = await qrcode.toDataURL(u.qr);
      if (u.connection === 'open') { isReady = true; qrCode = null; console.log('WhatsApp ready ✅'); }
      if (u.connection === 'close') {
        isReady = false;
        const statusCode = u.lastDisconnect?.error?.output?.statusCode;
        console.log('Connection closed, status:', statusCode, u.lastDisconnect?.error?.message);
        // 401 = logged out - delete auth, need re-pair
        if (statusCode === DisconnectReason.loggedOut) {
          console.log('Logged out - clearing auth, need re-pair');
          try { fs.rmSync(AUTH_DIR, {recursive:true, force:true}); } catch(e){}
          isStarting = false;
          setTimeout(start, 5000);
          return;
        }
        // 515 = restart required - restart immediately
        if (statusCode === DisconnectReason.restartRequired) {
          console.log('Restart required - restarting');
          isStarting = false;
          setTimeout(start, 2000);
          return;
        }
        // Other disconnect - restart after 5s
        isStarting = false;
        setTimeout(start, 5000);
      }
    });
  } catch(e) {
    console.log('Start error:', e);
    isStarting = false;
    setTimeout(start, 5000);
  }
}
start();

app.get('/pair', async (req,res)=>{
  const phone = req.query.phone;
  if(!phone) return res.send('<h1>Use: /pair?phone=2348012345678</h1>');
  if(!sock) return res.send('<h1>Not ready, wait 10s</h1>');
  try {
    const code = await sock.requestPairingCode(phone);
    res.send(`<h1>Code: ${code}</h1><p>WhatsApp → Linked Devices → Link with phone number instead</p>`);
  } catch(e){ res.send(`<h1>Error: ${e.message}</h1>`); }
});

app.get('/qr', (req,res)=>{
  if(isReady) return res.send('<h1>Connected ✅</h1>');
  if(!qrCode) return res.send('<h1>QR not ready, wait 10s and refresh</h1>');
  res.send(`<html><body style="text-align:center"><h2>Scan QR</h2><img src="${qrCode}" style="width:300px;height:300px"/></body></html>`);
});

app.post('/send', async (req,res)=>{
  if(!isReady) return res.status(503).json({error:'not ready'});
  const {phone,message} = req.body;
  const jid = phone.replace('+','')+'@s.whatsapp.net';
  const sent = await sock.sendMessage(jid, {text: message});
  res.json({success:true, message_id: sent.key.id});
});

app.post('/edit', async (req,res)=>{
  if(!isReady) return res.status(503).json({error:'not ready'});
  const {phone,message_id,message} = req.body;
  const jid = phone.replace('+','')+'@s.whatsapp.net';
  await sock.sendMessage(jid, {text: message, edit: {remoteJid: jid, id: message_id, fromMe: true}});
  res.json({success:true});
});

app.post('/delete', async (req,res)=>{
  if(!isReady) return res.status(503).json({error:'not ready'});
  const {phone,message_id} = req.body;
  const jid = phone.replace('+','')+'@s.whatsapp.net';
  await sock.sendMessage(jid, {delete: {remoteJid: jid, id: message_id, fromMe: true}});
  res.json({success:true});
});

app.get('/test', (req,res)=>{
  res.send(`<html><body style="font-family:sans-serif;max-width:400px;margin:40px auto;padding:20px"><h2>WhatsApp Test</h2><form action="/send-test" method="GET"><p>Phone:</p><input name="phone" placeholder="2348012345678" required style="width:100%;padding:10px;margin-bottom:10px"><p>Message:</p><input name="message" placeholder="Hello from bot" required style="width:100%;padding:10px;margin-bottom:10px"><button style="width:100%;padding:12px;background:#25D366;color:white;border:none;border-radius:8px">Send</button></form></body></html>`);
});

app.get('/send-test', async (req,res)=>{
  if(!isReady) return res.send('<h1>Not ready — wait small</h1>');
  const {phone, message} = req.query;
  if(!phone || !message) return res.send('<h1>Use: /send-test?phone=234...&message=Hello</h1>');
  try {
    const jid = phone.replace('+','') + '@s.whatsapp.net';
    const sent = await sock.sendMessage(jid, {text: message});
    res.send(`<h1>Sent ✅</h1><p>To: ${phone}</p><p>Message ID: ${sent.key.id}</p><p><a href="/test">Send another</a></p>`);
  } catch(e){ res.send(`<h1>Error: ${e.message}</h1>`); }
});

app.get('/', (req,res)=> res.json({status: isReady?'ready':'not ready'}));

app.listen(process.env.PORT||3000, ()=> console.log('running'));