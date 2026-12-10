// SICA Móvil · Servidor (Node.js + Express + SQLite + WebAuthn). La huella la verifica el celular; aquí solo se guarda la llave pública.
const express=require('express'),Database=require('better-sqlite3'),bcrypt=require('bcryptjs'),crypto=require('crypto'),path=require('path'),os=require('os');
const PORT=process.env.PORT||3000,TZ='America/Santo_Domingo',RP_ID=process.env.RP_ID||'localhost',ORIGIN=process.env.ORIGIN||`http://localhost:${PORT}`;
const DIAS=['Domingo','Lunes','Martes','Miércoles','Jueves','Viernes','Sábado'];let SW;
const db=new Database(process.env.DB_FILE||path.join(__dirname,'sica.db'));db.pragma('journal_mode=WAL');
db.exec(`CREATE TABLE IF NOT EXISTS usuario(usuario TEXT PRIMARY KEY,hash TEXT,rol TEXT,nombre TEXT,matricula TEXT);
CREATE TABLE IF NOT EXISTS estudiante(matricula TEXT PRIMARY KEY,nombre TEXT,carrera TEXT);
CREATE TABLE IF NOT EXISTS asignatura(cod TEXT PRIMARY KEY,nombre TEXT,docente TEXT,aula TEXT,dia INTEGER,ini TEXT,fin TEXT);
CREATE TABLE IF NOT EXISTS inscripcion(matricula TEXT,cod TEXT,PRIMARY KEY(matricula,cod));
CREATE TABLE IF NOT EXISTS credencial(id TEXT PRIMARY KEY,usuario TEXT,public_key BLOB,counter INTEGER,transports TEXT,nombre TEXT,creado TEXT);
CREATE TABLE IF NOT EXISTS sesion_clase(id INTEGER PRIMARY KEY AUTOINCREMENT,cod TEXT,fecha TEXT,aula TEXT,secreto TEXT,abierta INTEGER DEFAULT 1,inicio TEXT,por TEXT);
CREATE TABLE IF NOT EXISTS asistencia(id INTEGER PRIMARY KEY AUTOINCREMENT,matricula TEXT,cod TEXT,fecha TEXT,hora TEXT,estado TEXT,metodo TEXT,UNIQUE(matricula,cod,fecha));
CREATE TABLE IF NOT EXISTS incidencia(id INTEGER PRIMARY KEY AUTOINCREMENT,matricula TEXT,fecha TEXT,tipo TEXT,motivo TEXT,estado TEXT DEFAULT 'Pendiente');
CREATE TABLE IF NOT EXISTS bitacora(id INTEGER PRIMARY KEY AUTOINCREMENT,t TEXT,usuario TEXT,accion TEXT);`);
const log=(u,a)=>db.prepare('INSERT INTO bitacora(t,usuario,accion) VALUES(?,?,?)').run(new Date().toISOString(),u,a);
if(!db.prepare('SELECT 1 FROM usuario').get()){
 const E=[['LR-2024-01001','Ana Beltré','Ing. Software'],['LR-2024-01002','Carlos Mejía','Ing. Software'],['LR-2024-01003','Daniela Reyes','Ing. Sistemas'],['LR-2024-01004','Eduardo Peña','Ing. Sistemas'],['LR-2024-01005','Fabiola Núñez','Ing. Software'],['LR-2024-01006','Gabriel Almonte','Ing. Sistemas']];
 const A=[['MAT101','Análisis de Diseño','Prof. R. Díaz','A-101',1,'08:00','10:00'],['PRG201','Programación II','Prof. L. Santos','Lab-2',1,'10:00','12:00'],['BDD301','Base de Datos','Prof. M. Rojas','A-204',3,'08:00','10:00'],['RED202','Redes','Prof. L. Santos','Lab-1',3,'10:00','12:00']];
 const U=db.prepare('INSERT INTO usuario VALUES(?,?,?,?,?)'),h=p=>bcrypt.hashSync(p,10);
 E.forEach(([m,n,c],i)=>{db.prepare('INSERT INTO estudiante VALUES(?,?,?)').run(m,n,c);U.run(m,h('est123'),'Estudiante',n,m);['MAT101','PRG201',i<4?'BDD301':'RED202'].forEach(x=>db.prepare('INSERT INTO inscripcion VALUES(?,?)').run(m,x))});
 A.forEach(a=>db.prepare('INSERT INTO asignatura VALUES(?,?,?,?,?,?,?)').run(...a));
 [['admin','admin123','Administrador','Administrador SICA'],['docente','docente123','Docente','Prof. R. Díaz'],['docente2','docente123','Docente','Prof. L. Santos'],['coord','coord123','Coordinador','Coordinación Académica'],['secretaria','sec123','Administrativo','Secretaría Académica']].forEach(([u,p,r,n])=>U.run(u,h(p),r,n,null));
}
const now=()=>{const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false,weekday:'short'}).formatToParts(new Date()).map(x=>[x.type,x.value]));
 let n={fecha:`${p.year}-${p.month}-${p.day}`,hora:`${p.hour==='24'?'00':p.hour}:${p.minute}`,dia:['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].indexOf(p.weekday)};
 if(process.env.SIMULAR){const[d,h]=process.env.SIMULAR.split(' ');n.dia=+d;n.hora=h}return n};  // SIMULAR="1 08:05" fuerza lunes 08:05 (solo pruebas)
const mn=s=>s.split(':')[0]*60+ +s.split(':')[1],hhmm=m=>String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0'),asig=c=>db.prepare('SELECT * FROM asignatura WHERE cod=?').get(c);
const codigo=(s,w)=>String(parseInt(crypto.createHmac('sha256',s).update(String(w)).digest('hex').slice(0,8),16)%1e6).padStart(6,'0'),ventana=()=>Math.floor(Date.now()/30000);
const abierta=s=>{if(!s||!s.abierta)return false;const n=now();return s.fecha===n.fecha&&n.hora<=asig(s.cod).fin};
function reporte(cod){const ses=db.prepare('SELECT COUNT(DISTINCT fecha) n FROM asistencia WHERE cod=?').get(cod).n;
 return db.prepare('SELECT e.matricula,e.nombre,e.carrera FROM inscripcion i JOIN estudiante e USING(matricula) WHERE i.cod=?').all(cod).map(e=>{
  const m=db.prepare('SELECT estado FROM asistencia WHERE matricula=? AND cod=?').all(e.matricula,cod),p=m.filter(x=>x.estado==='Presente').length,t=m.length-p;
  const ex=db.prepare("SELECT COUNT(*) n FROM incidencia WHERE matricula=? AND estado='Aprobada' AND fecha IN(SELECT fecha FROM asistencia WHERE cod=?) AND fecha NOT IN(SELECT fecha FROM asistencia WHERE matricula=? AND cod=?)").get(e.matricula,cod,e.matricula,cod).n;
  return{...e,presentes:p,tardanzas:t,excusas:ex,ausencias:Math.max(0,ses-p-t-ex),porcentaje:Math.round((p+t+ex)/(ses||1)*100),clases:ses}})}
const app=express();app.use(express.json());app.use(express.static(path.join(__dirname,'public')));
const tokens=new Map(),retos=new Map();
const nuevoReto=(challenge,usuario)=>{const cid=crypto.randomUUID();retos.set(cid,{challenge,usuario,exp:Date.now()+3e5});return cid};
const tomarReto=cid=>{const c=retos.get(cid);retos.delete(cid);return c&&c.exp>Date.now()?c:null};
const sesion=(u,msg)=>{const t=crypto.randomUUID();tokens.set(t,{usuario:u.usuario,rol:u.rol,nombre:u.nombre,matricula:u.matricula,exp:Date.now()+288e5});log(u.usuario,msg);return{token:t,rol:u.rol,nombre:u.nombre}};
const auth=(...roles)=>(req,res,next)=>{const u=tokens.get((req.get('authorization')||'').replace('Bearer ',''));if(!u||u.exp<Date.now())return res.status(401).json({error:'Sesión no válida. Inicie sesión de nuevo'});if(roles.length&&!roles.includes(u.rol))return res.status(403).json({error:'Sin permiso para esta acción'});req.user=u;next()};
const STAFF=['Administrador','Docente','Coordinador','Administrativo'],trans=c=>JSON.parse(c.transports||'[]');
// ---- Acceso con contraseña
app.post('/api/login',(req,res)=>{const u=db.prepare('SELECT * FROM usuario WHERE usuario=?').get(req.body.usuario||'');
 if(!u||!bcrypt.compareSync(req.body.password||'',u.hash)){log(req.body.usuario||'?','Intento de acceso fallido');return res.status(401).json({error:'Usuario o contraseña incorrectos'})}res.json(sesion(u,'Inicio de sesión'))});
app.post('/api/cambiar-clave',auth(),(req,res)=>{const u=db.prepare('SELECT * FROM usuario WHERE usuario=?').get(req.user.usuario);if(!bcrypt.compareSync(req.body.actual||'',u.hash)||String(req.body.nueva||'').length<6)return res.status(400).json({error:'Clave actual incorrecta o nueva demasiado corta (mínimo 6)'});db.prepare('UPDATE usuario SET hash=? WHERE usuario=?').run(bcrypt.hashSync(req.body.nueva,10),u.usuario);log(u.usuario,'Clave cambiada');res.json({ok:true})});
// ---- Huella del celular (WebAuthn)
app.post('/api/webauthn/registro/opciones',auth(),async(req,res)=>{const ex=db.prepare('SELECT id,transports FROM credencial WHERE usuario=?').all(req.user.usuario).map(c=>({id:c.id,transports:trans(c)}));
 const options=await SW.generateRegistrationOptions({rpName:'SICA',rpID:RP_ID,userName:req.user.usuario,userDisplayName:req.user.nombre,userID:new TextEncoder().encode(req.user.usuario),attestationType:'none',excludeCredentials:ex,authenticatorSelection:{residentKey:'required',userVerification:'required',authenticatorAttachment:'platform'}});
 res.json({options,cid:nuevoReto(options.challenge,req.user.usuario)})});
app.post('/api/webauthn/registro/verificar',auth(),async(req,res)=>{const c=tomarReto(req.body.cid);if(!c||c.usuario!==req.user.usuario)return res.status(400).json({error:'El desafío expiró. Intente de nuevo'});
 try{const v=await SW.verifyRegistrationResponse({response:req.body.respuesta,expectedChallenge:c.challenge,expectedOrigin:ORIGIN,expectedRPID:RP_ID,requireUserVerification:true});if(!v.verified)throw new Error('no verificado');const k=v.registrationInfo.credential;
  db.prepare('INSERT INTO credencial VALUES(?,?,?,?,?,?,?)').run(k.id,req.user.usuario,Buffer.from(k.publicKey),k.counter,JSON.stringify(k.transports||[]),String(req.body.nombre||'Mi celular').slice(0,40),new Date().toISOString());
  log(req.user.usuario,'Huella registrada en un dispositivo');res.json({ok:true})}catch(e){res.status(400).json({error:'No se pudo registrar la huella: '+e.message})}});
app.get('/api/webauthn/credenciales',auth(),(req,res)=>res.json(db.prepare('SELECT id,nombre,creado FROM credencial WHERE usuario=?').all(req.user.usuario)));
app.delete('/api/webauthn/credenciales/:id',auth(),(req,res)=>{db.prepare('DELETE FROM credencial WHERE id=? AND usuario=?').run(req.params.id,req.user.usuario);log(req.user.usuario,'Huella eliminada');res.json({ok:true})});
async function verificar(r,c,usuario){const k=db.prepare('SELECT * FROM credencial WHERE id=?').get((r||{}).id);if(!c||!k||(usuario&&k.usuario!==usuario))return null;
 try{const v=await SW.verifyAuthenticationResponse({response:r,expectedChallenge:c.challenge,expectedOrigin:ORIGIN,expectedRPID:RP_ID,requireUserVerification:true,credential:{id:k.id,publicKey:new Uint8Array(k.public_key),counter:k.counter,transports:trans(k)}});
  if(!v.verified)return null;db.prepare('UPDATE credencial SET counter=? WHERE id=?').run(v.authenticationInfo.newCounter,k.id);return k}catch{return null}}
app.post('/api/webauthn/login/opciones',async(req,res)=>{const options=await SW.generateAuthenticationOptions({rpID:RP_ID,userVerification:'required'});res.json({options,cid:nuevoReto(options.challenge,null)})});
app.post('/api/webauthn/login/verificar',async(req,res)=>{const k=await verificar(req.body.respuesta,tomarReto(req.body.cid),null);if(!k){log('?','Huella rechazada en el inicio de sesión');return res.status(401).json({error:'Huella no reconocida. Inicie con su clave y registre su huella en este celular'})}
 res.json(sesion(db.prepare('SELECT * FROM usuario WHERE usuario=?').get(k.usuario),'Inicio de sesión con huella'))});
// ---- Pase de lista: el docente abre la clase y muestra un código que cambia cada 30 s
app.post('/api/clases/abrir',auth('Docente','Administrador'),(req,res)=>{const a=asig(req.body.cod);if(!a)return res.status(404).json({error:'Asignatura no encontrada'});
 if(req.user.rol==='Docente'&&a.docente!==req.user.nombre)return res.status(403).json({error:'Esta asignatura no es suya'});
 const n=now();if(a.dia!==n.dia||n.hora<hhmm(mn(a.ini)-15)||n.hora>a.fin)return res.status(400).json({error:`Fuera de horario: ${a.nombre} es el ${DIAS[a.dia].toLowerCase()} de ${a.ini} a ${a.fin}`});
 const ya=db.prepare('SELECT id FROM sesion_clase WHERE cod=? AND fecha=? AND abierta=1').get(a.cod,n.fecha);if(ya)return res.json({ok:true,id:ya.id});
 const id=Number(db.prepare('INSERT INTO sesion_clase(cod,fecha,aula,secreto,inicio,por) VALUES(?,?,?,?,?,?)').run(a.cod,n.fecha,a.aula,crypto.randomBytes(16).toString('hex'),n.hora,req.user.usuario).lastInsertRowid);log(req.user.usuario,'Clase abierta: '+a.cod);res.json({ok:true,id})});
app.post('/api/clases/:id/cerrar',auth('Docente','Administrador'),(req,res)=>{db.prepare('UPDATE sesion_clase SET abierta=0 WHERE id=?').run(req.params.id);log(req.user.usuario,'Clase cerrada #'+req.params.id);res.json({ok:true})});
app.get('/api/clases/abiertas',auth(),(req,res)=>{const n=now();let l=db.prepare('SELECT s.*,a.nombre,a.docente,a.fin FROM sesion_clase s JOIN asignatura a USING(cod) WHERE s.abierta=1 AND s.fecha=?').all(n.fecha).filter(s=>n.hora<=s.fin);
 if(req.user.rol==='Estudiante')l=l.filter(s=>db.prepare('SELECT 1 FROM inscripcion WHERE matricula=? AND cod=?').get(req.user.matricula,s.cod)).map(s=>({id:s.id,cod:s.cod,nombre:s.nombre,aula:s.aula,docente:s.docente,marcada:!!db.prepare('SELECT 1 FROM asistencia WHERE matricula=? AND cod=? AND fecha=?').get(req.user.matricula,s.cod,s.fecha)}));
 else{if(req.user.rol==='Docente')l=l.filter(s=>s.docente===req.user.nombre);l=l.map(({secreto,...r})=>r)}res.json(l)});
app.get('/api/clases/:id/codigo',auth('Docente','Administrador'),(req,res)=>{const s=db.prepare('SELECT * FROM sesion_clase WHERE id=?').get(req.params.id);if(!abierta(s))return res.status(404).json({error:'Clase cerrada'});res.json({codigo:codigo(s.secreto,ventana()),restan:30-Math.floor(Date.now()/1000)%30})});
app.get('/api/clases/:id/asistencia',auth('Docente','Administrador'),(req,res)=>{const s=db.prepare('SELECT * FROM sesion_clase WHERE id=?').get(req.params.id);if(!s)return res.status(404).json({error:'No existe'});
 res.json({total:db.prepare('SELECT COUNT(*) n FROM inscripcion WHERE cod=?').get(s.cod).n,marcados:db.prepare('SELECT e.nombre,a.hora,a.estado FROM asistencia a JOIN estudiante e USING(matricula) WHERE a.cod=? AND a.fecha=? ORDER BY a.id').all(s.cod,s.fecha)})});
// ---- Marcar asistencia con huella: identificar (huella) + validar (código, inscripción, horario) + registrar
app.post('/api/asistencia/opciones',auth('Estudiante'),async(req,res)=>{const cr=db.prepare('SELECT id,transports FROM credencial WHERE usuario=?').all(req.user.usuario);if(!cr.length)return res.status(400).json({error:'Primero registre su huella en este celular (pestaña Mi huella)'});
 const options=await SW.generateAuthenticationOptions({rpID:RP_ID,userVerification:'required',allowCredentials:cr.map(c=>({id:c.id,transports:trans(c)}))});res.json({options,cid:nuevoReto(options.challenge,req.user.usuario)})});
app.post('/api/asistencia/marcar',auth('Estudiante'),async(req,res)=>{const{sesion:sid,codigo:cod,cid,respuesta}=req.body,s=db.prepare('SELECT * FROM sesion_clase WHERE id=?').get(sid);
 const no=(m,c=400)=>{log(req.user.usuario,'Marcado rechazado: '+m);return res.status(c).json({ok:false,error:m})};
 if(!abierta(s))return no('La clase no está abierta');
 if(!db.prepare('SELECT 1 FROM inscripcion WHERE matricula=? AND cod=?').get(req.user.matricula,s.cod))return no('No está inscrito en esta asignatura',403);
 const w=ventana();if(![w,w-1].some(x=>codigo(s.secreto,x)===String(cod||'').trim()))return no('Código incorrecto o vencido. Pida el código actual al profesor');
 if(db.prepare('SELECT 1 FROM asistencia WHERE matricula=? AND cod=? AND fecha=?').get(req.user.matricula,s.cod,s.fecha))return no('Su asistencia ya fue registrada');
 const c=tomarReto(cid);if(!c||c.usuario!==req.user.usuario||!await verificar(respuesta,c,req.user.usuario))return no('No se pudo verificar su huella',401);
 const n=now(),a=asig(s.cod),estado=mn(n.hora)-mn(a.ini)>10?'Tardanza':'Presente';
 db.prepare('INSERT INTO asistencia(matricula,cod,fecha,hora,estado,metodo) VALUES(?,?,?,?,?,?)').run(req.user.matricula,s.cod,s.fecha,n.hora,estado,'huella-movil');log(req.user.usuario,`Asistencia ${estado}: ${a.cod}`);res.json({ok:true,msg:`${estado}: ${a.nombre}`})});
// ---- Módulos del proyecto
app.get('/api/mi-asistencia',auth('Estudiante'),(req,res)=>{const m=req.user.matricula;res.json({asignaturas:db.prepare('SELECT a.cod,a.nombre FROM inscripcion i JOIN asignatura a USING(cod) WHERE i.matricula=?').all(m).map(a=>({nombre:a.nombre,...reporte(a.cod).find(x=>x.matricula===m)})),ultimos:db.prepare('SELECT a.fecha,a.hora,a.estado,g.nombre asig FROM asistencia a JOIN asignatura g USING(cod) WHERE a.matricula=? ORDER BY a.id DESC LIMIT 8').all(m)})});
app.get('/api/estudiantes',auth(...STAFF),(req,res)=>res.json(db.prepare('SELECT e.*,(SELECT COUNT(*) FROM credencial c WHERE c.usuario=e.matricula) huellas FROM estudiante e ORDER BY matricula').all()));
app.post('/api/estudiantes',auth('Administrador'),(req,res)=>{const{matricula,nombre,carrera,asignaturas=[]}=req.body;if(!/^LR-\d{4}-\d{5}$/.test(matricula||'')||!nombre)return res.status(400).json({error:'Matrícula (LR-2024-00000) y nombre obligatorios'});
 try{db.prepare('INSERT INTO estudiante VALUES(?,?,?)').run(matricula,nombre,carrera||'—');db.prepare('INSERT INTO usuario VALUES(?,?,?,?,?)').run(matricula,bcrypt.hashSync(matricula,10),'Estudiante',nombre,matricula)}catch{return res.status(409).json({error:'La matrícula ya existe'})}
 asignaturas.forEach(c=>db.prepare('INSERT OR IGNORE INTO inscripcion VALUES(?,?)').run(matricula,c));log(req.user.usuario,'Estudiante creado '+matricula);res.json({ok:true,claveInicial:matricula})});
app.delete('/api/estudiantes/:m',auth('Administrador'),(req,res)=>{['estudiante','inscripcion','asistencia','incidencia'].forEach(t=>db.prepare(`DELETE FROM ${t} WHERE matricula=?`).run(req.params.m));db.prepare('DELETE FROM credencial WHERE usuario=?').run(req.params.m);db.prepare('DELETE FROM usuario WHERE usuario=?').run(req.params.m);log(req.user.usuario,'Estudiante eliminado '+req.params.m);res.json({ok:true})});
app.get('/api/asignaturas',auth(),(req,res)=>{let l=db.prepare('SELECT * FROM asignatura').all();if(req.query.mias&&req.user.rol==='Docente')l=l.filter(a=>a.docente===req.user.nombre);res.json(l)});
app.post('/api/asignaturas',auth('Administrador'),(req,res)=>{const a=req.body;if(!a.cod||!a.nombre||!a.aula||!a.ini||!a.fin||a.ini>=a.fin)return res.status(400).json({error:'Datos incompletos o la hora final no es posterior a la inicial'});
 if(db.prepare('SELECT 1 FROM asignatura WHERE aula=? AND dia=? AND ?<fin AND ?>ini').get(a.aula,a.dia,a.ini,a.fin))return res.status(409).json({error:'Conflicto: el aula ya está ocupada en ese horario'});
 try{db.prepare('INSERT INTO asignatura VALUES(?,?,?,?,?,?,?)').run(a.cod,a.nombre,a.docente||'',a.aula,a.dia,a.ini,a.fin)}catch{return res.status(409).json({error:'Ese código ya existe'})}log(req.user.usuario,'Asignatura creada '+a.cod);res.json({ok:true})});
app.get('/api/asistencias',auth(...STAFF),(req,res)=>res.json(db.prepare('SELECT a.*,e.nombre FROM asistencia a JOIN estudiante e USING(matricula) ORDER BY a.id DESC LIMIT ?').all(Math.min(+req.query.limit||50,500))));
app.get('/api/incidencias',auth('Administrador','Administrativo','Coordinador'),(req,res)=>res.json(db.prepare('SELECT i.*,e.nombre FROM incidencia i JOIN estudiante e USING(matricula) ORDER BY i.id DESC').all()));
app.post('/api/incidencias',auth('Administrador','Administrativo'),(req,res)=>{const{matricula,fecha,tipo,motivo}=req.body;if(!matricula||!fecha||!motivo)return res.status(400).json({error:'Complete estudiante, fecha y motivo'});db.prepare('INSERT INTO incidencia(matricula,fecha,tipo,motivo) VALUES(?,?,?,?)').run(matricula,fecha,tipo||'Otro',motivo);log(req.user.usuario,'Incidencia registrada');res.json({ok:true})});
app.put('/api/incidencias/:id',auth('Administrador','Administrativo'),(req,res)=>{if(!['Aprobada','Rechazada'].includes(req.body.estado))return res.status(400).json({error:'Estado inválido'});db.prepare('UPDATE incidencia SET estado=? WHERE id=?').run(req.body.estado,req.params.id);log(req.user.usuario,`Incidencia ${req.params.id} ${req.body.estado}`);res.json({ok:true})});
app.get('/api/reportes/asignatura/:cod',auth(...STAFF),(req,res)=>res.json(reporte(req.params.cod)));
app.get('/api/reportes/carrera',auth(...STAFF),(req,res)=>{const c={};db.prepare('SELECT cod FROM asignatura').all().forEach(a=>reporte(a.cod).forEach(x=>(c[x.carrera]=c[x.carrera]||[]).push(x.porcentaje)));res.json(Object.entries(c).map(([carrera,v])=>({carrera,registros:v.length,promedio:Math.round(v.reduce((a,b)=>a+b,0)/v.length)})))});
app.get('/api/bitacora',auth('Administrador'),(req,res)=>res.json(db.prepare('SELECT * FROM bitacora ORDER BY id DESC LIMIT 100').all()));
app.get('/api/respaldo',auth('Administrador'),async(req,res)=>{const f=path.join(os.tmpdir(),`sica-respaldo-${Date.now()}.db`);await db.backup(f);log(req.user.usuario,'Respaldo generado');res.download(f,'sica-respaldo.db')});
setInterval(()=>db.backup(path.join(__dirname,'sica-respaldo-auto.db')).catch(()=>{}),6*3600*1000);
(async()=>{SW=await import('@simplewebauthn/server');app.listen(PORT,'0.0.0.0',()=>{console.log(`SICA Móvil listo.\n  RP_ID=${RP_ID}\n  ORIGEN=${ORIGIN}`);if(RP_ID==='localhost')console.log('  Aviso: con localhost la huella solo funciona en esta PC. Para celulares use HTTPS (ver la guía).')})})();
