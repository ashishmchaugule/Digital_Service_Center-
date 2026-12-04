const express = require('express');
const multer = require('multer');
const { Pool } = require('pg');
const crypto = require('crypto');
const path = require('path');

const app = express();
const databaseUrl = process.env.DATABASE_URL;
const pool = databaseUrl ? new Pool({ connectionString: databaseUrl, ssl: databaseUrl.includes('render.com') ? { rejectUnauthorized: false } : undefined, connectionTimeoutMillis: 5000, max: 5 }) : null;
let dbReady = false;
const upload = multer({ storage: multer.memoryStorage(), limits: { files: 10, fileSize: 8 * 1024 * 1024 }, fileFilter: (req, file, cb) => {
  const allowed = ['application/pdf','image/jpeg','image/png'];
  cb(allowed.includes(file.mimetype) ? null : new Error('फक्त PDF, JPG किंवा PNG फाइल अपलोड करा.'), allowed.includes(file.mimetype));
}});
const hashPin = pin => crypto.scryptSync(pin, process.env.PIN_SALT || 'dsc-pin-salt-change-this', 64).toString('hex');

async function initDb() {
  await pool.query(`CREATE TABLE IF NOT EXISTS passport_applications (
    id BIGSERIAL PRIMARY KEY, application_no VARCHAR(40) UNIQUE NOT NULL,
    pin_hash TEXT NOT NULL, full_name TEXT NOT NULL, mobile VARCHAR(10) NOT NULL,
    email TEXT, dob DATE, gender TEXT, address TEXT NOT NULL, city TEXT, state TEXT,
    pincode VARCHAR(6), application_type TEXT, created_at TIMESTAMPTZ DEFAULT NOW()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS service_registrations (
    id BIGSERIAL PRIMARY KEY, application_no VARCHAR(48) UNIQUE NOT NULL,
    pin_hash TEXT NOT NULL, service_name TEXT NOT NULL, full_name TEXT NOT NULL,
    mobile VARCHAR(10) NOT NULL, email TEXT, dob DATE, reference_number TEXT,
    location TEXT, address TEXT NOT NULL, notes TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS service_documents (
    id BIGSERIAL PRIMARY KEY, registration_id BIGINT REFERENCES service_registrations(id) ON DELETE CASCADE,
    original_name TEXT NOT NULL, mime_type TEXT NOT NULL, file_data BYTEA NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS passport_documents (
    id BIGSERIAL PRIMARY KEY, application_id BIGINT REFERENCES passport_applications(id) ON DELETE CASCADE,
    original_name TEXT NOT NULL, mime_type TEXT NOT NULL, file_data BYTEA NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
  )`);
}
app.use(express.static(path.join(__dirname, 'public')));
app.get('/health', (req,res)=>res.json({ok:true}));
app.post('/api/service/register', upload.array('documents',10), async (req,res) => {
  if (!dbReady) return res.status(503).json({error:'डेटाबेस जोडणी पूर्ण झालेली नाही. कृपया नंतर प्रयत्न करा.'});
  const {serviceName,fullName,mobile,email,dob,referenceNumber,location,address,notes}=req.body;
  if(!serviceName||!fullName||!/^[0-9]{10}$/.test(mobile||'')||!address)
    return res.status(400).json({error:'सेवेचे नाव, पूर्ण नाव, योग्य 10 अंकी मोबाईल नंबर आणि पत्ता आवश्यक आहे.'});
  const appNo='DSC-SVC-'+new Date().getFullYear()+'-'+crypto.randomBytes(4).toString('hex').toUpperCase();
  const pin=String(crypto.randomInt(100000,1000000));
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    const saved=await client.query(
      `INSERT INTO service_registrations(application_no,pin_hash,service_name,full_name,mobile,email,dob,reference_number,location,address,notes)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
      [appNo,hashPin(pin),serviceName.trim(),fullName.trim(),mobile,email||null,dob||null,referenceNumber||null,location||null,address.trim(),notes||null]
    );
    for(const file of(req.files||[])) await client.query(
      'INSERT INTO service_documents(registration_id,original_name,mime_type,file_data) VALUES($1,$2,$3,$4)',
      [saved.rows[0].id,file.originalname,file.mimetype,file.buffer]
    );
    await client.query('COMMIT');
    res.status(201).json({applicationNumber:appNo,accessPin:pin,documents:(req.files||[]).length});
  }catch(e){await client.query('ROLLBACK');console.error('service registration failed');res.status(500).json({error:'नोंदणी सेव्ह करता आली नाही. पुन्हा प्रयत्न करा.'});}
  finally{client.release();}
});
app.post('/api/passport/register', upload.array('documents',10), async (req,res) => {
  if (!dbReady) return res.status(503).json({error:'डेटाबेस अजून जोडलेला नाही. कृपया कार्यालयाशी संपर्क साधा.'});
  const {fullName,mobile,email,dob,gender,address,city,state,pincode,applicationType} = req.body;
  if (!fullName || !mobile || !/^[0-9]{10}$/.test(mobile) || !address) return res.status(400).json({error:'नाव, योग्य 10 अंकी मोबाईल नंबर आणि पत्ता आवश्यक आहे.'});
  const appNo = 'DSC-PAS-' + new Date().getFullYear() + '-' + crypto.randomBytes(4).toString('hex').toUpperCase();
  const pin = String(crypto.randomInt(100000,1000000));
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `INSERT INTO passport_applications(application_no,pin_hash,full_name,mobile,email,dob,gender,address,city,state,pincode,application_type)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
      [appNo,hashPin(pin),fullName.trim(),mobile,email||null,dob||null,gender||null,address.trim(),city||null,state||null,pincode||null,applicationType||'Fresh']
    );
    for (const file of (req.files || [])) await client.query(
      'INSERT INTO passport_documents(application_id,original_name,mime_type,file_data) VALUES($1,$2,$3,$4)',
      [result.rows[0].id,file.originalname,file.mimetype,file.buffer]
    );
    await client.query('COMMIT');
    res.status(201).json({applicationNumber:appNo,accessPin:pin,documents:(req.files||[]).length});
  } catch (e) { await client.query('ROLLBACK'); console.error('passport registration failed'); res.status(500).json({error:'अर्ज सेव्ह करता आला नाही. पुन्हा प्रयत्न करा.'}); }
  finally { client.release(); }
});
app.post('/api/passport/lookup', express.json(), async (req,res) => {
  if (!dbReady) return res.status(503).json({error:'डेटाबेस अजून जोडलेला नाही. कृपया कार्यालयाशी संपर्क साधा.'});
  const {applicationNumber,accessPin} = req.body || {};
  if (!applicationNumber || !/^[0-9]{6}$/.test(accessPin||'')) return res.status(400).json({error:'Application Number आणि 6 अंकी PIN आवश्यक आहे.'});
  try {
    const q = await pool.query('SELECT id,application_no,full_name,mobile,email,dob,gender,address,city,state,pincode,application_type,created_at,pin_hash FROM passport_applications WHERE application_no=$1',[applicationNumber.trim()]);
    if (!q.rowCount || q.rows[0].pin_hash !== hashPin(accessPin)) return res.status(404).json({error:'Application Number किंवा PIN चुकीचा आहे.'});
    const row=q.rows[0]; delete row.pin_hash;
    const docs=await pool.query('SELECT id,original_name,mime_type FROM passport_documents WHERE application_id=$1 ORDER BY id',[row.id]);
    res.json({application:row,documents:docs.rows});
  } catch(e) { res.status(500).json({error:'अर्ज शोधता आला नाही.'}); }
});
app.get('/api/passport/document/:id', async (req,res) => {
  if (!dbReady) return res.sendStatus(503);
  const {applicationNumber,accessPin} = req.query;
  if (!applicationNumber || !/^[0-9]{6}$/.test(accessPin||'')) return res.sendStatus(400);
  try {
    const q=await pool.query(`SELECT d.original_name,d.mime_type,d.file_data FROM passport_documents d
      JOIN passport_applications a ON a.id=d.application_id WHERE d.id=$1 AND a.application_no=$2 AND a.pin_hash=$3`,
      [req.params.id,applicationNumber,hashPin(accessPin)]);
    if (!q.rowCount) return res.sendStatus(404);
    res.setHeader('Content-Type',q.rows[0].mime_type);
    res.setHeader('Content-Disposition','attachment; filename*=UTF-8\'\''+encodeURIComponent(q.rows[0].original_name));
    res.send(q.rows[0].file_data);
  } catch(e) { res.sendStatus(500); }
});
app.use((err,req,res,next)=>res.status(400).json({error:err.message || 'अवैध विनंती.'}));
const port=process.env.PORT || 10000;
app.listen(port,'0.0.0.0',()=>console.log('DSC server listening'));
if (!databaseUrl) {
  console.error('DATABASE_URL is not configured; passport data features are disabled until the database is connected.');
} else {
  initDb().then(()=>{ dbReady = true; console.log('Database initialized successfully'); })
    .catch(e=>{ console.error('Database initialization failed:', e.message); });
}
