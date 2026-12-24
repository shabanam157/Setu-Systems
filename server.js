// Zero-dependency Node server (Node 18+): serves /public and handles POST /api/contact.
// Enquiries are saved to a SQLite database (data/setu.db, Node 22.5+) or data/enquiries.jsonl on older Node; if RESEND_API_KEY is set, they are also emailed.
const http=require('http'),fs=require('fs'),path=require('path');
const {PORT=3000,RESEND_API_KEY,MAIL_TO,MAIL_FROM}=process.env,PUB=path.join(__dirname,'public');
const T={'.html':'text/html','.css':'text/css','.js':'text/javascript','.svg':'image/svg+xml','.xml':'application/xml','.txt':'text/plain'};
const DATA=process.env.DATA_DIR||path.join(__dirname,'data'); // set DATA_DIR to your host's persistent disk path
const ipOf=req=>process.env.TRUST_PROXY?((req.headers['x-forwarded-for']||'').split(',')[0].trim()||req.socket.remoteAddress):req.socket.remoteAddress;let db=null;
try{const {DatabaseSync}=require('node:sqlite');fs.mkdirSync(DATA,{recursive:true});db=new DatabaseSync(path.join(DATA,'setu.db'));
db.exec('CREATE TABLE IF NOT EXISTS enquiries(id INTEGER PRIMARY KEY AUTOINCREMENT,at TEXT,name TEXT,email TEXT,phone TEXT,company TEXT,service TEXT,budget TEXT,message TEXT)')}
catch(e){console.warn('SQLite needs Node 22.5+; falling back to data/enquiries.jsonl')}
function save(r){if(db)return db.prepare('INSERT INTO enquiries(at,name,email,phone,company,service,budget,message,user_id) VALUES(?,?,?,?,?,?,?,?,?)').run(r.at,r.name,r.email,r.phone,r.company,r.service,r.budget,r.message,r.user_id??null);
fs.mkdirSync(DATA,{recursive:true});fs.appendFileSync(path.join(DATA,'enquiries.jsonl'),JSON.stringify(r)+'\n')}
function list(){if(db)return db.prepare('SELECT * FROM enquiries ORDER BY id DESC').all();
try{return fs.readFileSync(path.join(DATA,'enquiries.jsonl'),'utf8').trim().split('\n').filter(Boolean).map(x=>JSON.parse(x)).reverse()}catch{return[]}}
// /admin: password-protected (set ADMIN_PASSWORD; username "admin"): search, status, CSV export, accounts list.
const ST=['New','Contacted','Closed'];
async function admin(req,res){const pw=process.env.ADMIN_PASSWORD;if(!pw){res.writeHead(404);return res.end('Admin disabled')}
 const a=(req.headers.authorization||'').split(' ')[1]||'';if(Buffer.from(a,'base64').toString()!=='admin:'+pw){res.writeHead(401,{'WWW-Authenticate':'Basic realm="SETU admin"'});return res.end('Login required')}
 const u=new URL(req.url,'http://x');
 if(u.pathname==='/admin/status'){if(req.method!=='POST'||!/json/.test(req.headers['content-type']||''))return json(res,400,{error:'Bad request'});
  let d;try{d=await readBody(req)}catch{return json(res,400,{error:'Invalid'})}
  if(!db||!ST.includes(d.status))return json(res,400,{error:'Bad status'});db.prepare('UPDATE enquiries SET status=? WHERE id=?').run(d.status,Number(d.id));return json(res,200,{ok:true})}
 const q=(u.searchParams.get('q')||'').toLowerCase(),rows=list().filter(r=>!q||JSON.stringify(r).toLowerCase().includes(q));
 if(u.searchParams.get('csv')){const cols=['id','at','status','name','email','phone','company','service','budget','message'];
  const cell=v=>{v=String(v??'');if(/^[=+\-@]/.test(v))v="'"+v;return '"'+v.replace(/"/g,'""')+'"'}; // blocks spreadsheet formula injection
  res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="enquiries.csv"'});
  return res.end('\ufeff'+[cols.join(',')].concat(rows.map(r=>cols.map(c=>cell(r[c])).join(','))).join('\r\n'))}
 const tr=rows.map(r=>`<tr><td>${esc(r.at)}<td>${esc(r.name)}<td>${esc(r.email)}<td>${esc(r.phone)}<td>${esc(r.company)}<td>${esc(r.service)}<td>${esc(r.budget)}<td>${esc(r.message)}<td>${r.id?`<select onchange="st(${Number(r.id)},this.value)">${ST.map(x=>`<option${x===(r.status||'New')?' selected':''}>${x}</option>`).join('')}</select>`:''}</tr>`).join('');
 res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
 res.end(`<meta charset=utf-8><title>Enquiries</title><style>body{font:14px sans-serif;padding:20px}td,th{border:1px solid #ccc;padding:6px;vertical-align:top}table{border-collapse:collapse}</style><h1>Enquiries (${rows.length})</h1><form><input name=q value="${esc(q)}" placeholder="Search"> <button>Search</button> <a href="/admin?csv=1&q=${encodeURIComponent(q)}">Export CSV</a></form><br><table><tr><th>Time<th>Name<th>Email<th>Phone<th>Company<th>Service<th>Budget<th>Message<th>Status</tr>${tr}</table>${usersTable()}<script>async function st(id,s){await fetch('/admin/status',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,status:s})})}</script>`)}
const hits=new Map(); // naive per-IP rate limit: 5 requests / 10 min
const esc=s=>String(s||'').replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'}[c]));
async function contact(req,res){
 const send=(c,o)=>{res.writeHead(c,{'Content-Type':'application/json'});res.end(JSON.stringify(o))};
 const ip=ipOf(req),now=Date.now(),h=(hits.get(ip)||[]).filter(t=>now-t<6e5);
 if(h.length>=5)return send(429,{error:'Too many requests'});h.push(now);hits.set(ip,h);
 let raw='';for await(const c of req){raw+=c;if(raw.length>2e4)return send(413,{error:'Too large'})}
 let d;try{d=JSON.parse(raw)}catch{return send(400,{error:'Invalid data'})}
 if(d.website)return send(200,{ok:true}); // honeypot: silently drop bots
 const v=k=>String(d[k]||'').trim().slice(0,2000);
 if(v('name').length<2||!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v('email'))||!v('service')||v('message').length<15)return send(400,{error:'Please check the form fields'});
 const rec={at:new Date().toISOString(),name:v('name'),email:v('email'),phone:v('phone'),company:v('company'),service:v('service'),budget:v('budget'),message:v('message')};
 rec.user_id=(sessionUser(req)||{}).id||null;save(rec);notifyTelegram(rec);
 if(RESEND_API_KEY&&MAIL_TO&&MAIL_FROM){try{const r=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+RESEND_API_KEY,'Content-Type':'application/json'},
  body:JSON.stringify({from:MAIL_FROM,to:[MAIL_TO],reply_to:rec.email,subject:'New SETU SYSTEMS enquiry: '+rec.service,html:Object.entries(rec).map(([k,x])=>`<p><b>${k}</b>: ${esc(x)}</p>`).join('')})});
  if(!r.ok)console.error('Email failed',r.status)}catch(e){console.error('Email error',e.message)}}
 send(200,{ok:true})}
const crypto=require('crypto');
if(db)db.exec('CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT,email TEXT UNIQUE,salt TEXT,hash TEXT,at TEXT);CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id INTEGER,exp INTEGER);CREATE TABLE IF NOT EXISTS resets(token TEXT PRIMARY KEY,user_id INTEGER,exp INTEGER)');
if(db)for(const c of ['user_id INTEGER',"status TEXT DEFAULT 'New'"])try{db.exec('ALTER TABLE enquiries ADD COLUMN '+c)}catch{}
const hashPw=(p,s)=>crypto.scryptSync(p,s,64).toString('hex');
const json=(res,c,o,h={})=>{res.writeHead(c,{'Content-Type':'application/json',...h});res.end(JSON.stringify(o))};
async function readBody(req){let raw='';for await(const c of req){raw+=c;if(raw.length>1e4)throw 0}return JSON.parse(raw||'{}')}
// Brute-force guard: only FAILED logins count (10 per 10 min per IP); a successful login clears the count.
function limited(ip,key,max){const n=Date.now();return (hits.get(key+ip)||[]).filter(t=>n-t<6e5).length>=max}
function fail(ip,key){const n=Date.now(),k=key+ip;hits.set(k,(hits.get(k)||[]).filter(t=>n-t<6e5).concat(n))}
const cookie=(req,v,age)=>`sid=${v}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${age}`+(req.headers['x-forwarded-proto']==='https'||process.env.NODE_ENV==='production'?'; Secure':'');
function sessionUser(req){if(!db)return null;const m=/(?:^|; )sid=([a-f0-9]{64})/.exec(req.headers.cookie||'');if(!m)return null;
 return db.prepare('SELECT u.id,u.name,u.email FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.exp>?').get(m[1],Date.now())||null}
function startSession(req,res,uid,body){const t=crypto.randomBytes(32).toString('hex');db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(t,uid,Date.now()+2592e6);json(res,200,body,{'Set-Cookie':cookie(req,t,2592000)})}
function usersTable(){if(!db)return'';const u=db.prepare('SELECT name,email,at FROM users ORDER BY id DESC').all();
 return `<h1>Accounts (${u.length})</h1><table><tr><th>Joined<th>Name<th>Email</tr>${u.map(x=>`<tr><td>${esc(x.at)}<td>${esc(x.name)}<td>${esc(x.email)}</tr>`).join('')}</table>`}

// Alerts and email. Telegram: set TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID. Email: set RESEND_API_KEY + MAIL_FROM (+ MAIL_TO for enquiry alerts).
async function notifyTelegram(r){const t=process.env.TELEGRAM_BOT_TOKEN,c=process.env.TELEGRAM_CHAT_ID;if(!t||!c)return;
 try{await fetch(`https://api.telegram.org/bot${t}/sendMessage`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({chat_id:c,text:`New enquiry\n${r.name} <${r.email}>\n${r.phone||''}\n${r.service}\n\n${r.message}`})})}catch(e){console.error('Telegram error',e.message)}}
async function sendMail(to,subject,html){if(!RESEND_API_KEY||!MAIL_FROM)return false;
 try{const r=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+RESEND_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({from:MAIL_FROM,to:[to],subject,html})});return r.ok}catch{return false}}
async function forgot(req,res,d){const ip=ipOf(req);if(limited(ip,'fg',5))return json(res,429,{error:'Too many requests. Please wait 10 minutes.'});fail(ip,'fg');
 const email=String(d.email||'').trim().toLowerCase().slice(0,200),u=db.prepare('SELECT id FROM users WHERE email=?').get(email);
 if(u){const t=crypto.randomBytes(32).toString('hex');db.prepare('INSERT INTO resets VALUES(?,?,?)').run(crypto.createHash('sha256').update(t).digest('hex'),u.id,Date.now()+36e5);
  const link=(process.env.BASE_URL||'http://localhost:'+PORT)+'/reset.html?token='+t;
  if(!await sendMail(email,'Reset your SETU SYSTEMS password',`<p>Choose a new password (link valid for 1 hour):</p><p><a href="${link}">${link}</a></p><p>If you did not ask for this, ignore this email.</p>`))console.log('[email not configured] reset link for',email,':',link)}
 json(res,200,{ok:true})} // same answer whether or not the account exists
function reset(res,d){const pw=String(d.password||'');if(pw.length<8||pw.length>200)return json(res,400,{error:'Password must be at least 8 characters.'});
 const h=crypto.createHash('sha256').update(String(d.token||'')).digest('hex'),r=db.prepare('SELECT user_id FROM resets WHERE token=? AND exp>?').get(h,Date.now());
 if(!r)return json(res,400,{error:'This reset link is invalid or has expired. Please request a new one.'});
 const salt=crypto.randomBytes(16).toString('hex');db.prepare('UPDATE users SET salt=?,hash=? WHERE id=?').run(salt,hashPw(pw,salt),r.user_id);
 db.prepare('DELETE FROM resets WHERE user_id=?').run(r.user_id);db.prepare('DELETE FROM sessions WHERE user_id=?').run(r.user_id);json(res,200,{ok:true})}
// Accounts: passwords are hashed with scrypt (never stored in plain text); sessions use a random httpOnly cookie.
async function auth(req,res,act){
 if(!db)return json(res,503,{error:'Accounts need Node 22.5 or newer on the server'});
 if(act==='me')return json(res,200,{user:sessionUser(req)});
 if(act==='mine'){const u=sessionUser(req);if(!u)return json(res,401,{error:'Please log in'});return json(res,200,{rows:db.prepare('SELECT at,service,status,message FROM enquiries WHERE user_id=? ORDER BY id DESC').all(u.id)})}
 if(req.method!=='POST')return json(res,405,{error:'Method not allowed'});
 if(act==='logout'){const m=/sid=([a-f0-9]{64})/.exec(req.headers.cookie||'');if(m)db.prepare('DELETE FROM sessions WHERE token=?').run(m[1]);return json(res,200,{ok:true},{'Set-Cookie':cookie(req,'',0)})}
 if(limited(ipOf(req),'auth',10))return json(res,429,{error:'Too many failed attempts. Please wait 10 minutes and try again.'});
 let d;try{d=await readBody(req)}catch{return json(res,400,{error:'Invalid data'})}
 if(act==='forgot')return forgot(req,res,d);
 if(act==='reset')return reset(res,d);
 const email=String(d.email||'').trim().toLowerCase().slice(0,200),pw=String(d.password||'');
 if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)||pw.length<8||pw.length>200)return json(res,400,{error:'Enter a valid email and a password of at least 8 characters.'});
 if(act==='signup'){const name=String(d.name||'').trim().slice(0,100);if(name.length<2)return json(res,400,{error:'Enter your name.'});
  if(db.prepare('SELECT 1 FROM users WHERE email=?').get(email))return json(res,409,{error:'An account with this email already exists. Please log in.'});
  const salt=crypto.randomBytes(16).toString('hex'),r=db.prepare('INSERT INTO users(name,email,salt,hash,at) VALUES(?,?,?,?,?)').run(name,email,salt,hashPw(pw,salt),new Date().toISOString());
  return startSession(req,res,Number(r.lastInsertRowid),{ok:true})}
 if(act==='login'){const u=db.prepare('SELECT * FROM users WHERE email=?').get(email);
  const ok=u&&crypto.timingSafeEqual(Buffer.from(hashPw(pw,u.salt),'hex'),Buffer.from(u.hash,'hex'));
  if(!ok){fail(ipOf(req),'auth');return json(res,401,{error:'Incorrect email or password.'})}hits.delete('auth'+ipOf(req));return startSession(req,res,u.id,{ok:true})}
 json(res,404,{error:'Not found'})}
const zlib=require('zlib'),SEC={'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'strict-origin-when-cross-origin','Permissions-Policy':'camera=(), microphone=(), geolocation=()','Strict-Transport-Security':'max-age=15552000'};
http.createServer((req,res)=>{
 if(['/api/signup','/api/login','/api/logout','/api/me','/api/mine','/api/forgot','/api/reset'].includes(req.url))return auth(req,res,req.url.slice(5));
 if(req.url.split('?')[0].startsWith('/admin'))return admin(req,res);
 if(req.method==='POST'&&req.url==='/api/contact')return contact(req,res);
 let p=decodeURIComponent(req.url.split('?')[0]);if(p.endsWith('/'))p+='index.html';
 const f=path.normalize(path.join(PUB,p));
 fs.readFile(f.startsWith(PUB)?f:'',(e,b)=>{if(e)return fs.readFile(path.join(PUB,'404.html'),(_,n)=>{res.writeHead(404,{'Content-Type':'text/html'});res.end(n)});
  const ext=path.extname(f),h={'Content-Type':(T[ext]||'application/octet-stream')+(T[ext]?'; charset=utf-8':''),...SEC,'Cache-Control':['.html','.css','.js'].includes(ext)?'no-cache':'public, max-age=3600'};
  if(T[ext]&&/gzip/.test(req.headers['accept-encoding']||'')){h['Content-Encoding']='gzip';h.Vary='Accept-Encoding';b=zlib.gzipSync(b)}
  res.writeHead(200,h);res.end(b)})
}).listen(PORT,()=>console.log('SETU SYSTEMS running at http://localhost:'+PORT));
