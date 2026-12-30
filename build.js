const fs = require('node:fs'), sharp = require('sharp'), {gzipSync} = require('node:zlib');
const {zipSync} = require('fflate');
const txt = p => fs.readFileSync(p,'utf8'), b64 = b => Buffer.from(b).toString('base64');
const save = (p,b)=>fs.writeFileSync(p,b);
const data = (type,bytes) => `data:${type};base64,${b64(bytes)}`;
const output = 'release/web';
fs.mkdirSync(output,{recursive:true});
async function main(){
  const icons = {};
  for(const id of 'book-open panel-left search bookmark book-marked book-a chevron-left chevron-right folder-open x trash-2 library'.split(' ')){
    icons[id] = txt(`node_modules/lucide-static/icons/${id}.svg`).replace(/^[^<]*<!--.*-->/,'').replace('stroke-width="2"','stroke-width="1.8"');
  }
  const logo = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><rect width="512" height="512" rx="98" fill="#a14c32"/><g transform="translate(76 76) scale(15)">${icons['book-open'].replace(/<svg[^>]+>/,'<g fill="none" stroke="#fff6df" stroke-linejoin="round" stroke-width="1.7">').replace('</svg>','</g>')}</g></svg>`);
  for(const size of [192,512]) await sharp(logo).resize(size).png().toFile(`${output}/${size}.png`);
  const pixels=await sharp('data/rabbit.jpg').extract({left:100,top:30,width:450,height:425}).greyscale().raw().toBuffer();
  const bitmap=Buffer.alloc(pixels.length*4);
  pixels.forEach((px,i)=>bitmap.writeUInt32BE(0x42291700+Math.min(255,(255-px)*1.35),4*i));
  const rabbit=data('image/png',await sharp(bitmap,{raw:{width:450,height:425,channels:4}}).png({palette:true}).toBuffer());
  const alice=txt('data/alice.txt').replace(/\r/g,'').split('*** END OF')[0].split(/^CHAPTER [IVX]+\.\n/m).slice(1).map(ch=>{
    const [title,...paras]=ch.trim().split(/\n\n+/);
    return {title,paras:paras.map(p=>p.replace(/\s+/g,' '))};
  });
  let licenses = txt('data/WIKTIONARY-NOTICE.txt').trim()+'\n\n'+txt('data/WIKTIONARY-CC-BY-SA-4.0.txt').trim()+'\n\nAlice’s Adventures in Wonderland by Lewis Carroll; public domain in the US. White Rabbit illustration from the 1916 Sam’l Gabriel Sons edition.\n';
  let fonts='';
  for(const [name,family] of [['dm-sans','UI'],['source-serif-4','Text'],['lora','Heading']]){
    for(const style of name==='source-serif-4'?['normal','italic']:['normal']){
      const font=fs.readFileSync(`node_modules/@fontsource-variable/${name}/files/${name}-latin-wght-${style}.woff2`);
      fonts+=`@font-face{font-family:${family};font-weight:100 900;font-style:${style};src:url(${data('font/woff2',font)}) format('woff2')}`;
    }
  }
  for(const dep of ['lucide-static','fflate','@fontsource-variable/dm-sans','@fontsource-variable/lora','@fontsource-variable/source-serif-4'])licenses+=`\n${dep}\n${txt('node_modules/'+dep+'/LICENSE')}`;
  licenses+='\n\nOptional context-aware definitions\n'
    +'The optional word-sense model is Ettin-150m-WSD-wiktionary by andrepaim (https://huggingface.co/andrepaim/Ettin-150m-WSD-wiktionary), a fine-tune of sign/Ettin-150m-WSD, licensed under the Apache License 2.0. It is not bundled with the reader: it is downloaded from Hugging Face, with the reader\'s permission, and stored on the device to rank Wiktionary senses offline.\n\n'
    +'ONNX Runtime Web, Copyright (c) Microsoft Corporation. Licensed under the MIT License (https://github.com/microsoft/onnxruntime).\n\n'
    +'Hugging Face Tokenizers, Copyright (c) Hugging Face. Licensed under the Apache License 2.0 (https://github.com/huggingface/tokenizers).\n';
  // Shard the bundled dictionary by first letter so the reader only decodes the
  // shards it needs for a lookup instead of parsing the whole ~110 MB JSON at once.
  const parsed=JSON.parse(fs.readFileSync('data/wiktionary.json','utf8'));
  const shards={};
  for(const word of Object.keys(parsed)){const c=word.charAt(0),k=/[a-z]/.test(c)?c:'_';(shards[k]||(shards[k]=Object.create(null)))[word]=parsed[word]}
  const count=Object.keys(parsed).length;
  const shardIds='abcdefghijklmnopqrstuvwxyz_'.split('').filter(k=>shards[k]);
  // Dictionary prose provides a small, reproducible frequency prior without a second corpus.
  const counts=new Map();
  for(const gloss of Object.values(parsed)){
    for(const term of gloss.toLowerCase().match(/[a-z]{4,32}/g)||[]){
      if(Object.hasOwn(parsed,term))counts.set(term,(counts.get(term)||0)+1);
    }
  }
  const common=Object.fromEntries([...counts].filter(pair=>pair[1]>=3));
  const shardTags=`<script type="text/plain" id="spelling">${b64(gzipSync(JSON.stringify(common),{level:9}))}</script>`+
    shardIds.map(k=>`<script type="text/plain" id="words-${k}">${b64(gzipSync(JSON.stringify(shards[k]),{level:9}))}</script>`).join('');
  const pack=await require('esbuild').build({entryPoints:['src/app.js'],bundle:true,write:false,target:['chrome55','safari11'],minify:true,charset:'utf8'});
  const bundle={outputFiles:pack.outputFiles};
  // Optional context model: runtime scripts are compiled separately (for modern browsers, outside the
  // reader's chrome55/safari11 bundle) and embedded as inert text blobs, loaded only when the model is used.
  const runtime=async(entry,globalName)=>(await require('esbuild').build({entryPoints:[entry],bundle:true,write:false,format:'iife',globalName,target:'es2017',minify:true,charset:'utf8',logLevel:'silent'})).outputFiles[0].text;
  const ortRuntime=await runtime('node_modules/onnxruntime-web/dist/ort.wasm.bundle.min.mjs','ort');
  const tokRuntime=await runtime('node_modules/@huggingface/tokenizers/dist/tokenizers.min.mjs','HFTok');
  const tokGz=gzipSync(fs.readFileSync('models/tokenizer-hf.json'),{level:9});
  const wsdTags=`<script type="text/plain" id="wsd-ort">${b64(ortRuntime)}</script><script type="text/plain" id="wsd-tokenizer-js">${b64(tokRuntime)}</script><script type="text/plain" id="wsd-tokenizer">${b64(tokGz)}</script>`;
  const wsdMeta={metadata:JSON.parse(txt('models/model_metadata-hf.json')),tokenizerConfig:JSON.parse(txt('models/tokenizer_config-hf.json')),calibration:JSON.parse(txt('models/calibration.json'))};
  let html=txt('src/index.html').replace('/*CSS*/',()=>fonts+txt('src/style.css')).replace('/*APP*/',()=>`var assets=${JSON.stringify({icons,alice,rabbit,licenses,count,wsd:wsdMeta}).replace(/</g,'\\u003c')};\n`+bundle.outputFiles[0].text).replace('DICTIONARY_DATA',()=>shardTags).replace('WSD_DATA',()=>wsdTags);
  save('release/epub-reader.html',html);
  save(`${output}/index.html`,html.replace('<!--web-->','<link rel="manifest" href="manifest.webmanifest"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-status-bar-style" content="default"><link rel="apple-touch-icon" href="192.png">'));
  save(`${output}/manifest.webmanifest`,JSON.stringify({name:'epub-reader',short_name:'epub-reader',display:'standalone',start_url:'./index.html',theme_color:'#a14c32',background_color:'#fcfaf6',icons:[192,512].map(n=>({src:n+'.png',sizes:n+'x'+n,type:'image/png'}))}));
  save(`${output}/sw.js`,txt('src/sw.js').replace('VERSION',require('crypto').createHash('sha256').update(html).digest('hex').slice(0,12)));
  save('release/epub-reader-web.zip',zipSync(Object.fromEntries(fs.readdirSync(output).map(f=>[f,fs.readFileSync(output+'/'+f)]))));
  console.log('Built offline reader and web package',html.length,'('+shardIds.length+' dictionary shards, '+count+' words)');
}
main();
