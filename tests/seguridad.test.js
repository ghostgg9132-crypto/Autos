const {test}=require('node:test');
const assert=require('node:assert/strict');
const {spawn,spawnSync}=require('node:child_process');
const {once}=require('node:events');
const net=require('node:net');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {randomBytes}=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const origin='https://flota.example';
const password='Frase segura para estas pruebas';
const root=path.resolve(__dirname,'..');

test('Turnstile, controles HTTP, roles y respaldos cifrados', {timeout:35000}, async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'flota-seguridad-'));
  let server, closed;
  try {
    const listener=net.createServer();
    listener.listen(0,'127.0.0.1');
    await once(listener,'listening');
    const port=listener.address().port;
    await new Promise(resolve=>listener.close(resolve));
    const env={...process.env,NODE_ENV:'production',EMAIL_ENABLED:'1',APP_URL:origin,HOST:'127.0.0.1',PORT:String(port),
      DB_PATH:path.join(dir,'flota.db'),SMTP_HOST:'127.0.0.1',SMTP_USER:'fixture',SMTP_PASS:'fixture',SMTP_PORT:'465',
      SMTP_FROM:'portal@flota.example',CONTACT_EMAIL:'contacto@flota.example',TRUST_PROXY:'0',
      TURNSTILE_SITE_KEY:'local-sitekey-fixture',TURNSTILE_SECRET_KEY:'local-secret-fixture',
      BACKUP_ENCRYPTION_KEY:randomBytes(32).toString('base64'),MAIL_FIXTURE:path.join(dir,'correo.jsonl')};
    const node=(args,overrides={})=>spawnSync(process.execPath,args,{cwd:root,env:{...env,...overrides},encoding:'utf8',timeout:6000});
    for (const [sitekey,secret] of [['',''],['1x00000000000000000000BB','1x0000000000000000000000000000000AA']]) {
      const result=node(['server.js'],{TURNSTILE_SITE_KEY:sitekey,TURNSTILE_SECRET_KEY:secret});
      assert.notEqual(result.status,0);
      assert.match(result.stderr,/TURNSTILE_SITE_KEY/);
    }
    const seeded=node(['-e', "const db=require('./src/db').open(),a=require('./src/auth');a.initAuth(db);require('./src/accounts').init(db);const h=a.hashPassword(process.argv[1]);for(const [name,role] of [['admin','admin'],['consulta','lector']])db.prepare('INSERT INTO usuarios(usuario,nombre,rol,password_hash,email,email_verificado) VALUES (?,?,?,?,?,1)').run(name,name,role,h,name+'@flota.example');db.close()",password]);
    assert.equal(seeded.status,0,seeded.stderr);
    const mock=path.join(dir,'siteverify-fixture.cjs');
    function fixture(){
      const assert=require('node:assert/strict');
      const fs=require('node:fs');
      require(process.cwd()+'/node_modules/nodemailer').createTransport=()=>({
        sendMail: async (message) => fs.appendFileSync(process.env.MAIL_FIXTURE, JSON.stringify(message)+'\n'),
      });
      globalThis.fetch=async(url,options)=>{
        assert.equal(url,'https://challenges.cloudflare.com/turnstile/v0/siteverify');
        assert.equal(options.body.get('secret'),process.env.TURNSTILE_SECRET_KEY);
        const token=options.body.get('response');
        if (token==='falla-proveedor') throw new Error('Red no disponible');
        if (token==='vencido') return Response.json({success:false,'error-codes':['timeout-or-duplicate']});
        if (token==='respuesta-malformada') return Response.json({success:'true'});
        return Response.json({success:true,hostname:token.endsWith('-externo')?'externo.example':'flota.example',action:token.split('-')[0]});
      };
    }
    fs.writeFileSync(mock,'('+fixture.toString()+')()');
    server=spawn(process.execPath,['--require',mock,'server.js'],{env,cwd:root,stdio:['ignore','pipe','pipe']});
    closed=once(server,'close');
    let diagnostics='';
    server.stderr.on('data',chunk=>{diagnostics+=chunk;});
    await new Promise((resolve,reject)=>{
      server.stdout.on('data',chunk=>{if(String(chunk).includes('escucha'))resolve();});
      closed.then(([code])=>reject(new Error('Servidor cerrado '+code+': '+diagnostics)));
    });
    async function call(url,status,{body,cookie,headers={},method=body?'POST':'GET'}={}){
      const response=await fetch('http://127.0.0.1:'+port+url,{method,redirect:'manual',
        headers:{...(body?{'Content-Type':'application/json',Origin:origin}:{}),...(cookie?{Cookie:cookie}:{}),...headers},
        body:body?JSON.stringify(body):undefined});
      if(status!==null)assert.equal(response.status,status,url+' '+(response.status!==status?await response.text():''));
      return response;
    }
    const login=(turnstileToken,usuario='admin')=>({usuario,password,turnstileToken});
    assert.equal((await call('/app',302)).headers.get('location'),'/acceso');
    await call('/js/views.js',401);
    for(const url of ['/src/auth.js','/server.js','/.env','/data/flota.db','/js/humano.js.map']) await call(url,404);
    await call('/api/panel',401);
    assert.deepEqual(await (await call('/api/publico',200)).json(),
      {contacto:env.CONTACT_EMAIL,turnstileSiteKey:env.TURNSTILE_SITE_KEY,correo_habilitado:true});
    const policy=(await call('/acceso',200)).headers.get('content-security-policy');
    assert.match(policy,/frame-src https:\/\/challenges\.cloudflare\.com/);
    assert.doesNotMatch(policy,/unsafe-inline/);
    assert.doesNotMatch((await call('/',200)).headers.get('content-security-policy'),/challenges.cloudflare.com/);
    assert.match((await call('/?seccion=flota',200)).headers.get('content-security-policy'),/frame-src https:\/\/challenges\.cloudflare\.com/);
    await call('/api/mercado/cotizar-invitado',403,{body:{email:'cliente@flota.example',turnstileToken:'entrar-no-es-cotizacion'}});
    for(const [challenge,status] of [[undefined,403],['x'.repeat(2049),403],['vencido',403],['entrar-externo',403],['invitar-1',403],['falla-proveedor',503],['respuesta-malformada',503]]) {
      assert.equal((await call('/api/login',status,{body:login(challenge)})).headers.get('cache-control'),'no-store');
    }
    await call('/api/login',403,{body:login('entrar-cors'),headers:{Origin:'https://externo.example'}});
    await call('/api/login',403,{body:login('entrar-sec'),headers:{'Sec-Fetch-Site':'cross-site'}});
    await call('/api/cuenta/recuperar',403,{body:{email:'no-existe@flota.example'}});
    await call('/api/cuenta/recuperar',200,{body:{email:'no-existe@flota.example',turnstileToken:'recuperar-1'}});
    await call('/api/cuenta/confirmar',403,{body:{tipo:'activar'}});
    await call('/api/cuenta/confirmar',403,{body:{tipo:'activar',turnstileToken:'entrar-activar'}});
    await call('/api/cuenta/confirmar',400,{body:{tipo:'activar',turnstileToken:'activar-1'}});
    const concurrent=await Promise.all([1,2].map(()=>call('/api/login',null,{body:login('entrar-concurrente')})));
    assert.deepEqual(concurrent.map(response=>response.status).sort(),[200,403]);
    const signedIn=await call('/api/login',200,{body:login('entrar-admin')});
    const setCookie=signedIn.headers.get('set-cookie');
    assert.match(setCookie,/^__Host-sid=/);
    for(const value of ['HttpOnly','SameSite=Lax','Path=/','Secure'])assert.ok(setCookie.includes(value));
    assert.doesNotMatch(setCookie,/Domain=/i);
    const admin=setCookie.split(';')[0];
    await call('/api/login',403,{body:login('entrar-admin')});
    assert.equal((await call('/js/views.js',200,{cookie:admin})).headers.get('cache-control'),'no-store');
    await call('/api/usuarios',403,{cookie:admin,body:{usuario:'nuevo'}});
    await call('/api/usuarios',403,{cookie:admin,body:{usuario:'nuevo',turnstileToken:'entrar-invitar'}});
    await call('/api/usuarios',400,{cookie:admin,body:{usuario:'',turnstileToken:'invitar-admin'}});
    const reader=(await call('/api/login',200,{body:login('entrar-lector','consulta')})).headers.get('set-cookie').split(';')[0];
    await call('/api/usuarios',403,{cookie:reader,body:{usuario:'nuevo',turnstileToken:'invitar-lector'}});
    await call('/api/vehiculos',403,{cookie:reader,body:{patente:'QA1234'}});
    const publicEmail='solicitud@flota.example';
    await call('/api/cuenta/registro',403,{body:{email:publicEmail}});
    await call('/api/cuenta/registro',403,{body:{email:publicEmail,turnstileToken:'entrar-registro'}});
    const registered=await call('/api/cuenta/registro',202,{body:{email:publicEmail,rol:'admin',turnstileToken:'registro-alta'}});
    const existing=await call('/api/cuenta/registro',202,{body:{email:'admin@flota.example',turnstileToken:'registro-existente'}});
    assert.deepEqual(await registered.json(),await existing.json());
    let mail;
    for(let i=0;i<40&&!mail;i++){
      if(fs.existsSync(env.MAIL_FIXTURE))mail=fs.readFileSync(env.MAIL_FIXTURE,'utf8').trim().split('\n').map(JSON.parse).find(m=>m.to===publicEmail);
      if(!mail)await new Promise(resolve=>setTimeout(resolve,40));
    }
    assert.ok(mail);
    const emailToken=mail.text.match(/#registro=([A-Za-z0-9_-]{43})/)[1];
    const before=await (await call('/api/usuarios',200,{cookie:admin})).json();
    assert.equal(before.some(u=>u.email===publicEmail),false);
    const confirmation={tipo:'registro',token:emailToken,nombre:'Persona verificada',nueva:password,repetir:password,rol:'admin'};
    await call('/api/cuenta/confirmar',403,{body:{...confirmation,turnstileToken:'registro-confundir'}});
    await call('/api/cuenta/confirmar',200,{body:{...confirmation,turnstileToken:'confirmar_registro-confirmar'}});
    await call('/api/cuenta/confirmar',400,{body:{...confirmation,turnstileToken:'confirmar_registro-repetir'}});
    const verified=(await call('/api/login',200,{body:login('entrar-verificado',publicEmail)})).headers.get('set-cookie').split(';')[0];
    const users=await (await call('/api/usuarios',200,{cookie:admin})).json();
    const application=users.find(u=>u.email===publicEmail);
    assert.ok(!application.registro_pendiente && application.email_verificado);
    assert.equal(application.rol,'lector');
    const approval='/api/usuarios/'+application.id+'/aprobar';
    await call(approval,403,{cookie:reader,body:{rol:'editor'}});
    await call(approval,400,{cookie:admin,body:{rol:'admin'}});
    assert.equal((await (await call('/api/me',200,{cookie:verified})).json()).rol,'lector');
    await call(approval,409,{cookie:admin,body:{rol:'lector'}});
    const invitedEmail='invitado@flota.example';
    const invited=await (await call('/api/usuarios',200,{cookie:admin,body:{usuario:'invitado',nombre:'Usuario invitado',rol:'lector',email:invitedEmail,turnstileToken:'invitar-correo'}})).json();
    const invitation=fs.readFileSync(env.MAIL_FIXTURE,'utf8').trim().split('\n').map(JSON.parse).find(m=>m.to===invitedEmail);
    const activation=invitation.text.match(/#activar=([A-Za-z0-9_-]{43})/)[1];
    const invitedResult=await (await call('/api/cuenta/confirmar',200,{body:{tipo:'activar',token:activation,nueva:password,repetir:password,turnstileToken:'activar-invitado'}})).json();
    assert.equal(invitedResult.codigo,'APROBACION_PENDIENTE');
    await call('/api/login',403,{body:login('entrar-invitado',invitedEmail)});
    await call('/api/usuarios/'+invited.id+'/aprobar',200,{cookie:admin,body:{rol:'lector'}});
    await call('/api/login',200,{body:login('entrar-invitado-aprobado',invitedEmail)});
    const db=new DatabaseSync(env.DB_PATH);
    try{db.prepare("UPDATE sesiones SET ultimo_uso=0 WHERE usuario_id=(SELECT id FROM usuarios WHERE usuario='consulta')").run();}
    finally{db.close();}
    await call('/api/me',401,{cookie:reader});
    await call('/api/logout',403,{cookie:admin,method:'POST'});
    await call('/api/logout',200,{cookie:admin,method:'POST',headers:{Origin:origin}});
    await call('/api/me',401,{cookie:admin});
    const folder=path.join(dir,'copias');
    const saved=node(['src/backup.js',folder]);
    assert.equal(saved.status,0,saved.stderr);
    const encrypted=path.join(folder,fs.readdirSync(folder).find(name=>name.endsWith('.db.enc')));
    assert.equal(fs.readFileSync(encrypted).subarray(0,8).toString(),'FLOTA01\0');
    const dest=path.join(dir,'restaurada.db');
    assert.notEqual(node(['src/backup.js','--restaurar',encrypted,dest],{BACKUP_ENCRYPTION_KEY:randomBytes(32).toString('base64')}).status,0);
    assert.equal(fs.existsSync(dest),false);
    const corrupt=path.join(dir,'corrupto.db.enc');
    const altered=fs.readFileSync(encrypted);
    altered[altered.length-1]^=1;
    fs.writeFileSync(corrupt,altered);
    assert.notEqual(node(['src/backup.js','--restaurar',corrupt,dest]).status,0);
    assert.equal(fs.existsSync(dest),false);
    const valid=node(['src/backup.js','--restaurar',encrypted,dest]);
    assert.equal(valid.status,0,valid.stderr);
    const copy=new DatabaseSync(dest,{readOnly:true});
    try{assert.equal(copy.prepare('SELECT COUNT(*) n FROM usuarios').get().n,4);}
    finally{copy.close();}
    let rateLimited=false;
    for(let i=0;i<75;i++){
      const response=await call('/api/login',null,{body:login()});
      if(response.status===429){rateLimited=true;break;}
      assert.equal(response.status,403);
    }
    assert.ok(rateLimited);
  }finally{
    if(server){server.kill();await closed;}
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
  }
});

test('Alta desde consola y aprobación de cuentas sin SMTP', { timeout: 25000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flota-sin-smtp-'));
  let server, closed;
  try {
    const listener = net.createServer().listen(0, '127.0.0.1');
    await once(listener, 'listening');
    const port = listener.address().port;
    await new Promise(resolve => listener.close(resolve));
    const env = { ...process.env, NODE_ENV: 'production', EMAIL_ENABLED: '0', CONTACT_EMAIL: '',
      APP_URL: origin, APP_DOMAIN:'flota.example', HOST:'127.0.0.1', PORT:String(port),
      DB_PATH:path.join(dir,'flota.db'), SMTP_HOST:'', SMTP_USER:'', SMTP_PASS:'',
      TURNSTILE_SITE_KEY:'local-sitekey-fixture', TURNSTILE_SECRET_KEY:'local-secret-fixture' };
    const bootstrap = (usuario, ...args) => spawnSync(process.execPath, ['src/bootstrap-admin.js', ...args], {
      cwd: root, env: { ...env, ADMIN_USER: usuario, ADMIN_NAME: 'Equipo de administración', ADMIN_EMAIL: '' },
      encoding: 'utf8', timeout: 6000,
    });
    const adminSetup = bootstrap('admin');
    assert.equal(adminSetup.status, 0, adminSetup.stderr);
    assert.equal(bootstrap('admin2').status, 0);
    const extract = text => text.match(/#alta=([A-Za-z0-9_-]{43})/)[1];
    const mock = path.join(dir, 'siteverify.cjs');
    fs.writeFileSync(mock, `globalThis.fetch = async (_, options) => Response.json({
      success: true, hostname: 'flota.example', action: options.body.get('response').split(':')[0]
    });`);
    server = spawn(process.execPath, ['--require', mock, 'server.js'], { env, cwd: root, stdio: ['ignore','pipe','pipe'] });
    closed = once(server, 'close');
    await new Promise((resolve, reject) => {
      server.stdout.on('data', chunk => { if (String(chunk).includes('escucha')) resolve(); });
      server.stderr.on('data', chunk => reject(new Error(String(chunk))));
      closed.then(([code]) => reject(new Error('Servidor cerrado ' + code)));
    });
    async function call(route, status, body, cookie, method = body ? 'POST' : 'GET') {
      const response = await fetch('http://127.0.0.1:' + port + '/api/' + route, {
        method, headers: { Origin:origin, ...(body && {'Content-Type':'application/json'}), ...(cookie && {Cookie:cookie}) },
        body: body && JSON.stringify(body),
      });
      const data = await response.json();
      assert.equal(response.status, status, route + ': ' + JSON.stringify(data));
      return { data, cookie: response.headers.get('set-cookie')?.split(';')[0] };
    }
    const confirm = (token, i, nueva = password) => ({ tipo:'alta_manual', token, nueva, repetir:nueva, turnstileToken:'alta_manual:' + i });
    const login = (usuario, i, value = password) => ({ usuario, password:value, turnstileToken:'entrar:' + i });
    assert.equal((await call('publico',200)).data.correo_habilitado,false);
    await call('cuenta/registro',403,{});
    await call('cuenta/recuperar',403,{});
    await call('cuenta/confirmar',403,{ tipo:'activar' });
    await call('login',401,login('admin','sin-clave'));
    await call('cuenta/confirmar',200,confirm(extract(adminSetup.stdout),'admin'));
    await call('cuenta/confirmar',400,confirm(extract(adminSetup.stdout),'admin-reuso'));
    assert.notEqual(bootstrap('admin').status,0);
    const {cookie:admin} = await call('login',200,login('admin','con-clave'));
    await call('usuarios',403,{ usuario:'otro-admin', nombre:'Administrador propuesto', rol:'admin', turnstileToken:'invitar:rol' },admin);
    for (const [user, role] of [['operador','editor'],['consulta','lector']]) {
      const body={usuario:user,rol:role,nombre:user,email:user+'@flota.example',turnstileToken:'invitar:'+user};
      const {data:created} = await call('usuarios',200,body,admin);
      const route='usuarios/'+created.id;
      await call(route+'/aprobar',409,{rol:role},admin);
      const completed=await call('cuenta/confirmar',200,confirm(extract(created.enlace),user));
      assert.equal(completed.data.codigo,'APROBACION_PENDIENTE');
      const pending=await call('login',403,login(user,'pendiente-'+user));
      assert.equal(pending.data.codigo,'APROBACION_PENDIENTE');
      assert.equal(pending.cookie,undefined);
      await call(route+'/aprobar',200,{rol:role},admin);
      await call('login',401,login(body.email,'correo-no-verificado-'+user));
      const {cookie} = await call('login',200,login(user,'aprobado-'+user));
      assert.equal((await call('me',200,undefined,cookie)).data.rol,role);
      await call(route,403,{rol:'admin'},admin,'PUT');
      await call(route+'/enlace',403,{},cookie);
      const reset=await call(route+'/enlace',200,{},admin);
      const nueva='Nueva frase de acceso para '+user;
      await call('cuenta/confirmar',200,confirm(extract(reset.data.enlace),'recuperar-'+user,nueva));
      await call('me',401,undefined,cookie);
      const {cookie:reopened}=await call('login',200,login(user,'recuperado-'+user,nueva));
      const cambiar={actual:nueva,nueva:'Clave final para '+user,repetir:'Clave final para '+user};
      assert.equal((await call('me/password',200,cambiar,reopened)).data.cambiado,true);
      await call('me',401,undefined,reopened);
    }
  } finally {
    if (server) { server.kill(); await closed; }
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
  }
});
