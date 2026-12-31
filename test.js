const assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),http=require('http');
const {zipSync,strToU8}=require('fflate');
const {chromium}=require('playwright-core');
const base=path.resolve(__dirname,'release'),out=path.resolve(__dirname,'test-results');
fs.mkdirSync(out,{recursive:true});
const zip={
  'mimetype':strToU8('application/epub+zip'),
  'META-INF/container.xml':strToU8('<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>'),
  'OPS/book.opf':strToU8('<package xmlns="http://www.idpf.org/2007/opf"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Offline test book</dc:title><dc:creator>Test Author</dc:creator></metadata><manifest><item id="one" href="one.xhtml" media-type="application/xhtml+xml"/><item id="two" href="two.xhtml" media-type="application/xhtml+xml"/><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/></manifest><spine><itemref idref="one"/><itemref idref="two"/></spine></package>'),
  'OPS/nav.xhtml':strToU8('<html xmlns="http://www.w3.org/1999/xhtml"><body><nav><a href="one.xhtml">A beginning</a><a href="two.xhtml">The end</a></nav></body></html>'),
  'OPS/one.xhtml':strToU8('<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>A beginning</h1><p>Curiosity brings remarkable discoveries. <a href="two.xhtml#end">Next chapter</a></p><script>window.EPUB_SCRIPT_RAN=true</script><img src="https://invalid.example/track.png" onerror="window.EPUB_SCRIPT_RAN=true"/></body></html>'),
  'OPS/two.xhtml':strToU8('<html xmlns="http://www.w3.org/1999/xhtml"><body><h1 id="end">The end</h1><p>Everything stays offline.</p></body></html>')
};
const epub=path.join(out,'test.epub');fs.writeFileSync(epub,zipSync(zip));
async function main(){
  const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
  try{
    const context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage(),errors=[],network=[];
    page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(/^https?:/.test(r.url()))network.push(r.url())});
    await page.goto('file:///'+path.join(base,'epub-reader.html').replace(/\\/g,'/'));
    await page.waitForFunction(()=>window.epubReader&&document.querySelector('#page p'));
    assert.match(await page.locator('#title').textContent(),/Alice/);
    assert.equal(await page.evaluate(()=>document.body.classList.contains('dark')),true);
    // Desktop browser also reads full-screen: bars, page number and sidebar start hidden.
    const deskChrome=()=>page.evaluate(()=>({hidden:document.body.classList.contains('chrome-hidden'),header:!!document.querySelector('body > header').offsetHeight,footer:!!document.querySelector('footer').offsetHeight,aside:!!document.querySelector('aside').offsetWidth}));
    assert.deepEqual(await deskChrome(),{hidden:true,header:false,footer:false,aside:false},'desktop browser starts full-screen with no bars, page number or sidebar');
    await page.screenshot({path:path.join(out,'desktop-fullscreen.png')});
    const clickEmpty=async(x=1400,y=500)=>{await page.mouse.click(x,y);await page.waitForTimeout(460)};
    await clickEmpty();
    assert.deepEqual(await deskChrome(),{hidden:false,header:true,footer:true,aside:true},'clicking empty space on the page reveals the bars and sidebar');
    assert.notEqual(await page.evaluate(()=>getComputedStyle(document.querySelector('body > header')).transitionDuration),'0s','bars glide in smoothly instead of snapping');
    const headerDarkSwitch=page.locator('#darkMode');
    const paper=()=>page.evaluate(()=>getComputedStyle(document.body).backgroundColor);
    assert.equal(await paper(),'rgb(0, 0, 0)');
    assert.equal(await headerDarkSwitch.getAttribute('aria-checked'),'true');
    await headerDarkSwitch.click();
    assert.equal(await headerDarkSwitch.getAttribute('aria-checked'),'false');
    assert.equal(await paper(),'rgb(255, 255, 255)');
    assert.equal(await page.evaluate(()=>document.body.classList.contains('dark')),false);
    await headerDarkSwitch.click();
    assert.equal(await headerDarkSwitch.getAttribute('aria-checked'),'true');
    assert.equal(await page.evaluate(()=>document.body.classList.contains('dark')),true);
    await page.screenshot({path:path.join(out,'desktop.png')});
    await page.evaluate(()=>{
      const text=document.querySelector('#page p').firstChild,range=document.createRange();
      const pos=text.textContent.indexOf('tired');range.setStart(text,pos);range.setEnd(text,pos+5);const s=getSelection();s.removeAllRanges();s.addRange(range);
    });
    await page.waitForFunction(()=>!document.getElementById('meaning').hidden);
    assert.match(await page.locator('#meaning').textContent(),/rest or sleep/i);
    assert.deepEqual(await page.locator('#meaning > *').evaluateAll(nodes=>nodes.map(node=>node.tagName)),['P']);
    await page.screenshot({path:path.join(out,'definition.png')});
    const lookupCase=async(word,contains,excludes)=>{
      await page.evaluate(w=>window.epubReader.lookup(w,{left:200,right:300,top:300,bottom:330}),word);
      await page.waitForFunction(text=>document.getElementById('meaning').textContent.includes(text),contains);
      if(excludes)assert.doesNotMatch(await page.locator('#meaning').textContent(),excludes,word);
    };
    await lookupCase('tv','broadcasting',/air breathed/i);
    await lookupCase('got','obtain',/air breathed/i);
    await lookupCase('teeth','tooth');
    await lookupCase('were','auxiliary',/of bee/i);
    await lookupCase('am','auxiliary',/Past tense/i);
    await lookupCase('are','auxiliary',/Past tense/i);
    await lookupCase('being','auxiliary',/Past tense/i);
    await lookupCase('been','auxiliary',/Past tense/i);
    await lookupCase('does','syntactic marker',/of doe/i);
    await lookupCase('knew','perceive');
    // Select the word in the actual chapter, with no model installed and no network.
    await context.setOffline(true);
    await page.evaluate(()=>{
      const walker=document.createTreeWalker(document.getElementById('page'),NodeFilter.SHOW_TEXT);
      let node;
      while((node=walker.nextNode())){
        const at=node.textContent.indexOf('peeped');
        if(at<0)continue;
        const range=document.createRange();range.setStart(node,at);range.setEnd(node,at+6);
        getSelection().removeAllRanges();getSelection().addRange(range);return;
      }
      throw Error('peeped missing from Chapter 1');
    });
    await page.waitForFunction(()=>!document.getElementById('meaning').hidden&&document.querySelector('#meaning p').textContent.includes('look forth from concealment'));
    assert.deepEqual(await page.locator('#meaning > *').evaluateAll(nodes=>nodes.map(node=>node.tagName)),['P']);
    await page.keyboard.press('Escape');
    // The next paragraph uses an unhyphenated phrasal verb.
    await page.evaluate(()=>{
      const walker=document.createTreeWalker(document.getElementById('page'),NodeFilter.SHOW_TEXT);
      let node;
      while((node=walker.nextNode())){
        const at=node.textContent.indexOf('getting up');
        if(at<0)continue;
        const range=document.createRange();range.setStart(node,at);range.setEnd(node,at+10);
        getSelection().removeAllRanges();getSelection().addRange(range);return;
      }
      throw Error('getting up missing from Chapter 1');
    });
    await page.waitForFunction(()=>!document.getElementById('meaning').hidden&&document.querySelector('#meaning p').textContent.includes('standing position'));
    await page.keyboard.press('Escape');
    const lookupIn=async(word,sentence)=>{
      await page.evaluate(([w,s])=>window.epubReader.lookup(w,{left:200,right:300,top:300,bottom:330},s),[word,sentence]);
      return page.locator('#meaning').textContent();
    };
    assert.match(await lookupIn('peeped','The chicks peeped loudly from their nest.'),/baby bird/);
    assert.match(await lookupIn('kids','The kids were each given small rations of food and water, and they were allowed—indeed encouraged—to fight over them.'),/child, adolescent/i);
    assert.match(await lookupIn('kids','The kids followed the goat into the barn.'),/young goat/i);
    assert.match(await lookupIn('kids','The goats grazed in the pasture. The kids followed.'),/young goat/i);
    assert.match(await lookupIn('kids','The sailors aboard the ship washed the wooden kids after serving food.'),/wooden mess tub/i);
    assert.match(await lookupIn('paramilitary','It was a paramilitary Lord of the Flies.'),/relating to a group of civilians trained/i);
    assert.match(await lookupIn('crane','The operator moved the steel girders with a crane.'),/lifting machine/i);
    assert.match(await lookupIn('crane','A crane spread its wings and flew away.'),/bird of the family/i);
    assert.match(await lookupIn('bank','We fished from the bank of the river.'),/edge of river/i);
    assert.match(await lookupIn('bank','She deposited the cheque at the bank.'),/financial|money/i);
    assert.match(await lookupIn('bank','She deposited the cheque at the bank on Monday.'),/financial|money/i);
    assert.match(await lookupIn('mind','So she was considering in her own mind whether the pleasure was worth the trouble.'),/capability for rational thought|aware of things|thought/i);
    assert.doesNotMatch(await page.locator('#meaning').textContent(),/to bring|to remember|pay attention|look after/i);
    assert.match(await lookupIn('getting up','She was getting up from her chair.'),/standing position/);
    assert.match(await lookupIn('getting','She was getting up from her chair.'),/standing position/);
    assert.match(await lookupIn('up','She was getting up from her chair.'),/standing position/);
    assert.match(await lookupIn('got up','She got up from her chair.'),/standing position/);
    assert.match(await lookupIn('getting up','She was getting up when her alarm rang.'),/rise from one's bed/);
    for(const typo of ['paramillitary','paramilitray','paramilitry','paramilixary']){
      assert.match(await lookupIn(typo,`It was a ${typo} training camp.`),/group of civilians trained/i,typo);
    }
    assert.match(await lookupIn('beutiful','A beutiful painting.'),/beauty/i);
    assert.match(await lookupIn('their','He walked over their to collect his belongings.'),/belonging/i);
    assert.match(await lookupIn('Beutiful','She met Beutiful yesterday.'),/No definition found/);
    for(const target of ['gettting up','gettting','up']){
      assert.match(await lookupIn(target,'She was gettting up from her chair.'),/standing position/,target);
      assert.equal(await page.locator('#meaning').isVisible(),true);
    }
    await context.setOffline(false);
    // Context-aware sense selection: pure helpers (sentence extraction, logit ranking, prompt format).
    const wsdInfo=await page.evaluate(()=>{
      const w=window.epubReader.wsd;
      const alice=w.contextFromText('Alice was beginning to get very tired of sitting by her sister on the bank, and of having nothing to do: once or twice she had peeped into the book her sister was reading, but it had no pictures or conversations in it.','peeped');
      const logits=new Array(128).fill(-20);logits[1]=9;logits[0]=5;logits[3]=1;
      const ranked=w.rankByLogits(logits,3,w.format);
      const none=new Array(128).fill(-20);none[w.format.nota_index]=12;none[0]=4;
      const noneRanked=w.rankByLogits(none,3,w.format);
      const short=[...logits];short[1]=0;short[0]=5;short[3]=-20;short[2]=5;
      const tie=w.rankByLogits(short,3,w.format);
      return {alice,ranked,noneRanked,tie,prompt:w.buildWsdPrompt('she had *peeped* into the book',['To make a sound.','To look furtively.'],w.format),state:w.state()};
    });
    assert.equal(wsdInfo.alice.marked,'once or twice she had *peeped* into the book her sister was reading.');
    assert.equal(wsdInfo.alice.plain,'once or twice she had peeped into the book her sister was reading.');
    assert.deepEqual(wsdInfo.ranked.order,[1,0,2]);
    assert.equal(wsdInfo.noneRanked,null,'none-of-the-above keeps the word-matching order');
    assert.deepEqual(wsdInfo.tie.order,[0,2,1],'ties keep dictionary order');
    assert.match(wsdInfo.prompt,/^she had \*peeped\* into the book\nA\. To make a sound\.\nB\. To look furtively\.\n[^\n]+\. none of the above\n\[unused0\] \[MASK\]$/);
    assert.deepEqual([wsdInfo.state.phase,wsdInfo.state.hasModel,wsdInfo.state.enabled,wsdInfo.state.supported,wsdInfo.state.eligible],['off',false,false,true,false]);
    // An installed model can make the final choice without exposing its status or alternatives.
    await page.evaluate(()=>{
      window.__ranked=[];
      window.epubReader.wsd.setTestRanker((senses,marked)=>{
        window.__ranked.push({marked,hidden:document.getElementById('meaning').hidden});
        return senses.filter(s=>/concealment/i.test(s)).concat(senses.filter(s=>!/concealment/i.test(s)));
      });
    });
    const sentence='She had peeped into the book her sister was reading.';
    assert.match(await lookupIn('peeped',sentence),/look forth from concealment/);
    assert.match(await lookupIn('peeped',sentence),/look forth from concealment/);
    assert.deepEqual(await page.evaluate(()=>window.__ranked),[{marked:'She had *peeped* into the book her sister was reading.',hidden:false}]);
    await page.evaluate(()=>window.epubReader.wsd.setTestRanker(null));
    await lookupCase('began','initiate');
    // these/those: best sense contains "indicating"/"indicated" in its text
    await lookupCase('these','Plural of this',/Past tense/);
    await lookupCase('those','Plural of that',/Past tense/);
    await lookupCase('qzxvbn','No definition found',/Past tense/);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('header #dictionary').count(),0);
    await page.locator('#appearance').click();
    await page.locator('#dictionary').click();
    await page.waitForFunction(()=>document.getElementById('controls').textContent.includes('Wiktionary (English)'));
    const dictPanel=await page.locator('#controls').textContent();
    assert.match(dictPanel,/words/);assert.doesNotMatch(dictPanel,/Webster/i);
    assert.match(dictPanel,/Context-aware definitions/);assert.match(dictPanel,/Download · 208 MB/);
    assert.ok(await page.evaluate(()=>assets.count)>1000000);
    await page.getByRole('button',{name:'Dictionary source & licenses',exact:true}).click();
    const licenseText=await page.locator('#controls pre').textContent();
    assert.match(licenseText,/Wiktionary contributors/);
    assert.match(licenseText,/Attribution-ShareAlike 4\.0/);
    assert.doesNotMatch(licenseText,/Matt Reagan|WebstersEnglishDictionary|Webster’s Unabridged/);
    await page.locator('#close').click();
    assert.equal(await page.locator('#epub').getAttribute('accept'),'.epub,application/epub+zip');
    await page.locator('#epub').setInputFiles({name:'not-a-book.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4')});
    await page.waitForFunction(()=>document.getElementById('toast').textContent==='Please choose an EPUB file.');
    assert.match(await page.locator('#title').textContent(),/Alice/);
    await page.locator('#epub').setInputFiles(epub);await page.waitForFunction(()=>document.getElementById('title').textContent==='Offline test book');
    await page.waitForFunction(()=>document.getElementById('toast').textContent.includes('Ready offline'));
    assert.equal(await page.locator('#chapters button').count(),2);
    assert.equal(await page.evaluate(()=>!!window.EPUB_SCRIPT_RAN),false);assert.equal(network.length,0);
    await page.locator('#page a').click();assert.match(await page.locator('#page').textContent(),/Everything stays offline/);
    assert.equal((await deskChrome()).hidden,true,'chapter link returns to full-screen reading');
    await clickEmpty();
    await page.locator('#bookmark').click();await page.reload();await page.waitForFunction(()=>document.getElementById('title').textContent==='Offline test book');
    assert.match(await page.locator('#page').textContent(),/Everything stays offline/);
    assert.equal((await deskChrome()).hidden,true,'reload returns to full-screen reading');
    await clickEmpty();
    await page.locator('#marks').click();assert.equal(await page.locator('#chapters button').count(),1);
    const ifo="StarDict's dict ifo file\nversion=2.4.2\nwordcount=1\nidxfilesize=18\nbookname=Pocket Test\nsametypesequence=m\n";
    const definition=Buffer.from('The joy of discovering something new.');
    const idx=Buffer.alloc(18);idx.write('curiosity');idx.writeUInt32BE(0,10);idx.writeUInt32BE(definition.length,14);
    const dictionary=path.join(out,'pocket.zip');fs.writeFileSync(dictionary,zipSync({'pocket.ifo':Buffer.from(ifo),'pocket.idx':idx,'pocket.dict':definition}));
    await page.locator('#dict').setInputFiles(dictionary);await page.waitForFunction(()=>document.getElementById('controls').textContent.includes('Pocket Test'));
    await page.locator('#close').click();
    await page.evaluate(()=>window.epubReader.lookup('curiosity',{left:400,right:450,top:250,bottom:275}));
    assert.match(await page.locator('#meaning').textContent(),/joy of discovering/);
    await page.keyboard.press('Escape');
    await page.locator('#prev').click();
    await page.waitForFunction(()=>document.getElementById('page').textContent.includes('Curiosity brings'));
    await page.evaluate(()=>{
      const t=document.querySelector('#page p').firstChild,a=t.textContent.indexOf('remarkable'),r=document.createRange();r.setStart(t,a);r.setEnd(t,a+'remarkable discoveries'.length);const s=getSelection();s.removeAllRanges();s.addRange(r);
    });
    await page.waitForTimeout(550);
    assert.equal(await page.locator('#meaning').isHidden(),true,'a selection without a dictionary entry does not open a popup');
    await page.locator('#page p').first().click();
    await page.waitForFunction(()=>document.getElementById('meaning').hidden);
    assert.equal((await deskChrome()).hidden,true,'clicking a paragraph does not reveal the bars');
    await clickEmpty();
    assert.equal((await deskChrome()).hidden,false,'clicking empty space reveals the bars');
    await clickEmpty();
    assert.equal((await deskChrome()).hidden,true,'clicking empty space again hides the bars');
    await clickEmpty();
    await page.locator('#library').click();await page.getByRole('button',{name:'Alice’s Adventures in Wonderland',exact:true}).click();
    await clickEmpty();
    await page.locator('#search').click();await page.locator('input[type=search]').fill('rabbit');await page.waitForFunction(()=>document.getElementById('controls').querySelector('button.wide'));
    await page.locator('#controls button.wide').first().click();await page.waitForSelector('#page mark');
    await context.setOffline(true);await page.reload();await page.waitForFunction(()=>document.querySelector('#page p'));await page.evaluate(()=>window.epubReader.lookup('remarkable',{left:200,right:300,top:300,bottom:330}));assert.match(await page.locator('#meaning').textContent(),/Worthy/);
    await context.setOffline(false);
    for(const width of [320,390,768]){
      await page.setViewportSize({width,height:844});await page.reload();await page.waitForFunction(()=>document.querySelector('#page p'));
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'horizontal overflow at '+width);
      if(width===390){
        assert.equal(await page.evaluate(()=>document.body.classList.contains('chrome-hidden')),true,'reading bars start hidden on phones');
        await page.mouse.click(370,450);assert.equal(await page.locator('#panel').isVisible(),true,'tapping the side margin reveals the reading bars');
        await page.screenshot({path:path.join(out,'mobile.png')});await page.locator('#panel').click();assert.equal(await page.locator('aside').isVisible(),true);assert.notEqual(await page.evaluate(()=>getComputedStyle(document.querySelector('aside')).backgroundColor),'rgba(0, 0, 0, 0)','mobile drawer needs an opaque background');await page.locator('#shade').click({position:{x:370,y:400}});
        await page.mouse.click(370,450);assert.equal(await page.evaluate(()=>document.body.classList.contains('chrome-hidden')),true,'tapping the side margin again hides the reading bars');
      }
    }
    // Phone regressions: full-screen reading bars, opaque drawer, lazy dictionary shards, tap-to-define without native selection, swipe navigation.
    const phone=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2});
    const m=await phone.newPage(),mErrors=[];m.on('pageerror',e=>mErrors.push(e.message));
    await m.goto('file:///'+path.join(base,'epub-reader.html').replace(/\\/g,'/'));
    await m.waitForFunction(()=>window.epubReader&&document.querySelector('#page p'));
    assert.equal(await m.locator('script[id^="words-"]').count(),27);
    assert.deepEqual(await m.evaluate(()=>window.epubReader.loadedShards),[]);
    const chrome=()=>m.evaluate(()=>({hidden:document.body.classList.contains('chrome-hidden'),header:!!document.querySelector('body > header').offsetHeight,footer:!!document.querySelector('footer').offsetHeight,scroll:document.getElementById('scroll').offsetHeight}));
    assert.deepEqual(await chrome(),{hidden:true,header:false,footer:false,scroll:844},'phone reading starts full-screen with no header, footer or page number');
    const cdp=await phone.newCDPSession(m);
    const touch=(type,points)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:points});
    const tap=async(x,y)=>{await touch('touchStart',[{x,y}]);await m.waitForTimeout(30);await touch('touchEnd',[]);await m.waitForTimeout(460)};
    const swipe=async(x1,y1,x2,y2)=>{await touch('touchStart',[{x:x1,y:y1}]);for(let i=1;i<=8;i++)await touch('touchMove',[{x:x1+(x2-x1)*i/8,y:y1+(y2-y1)*i/8}]);await touch('touchEnd',[]);await m.waitForTimeout(150)};
    await tap(365,400);
    assert.deepEqual(await chrome(),{hidden:false,header:true,footer:true,scroll:731},'tapping the side margin reveals the bars');
    await m.locator('#panel').click();
    assert.equal(await m.evaluate(()=>{const c=getComputedStyle(document.querySelector('aside')).backgroundColor;return c!=='transparent'&&!/rgba\(0, 0, 0, 0\)/.test(c)}),true,'mobile drawer needs an opaque background');
    await m.locator('#shade').click({position:{x:370,y:400}});
    await tap(365,400);
    assert.equal((await chrome()).hidden,true,'tapping the side margin again hides the bars');
    const wordPos=await m.evaluate(()=>{const w=document.createTreeWalker(document.getElementById('page'),NodeFilter.SHOW_TEXT);let n;while((n=w.nextNode())){const at=n.nodeValue.indexOf('tired');if(at>=0){const r=document.createRange();r.setStart(n,at+2);r.setEnd(n,at+3);const b=r.getBoundingClientRect();return {x:b.left+b.width/2,y:b.top+b.height/2}}}});
    await touch('touchStart',[{x:wordPos.x,y:wordPos.y}]);await touch('touchEnd',[]);
    await m.waitForFunction(()=>document.getElementById('meaning').textContent.includes('rest or sleep'));
    assert.equal((await chrome()).hidden,true,'tapping a word must not reveal the bars');
    const tapState=await m.evaluate(()=>({selected:getSelection().toString(),collapsed:getSelection().isCollapsed,highlight:CSS.highlights?CSS.highlights.has('tapword'):!!document.getElementById('tapmark'),shards:window.epubReader.loadedShards}));
    assert.equal(tapState.selected,'','tap lookup must not create a native text selection');
    assert.equal(tapState.collapsed,true);
    assert.equal(tapState.highlight,true,'tapped word should be highlighted');
    assert.deepEqual(tapState.shards,['t'],'tap lookup should decode only the shard it needs');
    await touch('touchStart',[{x:365,y:760}]);await touch('touchEnd',[]);
    await m.waitForFunction(()=>document.getElementById('meaning').hidden);
    assert.equal((await chrome()).hidden,true,'tapping the side margin only closes the popup when it is open');
    await phone.setOffline(true);
    const phrasePositions=await m.evaluate(()=>{
      const walker=document.createTreeWalker(document.getElementById('page'),NodeFilter.SHOW_TEXT);
      let node;
      while((node=walker.nextNode())){
        const at=node.textContent.indexOf('getting up');if(at<0)continue;
        const range=document.createRange();range.setStart(node,at+2);range.setEnd(node,at+3);
        const bounds=range.getBoundingClientRect();
        if(bounds.bottom>innerHeight)document.getElementById('scroll').scrollTop+=bounds.top-innerHeight/2;
        return [at+2,at+9].map(offset=>{
          range.setStart(node,offset);range.setEnd(node,offset+1);
          const r=range.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};
        });
      }
    });
    await m.waitForTimeout(100);
    for(const {x,y} of phrasePositions){
      await tap(x,y);
      assert.match(await m.locator('#meaning').textContent(),/standing position/);
      assert.equal(await m.evaluate(()=>[...CSS.highlights.get('tapword')][0].toString()),'getting up');
      await tap(365,760);
    }
    await phone.setOffline(false);
    assert.equal(await m.locator('#chapter').textContent(),'1 / 12');
    await swipe(330,430,70,440);await m.waitForFunction(()=>document.getElementById('chapter').textContent==='2 / 12');
    assert.match(await m.locator('#page h1').textContent(),/Pool of Tears/);
    await swipe(70,430,330,440);await m.waitForFunction(()=>document.getElementById('chapter').textContent==='1 / 12');
    await tap(365,400);assert.equal((await chrome()).hidden,false);
    await swipe(330,430,70,440);await m.waitForFunction(()=>document.getElementById('chapter').textContent==='2 / 12');
    assert.equal((await chrome()).hidden,true,'changing chapter returns to full-screen reading');
    await swipe(70,430,330,440);await m.waitForFunction(()=>document.getElementById('chapter').textContent==='1 / 12');
    await swipe(200,620,205,220);await m.waitForTimeout(150);
    assert.equal(await m.locator('#chapter').textContent(),'1 / 12','vertical swipe must not change chapter');
    assert.deepEqual(mErrors,[]);
    await phone.close();
    // Android "On this phone" books section with a mocked local bridge (the real bridge lives in MainActivity.java).
    const android=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2});
    await android.addInitScript(()=>{
      window.AndroidLibrary={
        granted:()=>sessionStorage.getItem('mock-granted')==='1',
        requestAccess:()=>{sessionStorage.setItem('mock-granted','1');setTimeout(()=>window.__androidAccessChanged&&window.__androidAccessChanged(),40)},
        listBooks:()=>{setTimeout(()=>window.__phoneBooks(JSON.stringify([{path:'/storage/emulated/0/Download/test.epub',name:'test.epub',title:'test',size:2048,modified:Date.now(),folder:'Download'}])),40)}
      };
    });
    const epubBytes=fs.readFileSync(epub);
    const phoneEpub=zipSync({...zip,
      'OPS/book.opf':strToU8(new TextDecoder().decode(zip['OPS/book.opf']).replace('</manifest>','<item id="cover" href="cover.jpg" media-type="image/jpeg" properties="cover-image"/></manifest>')),
      'OPS/cover.jpg':fs.readFileSync(path.join(__dirname,'data','rabbit.jpg')),
      'OPS/two.xhtml':strToU8('<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>The end</h1>'+ '<p>Everything stays offline.</p>'.repeat(80)+'</body></html>')
    });
    await android.route('https://phone-books.local/**',route=>route.fulfill({status:200,headers:{'Access-Control-Allow-Origin':'*','Content-Type':'application/epub+zip'},body:Buffer.from(phoneEpub)}));
    const a=await android.newPage(),aErrors=[];a.on('pageerror',e=>aErrors.push(e.message));
    await a.goto('file:///'+path.join(base,'epub-reader.html').replace(/\\/g,'/'));
    await a.waitForFunction(()=>window.epubReader&&document.querySelector('#page p'));
    assert.equal(await a.evaluate(()=>document.body.classList.contains('chrome-hidden')),true);
    assert.equal(await a.evaluate(()=>{const s=window.epubReader.wsd.state();return s.android&&!s.supported&&s.issue==='android'}),true);
    await a.getByRole('heading',{name:'Library',exact:true}).waitFor();
    await a.locator('#close').click();
    await a.mouse.click(365,400);
    await a.locator('#panel').click();await a.locator('#appearance').click();await a.locator('#dictionary').click();
    await a.waitForFunction(()=>document.querySelector('#controls .wsd-section'));
    assert.match(await a.locator('#controls .wsd-section').textContent(),/not included in the Android app/i);
    assert.equal(await a.locator('#controls .wsd-section button').isDisabled(),true,'the Android app cannot download the context model');
    const apkPage=path.join(__dirname,'android','build','assets','index.html');
    if(fs.existsSync(apkPage))assert.equal(/id="wsd-/.test(fs.readFileSync(apkPage,'utf8')),false,'the Android package strips the embedded context runtime');
    await a.locator('#close').click();
    await a.locator('#shade').click({position:{x:370,y:400}});
    await a.locator('#panel').click();await a.locator('#library').click();
    await a.getByRole('button',{name:'Allow access',exact:true}).click();
    await a.waitForFunction(()=>document.querySelector('.phone-cover img')?.naturalWidth>0);
    assert.match(await a.locator('#controls .section-head').textContent(),/On this phone/);
    assert.match(await a.locator('.phone-book').first().textContent(),/Offline test bookTest AuthorStart reading/);
    await a.locator('.phone-book').first().click();
    await a.waitForFunction(()=>document.getElementById('title').textContent==='Offline test book');
    assert.match(await a.locator('#page').textContent(),/Curiosity brings remarkable discoveries/);
    assert.equal(await a.evaluate(()=>document.getElementById('overlay').hidden),true);
    assert.equal(await a.evaluate(()=>document.body.classList.contains('chrome-hidden')),true);
    await a.keyboard.press('ArrowRight');
    await a.waitForFunction(()=>document.getElementById('chapter').textContent==='2 / 2');
    const readPosition=await a.locator('#scroll').evaluate(scroll=>{
      scroll.scrollTop=1203;
      window.__saveReadingPosition();
      return scroll.scrollTop;
    });
    assert.ok(readPosition>1000);
    await a.reload();
    await a.getByRole('button',{name:'Continue reading',exact:true}).click();
    await a.waitForFunction(()=>document.getElementById('title').textContent==='Offline test book');
    assert.equal(await a.locator('#chapter').textContent(),'2 / 2');
    await a.waitForFunction(expected=>Math.abs(document.getElementById('scroll').scrollTop-expected)<=5,readPosition);
    assert.deepEqual(aErrors,[]);
    await android.close();
    // PC "On this PC" books folder (File System Access API mocked; the real picker is a native dialog).
    const pcctx=await browser.newContext({viewport:{width:1440,height:1000}});
    const epubB64=fs.readFileSync(epub).toString('base64');
    await pcctx.addInitScript(b64=>{
      window.__mockEpub=b64;
      window.showDirectoryPicker=async()=>{
        const bytes=()=>{const bin=atob(window.__mockEpub),u=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)u[i]=bin.charCodeAt(i);return u};
        const fileEntry=name=>({kind:'file',name,getFile:async()=>new File([bytes()],name,{type:'application/epub+zip'})});
        const dirHandle={name:'My Books',kind:'directory',queryPermission:async()=> 'granted',requestPermission:async()=> 'granted',getFileHandle:async name=>({getFile:async()=>new File([bytes()],name,{type:'application/epub+zip'})}),getDirectoryHandle:async()=>({getFileHandle:async name=>({getFile:async()=>new File([bytes()],name,{type:'application/epub+zip'})})})};
        dirHandle.values=async function*(){
          yield fileEntry('test.epub');
          yield {kind:'file',name:'cover.jpg',getFile:async()=>new File(['x'],'cover.jpg')};
          yield {kind:'directory',name:'More',values:async function*(){yield fileEntry('nested.epub')}};
        };
        return dirHandle;
      };
    },epubB64);
    const pc=await pcctx.newPage(),pcErrors=[];pc.on('pageerror',e=>pcErrors.push(e.message));
    await pc.goto('file:///'+path.join(base,'epub-reader.html').replace(/\\/g,'/'));
    await pc.waitForFunction(()=>window.epubReader&&document.querySelector('#page p'));
    await pc.mouse.click(1400,500);await pc.waitForTimeout(460);
    await pc.locator('#library').click();
    assert.equal(await pc.locator('#dialog h2').textContent(),'Books');
    await pc.waitForFunction(()=>document.querySelector('#controls .pc-books'));
    assert.match(await pc.locator('#controls').textContent(),/On this PC/);
    await pc.getByRole('button',{name:'Choose books folder',exact:true}).click();
    await pc.waitForFunction(()=>document.querySelectorAll('#controls .pc-books > button b').length===2);
    const listed=await pc.locator('#controls .pc-books > button').allTextContents();
    assert.equal(listed.length,2);
    assert.match(listed[0],/^testMy Books/);
    assert.match(listed[1],/^nestedMore/);
    assert.match(await pc.locator('#controls').textContent(),/Open EPUB files/);
    await pc.locator('#controls .pc-books > button').first().click();
    await pc.waitForFunction(()=>document.getElementById('title').textContent==='Offline test book');
    assert.match(await pc.locator('#page').textContent(),/Curiosity brings remarkable discoveries/);
    assert.equal(await pc.evaluate(()=>document.getElementById('overlay').hidden),true);
    assert.equal(await pc.evaluate(()=>document.body.classList.contains('chrome-hidden')),true);
    await pc.mouse.click(1400,500);await pc.waitForTimeout(460);
    await pc.locator('#library').click();
    await pc.waitForFunction(()=>document.querySelector('#controls .folder-line'));
    assert.match(await pc.locator('#controls .folder-line').textContent(),/My Books/);
    assert.deepEqual(pcErrors,[]);
    await pcctx.close();
    assert.deepEqual(errors,[]);await context.close();
    const server=http.createServer((req,res)=>{
      const name=req.url==='/'?'index.html':req.url.slice(1).split('?')[0];const file=path.join(base,'web',path.basename(name));
      if(!fs.existsSync(file)){res.writeHead(404);return res.end()}
      res.setHeader('Content-Type',name.endsWith('.js')?'application/javascript':name.endsWith('.png')?'image/png':name.endsWith('.webmanifest')?'application/manifest+json':'text/html');res.end(fs.readFileSync(file));
    });
    await new Promise(r=>server.listen(0,'127.0.0.1',r));
    try{
      const ctx=await browser.newContext(),p=await ctx.newPage();await p.goto('http://localhost:'+server.address().port+'/');await p.evaluate(()=>navigator.serviceWorker.ready);await p.reload();await p.waitForFunction(()=>!!navigator.serviceWorker.controller);await ctx.setOffline(true);await p.reload();await p.waitForFunction(()=>document.querySelector('#page p'));await p.evaluate(()=>window.epubReader.lookup('remarkable',{left:200,right:300,top:300,bottom:330}));assert.match(await p.locator('#meaning').textContent(),/Worthy/);await ctx.close();
    }finally{server.close()}
    console.log('PASS: offline standalone, selection lookup, Wiktionary content/attribution, EPUB import/sanitization/navigation, persistence, bookmarks, StarDict import/priority, search, 320/390/768px layouts, full-screen reading bars on desktop and phone, drawer/swipe/tap-to-define/lazy shards, Android phone-books bridge, offline installed web app.');
  }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
