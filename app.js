const $=s=>document.querySelector(s)
const pages={home:'Главная',catalog:'Каталог возможностей',picks:'Персональная подборка',saved:'Избранное',profile:'Мой профиль',sources:'Источники данных'}
const paths={
 home:'M3 10L12 3L21 10V21H15V14H9V21H3Z',
 catalog:'M3 3H10V10H3ZM14 3H21V10H14ZM3 14H10V21H3ZM14 14H21V21H14Z',
 picks:'M10 4Q11 12 19 13Q11 14 10 22Q9 14 1 13Q9 12 10 4ZM19 2V8M16 5H22',
 saved:'M5 3H19V21L12 16L5 21Z',profile:'M4 21A8 7 0 0 1 20 21M12 3A4 4 0 1 0 12 11A4 4 0 1 0 12 3',
 sources:'M2 7L12 2L22 7L12 12ZM2 12L12 17L22 12M2 17L12 22L22 17',
 date:'M3 5H21V21H3ZM7 3V7M17 3V7M3 10H21M8 15H12',
 refresh:'M21 10A9 9 0 1 0 20 16M21 4V10H15',arrow:'M4 12H20M14 6L20 12L14 18',
 link:'M6 18L18 6M8 6H18V16',clock:'M12 3A9 9 0 1 0 12 21A9 9 0 1 0 12 3M12 7V12L16 14'
}
const icon=k=>`<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="${paths[k]}"/></svg>`
const esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const read=k=>JSON.parse(localStorage.getItem('uni.'+k)||'{}')
const save=(k,v)=>localStorage.setItem('uni.'+k,JSON.stringify(v))
const basics=['Имя','Университет','Направление обучения','Курс обучения']
const interests='Твои интересы', projects='Твои исследования и проекты'
let profile=read('profile'), saved=read('saved'), data={items:[],sources:[],stats:{}}, results=null
let busy='',error='',timer,filters=['','','','']
const page=()=>Object.hasOwn(pages,location.hash.slice(1))?location.hash.slice(1):'home'
const action=(name,title,i='',cls='primary')=>`<button class="${cls}" data-act="${name}" ${(busy&&['start','analyze'].includes(name))||(name==='refresh'&&(data.refreshing||busy))?'disabled':''}>${i?icon(i):''}${title}</button>`
const refresh=()=>action('refresh',data.refreshing?'Обновляем…':'Обновить каталог','refresh','outline')
const storedScore=Number(localStorage.getItem('uni.threshold')??0)
let threshold=storedScore>=0&&storedScore<=100&&Number.isInteger(storedScore)?storedScore:0
const stamp=()=>data.updated?'Обновлено '+new Date(data.updated).toLocaleString('ru',{dateStyle:'short',timeStyle:'short'}):'Каталог ещё не загружен'
function toast(t){
 clearTimeout(timer); $('#toast').textContent=t
 timer=setTimeout(()=>$('#toast').textContent='',3200)
}
const empty=(i,title,body,button='')=>`<div class="box empty"><span class="symbol">${icon(i)}</span><h3>${title}</h3><p>${body}</p>${button}</div>`
const loading=()=>'<div class="box skeleton"></div>'.repeat(3)
const upcoming=()=>data.items.filter(x=>x.due).sort((a,b)=>a.due.localeCompare(b.due))
const selection=()=>results?.recommendations||[]
const all=()=>[...data.items,...Object.values(saved),...selection()]
const find=id=>(page()==='picks'&&selection().find(x=>x.id===id))||all().find(x=>x.id===id)
function card(x,full=false){
 const on=!!saved[x.id], url=x.url||x.catalog
 const quote=x.event_quote||x.evidence
 const score=Object.hasOwn(x,'relevance')?x.relevance:x.score
 return `<div class="box card">
 <div class="row"><span class="badge">${esc(x.category||'Без категории')}</span>
 <button class="mark ${on?'on':''}" data-id="${x.id}" aria-label="${on?'Удалить из избранного':'В избранное'}" aria-pressed="${on}">${icon('saved')}</button></div>
 <h3>${full?esc(x.title):`<button class="title" data-open="${x.id}">${esc(x.title)}</button>`}</h3>
 <small>${esc(x.source)}</small>
 ${full?`<p>${esc(x.text)}</p>`:''}
 ${Number.isFinite(score)?`<div class="match">Соответствие · ${score} из 100<progress max="100" value="${score}"></progress></div><p>${esc(x.reason||'GigaChat не предоставил обоснование.')}</p>
 ${quote?`<p><small>Цитата о мероприятии</small>«${esc(quote)}»</p>`:''}
 ${x.note && x.note.trim() !== 'Формальные требования неизвестны' ? `<small>${esc(x.note)}</small>` : ''}`:''}
 ${Number.isFinite(score)?`<div class="meta">${icon('date')} Дата проведения · ${esc(x.event_date||'Не указана')}</div>`:''}
 <div class="meta">${icon('clock')} Дедлайн · ${esc(x.deadline)}</div>
 <div class="row"><small>${esc(x.status)}</small>${/^https?:\/\//i.test(url)?`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${x.url?'Объявление':'Источник'} ${icon('link')}</a>`:'<small>Ссылка не указана</small>'}</div></div>`
}
const grid=items=>`<div class="grid">${items.map(x=>card(x)).join('')}</div>`
const noData=()=>busy||data.refreshing?loading():empty('catalog','Пока нет объявлений','Каталог обновится при следующем запросе после истечения часа.')
function home(){
 const s=data.stats
 return `<div class="hero"><h1>UniRadar</h1><p>Твой следующий шаг начинается здесь</p>
 ${action('start','Подобрать возможности для меня','picks')}</div>
 <div class="stats">${[['saved','В избранном',Object.keys(saved).length],['clock','Дедлайны за 7 дней',s.soon]].map(([i,t,n])=>`<a class="box" href="#${i==='clock'?'catalog':i}" ${i==='clock'?'data-act="soon"':''}><span class="symbol">${icon(i)}</span><div><b>${n??'—'}</b><small>${t}</small></div></a>`).join('')}</div>
 <div class="split"><div><div class="row"><h2>Актуальные возможности</h2><a href="#catalog">Все ${icon('arrow')}</a></div>
 ${data.items.length?data.items.slice(0,4).map(x=>card(x)).join(''):noData()}</div>
 <div><h2>Ближайшие дедлайны</h2><div class="box dates">${upcoming().slice(0,6).map(x=>`<button data-open="${x.id}"><strong>${x.deadline.slice(0,2)}<small>${new Date(x.due+'T12:00').toLocaleString('ru',{month:'short'})}</small></strong><span>${esc(x.title)}</span></button>`).join('')||'<p>Пока нет объявлений с точной датой подачи заявки.</p>'}</div></div></div>`
}
function catalog(){
 const select=(label,key)=>`<select aria-label="${label}"><option value="">${label}</option>${[...new Set(data.items.map(x=>x[key]).filter(Boolean))].sort().map(v=>`<option>${esc(v)}</option>`).join('')}</select>`
 return `<div class="filters"><input type="search" aria-label="Поиск по названию" placeholder="Поиск по названию">${select('Все источники','source')}${select('Все категории','category')}<select aria-label="Сортировка"><option value="">По умолчанию</option><option value="up">Сначала ближайшие</option><option value="down">Сначала поздние</option></select></div><div id="list"></div>`
}
function filterList(){
 const controls=[...$('.filters').children]
 controls.forEach((c,i)=>{c.value=filters[i];c.oninput=()=>{filters=controls.map(c=>c.value);show()}})
 function show(){
 const [q,s,c,d]=controls.map(el=>el.value)
 const items=data.items.filter(x=>x.title.toLowerCase().includes(q.trim().toLowerCase())&&(!s||s===x.source)&&(!c||c===x.category))
 if(d) items.sort((a,b)=>a.due&&b.due?a.due.localeCompare(b.due)*(d==='up'?1:-1):Number(!!b.due)-Number(!!a.due))
 $('#list').innerHTML=!data.items.length?noData():items.length?grid(items):empty('catalog','Ничего не найдено','Попробуйте другие параметры.',action('reset','Сбросить фильтры'))
 }
 show()
}
const activity='Виды деятельности'
const choices=['Конкурсы','Конференции','Стажировки','Образовательные программы','Гранты','Олимпиады','Хакатоны','Исследования','Волонтёрство']
const cleanTag=t=>t.trim().replace(/\s+/g,' ')
function uniqueTags(values){
 const seen=new Set()
 return values.map(cleanTag).filter(t=>{
  const key=t.toLowerCase()
  if(!key||seen.has(key))return false
  seen.add(key)
  return true
 })
}
function migrate(old){
 const next=Object.fromEntries(basics.map(k=>[k,old[k]??old[k.replace(' обучения','')]??'']))
 next[interests]=uniqueTags(old[interests]??[...(old['Научные интересы']||[]),...(old['Профессиональные интересы']||[])])
 next[activity]=choices.filter(v=>old[activity]?.includes(v))
 next[projects]=old[projects]||''
 return next
}
if(Object.keys(profile).length){
 profile=migrate(profile)
 save('profile',profile)
}
const ready=()=>profile[interests]?.length>=3&&profile[interests].length<=5&&profile[activity]?.length
function form(){
 return `<form class="box student">
 <div class="fields">${basics.map(k=>`<label>${k} <small>необязательно</small><input name="${k}" maxlength="180" value="${esc(profile[k])}"></label>`).join('')}</div>
 <div class="row"><label for="topic">${interests} <em>*</em></label><output id="count" aria-live="polite"></output></div>
 <small id="hint">Укажи от 3 до 5 тематик, которые тебе интересны</small>
 <div class="tags"></div>
 <div class="row"><input id="topic" aria-describedby="hint tagError" placeholder="Например, искусственный интеллект, социология, анализ данных"><button type="button" id="plus" class="outline" aria-label="Добавить интерес">+</button></div>
 <div class="invalid" id="tagError" role="alert"></div>
 <fieldset><legend>${activity} <em>*</em></legend>${choices.map(v=>`<label><input type="checkbox" name="category" value="${v}" ${profile[activity]?.includes(v)?'checked':''}>${v}</label>`).join('')}</fieldset>
 <div class="invalid" id="categoryError" role="alert"></div>
 <label for="project">${projects} <small>необязательно</small></label>
 <small id="description">Расскажи о своих курсовых, дипломных работах, исследованиях или проектах, с которыми ты хотел бы выступить на конференции или принять участие в конкурсе. Это поможет подобрать более релевантные возможности</small>
 <textarea id="project" aria-describedby="description" rows="3" maxlength="4000" placeholder="Например, я исследую применение больших языковых моделей для анализа социальных взаимодействий. У меня есть готовая курсовая работа и результаты исследования">${esc(profile[projects])}</textarea>
 <button class="primary" ${busy?'disabled':''}>Сохранить профиль и продолжить ${icon('arrow')}</button></form>`
}
function bindForm(){
 const form=$('.student'), input=$('#topic'), error=$('#tagError'), groupError=$('#categoryError')
 let tags=[...(profile[interests]||[])]
 function draw(){
  $('#count').textContent=tags.length+' из 5'
  $('.tags').innerHTML=tags.map(t=>`<button type="button" class="badge" aria-label="Удалить интерес ${esc(t)}">${esc(t)} ×</button>`).join('')
  document.querySelectorAll('.tags button').forEach((b,i)=>b.onclick=()=>{
   tags.splice(i,1);draw();input.focus()
  })
  error.textContent=tags.length>5?'Оставь не больше 5 интересов.':''
 }
 function add(){
  const parts=input.value.split(',').map(cleanTag).filter(Boolean)
  const next=uniqueTags([...tags,...parts])
  if(!parts.length)error.textContent='Введи интерес.'
  else if(parts.some(t=>t.length>180))error.textContent='Сократи каждую тему до 180 символов.'
  else if(next.length>5)error.textContent='Можно добавить не больше 5 интересов.'
  else if(next.length===tags.length)error.textContent='Этот интерес уже добавлен.'
  else {tags=next;input.value='';draw();input.focus();return true}
  input.focus()
  return false
 }
 draw()
 input.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();add()}}
 input.oninput=()=>error.textContent=''
 $('#plus').onclick=add
 form.querySelector('fieldset').onchange=()=>groupError.textContent=''
 form.onsubmit=e=>{
  e.preventDefault()
  const values=new FormData(form), selected=values.getAll('category')
  groupError.textContent=selected.length?'':'Выбери хотя бы один вид деятельности.'
  if(input.value.trim()&&!add())return
  if(tags.length<3||tags.length>5){
   error.textContent='Укажи от 3 до 5 разных интересов.'
   input.focus();return
  }
  if(!selected.length){form.querySelector('fieldset input').focus();return}
  profile=Object.fromEntries(basics.map(k=>[k,values.get(k).trim()]))
  profile[interests]=tags
  profile[activity]=selected
  profile[projects]=$('#project').value.trim()
  save('profile',profile);sessionStorage.removeItem('uni.job');results=null;toast('Профиль сохранён')
  location.hash='picks'
 }
}
const stages={
 refreshing:'Проверяем актуальность каталога',
 processing:'Обрабатываем объявления',
 analyzing:'Анализируем соответствие твоим интересам',
 assembling:'Формируем персональную подборку'
}
let stage='refreshing'
function updateStage(value){
 if(!Object.hasOwn(stages,value))return
 stage=value
 document.querySelectorAll('#steps li').forEach(li=>{
  li.classList.toggle('current',li.dataset.stage===stage)
  if(li.dataset.stage===stage)li.setAttribute('aria-current','step')
  else li.removeAttribute('aria-current')
 })
}
function picks(){
 return `<div class="box intro"><h2>Возможности по вашим интересам</h2><p>GigaChat получит данные профиля без имени и оценит подходящие объявления. Индекс показывает соответствие интересам и проектам. Он не прогнозирует успех заявки.</p>
 ${!ready()?action('edit','Заполнить профиль','profile'):action('analyze',busy==='analyze'?'Подбираем…':pendingJob()?'Проверить готовность':'Подобрать возможности','picks')}</div>
 <div class="box score-filter">
 <div class="row"><label for="threshold">Минимальный балл соответствия</label><output id="thresholdValue" for="threshold">${threshold}</output></div>
 <input id="threshold" type="range" min="0" max="100" step="1" value="${threshold}">
 <div class="row"><small>0</small><small>100</small></div>
 </div>
 <div id="matches"></div>`
}
const selectionMessages={
 no_activity:'Нет мероприятий выбранного вида деятельности.',
 no_candidates:'По твоим темам не найдено кандидатов для анализа.',
 analysis_failed:'GigaChat не смог обработать объявления. Повтори запрос позже.',
 no_valid_scores:'Не получено ни одной валидной оценки GigaChat.',
 unavailable:'Все мероприятия недоступны для участия.',
 partial_unavailable:'Все проверенные мероприятия недоступны. Остальные не удалось оценить.'
}
let pendingCounts=null
function bindScore(){
 const slider=$('#threshold')
 function show(){
  $('#thresholdValue').textContent=threshold
  const target=$('#matches')
  if(busy==='analyze'){
   target.innerHTML='<ol class="box" id="steps">'+Object.entries(stages).map(([id,t])=>`<li data-stage="${id}">${t}</li>`).join('')+'</ol>'+loading()
   updateStage(stage)
   return
  }
  if(!results)return
  const scored=results.recommendations.filter(x=>Number.isFinite(x.relevance)&&x.relevance>=0&&x.relevance<=100)
  const matches=scored.filter(x=>x.relevance>=threshold).sort((a,b)=>b.relevance-a.relevance)
  const received=scored.length+results.unscored.length
  pendingCounts=new URLSearchParams({received,scored:scored.length,threshold,shown:matches.length})
  console.info('[UniRadar] Получено:',received,'с оценкой:',scored.length,'порог:',threshold,'показано:',matches.length)
  const message=scored.length&&threshold>0?'Попробуй снизить минимальный балл соответствия':
   selectionMessages[results.state]||selectionMessages.no_valid_scores
  target.innerHTML=`<h2 aria-live="polite">Найдено возможностей · ${matches.length}</h2>
   ${results.warnings.length?'<p>'+esc(results.warnings.join(' '))+'</p>':''}
   ${matches.length?grid(matches):empty('picks',message,'')}`
 }
 slider.oninput=()=>{
  threshold=Number(slider.value)
  save('threshold',threshold)
  show()
 }
 show()
}
function sources(){
 return `<div class="box">${data.sources.map(x=>`<div class="source"><b>${esc(x.name)}</b><small>${x.status}</small><strong>${x.count}</strong></div>`).join('')||'<p>Данные об источниках появятся после загрузки каталога.</p>'}</div>`
}
function renderHeader(){
 const p=page()
 $('nav').innerHTML=Object.entries(pages).map(([key,label])=>`<a href="#${key}" class="${p===key?'active':''}">${icon(key)}${label}</a>`).join('')
 $('header').innerHTML=`<h2>${pages[p]}</h2>${['home','sources','catalog','picks'].includes(p)?`${p==='sources'?refresh():`<small>${stamp()}</small>`}`:''}<a href="#profile" class="avatar">${esc(profile['Имя']?.[0]?.toUpperCase()||'')||icon('profile')}</a>`
 $('#warning').textContent=[error,data.warning?'Не удалось обновить каталог через Nodul. '+(data.updated?'Показан кэш. '+stamp():'Нет сохранённых данных.'):''].filter(Boolean).join(' ')
 $('header').classList.toggle('refreshing',!!data.refreshing)
 if(data.refreshing&&!$('header [data-act="refresh"]'))$('header h2').insertAdjacentHTML('afterend','<small class="sync">Обновляем каталог…</small>')
}
function render(){
 const p=page()
 renderHeader()
 $('section').innerHTML=({home,catalog,picks,profile:form,sources,saved:()=>Object.keys(saved).length?grid(Object.keys(saved).map(find)):empty('saved','Здесь появится ваше избранное','Нажмите на закладку в карточке, чтобы вернуться к объявлению позже.','<a href="#catalog">Перейти в каталог →</a>')})[p]()
 if(p==='catalog')filterList()
 if(p==='profile')bindForm()
 if(p==='picks')bindScore()
}
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const pendingJob=()=>sessionStorage.getItem('uni.job')
class ConnectionError extends Error {}

async function readJSON(url, options={}){
 const controller=new AbortController()
 const timeout=setTimeout(()=>controller.abort(),15000)
 let response,text
 try{
  response=await fetch(url,{...options,cache:'no-store',signal:controller.signal})
  text=await response.text()
 }catch{
  throw new ConnectionError('Сервер не отвечает. Проверь, запущен ли UniRadar в терминале.')
 }finally{clearTimeout(timeout)}
 let json
 try{json=JSON.parse(text)}
 catch{throw Error('Сервер вернул ответ в неожиданном формате (HTTP '+response.status+').')}
 if(!response.ok){
  const e=new Error(typeof json?.detail==='string'?json.detail:'Ошибка сервера (HTTP '+response.status+').')
  e.status=response.status
  throw e
 }
 return json
}

async function loadSelection(){
 const previous=pendingJob()
 const id=previous||crypto.randomUUID()
 const body={...profile}
 delete body['Имя']
 let start=!previous, failures=0
 if(start)sessionStorage.setItem('uni.job',id)
 while(true){
  let reply
  try{
   reply=start?await readJSON('/api/recommendations/'+id,{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
   }):await readJSON('/api/recommendations/'+id)
  }catch(e){
   if(e instanceof ConnectionError){
    if(++failures>5)throw new ConnectionError('Связь прервалась. Нажми «Проверить готовность», чтобы получить результат без нового анализа.')
    error='Восстанавливаем связь с сервером…'
    renderHeader()
    await pause(1500)
    continue
   }
   if(e.status)sessionStorage.removeItem('uni.job')
   if(start&&[404,405].includes(e.status))throw Error('Запущена старая версия сервера. Перезапусти UniRadar в терминале.')
   throw e
  }
  if(error){error='';renderHeader()}
  failures=0
  start=false
  if(reply?.status==='failed'){
   sessionStorage.removeItem('uni.job')
   throw Error(reply.detail||'Не удалось сформировать подборку.')
  }
  if(reply?.status==='running'||reply?.status==='accepted'){
   if(reply.stage)updateStage(reply.stage)
   await pause(1000)
   continue
  }
  const value=reply?.status==='done'?reply.result:reply
  if(!Array.isArray(value?.recommendations)||!Array.isArray(value?.unscored)){
   sessionStorage.removeItem('uni.job')
   throw Error('Сервер не вернул списки мероприятий. Перезапусти UniRadar и обнови страницу.')
  }
  updateStage('assembling')
  sessionStorage.removeItem('uni.job')
  return {...value,warnings:Array.isArray(value.warnings)?value.warnings.filter(w=>w!=='Часть пакетов или записей не имеет валидного анализа GigaChat.'&&!w.startsWith('Есть мероприятия без оценки ИИ')&&!w.startsWith('Резервный локальный поиск:')):[]}
 }
}

async function request(name){
 if(busy)return
 if(name==='analyze'&&!ready()){location.hash='profile';return}
 busy=name;error=''
 const ai=name==='analyze'
 if(ai){stage='refreshing';results=null;clearTimeout(watchTimer);watchTimer=setTimeout(watchCatalog,350)}
 render()
 try{
  if(ai){
   results=await loadSelection()
   if(results.recommendations.length)toast('Анализ завершён')
  }else{
   data=await readJSON('/api/opportunities')
  }
 }catch(e){
  error=e instanceof TypeError?'Ошибка обработки данных в браузере. Обнови страницу.':e.message
  console.error('[UniRadar]',name,e.name,e.status||'')
 }finally{
  busy=''
  if(page()!=='profile')render()
  else $('form .primary').disabled=false
  if(ai)checkCatalog()
 }
}
document.onclick=e=>{
 const b=e.target.closest('button,a')
 if(!b)return
 const {act,id,open}=b.dataset
 if(open){$('article').innerHTML=card(find(open),true);$('dialog').showModal()}
 if(b.id==='close')$('dialog').close()
 if(id){
 if(saved[id]){delete saved[id];toast('Удалено из избранного')}
 else{saved[id]=find(id);toast('Добавлено в избранное')}
 save('saved',saved)
 b.classList.toggle('on');b.setAttribute('aria-pressed',!!saved[id]);b.setAttribute('aria-label',saved[id]?'Удалить из избранного':'В избранное')
 render()
 }
 if(act==='reset'||act==='soon'){filters=['','','',act==='soon'?'up':''];render()}
 if(act==='refresh')manualRefresh()
 if(act==='analyze')request(act)
 if(act==='start'&&ready()){
  location.hash='picks'
  request('analyze')
 }else if(act==='start'||act==='edit')location.hash='profile'
}
window.onhashchange=()=>{$('dialog').close();window.scrollTo(0,0);render()}
let manual=false, checking=false
function updateView(changed){
 if(changed&&['catalog','home','sources','picks'].includes(page()))render()
 else renderHeader()
}
async function manualRefresh(){
 if(manual||data.refreshing||busy)return
 manual=true;data.refreshing=true;error=''
 updateView(!data.items.length)
 try{
  const r=await fetch('/api/refresh',{method:'POST'})
  if(!r.ok)throw Error()
  data=await r.json()
  if(!data.warning)toast('Каталог обновлён')
 }catch{error='Не удалось запустить обновление каталога.'}
 finally{manual=false;data.refreshing=false;updateView(true)}
}
async function checkCatalog(){
 if(checking||manual||busy==='opportunities')return
 checking=true
 try{
  const counts=pendingCounts
  const r=await fetch('/api/catalog-status'+(counts?'?'+counts:''),{cache:'no-store'})
  if(r.ok&&pendingCounts===counts)pendingCounts=null
  if(!r.ok||manual)return
  const state=await r.json()
  if(busy==='analyze')updateStage(state.stage)
  const changed=state.updated!==data.updated||state.warning!==data.warning
  if(changed){
   const response=await fetch('/api/opportunities',{cache:'no-store'})
   if(!response.ok||manual)return
   data=await response.json()
   updateView(true)
  }else if(state.refreshing!==data.refreshing){
   data.refreshing=state.refreshing
   updateView(!data.items.length)
  }
 }catch{/* Keep the current view during a temporary local disconnect. */}
 finally{checking=false}
}
let watchTimer
async function watchCatalog(){
 await checkCatalog()
 clearTimeout(watchTimer)
 watchTimer=setTimeout(watchCatalog,busy==='analyze'?700:data.refreshing?1500:5000)
}
request('opportunities').then(()=>{
 watchCatalog()
 if(pendingJob()&&ready())request('analyze')
})
