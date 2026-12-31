import {unzipSync, gunzipSync, inflateSync, strFromU8} from 'fflate';

export const readFile=file=>new Promise((resolve,reject)=>{
  const reader=new FileReader();
  reader.onload=()=>resolve(new Uint8Array(reader.result));
  reader.onerror=()=>reject(Error('Could not read '+file.name));
  reader.readAsArrayBuffer(file);
});
function unpack(bytes,select){
  let total=0;
  return unzipSync(bytes,{filter(entry){
    if(!select(entry.name))return false;
    total+=entry.originalSize;
    if(total>200*1024*1024)throw Error('This archive is too large to unpack.');
    return true;
  }});
}
const decode=s=>{try{return decodeURIComponent(s)}catch{return s}};
function path(base,rel){
  const names=rel.startsWith('/')?[]:base.split('/').slice(0,-1);
  if(!rel)return base;
  for(const segment of decode(rel).split('/')){
    if(segment==='..')names.pop();else if(segment&&segment!=='.')names.push(segment);
  }
  return names.join('/');
}
const all=(node,tag)=>Array.from(node.getElementsByTagNameNS('*',tag));
const attr=(el,name)=>el&&el.getAttribute(name)||'';
const text=(el)=>el?el.textContent.trim().replace(/\s+/g,' '):'';
function parse(bytes,html=false){
  if(!bytes)throw Error('Missing EPUB content. Check that your file is a DRM-free EPUB.');
  const raw=strFromU8(bytes);
  const doc=new DOMParser().parseFromString(raw,'application/xml');
  if(all(doc,'parsererror').length){
    if(html)return new DOMParser().parseFromString(raw,'text/html');
    throw Error('Unable to read the EPUB structure.');
  }
  return doc;
}
function mime(bytes){
  if(!bytes||!bytes.length)return '';
  const pair=bytes[0]+','+bytes[1];
  const known={'255,216':'image/jpeg','137,80':'image/png','71,73':'image/gif','82,73':'image/webp','66,77':'image/bmp'};
  if(known[pair])return known[pair];
  const head=strFromU8(bytes.subarray(0,Math.min(220,bytes.length))).toLowerCase();
  return head.indexOf('<svg')!==-1||head.indexOf('<?xml')!==-1?'image/svg+xml':'';
}
function dataUrl(bytes){
  if(!bytes)return '';
  const type=mime(bytes);if(!type)return '';
  let binary='';
  for(let i=0;i<bytes.length;i+=0x8000)binary+=String.fromCharCode.apply(null,bytes.subarray(i,i+0x8000));
  return 'data:'+type+';base64,'+btoa(binary);
}
function image(bytes){
  const type=mime(bytes);
  return type?URL.createObjectURL(new Blob([bytes],{type})):'';
}
function gunzipAny(bytes){
  try{return gunzipSync(bytes)}catch(error){
    if(bytes[0]!==0x1f||bytes[1]!==0x8b)throw error;
    let at=10;const flags=bytes[3];
    if(flags&4){at+=2+(bytes[at]|bytes[at+1]<<8)}
    if(flags&8)while(bytes[at++]);
    if(flags&16)while(bytes[at++]);
    if(flags&2)at+=2;
    return inflateSync(bytes.subarray(at));
  }
}
export function bundled(base64){
  const binary=atob(base64.replace(/\s+/g,''));
  const bytes=new Uint8Array(binary.length);
  for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
  return JSON.parse(strFromU8(gunzipAny(bytes)));
}
const tags='p div h1 h2 h3 h4 h5 h6 section article aside figure figcaption strong em b i br hr blockquote sup sub span small pre code table thead tbody tfoot tr th td ol ul li dl dt dd ruby rt rp abbr cite q s u a bdi bdo'.split(' ');
function packagePath(container){return attr(all(parse(container),'rootfile')[0],'full-path')}
function coverPath(opf,root){
  const items=all(opf,'item');
  const legacyId=attr(all(opf,'meta').find(m=>attr(m,'name')==='cover'),'content');
  const cover=items.find(item=>attr(item,'properties').split(/\s+/).includes('cover-image'))||
    (legacyId&&items.find(item=>attr(item,'id')===legacyId));
  return cover?path(root,attr(cover,'href').split('#')[0]):'';
}
export async function epubPreview(bytes,filename){
  // Read only the package, metadata and cover entries. Chapters are loaded when the book opens.
  const entry=(name,limit)=>unzipSync(bytes,{filter:file=>file.name===name&&file.originalSize<=limit})[name];
  const root=packagePath(entry('META-INF/container.xml',64*1024));
  const opf=parse(entry(root,2*1024*1024));
  const preview={title:text(all(opf,'title')[0])||filename,author:text(all(opf,'creator')[0]),cover:''};
  const cover=coverPath(opf,root);
  const url=cover&&image(entry(cover,8*1024*1024));
  if(!url)return preview;
  try{
    const img=await new Promise((resolve,reject)=>{
      const thumbnail=new Image();
      thumbnail.onload=()=>resolve(thumbnail);thumbnail.onerror=reject;thumbnail.src=url;
    });
    const scale=Math.min(1,168/img.naturalWidth,240/img.naturalHeight);
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));
    canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
    canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height);
    preview.cover=canvas.toDataURL('image/png');
  }catch(e){}finally{URL.revokeObjectURL(url)}
  return preview;
}
export function epub(bytes,filename){
  const files=unpack(bytes,n=>!/(?:\.(?:css|js|otf|ttf|woff2?|mp[34])|\/)$/i.test(n));
  const root=packagePath(files['META-INF/container.xml']);
  const opf=parse(files[root]);
  const title=text(all(opf,'title')[0])||filename,author=text(all(opf,'creator')[0]);
  const manifest=new Map(), names=new Map(), links=[];
  let nav,ncx;
  for(const item of all(opf,'item')){
    const file=path(root,attr(item,'href').split('#')[0]);
    const props=attr(item,'properties').split(/\s+/);
    if(props.includes('nav'))nav=file;
    if(attr(item,'media-type').includes('ncx'))ncx=file;
    manifest.set(attr(item,'id'),file);
  }
  const cover=coverPath(opf,root);
  const spine=all(opf,'itemref').map(r=>manifest.get(attr(r,'idref'))).filter(n=>n&&files[n]);
  if(!spine.length)throw Error('No readable chapters found.');
  if(files[nav]){
    const nodes=all(parse(files[nav],true),'nav');
    const toc=nodes.find(n=>attr(n,'epub:type')==='toc'||attr(n,'role')==='doc-toc')||nodes[0];
    if(toc)for(const a of all(toc,'a'))links.push([path(nav,attr(a,'href').split('#')[0]),text(a)]);
  }
  if(files[ncx])for(const point of all(parse(files[ncx],true),'navPoint'))links.push([path(ncx,attr(all(point,'content')[0],'src').split('#')[0]),text(all(point,'text')[0])]);
  for(let i=0;i<links.length;i++){const file=links[i][0],label=links[i][1];if(label&&!names.has(file))names.set(file,label)}
  const chapters=spine.map((file,i)=>({file,title:names.get(file)||'Section '+(i+1)}));
  const resources=new Map();
  function src(file){
    if(!resources.has(file))resources.set(file,image(files[file]));
    return resources.get(file);
  }
  function render(index,images=true){
    const file=spine[index];
    const doc=parse(files[file],true);
    const fragment=document.createDocumentFragment();
    function copy(node,parent){
      if(node.nodeType===3){parent.appendChild(document.createTextNode(node.nodeValue));return}
      if(node.nodeType!==1)return;
      const tag=node.localName.toLowerCase();
      if(['script','style','iframe','object','embed','link','head','form','noscript','audio','video'].includes(tag)||node.hasAttribute('hidden'))return;
      if(tag==='img'||tag==='image'){
        if(!images)return;
        const ref=attr(node,'src')||attr(node,'xlink:href')||attr(node,'href');
        const url=src(path(file,ref));
        if(url){const img=new Image();img.src=url;img.alt=attr(node,'alt');parent.appendChild(img)}
        return;
      }
      const out=document.createElement(tags.includes(tag)?tag:'span');
      if(node.id||attr(node,'id'))out.dataset.anchor=attr(node,'id');
      if(attr(node,'dir'))out.dir=attr(node,'dir');
      if(tag==='a'&&attr(node,'href')){
        const parts=attr(node,'href').split('#'),href=parts[0],hash=parts[1];
        const target=spine.indexOf(path(file,href));
        if(target!==-1){out.href='#';out.dataset.chapter=target;out.dataset.hash=decode(hash||'')}
      }
      parent.appendChild(out);
      for(let c=node.firstChild;c;c=c.nextSibling)copy(c,out);
    }
    const body=all(doc,'body')[0]||doc.documentElement;
    for(let c=body.firstChild;c;c=c.nextSibling)copy(c,fragment);
    return fragment;
  }
  let coverUrl='';
  if(cover&&files[cover])coverUrl=files[cover].length<800000?dataUrl(files[cover]):src(cover);
  return {title,author,chapters,render,cover:coverUrl,dispose:()=>resources.forEach(u=>URL.revokeObjectURL(u))};
}

export function normalize(word){return word.toLowerCase().normalize('NFC').replace(/’/g,"'").replace(/\s+/g,' ').replace(/^[\s.,!?“”"'()[\]{}:;—…«»]+|[\s.,!?“”"'()[\]{}:;—…«»]+$/g,'')}
export function candidates(query){
  const space=query.indexOf(' ');
  if(space>0)return candidates(query.slice(0,space)).map(form=>form+query.slice(space));
  const list=[query];
  if(/'s$/.test(query))list.push(query.slice(0,-2));
  if(/ies$/.test(query))list.push(query.slice(0,-3)+'y');
  if(/s$/.test(query))list.push(query.slice(0,-1));
  if(/es$/.test(query))list.push(query.slice(0,-2));
  if(/(ing|ed)$/.test(query)){
    const stem=query.replace(/(ing|ed)$/,'');list.push(stem,stem+'e',stem.replace(/(.)\1$/,'$1'),stem.replace(/i$/,'y'));
  }
  return list;
}
export function dictionary(files){
  const words=Object.create(null);
  let name=Object.keys(files)[0].replace(/\.[^.]+$/,'');
  const add=(word,meaning)=>{
    const key=normalize(word);
    if(key&&meaning)words[key]=(words[key]?words[key]+'\n':'')+meaning.trim();
  };
  if(/\.zip$/i.test(Object.keys(files)[0]))files=unpack(files[Object.keys(files)[0]],s=>/\.(ifo|idx(?:\.gz)?|dict(?:\.dz)?|syn|tsv|json)$/i.test(s));
  const first=Object.keys(files).find(s=>/\.(ifo|json|tsv)$/i.test(s));
  if(!first)throw Error('Choose a StarDict ZIP, .ifo + .idx + .dict files together, TSV, or JSON.');
  if(/\.json$/i.test(first)){
    const json=JSON.parse(strFromU8(files[first]).replace(/^\uFEFF/,''));
    for(const key of Object.keys(json))if(typeof json[key]==='string')add(key,json[key]);
  }else if(/\.tsv$/i.test(first)){
    for(const line of strFromU8(files[first]).split(/\r?\n/)){
      const split=line.indexOf('\t');if(split>0)add(line.slice(0,split),line.slice(split+1).replace(/\\n/g,'\n'));
    }
  }else{
    const base=first.slice(0,-4), info=strFromU8(files[first]);
    const prop=k=>(info.match(new RegExp('^'+k+'=(.*)$','m'))||['',''])[1].trim();
    name=prop('bookname')||base;
    if(prop('idxoffsetbits')==='64')throw Error('Use a StarDict dictionary with 32-bit offsets.');
    const unpacked=(suffix,ext)=>files[base+suffix]||(files[base+suffix+ext]&&gunzipAny(files[base+suffix+ext]));
    const idx=unpacked('.idx','.gz'), dict=unpacked('.dict','.dz');
    if(!idx||!dict)throw Error('The matching .idx and .dict or .dict.dz files are required.');
    const seq=prop('sametypesequence');
    const u32=(data,pos)=>new DataView(data.buffer,data.byteOffset+pos,4).getUint32(0);
    const keys=[];
    for(let p=0;p<idx.length;){
      const z=idx.indexOf(0,p);if(z<0)throw Error('Invalid StarDict index.');
      const key=strFromU8(idx.subarray(p,z));keys.push(key);
      let start=u32(idx,z+1);const end=start+u32(idx,z+5);p=z+9;
      if(end>dict.length)throw Error('Invalid StarDict entry.');
      for(let j=0;start<end&&(!seq||j<seq.length);j++){
        const type=seq?seq[j]:String.fromCharCode(dict[start++]);
        const binary=/[A-Z]/.test(type);
        let stop=end;
        if(!seq||j<seq.length-1){
          if(binary){stop=start+4+u32(dict,start);start+=4}
          else{stop=dict.indexOf(0,start);if(stop<0||stop>end)stop=end}
        }
        if(!binary){
          let value=strFromU8(dict.subarray(start,stop));
          if('ghxk'.includes(type))value=value.replace(/<br\s*\/?>|<\/(?:p|div|def)>/gi,'\n').replace(/<[^>]*>/g,'').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&nbsp;/g,' ');
          add(key,value);
        }
        start=stop+(binary?0:1);
      }
    }
    const syn=files[base+'.syn'];
    if(syn)for(let p=0;p<syn.length;){const z=syn.indexOf(0,p);if(z<0)break;const key=keys[u32(syn,z+1)];if(key)add(strFromU8(syn.subarray(p,z)),words[normalize(key)]);p=z+5}
  }
  const count=Object.keys(words).length;
  if(!count)throw Error('No text definitions found.');
  return {name,words,count};
}
