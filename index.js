const express = require('express');
const { default: makeWASocket, fetchLatestBaileysVersion, DisconnectReason, initAuthCreds, BufferJSON } = require('@whiskeysockets/baileys');
const qrcode = require('qrcode');
const pino = require('pino');
const { createClient } = require('@supabase/supabase-js');

console.log('VERSION 4 - SUPABASE FIXED ✅');
console.log('SUPABASE_URL exists:', !!process.env.SUPABASE_URL);
console.log('SUPABASE_KEY exists:', !!process.env.SUPABASE_KEY);

const app = express();
app.use(express.json());
let sock, qrCode = null, isReady = false, isStarting = false;

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_KEY);

async function useSupabaseAuthState() {
  const { data: credsDoc, error: credsErr } = await supabase.from('auth').select('data').eq('id', 'creds').single();
  let creds;
  if (credsDoc && credsDoc.data) {
    try {
      creds = JSON.parse(credsDoc.data, BufferJSON.reviver);
      console.log('Loaded creds from Supabase ✅');
    } catch(e) {
      console.log('Creds parse fail, creating new', e.message);
      creds = initAuthCreds();
    }
  } else {
    console.log('No creds found, creating new -', credsErr?.message || 'new user');
    creds = initAuthCreds();
  }

  const saveCreds = async () => {
    try {
      const { error } = await supabase.from('auth').upsert({ id: 'creds', data: JSON.stringify(creds, BufferJSON.replacer) });
      if (error) console.log('Save creds FAIL ❌', error.message);
      else console.log('Save creds OK ✅');
    } catch(e) { console.log('Save creds error', e.message); }
  };

  const keys = {
    get: async (type, ids) => {
      const data = {};
      await Promise.all(ids.map(async (id) => {
        try {
          const { data: doc } = await supabase.from('auth').select('data').eq('id', `${type}-${id}`).single();
          if (doc && doc.data) data[id] = JSON.parse(doc.data, BufferJSON.reviver);
        } catch(e) {}
      }));
      return data;
    },
    set: async (data) => {
      const ops = [];
      for (const type in data) {
        for (const id in data[type]) {
          const value = data[type][id];
          if (value) {
            ops.push(supabase.from('auth').upsert({ id: `${type}-${id}`, data: JSON.stringify(value, BufferJSON.replacer) }));
          } else {
            ops.push(supabase.from('auth').delete().eq('id', `${type}-${id}`));
          }
        }
      }
      const results = await Promise.all(ops);
      results.forEach(r => { if (r.error) console.log('Keys set FAIL ❌', r.error.message); });
    }
  };

  return { state: { creds, keys }, saveCreds };
}

async function start() {
  if (isStarting) return;
  isStarting = true;
  try {
    const { state, saveCreds } = await useSupabaseAuthState();
    const { version } = await fetchLatestBaileysVersion();
    sock = makeWASocket({ 
      version, 
      auth: state, 
      logger: pino({level:'silent'}),
      printQRInTerminal: false,
      browser: ['Chrome', '20.0', '1.0'],
      syncFullHistory: false,
      markOnlineOnConnect: false
    });
    sock.ev.on('creds.update', saveCreds);
    sock.ev.on('connection.update', async (u) => {
      console.log('Connection update:', JSON.stringify(u));
      if (u.qr) qrCode = await qrcode.toDataURL(u.qr);
      if (u.connection === 'open') { 
        isReady = true; qrCode = null; 
        console.log('WhatsApp ready ✅');
        await saveCreds();
      }
      if (u.connection === 'close') {
        isReady = false;
        const statusCode = u.lastDisconnect?.error?.output?.statusCode;
        console.log('Connection closed, status:', statusCode, u.lastDisconnect?.error?.message);
        if (statusCode === DisconnectReason.loggedOut) {
          console.log('Logged out - clearing auth, need re-pair');
          try { await supabase.from('auth').delete().neq('id', ''); } catch(e){}
          isStarting = false;
          setTimeout(start, 5000);
          return;
        }
        if (statusCode === DisconnectReason.restartRequired) {
          console.log('Restart required - restarting');
          isStarting = false;
          setTimeout(start, 2000);
          return;
        }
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

app.get('/supabase-test', async (req,res)=>{
  try {
    if (!process.env.SUPABASE_URL) return res.send('SUPABASE_URL NOT SET ❌');
    const { error } = await supabase.from('auth').select('id').limit(1);
    if (error) return res.send(`Supabase FAIL ❌ : ${error.message}`);
    res.send('Supabase OK ✅ - Table auth dey');
  } catch(e) {
    res.send(`Supabase FAIL ❌ : ${e.message}`);
  }
});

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

app.get('/', (req,res)=> res.json({status: isReady?'ready':'not ready', supabase: !!process.env.SUPABASE_URL}));

app.listen(process.env.PORT||3000, ()=> console.log('running'));