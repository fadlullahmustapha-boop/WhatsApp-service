const express = require('express');
const { default: makeWASocket, useMultiFileAuthState, fetchLatestBaileysVersion } = require('@whiskeysockets/baileys');
const qrcode = require('qrcode');
const pino = require('pino');

const app = express();
app.use(express.json());
let sock, qrCode = null, isReady = false;

async function start() {
  const { state, saveCreds } = await useMultiFileAuthState('auth');
  const { version } = await fetchLatestBaileysVersion();
  sock = makeWASocket({ version, auth: state, logger: pino({level:'silent'}) });
  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('connection.update', async (u) => {
    if (u.qr) qrCode = await qrcode.toDataURL(u.qr);
    if (u.connection === 'open') { isReady = true; qrCode = null; console.log('ready'); }
    if (u.connection === 'close') { isReady = false; setTimeout(start, 5000); }
  });
}
start();

app.get('/pair', async (req,res)=>{
  const phone = req.query.phone;
  if(!phone) return res.send('<h1>Use: /pair?phone=2348012345678</h1>');
  try {
    const code = await sock.requestPairingCode(phone);
    res.send(`<h1>Code: ${code}</h1><p>WhatsApp Business → Linked Devices → Link with phone number instead</p>`);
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
  const sent = await sock.sendMessage(phone.replace('+','')+'@s.whatsapp.net', {text: message});
  res.json({success:true, message_id: sent.key.id});
});

app.post('/edit', async (req,res)=>{
  if(!isReady) return res.status(503).json({error:'not ready'});
  const {phone,message_id,message} = req.body;
  await sock.sendMessage(phone.replace('+','')+'@s.whatsapp.net', {text: message, edit: {remoteJid: phone.replace('+','')+'@s.whatsapp.net', id: message_id, fromMe: true}});
  res.json({success:true});
});

app.post('/delete', async (req,res)=>{
  if(!isReady) return res.status(503).json({error:'not ready'});
  const {phone,message_id} = req.body;
  await sock.sendMessage(phone.replace('+','')+'@s.whatsapp.net', {delete: {remoteJid: phone.replace('+','')+'@s.whatsapp.net', id: message_id, fromMe: true}});
  res.json({success:true});
});

app.get('/', (req,res)=> res.json({status: isReady?'ready':'not ready'}));

app.listen(process.env.PORT||3000, ()=> console.log('running'));