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
