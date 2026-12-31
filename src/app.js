import {gunzipSync,strFromU8} from 'fflate';
import {epub,epubPreview,readFile,dictionary,normalize,candidates} from './files';
import {createWsd} from './wsd';
import {orderSenses} from './senses';
import {suggest} from './spelling';
const $=id=>document.getElementById(id);
const icon=id=>assets.icons[id]||'';
for(const node of document.querySelectorAll('[data-icon]'))node.innerHTML=icon(node.dataset.icon);
let timer;
function toast(message){$('toast').textContent=message;$('toast').hidden=false;clearTimeout(timer);timer=setTimeout(()=>$('toast').hidden=true,4500)}
function error(e){console.error(e);toast(e.message||String(e))}
function load(key,fallback){try{return JSON.parse(localStorage.getItem(key))||fallback}catch{return fallback}}
function save(key,value){try{localStorage.setItem(key,JSON.stringify(value))}catch{toast('Storage is full. Changes may not be saved.')}}
const settings=Object.assign({size:20,dark:true,font:'Text',spacing:1.78},load('settings',{}));
if(settings.theme){settings.dark=settings.theme==='dark';delete settings.theme}
let state=load('positions',{}),marks=load('bookmarks',{}),book,id='sample-alice',chapter=0,tab='contents',builtIn,custom=[],selectionTimer,lookupToken=0;
let database;
const db=new Promise(resolve=>{
  if(!window.indexedDB)return resolve(null);
  const req=indexedDB.open('epub-reader',3);
  req.onupgradeneeded=()=>{const d=req.result;if(!d.objectStoreNames.contains('books'))d.createObjectStore('books',{keyPath:'id'});if(!d.objectStoreNames.contains('dictionaries'))d.createObjectStore('dictionaries',{keyPath:'id'});if(!d.objectStoreNames.contains('folders'))d.createObjectStore('folders',{keyPath:'id'});if(!d.objectStoreNames.contains('models'))d.createObjectStore('models',{keyPath:'id'})};
  // Another tab still holding an older database open can block the upgrade: fall back to session-only reading instead of hanging.
  req.onblocked=()=>resolve(null);
  req.onsuccess=()=>{database=req.result;database.onversionchange=()=>{try{database.close()}catch(e){}database=null};resolve(database)};
  req.onerror=()=>resolve(null);
  setTimeout(()=>resolve(null),3000);
});
async function store(table,method,value){
  const conn=await db;if(!conn)throw Error('This browser cannot save files. You can still read them for this session.');
  return new Promise((resolve,reject)=>{
    const tx=conn.transaction(table,(method==='getAll'||method==='get')?'readonly':'readwrite');
    const req=tx.objectStore(table)[method](...(value===undefined?[]:[value]));
    tx.oncomplete=()=>resolve(req.result);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error('Storage unavailable.'));
  });
}
// Optional on-device word-sense model (downloaded only on request; see wsd.js).
const wsd=createWsd({store,assets:assets.wsd,onChange:()=>wsdChanged()});
const lookupCache=new Map();
function apply(){
  document.body.classList.toggle('dark',settings.dark);document.body.classList.remove('white');
  $('darkMode').setAttribute('aria-checked',String(!!settings.dark));
  $('page').style.fontSize=Math.max(14,Math.min(32,settings.size))+'px';$('page').style.fontFamily=settings.font+',Georgia,serif';$('page').style.lineHeight=settings.spacing;
  save('settings',settings);
  const color=settings.dark?'#000000':'#ffffff';
  $('themeColor').content=color;
  if(window.AndroidLibrary&&window.AndroidLibrary.setPageColor)try{window.AndroidLibrary.setPageColor(color)}catch(e){}
}
$('darkMode').onclick=()=>{settings.dark=!settings.dark;apply()};
apply();
// Full-screen reading everywhere (desktop browser, phone browser and the Android app): the reading bars
// (header with the page number and the progress footer) start hidden and are toggled by clicking/tapping
// an empty part of the page. On wide screens the contents sidebar belongs to the same controls layer.
let chromeHidden=true,sideWanted=innerWidth>900;
function applyChrome(){
  document.body.classList.add('autohide');
  document.body.classList.toggle('chrome-hidden',chromeHidden);
  if(innerWidth>900)document.body.classList.toggle('expanded',!chromeHidden&&sideWanted);
}
function setChrome(hidden){
  chromeHidden=hidden;
  if(hidden&&innerWidth<=900)document.body.classList.remove('expanded');
  applyChrome();
}
function toggleChrome(){setChrome(!chromeHidden)}
applyChrome();window.addEventListener('resize',applyChrome);
// Enable the slide/fade transitions only after the first paint, so the page never animates on load.
requestAnimationFrame(()=>requestAnimationFrame(()=>document.body.classList.add('anim')));
$('panel').onclick=()=>{if(innerWidth>900)sideWanted=!document.body.classList.contains('expanded');document.body.classList.toggle('expanded')};
$('shade').onclick=()=>document.body.classList.remove('expanded');
function button(label,fn,cls=''){
  const b=document.createElement('button');b.textContent=label;b.onclick=fn;b.className=cls;return b;
}
function para(value,parent=$('controls')){const p=document.createElement('p');p.textContent=value;parent.appendChild(p);return p}
let libraryRefresh=null;
function modal(title){
  hideMeaning();libraryRefresh=null;$('overlay').hidden=false;$('dialog').querySelector('h2').textContent=title;$('controls').textContent='';$('close').focus();return $('controls');
}
function close(){if(!$('overlay').hidden){$('overlay').hidden=true;$('page').focus({preventScroll:true})}}
$('close').onclick=close;$('overlay').onclick=e=>{if(e.target===$('overlay'))close()};
$('dialog').onkeydown=e=>{
  if(e.key!=='Tab')return;
  const items=Array.from($('dialog').querySelectorAll('button,input,select,a[href]')).filter(n=>!n.disabled);
  if(!items.length)return;
  const first=items[0],last=items[items.length-1];
  if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus()}
  else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}
};
function row(label,buttons){const r=document.createElement('div');r.className='row';const span=document.createElement('span');span.textContent=label;r.appendChild(span);for(const b of buttons)r.appendChild(b);$('controls').appendChild(r);return r}
$('appearance').onclick=()=>{
  modal('Make yourself at home');
  para('A little space, a comfortable typeface, and a page that feels right.');
  const value=document.createElement('b');value.textContent=settings.size;
  row('Text size',[button('−',()=>{settings.size=Math.max(14,settings.size-1);value.textContent=settings.size;apply()}),value,button('+',()=>{settings.size=Math.min(32,settings.size+1);value.textContent=settings.size;apply()})]);
  row('Typeface',['Text','Heading','UI'].map((f,i)=>button(['Serif','Book','Sans'][i],()=>{settings.font=f;apply()})));
  row('Line spacing',[button('Compact',()=>{settings.spacing=1.5;apply()}),button('Airy',()=>{settings.spacing=1.85;apply()})]);
  const dictionarySettings=button('Dictionary settings',dictionaryPanel,'wide');
  dictionarySettings.id='dictionary';
  $('controls').appendChild(dictionarySettings);
};
function sample(){
  return {title:'Alice’s Adventures in Wonderland',author:'Lewis Carroll',chapters:assets.alice,
    render(i){
      const fragment=document.createDocumentFragment(),label=document.createElement('div'),heading=document.createElement('h1');
      label.className='number';label.textContent='Chapter '+(i+1);heading.textContent=assets.alice[i].title;
      fragment.appendChild(label);fragment.appendChild(heading);
      assets.alice[i].paras.forEach((text,n)=>{
        const p=document.createElement('p');p.textContent=text.replace(/_([^_]+)_/g,'$1');if(!n)p.className='lead';
        if(i===0&&n===1){const img=new Image();img.src=assets.rabbit;img.className='rabbit';img.alt='The White Rabbit with his pocket watch';p.insertBefore(img,p.firstChild)}
        fragment.appendChild(p);
      });return fragment;
    },dispose(){}
  };
}
function updateProgress(){
  if(!book)return;
  const s=$('scroll'),ratio=s.scrollTop/Math.max(1,s.scrollHeight-s.clientHeight);
  const pc=Math.min(1,(chapter+ratio)/book.chapters.length);
  $('progress').value=Math.round(pc*1000);$('percent').textContent=Math.round(pc*100)+'%';
  $('chapter').textContent=(chapter+1)+' / '+book.chapters.length;
  state[id]={chapter,ratio,top:s.scrollTop,width:s.clientWidth};
}
let positionTimer,chapterView=0;
function saveReadingPosition(){
  clearTimeout(positionTimer);updateProgress();save('positions',state);
}
$('scroll').onscroll=()=>{hideMeaning();updateProgress();clearTimeout(positionTimer);positionTimer=setTimeout(saveReadingPosition,150)};
function showChapter(index,ratio=0,anchor='',position=null){
  if(!book||index<0||index>=book.chapters.length)return;
  const view=++chapterView,scroll=$('scroll');
  hideMeaning();setChrome(true);chapter=index;$('page').textContent='';$('page').appendChild(book.render(index));scroll.scrollTop=0;
  if(innerWidth<=900)document.body.classList.remove('expanded');
  let restoredTop=scroll.scrollTop;
  const restore=()=>{
    if(view!==chapterView||Math.abs(scroll.scrollTop-restoredTop)>2)return;
    if(anchor){const node=Array.from($('page').querySelectorAll('[data-anchor]')).find(n=>n.dataset.anchor===anchor);if(node)node.scrollIntoView()}
    else if(position&&Number.isFinite(position.top)&&position.width===scroll.clientWidth)scroll.scrollTop=position.top;
    else scroll.scrollTop=Math.max(0,ratio)*(scroll.scrollHeight-scroll.clientHeight);
    restoredTop=scroll.scrollTop;
    saveReadingPosition();
  };
  restore();
  requestAnimationFrame(restore);
  if(ratio>0&&document.fonts)document.fonts.ready.then(restore);
  for(const image of $('page').querySelectorAll('img'))image.addEventListener('load',restore,{once:true});
  $('prev').disabled=!index;$('next').disabled=index===book.chapters.length-1;
  updateBookmark();contents();
}
function openBook(next,key,remember=true){
  if(book){saveReadingPosition();book.dispose()}
  book=next;id=key;if(remember)save('last-book',key);
  $('title').textContent=book.title;$('author').textContent=book.author;$('running').textContent=book.title;
  $('cover').textContent='';
  if(book.cover){const image=new Image();image.src=book.cover;image.alt='Book cover';$('cover').appendChild(image)}else $('cover').innerHTML=icon('book-open');
  const pos=state[key]||{};tab='contents';showChapter(Math.min(pos.chapter||0,book.chapters.length-1),pos.ratio||0,'',pos);
}
function contents(){
  $('contents').classList.toggle('active',tab==='contents');$('marks').classList.toggle('active',tab==='marks');$('chapters').textContent='';
  if(tab==='contents')book.chapters.forEach((ch,i)=>{
    const b=button('',()=>showChapter(i),'chapter'+(i===chapter?' active':''));const n=document.createElement('b'),label=document.createElement('span');n.textContent=(i<9?'0':'')+(i+1);label.textContent=ch.title;b.appendChild(n);b.appendChild(label);$('chapters').appendChild(b);
  });
  else {
    for(const mark of marks[id]||[]){
      const b=button('',()=>showChapter(mark.chapter,mark.ratio));b.textContent=book.chapters[mark.chapter].title+' · '+Math.round(mark.ratio*100)+'%';$('chapters').appendChild(b);
    }
    if(!(marks[id]||[]).length)para('Keep a place worth coming back to. Use the bookmark icon to save your position.',$('chapters'));
  }
}
$('contents').onclick=()=>{tab='contents';contents()};$('marks').onclick=()=>{tab='marks';contents()};
$('prev').onclick=()=>showChapter(chapter-1);$('next').onclick=()=>showChapter(chapter+1);
$('progress').onchange=()=>{const pos=Math.min(.999999,$('progress').value/1000)*book.chapters.length;showChapter(Math.floor(pos),pos%1)};
function updateBookmark(){const exists=(marks[id]||[]).some(m=>m.chapter===chapter);$('bookmark').innerHTML=icon(exists?'book-marked':'bookmark');$('bookmark').classList.toggle('active',exists)}
$('bookmark').onclick=()=>{
  updateProgress();const items=marks[id]||(marks[id]=[]),idx=items.findIndex(m=>m.chapter===chapter);
  if(idx!==-1){items.splice(idx,1);toast('Bookmark removed')}else{items.push({...state[id]});toast('Place saved')}
  save('bookmarks',marks);updateBookmark();contents();
};
$('page').onclick=e=>{
  const a=e.target.closest('a');
  if(a){if(a.dataset.chapter!==undefined){e.preventDefault();showChapter(Number(a.dataset.chapter),0,a.dataset.hash)}return}
};
$('open').onclick=()=>$('epub').click();
async function importBook(file){
  if(!/\.epub$/i.test(file.name)&&file.type!=='application/epub+zip')throw Error('Please choose an EPUB file.');
  if(file.size>100*1024*1024)throw Error('Please choose an EPUB under 100 MB.');
  toast('Opening '+file.name+'…');const bytes=await readFile(file),next=epub(bytes,file.name);
  const key='book-'+Date.now()+'-'+Math.random().toString(36).slice(2,7);
  openBook(next,key);
  try{await store('books','put',{id:key,title:next.title,author:next.author,bytes});toast('Added to your library. Ready offline.')}catch(e){toast('Book opened. '+e.message)}
}
$('epub').onchange=async e=>{
  const files=[...e.target.files];e.target.value='';
  if(!files.length)return;
  let added=0;
  for(const file of files){
    try{await importBook(file);added++}catch(err){error(err)}
  }
  if(files.length>1&&added)toast('Added '+added+(added===1?' book':' books')+' to your library.');
};
document.body.ondragover=e=>e.preventDefault();document.body.ondrop=e=>{e.preventDefault();const file=e.dataTransfer.files[0];if(file)importBook(file).catch(error)};
function formatSize(n){return n>=1048576?(n/1048576).toFixed(1)+' MB':Math.max(1,Math.round(n/1024))+' KB'}
const MAX_BOOK=100*1024*1024;
const phoneBookKey=item=>'phone:'+item.path;
function readPhoneBook(path){return fetch('https://phone-books.local/book?path='+encodeURIComponent(path)).then(r=>{if(!r.ok)throw Error('Could not read this file from the phone.');return r.arrayBuffer()}).then(b=>{if(b.byteLength>MAX_BOOK)throw Error('Please choose an EPUB under 100 MB.');return new Uint8Array(b)})}
async function openPhoneBook(item){
  try{
    if(item.size>MAX_BOOK)throw Error('Please choose an EPUB under 100 MB.');
    toast('Opening '+item.name+'…');
    const bytes=await readPhoneBook(item.path),next=epub(bytes,item.name||item.title||'book.epub');
    save('last-phone',{path:item.path,name:item.name||item.title||'book.epub'});
    openBook(next,phoneBookKey(item));close();
  }catch(e){error(e)}
}
function renderPhoneBooks(list){
  const api=window.AndroidLibrary;if(!api||!document.body.contains(list))return;
  libraryRefresh=()=>{if(document.body.contains(list))renderPhoneBooks(list)};
  list.textContent='';
  if(!api.granted()){
    list.appendChild(para('Allow file access to see EPUB files saved on this phone.',list));
    list.appendChild(button('Allow access',()=>api.requestAccess(),'primary wide'));
    return;
  }
  list.appendChild(para('Looking for EPUB files…',list));
  try{api.listBooks()}catch(e){window.__phoneBooksError(String(e&&e.message||e))}
}
const phonePreviews=new Map();
function fillPhonePreviews(list,cards){
  const waiting=[];
  let loading=false;
  async function next(){
    if(loading||!list.isConnected)return;
    loading=true;
    try{
      while(list.isConnected&&waiting.length){
        const entry=waiting.shift();
        const item=entry.item,card=entry.card;
        if(!card.isConnected||item.size>MAX_BOOK)continue;
        const key=item.path+'\n'+item.modified+'\n'+item.size;
        let preview=phonePreviews.get(key);
        if(!preview){
          try{preview=await epubPreview(await readPhoneBook(item.path),item.title||item.name)}catch(e){preview={}}
          if(phonePreviews.size>=60)phonePreviews.delete(phonePreviews.keys().next().value);
          phonePreviews.set(key,preview);
        }
        if(card.isConnected)entry.show(preview);
      }
    }finally{loading=false}
  }
  if(typeof IntersectionObserver!=='function'){
    waiting.push(...cards);next();return;
  }
  const pending=new Map(cards.map(entry=>[entry.card,entry]));
  const observer=new IntersectionObserver(entries=>{
    if(!list.isConnected){observer.disconnect();return}
    for(const entry of entries){
      const card=pending.get(entry.target);
      if(!card||!entry.isIntersecting)continue;
      observer.unobserve(entry.target);pending.delete(entry.target);waiting.push(card);
    }
    if(!pending.size)observer.disconnect();
    next();
  },{root:$('controls')});
  for(const entry of cards)observer.observe(entry.card);
}
function positionLabel(key){
  const pos=state[key];
  return pos&&(pos.chapter||pos.ratio>0)?'Resume · Section '+(pos.chapter+1):'Start reading';
}
// Books panel sources: a folder of EPUBs on this PC (File System Access API) and EPUBs on this phone (Android bridge).
const FS_FOLDER=typeof window.showDirectoryPicker==='function';
let pcFolder=null;
async function folderState(handle,request){
  if(!handle||typeof handle.queryPermission!=='function')return 'denied';
  const opts={mode:'read'};
  let state=await handle.queryPermission(opts);
  if(state!=='granted'&&request)state=await handle.requestPermission(opts);
  return state;
}
function listPcBooks(handle,depth=0,prefix='',out=[],deadline=Date.now()+5000){
  if(!handle||depth>2||out.length>=300||Date.now()>deadline||typeof handle.values!=='function')return Promise.resolve(out);
  let it;try{it=handle.values()}catch(e){return Promise.resolve(out)}
  const step=()=>it.next().then(res=>{
    if(res.done||out.length>=300||Date.now()>deadline)return out;
    const entry=res.value;
    if(!entry||!entry.name||entry.name.startsWith('.'))return step();
    if(entry.kind==='file'&&/\.epub$/i.test(entry.name)){
      return Promise.resolve().then(()=>entry.getFile()).then(f=>{out.push({name:entry.name,rel:prefix+entry.name,size:(f&&f.size)||0})},()=>{out.push({name:entry.name,rel:prefix+entry.name,size:0})}).then(step);
    }
    if(entry.kind==='directory'&&depth<2)return listPcBooks(entry,depth+1,prefix+entry.name+'/',out,deadline).then(step);
    return step();
  },()=>out);
  return step();
}
async function pcFile(rel){
  if(!/\.epub$/i.test(rel))throw Error('Please choose an EPUB file.');
  const parts=rel.split('/').filter(Boolean),name=parts.pop();let dir=pcFolder.handle;
  for(const part of parts)dir=await dir.getDirectoryHandle(part);
  const fh=await dir.getFileHandle(name),file=await fh.getFile();
  if(file.size>MAX_BOOK)throw Error('Please choose an EPUB under 100 MB.');
  return {bytes:new Uint8Array(await file.arrayBuffer()),name:file.name};
}
async function openPcBook(item){
  try{
    if(item.size>MAX_BOOK)throw Error('Please choose an EPUB under 100 MB.');
    toast('Opening '+item.name+'…');
    const f=await pcFile(item.rel),next=epub(f.bytes,f.name);
    save('last-pc',{rel:item.rel});
    openBook(next,'pc:'+pcFolder.handle.name+'/'+item.rel);close();toast('Opened from this PC.');
  }catch(e){error(e)}
}
async function choosePcFolder(box){
  try{
    const handle=await window.showDirectoryPicker({id:'epub-reader-books',mode:'read'});
    pcFolder={id:'pc-books',handle};
    try{await store('folders','put',pcFolder)}catch(e){}
    renderPcBooks(box);
  }catch(e){if(!e||e.name!=='AbortError')error(e)}
}
let pcRun=0;
function renderPcBooks(box){
  if(!document.body.contains(box))return;
  const my=++pcRun;
  box.textContent='';
  if(!FS_FOLDER){box.appendChild(para('Use Open EPUB files below to choose books from this PC.',box));return}
  if(!pcFolder){
    box.appendChild(para('Choose a folder of EPUB files on this PC to list them here.',box));
    box.appendChild(button('Choose books folder',()=>choosePcFolder(box),'wide'));
    return;
  }
  const folder=pcFolder;
  const line=document.createElement('div');line.className='folder-line';
  const label=document.createElement('span');label.textContent=folder.handle.name;line.appendChild(label);
  line.appendChild(button('Refresh',()=>renderPcBooks(box)));
  line.appendChild(button('Change',()=>choosePcFolder(box)));
  const run=async()=>{
    let state='denied';try{state=await folderState(folder.handle,false)}catch(e){}
    if(my!==pcRun||!document.body.contains(box))return;
    box.textContent='';box.appendChild(line);
    if(state!=='granted'){
      box.appendChild(para('Allow access to “'+folder.handle.name+'” to list its EPUB files.',box));
      box.appendChild(button('Allow access',async()=>{try{if(await folderState(folder.handle,true)==='granted')renderPcBooks(box)}catch(e){error(e)}},'primary wide'));
      return;
    }
    box.appendChild(para('Looking for EPUB files…',box));
    const items=await listPcBooks(folder.handle);
    if(my!==pcRun||!document.body.contains(box))return;
    box.textContent='';box.appendChild(line);
    if(!items.length){box.appendChild(para('No EPUB files found in this folder.',box));return}
    for(const item of items){
      const b=button('',()=>openPcBook(item));
      const title=document.createElement('b');title.textContent=item.name.replace(/\.epub$/i,'');
      const info=document.createElement('small');info.textContent=[item.rel.indexOf('/')>=0?item.rel.slice(0,item.rel.lastIndexOf('/')):folder.handle.name,item.size?formatSize(item.size):''].filter(Boolean).join(' · ');
      b.appendChild(title);b.appendChild(info);box.appendChild(b);
    }
  };
  box.appendChild(para('Checking folder access…',box));
  run();
}
function libraryPanel(){
  saveReadingPosition();
  modal(window.AndroidLibrary?'Library':'Books');para('Your books stay on this device.');
  const last=load('last-book','sample-alice');
  if(window.AndroidLibrary&&last!=='sample-alice'){
    const resume=button('Continue reading',async()=>{
      if(id===last){close();return}
      if(last.startsWith('phone:')){
        const info=load('last-phone',null);
        if(!window.AndroidLibrary.granted()){toast('Allow file access to continue this book.');return}
        if(info&&'phone:'+info.path===last){await openPhoneBook(info);return}
      }else{
        try{
          const item=await store('books','get',last);
          if(item&&(!item.format||item.format==='epub')){openBook(epub(item.bytes,item.title),item.id);close();return}
        }catch(e){error(e);return}
      }
      toast('Book unavailable. Choose an EPUB from your library.');
    },'primary');
    $('controls').appendChild(resume);
  }
  $('controls').appendChild(button('Alice’s Adventures in Wonderland',()=>{openBook(sample(),'sample-alice');close()},'wide'));
  const imported=document.createElement('div');$('controls').appendChild(imported);
  store('books','getAll').then(entries=>{
    if(!document.body.contains(imported))return;
    for(const item of entries){
       if(item.format&&item.format!=='epub')continue;
      const r=document.createElement('div');r.className='row';const span=document.createElement('span');span.textContent=item.title;r.appendChild(span);
      r.appendChild(button('Read',()=>{try{openBook(epub(item.bytes,item.title),item.id);close()}catch(e){error(e)}}));
      r.appendChild(button('Remove',async()=>{
        modal('Remove this book?');para('Remove “'+item.title+'” from the library on this device?');
        $('controls').appendChild(button('Remove',async()=>{await store('books','delete',item.id);if(id===item.id)openBook(sample(),'sample-alice');delete state[item.id];delete marks[item.id];save('positions',state);save('bookmarks',marks);libraryPanel()},'primary'));
        $('controls').appendChild(button('Cancel',libraryPanel,'wide'));
      }));
      imported.appendChild(r);
    }
  }).catch(e=>{if(document.body.contains(imported))para(e.message,imported)});
  const addSection=(title,cls,refresh)=>{
    const head=document.createElement('div');head.className='section-head';
    const h=document.createElement('h3');h.textContent=title;head.appendChild(h);
    const list=document.createElement('div');list.className='results '+cls;
    if(refresh)head.appendChild(button('Refresh',refresh));
    $('controls').appendChild(head);$('controls').appendChild(list);
    return list;
  };
  if(window.AndroidLibrary){
    const list=addSection('On this phone','phone-books',()=>renderPhoneBooks(list));
    renderPhoneBooks(list);
  }else if(FS_FOLDER){
    const list=addSection('On this PC','pc-books');
    renderPcBooks(list);
  }
  $('controls').appendChild(button('Open EPUB files',()=>{close();$('epub').click()},'primary'));
}
$('library').onclick=libraryPanel;
window.__phoneBooks=function(json){
  let items=[];try{items=typeof json==='string'?JSON.parse(json):json}catch(e){}
  const list=document.querySelector('#controls .phone-books');if(!list)return;
  list.textContent='';
  if(!items||!items.length){list.appendChild(para('No EPUB files found. Save an EPUB in Downloads or Books, then tap Refresh.',list));return}
  const shelf=document.createElement('div');shelf.className='phone-shelf';list.appendChild(shelf);
  const cards=items.map(item=>{
    const card=button('',()=>openPhoneBook(item),'phone-book');
    const thumb=document.createElement('span');thumb.className='phone-cover';thumb.innerHTML=icon('book-open');
    const title=document.createElement('b');title.textContent=item.title||item.name||'Book';
    const author=document.createElement('small');author.textContent=item.folder||'Internal storage';
    const status=document.createElement('small');status.textContent=positionLabel(phoneBookKey(item));
    card.appendChild(thumb);card.appendChild(title);card.appendChild(author);card.appendChild(status);shelf.appendChild(card);
    return {item,card,show(preview){
      if(preview.title)title.textContent=preview.title;
      if(preview.author)author.textContent=preview.author;
      if(preview.cover){const image=new Image();image.alt='';image.src=preview.cover;thumb.textContent='';thumb.appendChild(image)}
    }};
  });
  fillPhonePreviews(list,cards);
};
window.__phoneBooksError=function(message){
  const list=document.querySelector('#controls .phone-books');if(!list)return;
  list.textContent='';
  list.appendChild(para(message==='permission'?'File access is needed to list EPUB files on this phone.':'Could not read phone storage.'+(message?' '+message:''),list));
};
window.__androidAccessChanged=function(){if(libraryRefresh)libraryRefresh()};
let searchRun=0;
$('search').onclick=()=>{
  modal('Find in this book');const input=document.createElement('input'),results=document.createElement('div');input.type='search';input.placeholder='A word, a phrase, a little clue…';input.setAttribute('aria-label','Search book');$('controls').appendChild(input);$('controls').appendChild(results);input.focus();
  input.oninput=()=>{
    const token=++searchRun,q=normalize(input.value);results.textContent='';if(q.length<2)return;
    let i=0,count=0;const searching=book;
    const scan=()=>{
      if(token!==searchRun||searching!==book||$('overlay').hidden)return;
      if(i>=book.chapters.length||count>=50){if(!count)para('No matches found.',results);return}
      const index=i++,frag=book.render(index,false),text=frag.textContent||'',at=text.toLowerCase().indexOf(q);
      if(at!==-1){count++;const b=button('',()=>{close();showChapter(index);setTimeout(()=>{
        const walker=document.createTreeWalker($('page'),NodeFilter.SHOW_TEXT);let node;
        while(node=walker.nextNode()){const pos=node.textContent.toLowerCase().indexOf(q);if(pos!==-1){const range=document.createRange();range.setStart(node,pos);range.setEnd(node,pos+q.length);const mark=document.createElement('mark');range.surroundContents(mark);mark.scrollIntoView({block:'center'});break}}
      },60)},'wide');b.textContent=book.chapters[index].title+' — '+text.slice(Math.max(0,at-35),at+q.length+65)+'…';results.appendChild(b)}
      setTimeout(scan,0);
    };scan();
  };
};
const SHARD_IDS='abcdefghijklmnopqrstuvwxyz_'.split(''),SHARD_LIMIT=4;
const shardCache=new Map(),shardLoads=new Map();
function shardId(word){const c=word.charAt(0);return /[a-z]/.test(c)?c:'_'}
function unpackWords(node){
  const raw=atob(node.textContent.trim()),bytes=new Uint8Array(raw.length);
  for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
  return JSON.parse(strFromU8(gunzipSync(bytes)));
}
function loadShard(id){
  if(shardCache.has(id)){const hit=shardCache.get(id);shardCache.delete(id);shardCache.set(id,hit);return Promise.resolve(hit)}
  if(shardLoads.has(id))return shardLoads.get(id);
  const job=new Promise((resolve,reject)=>{
    setTimeout(()=>{
      shardLoads.delete(id);
      try{
        const node=$('words-'+id);if(!node)return resolve(null);
        const words=unpackWords(node);
        shardCache.set(id,words);
        while(shardCache.size>SHARD_LIMIT)shardCache.delete(shardCache.keys().next().value);
        resolve(words);
      }catch(e){reject(e)}
    },0);
  });
  shardLoads.set(id,job);return job;
}
async function loadDictionary(){
  const all={};
  for(const id of SHARD_IDS)if($('words-'+id))Object.assign(all,await loadShard(id));
  return all;
}
const tapMarks=[];
function clearTapHighlight(){
  if(window.CSS&&CSS.highlights)try{CSS.highlights.delete('tapword')}catch(e){}
  for(const n of tapMarks)n.remove();tapMarks.length=0;
}
function highlightRange(range){
  clearTapHighlight();
  if(window.CSS&&CSS.highlights&&typeof Highlight==='function'){try{CSS.highlights.set('tapword',new Highlight(range));return}catch(e){}}
  const box=document.createElement('div');box.id='tapmark';box.style.cssText='position:fixed;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:2';
  for(const r of range.getClientRects()){
    if(!r.width||!r.height)continue;
    const mark=document.createElement('div');
    mark.style.cssText='position:absolute;border-radius:3px;background:var(--highlight);opacity:.45;left:'+r.left+'px;top:'+r.top+'px;width:'+r.width+'px;height:'+r.height+'px';
    box.appendChild(mark);
  }
  if(box.childNodes.length){document.body.appendChild(box);tapMarks.push(box)}
}
function hideMeaning(){lookupToken++;$('meaning').hidden=true;clearTapHighlight()}
$('meaning').addEventListener('dismiss',hideMeaning);
function cleanSense(text){
  let t=String(text).replace(/\s+/g,' ').trim().replace(/^\d+\.\s*/,'');
  let end=t.length;
  const numbered=t.search(/\s\d{1,2}\.\s/);if(numbered>0)end=Math.min(end,numbered);
  const syn=t.search(/\s(?:Syn|Ant)\.\s*--/);if(syn>0)end=Math.min(end,syn);
  const derived=t.search(/\s--\s/);if(derived>10)end=Math.min(end,derived);
  return t.slice(0,end).replace(/\s*\[(?:from|since|first attested|attested since|c\.|circa)\b[^\]]*\]/gi,'').replace(/\s*\[\s*\d+(?:st|nd|rd|th)\s*c\.?[^\]]*\]/gi,'').replace(/\s+/g,' ').trim();
}
async function findSenses(key,win,token,phrasal=false){
  // Triple letters can produce unrelated stems when stripping -ing or -ed.
  const forms=/([a-z])\1\1/.test(key)?[key]:[...new Set(candidates(key))].filter(Boolean);
  const space=key.indexOf(' ');
  if(space>0){
    const first=key.slice(0,space);
    try{
      const shard=await loadShard(shardId(first));
      // Wiktionary includes form-of labels for irregular verbs such as "got".
      const lemma=shard?.[first]?.match(/^(?:(?:simple )?past tense|past participle|present participle|third-person singular(?: simple present)?(?: indicative)?) of ([a-z]+):/im)?.[1];
      const phrase=lemma&&lemma+key.slice(space);
      if(phrase&&!forms.includes(phrase))forms.push(phrase);
    }catch(e){console.error(e)}
  }
  let senses=[];
  let head=key;
  for(const form of forms){
    const imported=custom.find(dict=>dict.enabled!==false&&Object.prototype.hasOwnProperty.call(dict.words,form));
    let entry=imported&&!senses.length?imported.words[form]:null;
    if(!entry){
      try{
        const shard=await loadShard(shardId(form));
        if(shard&&Object.prototype.hasOwnProperty.call(shard,form))entry=shard[form];
      }catch(e){console.error(e)}
    }
    if(token!==lookupToken)return;
    if(!entry)continue;
    let found=entry.split('\n').map(cleanSense).filter(Boolean);
    if(phrasal)found=found.filter(s=>/^(?:\([^)]*\)\s*)*to\s/i.test(s));
    if(!found.length)continue;
    if(!senses.length){
      senses=found;
      head=form;
      if(imported||!win||form!==key||!/(?:ed|ing)$/.test(key)||found.length>3)break;
    }else{
      // A thin inflected entry can omit the sense used in the sentence.
      senses=senses.concat(found);
      break;
    }
  }
  return {head,senses:[...new Set(senses)]};
}
const particles=/^(?:about|across|along|around|away|back|by|down|in|off|on|out|over|round|through|up)$/i;
const determiner=/\b(?:a|an|the|this|that|these|those|my|your|his|her|its|our|their)\s+(?:own\s+)?$/i;
let frequencies;
async function retrySpelling(original,win,token,phrasal=false){
  const parts=original.trim().split(/\s+/),first=parts[0];
  if(parts.length>2||parts.length===2&&!particles.test(parts[1]))return;
  if(!/^[a-zA-Z][a-z]{4,31}$/.test(first)||(/^[A-Z]/.test(first)&&win?.sentenceBefore.trim()))return;
  const key=first.toLowerCase(),shard=await loadShard(key[0]);
  if(token!==lookupToken||!shard||Object.prototype.hasOwnProperty.call(shard,key))return;
  if(custom.some(d=>d.enabled!==false&&Object.prototype.hasOwnProperty.call(d.words,key)))return;
  if(!frequencies)frequencies=unpackWords($('spelling'));
  const correction=suggest(key,shard,frequencies,win);
  if(!correction)return;
  parts[0]=correction;
  const corrected=normalize(parts.join(' '));
  const result=await findSenses(corrected,win,token,phrasal);
  if(result?.senses.length)return {...result,corrected};
}
function rangeFromOffsets(block,start,end){
  const range=document.createRange(), walker=document.createTreeWalker(block,NodeFilter.SHOW_TEXT);
  let node, offset=0, started=false;
  while((node=walker.nextNode())){
    const next=offset+node.length;
    if(!started&&start<next){range.setStart(node,start-offset);started=true}
    if(started&&end<=next){range.setEnd(node,end-offset);return range}
    offset=next;
  }
}
async function lookup(query,rect,context,tapped=false){
  const word=String(query||'').trim(),key=normalize(word);
  const box=$('meaning'),token=++lookupToken;
  box.hidden=true;
  if(!key||word.length>120)return;

  let win=context&&context.startContainer?wsd.contextFromRange(context,word):wsd.contextFromText(context,word);
  let hit;
  // Only expand across whitespace, and only when the pair has a verb entry.
  if(win&&!key.includes(' ')){
    const text=win.text??win.sentenceBefore+word+win.sentenceAfter;
    const wordStart=win.start??win.sentenceBefore.length, wordEnd=win.end??wordStart+word.length;
    const left=text.slice(0,wordStart),right=text.slice(wordEnd);
    const next=right.match(/^\s+([a-z]+)(?![\p{L}\p{N}'’\-])/iu),prev=left.match(/(?<![\p{L}\p{N}'’\-])([a-z]+)\s+$/iu);
    let phrase,start,end;
    if(particles.test(word)&&prev&&!determiner.test(left.slice(0,prev.index))){
      phrase=prev[1]+' '+word;start=prev.index;end=wordEnd;
    }else if(next&&particles.test(next[1])&&!determiner.test(left)){
      phrase=word+' '+next[1];start=wordStart;end=wordEnd+next[0].length;
    }
    if(phrase){
      hit=await findSenses(normalize(phrase),win,token,true);
      if(token!==lookupToken)return;
      if(!hit.senses.length)hit=await retrySpelling(phrase,win,token,true)||hit;
      if(token!==lookupToken)return;
      if(hit.senses.length){
        const range=tapped&&win.block&&rangeFromOffsets(win.block,start,end);
        if(range){highlightRange(range);rect=range.getBoundingClientRect()}
        win=wsd.contextFromSpan(text,start,end,phrase)||win;
      }
    }
  }
  if(!hit||!hit.senses.length)hit=await findSenses(key,win,token);
  if(token===lookupToken&&!hit.senses.length)hit=await retrySpelling(word,win,token)||hit;
  if(token!==lookupToken||(!hit.senses.length&&key.includes(' ')))return;
  if(hit.corrected&&win)win.fullMarked=win.fullMarked.replace(/\*[^*]+\*/,()=>'*'+hit.corrected+'*');
  const ordered=orderSenses(hit.senses,win,hit.head);
  let definition=ordered[0]||'No definition found.';
  if(token!==lookupToken)return;
  box.textContent='';
  para(definition,box);
  box.hidden=false;
  const x=Math.max(10,Math.min(innerWidth-box.offsetWidth-10,(rect.left+rect.right-box.offsetWidth)/2));
  const below=rect.bottom+14;
  box.style.left=x+'px';
  box.style.top=Math.max(8,below+box.offsetHeight<innerHeight-12?below:rect.top-box.offsetHeight-14)+'px';
  if(win&&ordered.length>1&&wsd.eligible()){
    const modelContext=win.fullMarked||win.marked;
    const cacheKey=win.surrounding+'\u0000'+modelContext+'\u0000'+ordered.join('\u0001');
    const cached=lookupCache.get(cacheKey);
    if(cached){
      box.querySelector('p').textContent=cached;
    }else{
      // The offline result is shown immediately; an installed model refines it in the background.
      wsd.disambiguate(ordered,modelContext).then(ranked=>{
        if(token!==lookupToken||!Array.isArray(ranked))return;
        const chosen=orderSenses(ranked,win,hit.head)[0];
        if(!chosen)return;
        lookupCache.set(cacheKey,chosen);
        if(lookupCache.size>60)lookupCache.delete(lookupCache.keys().next().value);
        if(!$('meaning').hidden){box.querySelector('p').textContent=chosen}
      }).catch(()=>{});
    }
  }
}
document.addEventListener('selectionchange',()=>{
  clearTimeout(selectionTimer);selectionTimer=setTimeout(()=>{
    if(!$('overlay').hidden)return;const s=window.getSelection();
    if(!s||!s.rangeCount||s.isCollapsed||!$('page').contains(s.anchorNode)||!$('page').contains(s.focusNode))return;
    const text=s.toString().trim();if(text){clearTapHighlight();if(!(lastAuto&&text===lastAuto.text&&Date.now()-lastAuto.at<1500)){const range=s.getRangeAt(0);lookup(text,range.getBoundingClientRect(),range).catch(error)}}
  },450);
});
let touch,lastAuto,swipe;
function autoLookup(text,rect,context){lastAuto={text,at:Date.now()};lookup(text,rect,context,true).catch(error)}
function tapWord(x,y){
  const page=$('page'),pr=page.getBoundingClientRect(),ps=getComputedStyle(page);
  if(x<pr.left+parseFloat(ps.paddingLeft)||x>pr.right-parseFloat(ps.paddingRight))return;
  let range,node,offset;
  if(document.caretRangeFromPoint){range=document.caretRangeFromPoint(x,y);if(range){node=range.startContainer;offset=range.startOffset}}
  else if(document.caretPositionFromPoint){const p=document.caretPositionFromPoint(x,y);if(p){node=p.offsetNode;offset=p.offset}}
  if(node&&node.nodeType===3&&$('page').contains(node)&&!node.parentElement.closest('a')){
    const text=node.textContent;let a=offset,b=offset;const isWord=c=>!!c&&!/[\s.,!?“”"()[\]{}:;—…]/.test(c);
    while(a>0&&isWord(text[a-1]))a--;while(b<text.length&&isWord(text[b]))b++;
    if(b>a){
      // Highlight the tapped word with a custom marker instead of a native selection,
      // so Android WebView does not pop up selection handles and the Copy/Share bar.
      const word=text.slice(a,b),mark=document.createRange();mark.setStart(node,a);mark.setEnd(node,b);
      const s=window.getSelection();if(s&&!s.isCollapsed)s.removeAllRanges();
      highlightRange(mark);autoLookup(word,mark.getBoundingClientRect(),mark);
    }
  }
}
$('page').addEventListener('touchstart',e=>{if(e.touches.length===1)touch={x:e.touches[0].clientX,y:e.touches[0].clientY,time:Date.now()};else touch=null},{passive:true});
$('page').addEventListener('touchend',e=>{
  if(!touch)return;const t=e.changedTouches[0];
  if(Date.now()-touch.time<350&&Math.abs(t.clientX-touch.x)<10&&Math.abs(t.clientY-touch.y)<10)tapWord(t.clientX,t.clientY);
  touch=null;
},{passive:true});
$('page').addEventListener('touchcancel',()=>{touch=null},{passive:true});
// Horizontal swipe on the reading area turns to the previous/next chapter.
const SWIPE_MIN=56;
$('scroll').addEventListener('touchstart',e=>{
  if(e.touches.length!==1||!$('overlay').hidden){swipe=null;return}
  const t=e.touches[0];swipe={x:t.clientX,y:t.clientY,time:Date.now(),horizontal:false};
},{passive:true});
$('scroll').addEventListener('touchmove',e=>{
  if(!swipe)return;if(e.touches.length!==1){swipe=null;return}
  const t=e.touches[0],dx=t.clientX-swipe.x,dy=t.clientY-swipe.y;
  if(Math.abs(dy)>14&&Math.abs(dy)>Math.abs(dx)){swipe=null;return}
  if(Math.abs(dx)>SWIPE_MIN&&Math.abs(dx)>Math.abs(dy)*1.6)swipe.horizontal=true;
},{passive:true});
$('scroll').addEventListener('touchend',e=>{
  const s=swipe;swipe=null;if(!s||!s.horizontal)return;
  const t=e.changedTouches[0],dx=t.clientX-s.x,dy=t.clientY-s.y;
  if(Date.now()-s.time>900||Math.abs(dx)<SWIPE_MIN||Math.abs(dx)<=Math.abs(dy)*1.6)return;
  const sel=window.getSelection();if(sel&&!sel.isCollapsed)return;
  if(!$('overlay').hidden)return;
  if(dx<0)showChapter(chapter+1);else showChapter(chapter-1);
},{passive:true});
$('scroll').addEventListener('touchcancel',()=>{swipe=null},{passive:true});
document.addEventListener('pointerdown',e=>{if(e.target.closest&&!e.target.closest('#meaning'))hideMeaning()});
// On phones (and the Android app), tapping the empty side margin of the page reveals or hides the reading bars.
// Handled on pointerdown/pointerup rather than click: WebView/Chrome can suppress the synthesized click
// for a while after a swipe gesture.
let gutterStart=null;
$('scroll').addEventListener('pointerdown',e=>{
  gutterStart=null;
  if(e.button&&e.button!==0)return;
  if(!$('overlay').hidden)return;
  // Touch: don't toggle while a phrase is selected (long-press selection). Mouse: a click on empty
  // space naturally clears the selection, so allow the toggle.
  if(e.pointerType!=='mouse'){const s=window.getSelection();if(s&&!s.isCollapsed)return}
  const sc=$('scroll'),sr=sc.getBoundingClientRect(),bar=sc.offsetWidth-sc.clientWidth;
  if(bar>0&&e.clientX>sr.right-bar)return;
  const page=$('page'),r=page.getBoundingClientRect(),cs=getComputedStyle(page);
  const left=r.left+parseFloat(cs.paddingLeft),right=r.right-parseFloat(cs.paddingRight);
  const inGutter=e.clientX<left-4||e.clientX>right+4||e.clientY>r.bottom+4;
  gutterStart={x:e.clientX,y:e.clientY,inGutter,swallow:!$('meaning').hidden};
});
window.addEventListener('pointerup',e=>{
  const g=gutterStart;gutterStart=null;if(!g||!g.inGutter||g.swallow)return;
  if(Math.abs(e.clientX-g.x)>10||Math.abs(e.clientY-g.y)>10)return;
  if(!$('overlay').hidden)return;
  toggleChrome();
});
window.addEventListener('pointercancel',()=>{gutterStart=null});
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'){hideMeaning();close();return}
  if(e.key==='Tab'||e.ctrlKey||e.metaKey||!$('overlay').hidden||['INPUT','SELECT','TEXTAREA'].includes(e.target.tagName))return;
  if(e.key==='ArrowRight'){e.preventDefault();showChapter(chapter+1)}if(e.key==='ArrowLeft'){e.preventDefault();showChapter(chapter-1)}
});
function download(name,text,type){const url=URL.createObjectURL(new Blob([text],{type})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),10000)}
function wsdChanged(){const box=$('controls')&&$('controls').querySelector('.wsd-section');if(box&&!$('overlay').hidden){const at=box.closest('#controls').scrollTop;wsdSection(box);box.closest('#controls').scrollTop=at}}
function wsdSection(box){
  box.textContent='';
  const addPara=text=>{const p=document.createElement('p');p.textContent=text;box.appendChild(p);return p};
  const addRow=(label,buttons)=>{const r=document.createElement('div');r.className='row';const span=document.createElement('span');span.textContent=label;r.appendChild(span);for(const b of buttons)r.appendChild(b);box.appendChild(r);return r};
  const disabled=(label)=>button(label,()=>{});
  const st=wsd.state();
  if(st.android){
    const b=disabled('Not in the app');b.disabled=true;addRow('Context-aware definitions',[b]);
    addPara('The context model is not included in the Android app. The app uses clues from the sentence to choose one definition offline.');
    return;
  }
  if(!st.supported){
    const b=disabled('Unavailable');b.disabled=true;addRow('Context-aware definitions',[b]);
    addPara('This browser cannot run the context model. Definitions are chosen by matching words in the sentence.');
    return;
  }
  if(st.phase==='downloading'){
    const pct=Math.min(100,Math.round(st.progress.done/Math.max(1,st.progress.total)*100));
    addRow('Context-aware definitions',[button('Cancel',()=>{wsd.cancelDownload();toast('Download cancelled')})]);
    addPara('Downloading the context model… '+pct+'% ('+Math.floor(st.progress.done/1048576)+' of '+st.totalMB+' MB). Keep this page open until it finishes; you can keep reading while it downloads.');
    return;
  }
  if(st.phase==='saving'){
    addRow('Context-aware definitions',[]);
    addPara('Saving the context model on this device…');
    return;
  }
  if(st.hasModel){
    const buttons=[button(st.enabled?'Enabled':'Disabled',()=>wsd.setEnabled(!st.enabled))];
    if(st.phase==='ready'&&st.enabled&&st.error&&st.canRetry)buttons.push(button('Try again',()=>wsd.ensureSession().then(()=>{},()=>{})));
    buttons.push(button('Remove',()=>{
      modal('Remove context model?');para('Remove the context model from this device? Definitions will go back to matching words in the sentence, and the model can be downloaded again later.');
      $('controls').appendChild(button('Remove',async()=>{await wsd.remove();dictionaryPanel()},'primary'));
      $('controls').appendChild(button('Cancel',dictionaryPanel,'wide'));
    }));
    addRow('Context-aware definitions',buttons);
    if(st.phase==='loading')addPara('Loading the context model into memory…');
    else if(st.phase==='loaded')addPara('Ready. Definitions use the sentence around the selected word to choose the Wiktionary sense that fits. Runs on this device and works offline'+(st.lowMemory?'. This device reports limited memory, so lookups may be slow.':'.'));
    else if(!st.enabled)addPara('Turned off for now. The model stays on this device ('+st.totalMB+' MB) and can be turned back on at any time.');
    else if(st.error)addPara('The context model could not be loaded: '+st.error+' Definitions still use word matching.');
    else addPara('The model is saved on this device ('+st.totalMB+' MB) and is loaded when needed.'+(st.lowMemory?' This device reports limited memory, so loading may be slow.':''));
    return;
  }
  if(st.issue==='save-data'||st.issue==='low-memory'){
    const b=disabled('Unavailable');b.disabled=true;addRow('Context-aware definitions',[b]);
    addPara(st.issue==='save-data'?'Data Saver is on, so the context model cannot be downloaded. Turn off Data Saver and reopen this panel.':'This device reports too little memory to run the context model. Definitions are chosen by matching words in the sentence.');
    return;
  }
  addRow('Context-aware definitions',[button('Download · '+st.totalMB+' MB',()=>{wsd.startDownload().catch(e=>{if(!/Download cancelled/.test(e&&e.message||''))error(e)})},'primary')]);
  addPara('Optional. A small language model reads the sentence around the selected word and picks the Wiktionary sense that fits it. One-time download of about '+st.totalMB+' MB ('+st.modelMB+' MB model and '+st.runtimeMB+' MB runtime); it is stored on this device and works offline afterwards. Lookups take a few seconds while it chooses.');
  if(st.lowMemory)addPara('This device reports limited memory, so the model may be slow or fail to load.');
  if(st.error)addPara('Download failed: '+st.error);
}
function dictionaryPanel(){
  modal('A dictionary at your fingertips');para('Highlight a word or phrase as you read, or tap a word on a phone. One definition appears beside the text.');
  row('Wiktionary (English)',[button(assets.count.toLocaleString()+' words',()=>toast('Bundled and available offline'))]);
  para('Bundled from the English Wiktionary snapshot of 1 November 2026, licensed CC BY-SA 4.0. The reader shows one definition chosen using the surrounding sentence; common inflected forms such as “went” or “mice” point to their base word. Wiktionary is written by volunteers, so entries vary in depth and some senses, slang or technical terms may be missing. Import another dictionary for broader coverage.');
  const wsdBox=document.createElement('div');wsdBox.className='wsd-section';$('controls').appendChild(wsdBox);wsdSection(wsdBox);
  for(const dict of custom)row(dict.name,[button(dict.enabled===false?'Enable':'Enabled',async()=>{dict.enabled=dict.enabled===false;await store('dictionaries','put',dict);dictionaryPanel()}),button('Remove',()=>{
    modal('Remove dictionary?');para('Remove “'+dict.name+'” from this device?');$('controls').appendChild(button('Remove',async()=>{await store('dictionaries','delete',dict.id);custom=custom.filter(d=>d!==dict);dictionaryPanel()},'primary'));$('controls').appendChild(button('Cancel',dictionaryPanel,'wide'));
  })]);
  $('controls').appendChild(button('Import a dictionary',()=>$('dict').click(),'primary'));
  para('Download a StarDict dictionary elsewhere, then import its ZIP or select matching .ifo, .idx and .dict / .dict.dz files together. JSON word-to-definition maps and tab-separated text (.tsv) also work. Imported dictionaries take priority. GoldenDict formats such as MDX and BGL are not supported. Limit: 150 MB input, 200 MB unpacked.');
  $('controls').appendChild(button('Dictionary source & licenses',()=>{
    modal('Sources & licenses');const pre=document.createElement('pre');pre.textContent=assets.licenses;$('controls').appendChild(pre);
    $('controls').appendChild(button('Export bundled dictionary JSON',async()=>download('wiktionary.json',JSON.stringify(await loadDictionary()),'application/json'),'primary'));
  },'wide'));
  if(location.protocol==='https:'||location.hostname==='localhost')para('On iPhone or iPad, add this page to your Home Screen. Wait for the “Ready for offline use” message before disconnecting.');
}
$('dict').onchange=async e=>{
  const selected=Array.from(e.target.files);e.target.value='';if(!selected.length)return;
  try{
    if(selected.reduce((sum,f)=>sum+f.size,0)>150*1024*1024)throw Error('Please import dictionaries under 150 MB.');
    toast('Importing dictionary…');await new Promise(r=>setTimeout(r,40));
    const files={};for(const file of selected)files[file.name]=await readFile(file);
    const dict=dictionary(files);dict.id='dictionary-'+Date.now();dict.enabled=true;
    await store('dictionaries','put',dict);custom.unshift(dict);dictionaryPanel();toast(dict.count.toLocaleString()+' words ready offline.');
  }catch(e){error(e)}
};
async function start(){
  let initial;
  try{
    custom=(await store('dictionaries','getAll')).reverse();const key=load('last-book','sample-alice');
    if(FS_FOLDER){try{pcFolder=(await store('folders','get','pc-books'))||null}catch(e){}}
    if(!window.AndroidLibrary&&key!=='sample-alice'){
      if(key.indexOf('pc:')===0&&pcFolder){
        const info=load('last-pc',null);
        if(info&&info.rel){try{if(await folderState(pcFolder.handle,false)==='granted'){const f=await pcFile(info.rel);initial={book:epub(f.bytes,f.name),id:key}}}catch(e){}}
      }else{
        const item=await store('books','get',key);if(item&&(!item.format||item.format==='epub'))initial={book:epub(item.bytes,item.title),id:item.id}
      }
    }
  }catch{}
  openBook(initial?initial.book:sample(),initial?initial.id:'sample-alice',!window.AndroidLibrary);
  if(window.AndroidLibrary)libraryPanel();
  wsd.init().catch(()=>{});
  if('serviceWorker' in navigator&&(location.protocol==='https:'||location.hostname==='localhost'))navigator.serviceWorker.register('./sw.js').then(()=>navigator.serviceWorker.ready).then(()=>toast('Ready for offline use')).catch(()=>toast('Offline web installation failed. Use the standalone HTML or Android app.'));
}
window.__saveReadingPosition=saveReadingPosition;
window.addEventListener('pagehide',saveReadingPosition);
document.addEventListener('visibilitychange',()=>{if(document.hidden)saveReadingPosition()});
window.epubReader={lookup,importBook,loadDictionary,wsd,get book(){return book},get custom(){return custom},get loadedShards(){return Array.from(shardCache.keys())}};
start().catch(error);
