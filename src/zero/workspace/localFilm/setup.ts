export type Mode='inspect'|'install'|'sample';
export type Saved={ready:boolean;example:boolean};
export const issues={
  unsupported:'Dieser Browser unterstützt den Offline-Start nicht vollständig. Versuche es in einer aktuellen Safari-Version.',
  blocked:'Der Browser oder der private Link lässt die Offline-Einrichtung hier nicht zu.',
  login:'Die private Vorschau verlangt eine Anmeldung. Öffne den Link mit Internet in Safari und melde dich bei Bedarf erneut an.',
  quota:'Der Browser hat zu wenig Speicher freigegeben. Sichere deine Projekte und prüfe den freien Gerätespeicher.',
  storage:'Die geprüften Dateien konnten nicht im Browser abgelegt werden. Versuche es mit einem normalen Safari-Fenster.',
  format:'Eine Datei hat die Prüfung nicht bestanden. Lade die Seite nach dem Sichern deiner Arbeit erneut.',
  version:'Eine neue Fassung wartet. Sichere deine Arbeit und schließe alle Filmstudio-Fenster. Öffne das Studio danach erneut.',
  network:'Der Download wurde unterbrochen. Versuche es mit einer stabilen Verbindung erneut.',
  timeout:'Der Browser hat nicht rechtzeitig geantwortet. Lass das Fenster beim nächsten Versuch im Vordergrund.',
  register:'Der Offline-Start ließ sich unter diesem Link nicht anmelden. Versuche es direkt in Safari.',
  control:'Die Installation ließ sich beim Start nicht bestätigen. Sichere deine Arbeit und öffne das Studio erneut.',
  check:'Die gespeicherte Fassung konnte nicht bestätigt werden. Wähle „Erneut versuchen“ mit Internetzugang.',
};
type Issue=keyof typeof issues;
type Installation=Saved&{id?:string;reason?:Issue;speech?:boolean};
const scope=new URL('./',location.href).href;
const worker=new URL('offline.js',scope).href;

export function issueOf(error:unknown):Issue{
  if(error instanceof Error){
    if(Object.hasOwn(issues,error.message))return error.message as Issue;
    if(error.name==='QuotaExceededError')return 'quota';
    if(['SecurityError','NotAllowedError'].includes(error.name))return 'blocked';
  }
  return 'check';
}
function deadline<T>(task:Promise<T>,ms:number){
  return new Promise<T>((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('timeout')),ms);
    task.then(resolve,reject).finally(()=>clearTimeout(timer));
  });
}

function status(active:ServiceWorker,mode:Mode|'speech',progress:(value:string)=>void):Promise<Installation>{
  return new Promise((resolve,reject)=>{
    const {port1,port2}=new MessageChannel();
    const expire=()=>{port1.close();reject(Error('timeout'));};
    let timer=setTimeout(expire,mode==='sample'||mode==='speech'?60000:12000);
    port1.onmessage=event=>{
      const {done,total}=event.data??{};
      clearTimeout(timer);
      if(Number.isInteger(done)&&Number.isInteger(total)&&(mode==='sample'||mode==='speech')){
        progress((mode==='sample'?'Beispiel · ':'Sprechprobe · ')+done+' von '+total);
        timer=setTimeout(expire,60000);
        return;
      }
      if(Number.isInteger(done)){timer=setTimeout(expire,12000);return;}
      port1.close();
      resolve(event.data);
    };
    port1.onmessageerror=()=>{clearTimeout(timer);port1.close();reject(Error('check'));};
    try{
      active.postMessage({type:'ZERO_FILM_STATUS',entry:import.meta.url,
        repair:mode==='install',example:mode==='sample',speech:mode==='speech'},[port2]);
    }catch(error){clearTimeout(timer);port1.close();reject(error);}
  });
}

function activated(reg:ServiceWorkerRegistration,task:ServiceWorker){
  return new Promise<void>((resolve,reject)=>{
    const timer=setTimeout(()=>finish('timeout'),60000);
    function finish(reason?:Issue){
      clearTimeout(timer);
      task.removeEventListener('statechange',changed);
      if(reason)reject(Error(reason));else resolve();
    }
    function changed(){
      if(task.state==='activated')finish();
      else if(task.state==='installed'&&reg.active)finish('version');
      else if(task.state==='redundant')finish('register');
    }
    task.addEventListener('statechange',changed);
    changed();
  });
}

async function register(){
  let failure:Issue|undefined;
  const receive=(event:MessageEvent)=>{
    const source=event.source as ServiceWorker|null;
    if(source?.scriptURL===worker&&event.data?.type==='ZERO_FILM_INSTALL_ERROR'&&Object.hasOwn(issues,event.data.reason)){
      failure=event.data.reason;
    }
  };
  navigator.serviceWorker.addEventListener('message',receive);
  try{
    const reg=await deadline(navigator.serviceWorker.register(worker,{scope,updateViaCache:'none'}),60000);
    const task=reg.installing??reg.waiting??reg.active;
    if(!task||task.scriptURL!==worker)throw Error('register');
    if(task.state!=='activated')await activated(reg,task);
    return reg;
  }catch(error){
    if(failure)throw Error(failure);
    const issue=issueOf(error);
    if(issue!=='register'&&issue!=='check')throw error;
    // Distinguish an expired private login from a browser refusing the
    // service worker. Never echo a URL, a response body or an account ID.
    let response:Response;
    try{
      response=await fetch(worker,{method:'HEAD',mode:'same-origin',credentials:'same-origin',
        signal:AbortSignal.timeout(6000),redirect:'error',cache:'no-store'});
    }catch{throw Error('network');}
    if([401,403].includes(response.status)||response.headers.get('content-type')?.startsWith('text/html'))throw Error('login');
    throw Error('register');
  }finally{navigator.serviceWorker.removeEventListener('message',receive);}
}

async function verifyControl(id:string){
  const sw=navigator.serviceWorker;
  if(sw.controller?.scriptURL!==worker){
    await new Promise<void>((resolve,reject)=>{
      const timer=setTimeout(()=>{sw.removeEventListener('controllerchange',changed);reject(Error('control'));},3500);
      function changed(){
        if(sw.controller?.scriptURL===worker){
          clearTimeout(timer);sw.removeEventListener('controllerchange',changed);resolve();
        }
      }
      sw.addEventListener('controllerchange',changed);
      changed();
    });
  }
  // An installed registration or a list of cache keys alone is insufficient.
  // Read the start document through the controller before reporting success.
  const response=await fetch(new URL('index.html',scope),{mode:'same-origin',credentials:'same-origin',
    signal:AbortSignal.timeout(8000),redirect:'error',cache:'no-store'});
  if(!response.ok||response.headers.get('X-Zero-Film')!==id)throw Error('control');
  if(!(await response.text()).includes('id="root"'))throw Error('format');
}

/** Only explicitly requested speech files are added to an already installed
 * offline copy. A window without a worker can run directly from its origin. */
export async function prepareSpeech(progress:(label:string)=>void){
  const active=navigator.serviceWorker?.controller;
  if(!active||active.scriptURL!==worker)return;
  const result=await status(active,'speech',progress);
  if(result.reason==='version'&&navigator.onLine)return;
  if(result.reason)throw Error(issues[result.reason]);
  if(!result.speech)throw Error('Das Sprachpaket fehlt. Bitte einmal mit Internet laden.');
}

export async function setup(mode:Mode,progress:(value:string)=>void):Promise<Saved>{
  if(!window.isSecureContext||!('serviceWorker' in navigator)||!('caches' in window)||
    typeof DecompressionStream==='undefined'||!globalThis.crypto?.subtle)throw Error('unsupported');
  const existing=await deadline(navigator.serviceWorker.getRegistration(scope),9000);
  if(existing&&(existing.scope!==scope||[existing.active,existing.installing,existing.waiting].some(
    task=>task&&task.scriptURL!==worker)))throw Error('blocked');
  if(existing?.waiting&&existing.active)throw Error('version');
  if(mode==='inspect'&&!existing?.active)return {ready:false,example:false};
  const reg=mode==='install'&&(!existing?.active||navigator.onLine)?await register():existing;
  if(!reg?.active||reg.active.scriptURL!==worker)throw Error('control');
  if(reg.active.state!=='activated')await activated(reg,reg.active);
  if(mode==='install')progress('Start prüfen …');
  const result=await status(reg.active,mode,progress);
  if(result?.reason==='version'&&mode==='inspect'&&navigator.onLine&&!reg.waiting&&!reg.installing){
    // A previous offline worker can serve the old index for a normal launch.
    // The versioned link opens the new editor immediately. Queue its worker
    // without replacing an open project or forcing another window to reload.
    await deadline(reg.update(),60000).catch(()=>{throw Error('network');});
  }
  if(result?.reason)throw Error(result.reason);
  if(!result?.ready||!result.id)throw Error('check');
  await verifyControl(result.id);
  if(mode==='sample'&&!result.example)throw Error('network');
  return {ready:true,example:result.example===true};
}
