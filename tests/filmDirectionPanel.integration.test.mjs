import test from 'node:test'
import assert from 'node:assert/strict'
import {JSDOM} from 'jsdom'

test('private director prepares, edits and navigates an original anime without submissions or owner data changes',async t=>{
  const dom=new JSDOM('<meta name="zero-local-preview" content="12345678"><div id="root"></div>',{url:'https://test.invalid/studio/film',pretendToBeVisual:true})
  const {window}=dom,{document}=window
  window.HTMLCanvasElement.prototype.getContext=()=>null
  const originals={window:globalThis.window,document:globalThis.document,fetch:globalThis.fetch,IS_REACT_ACT_ENVIRONMENT:globalThis.IS_REACT_ACT_ENVIRONMENT}
  const actions=[]
  Object.assign(globalThis,{window,document,IS_REACT_ACT_ENVIRONMENT:true,fetch:async(url,init)=>{
    if(url==='/api/continuity/series'&&(!init?.method||init.method==='GET'))return Response.json({series:[]})
    actions.push([url,init?.method]);return Response.json({},{status:403})
  }})
  const {createElement,act}=await import('react')
  const {createRoot}=await import('react-dom/client')
  const {FilmDirectorView}=await import('../components/FilmDirectorView.tsx')
  const {craneDraft}=await import('../src/zero/workspace/FilmDirectionPanel.tsx')
  const root=createRoot(document.getElementById('root'))
  t.after(async()=>{await act(async()=>root.unmount());window.close();Object.assign(globalThis,originals)})
  await act(async()=>root.render(createElement(FilmDirectorView,{
    projects:[],characters:[],onProjectCreated:()=>actions.push('create'),onProjectUpdated:()=>actions.push('update'),
    visible:true,onOpenVideoStudio(){},
  })))
  const text=document.querySelector('form textarea')
  const fill=async v=>act(async()=>{
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(text),'value').set.call(text,v)
    text.dispatchEvent(new window.Event('input',{bubbles:true}))
  })
  const plan=()=>document.querySelector('[aria-label="Regieplan"]')
  const click=async name=>{
    const button=[...document.querySelectorAll('button')].find(el=>el.textContent.trim()===name||el.getAttribute('aria-label')===name)
    assert.ok(button&&!button.disabled,name)
    await act(async()=>button.click())
  }
  const submit=async()=>act(async()=>text.form.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true})))
  const user='Ein eigener japanischer Anime. Sie greift nach der Tasche. Kein westlicher Cartoon.'
  await fill(user)
  assert.match(plan().textContent,/Japanischer Anime/)
  assert.match(plan().textContent,/Ausgeschlossen · Zeichentrick/)
  assert.equal(text.form.querySelector('button[type="submit"]'),null)
  await submit()
  assert.match(text.form.textContent,/kein Ersatzfilm/)
  await click('Anime-Entwurf öffnen')
  assert.equal(text.value,user)
  await click('Abbrechen')
  assert.equal(text.value,user)
  await click('Anime-Entwurf öffnen')
  await click('Entwurf einsetzen')
  assert.equal(text.value,craneDraft.idea)
  assert.match(plan().textContent,/0:00 – 0:10/)
  assert.match(plan().textContent,/handgefalteter Papierkranich/)
  assert.doesNotMatch(plan().textContent,/Regenmantel/)
  await click('Nächste Einstellung')
  assert.match(plan().textContent,/0:10 – 0:20/)
  assert.match(plan().textContent,/gelbem Regenmantel/)
  await click('Einstellung 2 von 8')
  await click('Zu Einstellung 6')
  assert.match(plan().textContent,/0:50 – 1:00/)
  assert.match(plan().textContent,/Dialog/)
  assert.equal(plan().querySelector('blockquote').textContent,'Nao„Dein Brief hat es doch noch geschafft!“')
  assert.doesNotMatch(plan().textContent,/handgefalteter Papierkranich/)
  await click('Vorige Einstellung')
  assert.match(plan().textContent,/Action/)
  await fill('Japanischer Anime\nSzene 1 – 20 s: zu langer Clip')
  assert.equal(plan(),null)
  await fill('Eine Geschichte über einen Hafen')
  assert.equal(plan(),null)
  assert.ok(text.form.querySelector('button[type="submit"]'))
  await fill('Kinoreifer Realfilm. Ich möchte kein billiges lokales Storyboard.')
  assert.equal(text.form.querySelector('button[type="submit"]'),null)
  await submit()
  assert.match(text.form.textContent,/kein Ersatzfilm/)
  assert.deepEqual(actions,[])
})

test('a failed native movie can be reloaded locally without a second export or a stale player',async t=>{
  const dom=new JSDOM('<div id="root"></div>',{url:'https://test.invalid/studio/film',pretendToBeVisual:true})
  const {window}=dom,{document}=window
  const old={window:globalThis.window,document:globalThis.document,IS_REACT_ACT_ENVIRONMENT:globalThis.IS_REACT_ACT_ENVIRONMENT}
  Object.assign(globalThis,{window,document,IS_REACT_ACT_ENVIRONMENT:true})
  const {createElement,act}=await import('react')
  const {createRoot}=await import('react-dom/client')
  const {CelVideoPlayer}=await import('../src/zero/workspace/CelVideoPlayer.tsx')
  const root=createRoot(document.getElementById('root'))
  const media=new Map(),revoked=[]
  let index=0,watched=0
  t.mock.method(URL,'createObjectURL',blob=>{
    const url='blob:zero-'+(++index)
    media.set(url,blob)
    return url
  })
  t.mock.method(URL,'revokeObjectURL',url=>revoked.push(url))
  t.mock.method(globalThis,'fetch',()=>{throw Error('unexpected network')})
  t.after(async()=>{await act(async()=>root.unmount());window.close();Object.assign(globalThis,old)})
  const video=()=>document.querySelector('video')
  const source=()=>video().getAttribute('src')
  const retry=()=>document.querySelector('button')
  const render=async(file,compact=false)=>act(async()=>{
    root.render(createElement(CelVideoPlayer,{file,name:'Bildprobe',muted:true,compact}))
  })
  const fail=async()=>act(async()=>video().dispatchEvent(new window.Event('error')))
  const a=new Blob(['original colors'],{type:'video/mp4'})
  const read=a.arrayBuffer.bind(a)
  a.arrayBuffer=async()=>{watched++;return read()}
  await render(a)
  assert.equal(media.get(source()),a)
  assert.equal(watched,0)
  await fail()
  assert.match(document.body.textContent,/weiterhin speichern/)
  assert.equal(retry().textContent,'Vorschau erneut laden')
  assert.equal(watched,0)
  const first=video()
  await act(async()=>retry().click())
  assert.notEqual(video(),first)
  assert.deepEqual(revoked,['blob:zero-1'])
  assert.equal(watched,1)
  assert.equal(retry(),null)
  assert.notEqual(media.get(source()),a)
  assert.equal(await media.get(source()).text(),'original colors')
  assert.equal(media.get(source()).type,'video/mp4')
  await act(async()=>first.dispatchEvent(new window.Event('error')))
  assert.equal(retry(),null)

  // A slow read for the first clip is cancelled when a new one is selected.
  let finish
  a.arrayBuffer=()=>new Promise(resolve=>{finish=resolve})
  await fail()
  await act(async()=>retry().click())
  assert.equal(video(),null)
  const b=new Blob(['second'])
  await render(b,true)
  assert.equal(media.get(source()),b)
  await act(async()=>finish(await read()))
  assert.equal(media.get(source()),b)
  assert.equal(media.size,3)
  await fail()
  assert.match(document.body.textContent,/Clip bleibt im Schnitt/)
  await act(async()=>video().dispatchEvent(new window.Event('canplay')))
  assert.equal(retry(),null)
  b.arrayBuffer=async()=>new ArrayBuffer(2)
  await fail()
  await act(async()=>retry().click())
  assert.equal(video(),null)
  assert.match(document.body.textContent,/erneut laden/)
  assert.equal(media.size,3)
  assert.deepEqual(revoked,[...media.keys()])

  // Late metadata may recover normally. A timeout does not start a copy.
  let timeout
  const timers=new Map()
  t.mock.method(window,'setTimeout',(run,delay)=>{timers.set(delay,run);return delay})
  t.mock.method(window,'clearTimeout',id=>timers.delete(id))
  const c=new Blob(['last'])
  await render(c)
  timeout=timers.get(12000)
  assert.equal(typeof timeout,'function')
  await act(async()=>timeout())
  assert.match(document.body.textContent,/ungewöhnlich lange/)
  assert.equal(media.get(source()),c)
  await act(async()=>video().dispatchEvent(new window.Event('loadedmetadata')))
  assert.equal(retry(),null)
  c.arrayBuffer=()=>new Promise(()=>{})
  await fail()
  await act(async()=>retry().click())
  await act(async()=>timers.get(15000)())
  assert.match(document.body.textContent,/weiterhin speichern/)
  assert.ok(retry())
})
