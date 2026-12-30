const path=require('path'),assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const url='file:///'+path.resolve(__dirname,'release/epub-reader.html').replace(/\\/g,'/');
const exe='C:/Program Files/Google/Chrome/Application/chrome.exe';
const log=(...a)=>console.log('[verify]',...a);
(async()=>{
  const browser=await chromium.launch({executablePath:exe,headless:true});
  try{
    // ---------- DESKTOP ----------
    const dctx=await browser.newContext({viewport:{width:1440,height:1000}}),dp=await dctx.newPage();
    const derr=[];dp.on('pageerror',e=>derr.push(e.message));
    await dp.goto(url);await dp.waitForFunction(()=>window.epubReader&&document.querySelector('#page p'));
    const dBars=()=>dp.evaluate(()=>({cls:document.body.className,hidden:document.body.classList.contains('chrome-hidden'),header:document.querySelector('header').offsetHeight,footer:document.querySelector('footer').offsetHeight,aside:!!document.querySelector('aside').offsetWidth}));
    let db=await dBars();
    assert.equal(db.hidden,true,'desktop starts full-screen');assert.equal(db.header,0);assert.equal(db.footer,0);assert.equal(db.aside,false,'sidebar hidden while reading full-screen');
    await dp.mouse.click(1400,500);await dp.waitForTimeout(460); // empty space beside the page
    db=await dBars();
    assert.equal(db.hidden,false,'clicking empty space reveals bars');assert.ok(db.header>0);assert.ok(db.footer>0);assert.equal(db.aside,true,'sidebar returns with bars');
    log('desktop load: bars hidden; empty-space click reveals bars + sidebar');
    // clicking a paragraph must not toggle the bars
    const para=await dp.evaluate(()=>{const p=document.querySelector('#page p');const b=p.getBoundingClientRect();return{x:b.x+30,y:b.y+10}});
    await dp.mouse.click(para.x,para.y);
    assert.equal((await dBars()).hidden,false,'clicking a paragraph must not hide bars');
    await dp.mouse.click(1400,500);await dp.waitForTimeout(460);
    assert.equal((await dBars()).hidden,true,'clicking empty space again hides bars');
    log('desktop paragraph click inert; second empty-space click hides bars');
    await dp.mouse.click(1400,500);await dp.waitForTimeout(460);
    await dp.evaluate(()=>{const t=document.querySelector('#page p').firstChild,r=document.createRange();const p=t.textContent.indexOf('tired');r.setStart(t,p);r.setEnd(t,p+5);const s=getSelection();s.removeAllRanges();s.addRange(r);});
    await dp.waitForFunction(()=>!document.getElementById('meaning').hidden&&document.getElementById('meaning').textContent.includes('rest or sleep'));
    assert.deepEqual(await dp.locator('#meaning > *').evaluateAll(nodes=>nodes.map(node=>node.tagName)),['P']);
    await dp.mouse.click(500,800);await dp.waitForFunction(()=>document.getElementById('meaning').hidden);
    await dp.evaluate(()=>getSelection().removeAllRanges());
    await dp.evaluate(()=>{const w=document.createTreeWalker(document.getElementById('page'),NodeFilter.SHOW_TEXT);let n;while(n=w.nextNode()){const i=n.textContent.indexOf('sister');if(i>=0){const r=document.createRange();r.setStart(n,i);r.setEnd(n,i+6);const b=r.getBoundingClientRect();n.parentElement.dispatchEvent(new MouseEvent('click',{bubbles:true,clientX:b.x+b.width/2,clientY:b.y+b.height/2}));break}}});
    await dp.waitForTimeout(700);
    assert.equal(await dp.evaluate(()=>document.getElementById('meaning').hidden),true,'desktop click-to-lookup must stay removed');
    assert.deepEqual(derr,[]);
    log('desktop contract OK: full-screen default, empty-space toggle, definition-only popup, outside-click closes, word click inert');
    await dctx.close();

    // ---------- MOBILE 390px ----------
    const mctx=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true}),mp=await mctx.newPage();
    const merr=[];mp.on('pageerror',e=>merr.push(e.message));
    await mp.goto(url);await mp.waitForFunction(()=>window.epubReader&&document.querySelector('#page p'));
    const hidden=()=>mp.evaluate(()=>({ch:document.body.classList.contains('chrome-hidden'),header:document.querySelector('header').offsetHeight,footer:document.querySelector('footer').offsetHeight}));
    let st=await hidden();
    assert.equal(st.ch,true,'bars hidden at load on phone');assert.equal(st.header,0);assert.equal(st.footer,0);
    log('load: bars hidden',st);
    // gutter tap reveals
    await mp.touchscreen.tap(8,400);await mp.waitForTimeout(460);
    st=await hidden();assert.equal(st.ch,false,'gutter tap reveals bars');log('gutter tap 1: bars shown');
    // gutter tap hides again
    await mp.touchscreen.tap(8,400);await mp.waitForTimeout(460);
    st=await hidden();assert.equal(st.ch,true,'second gutter tap hides bars');log('gutter tap 2: bars hidden');
    // word tap defines, bars stay hidden
    const spot=await mp.evaluate(()=>{const w=document.createTreeWalker(document.getElementById('page'),NodeFilter.SHOW_TEXT);let n;while(n=w.nextNode()){const i=n.textContent.indexOf('tired');if(i>=0){const r=document.createRange();r.setStart(n,i);r.setEnd(n,i+5);const b=r.getBoundingClientRect();return{x:b.x+b.width/2,y:b.y+b.height/2}}}return null});
    assert.ok(spot,'tired not found');
    await mp.touchscreen.tap(spot.x,spot.y);
    await mp.waitForFunction(()=>!document.getElementById('meaning').hidden&&document.getElementById('meaning').textContent.includes('rest or sleep'));
    st=await hidden();assert.equal(st.ch,true,'word tap must NOT reveal bars');
    log('word tap: popup shown, bars still hidden');
    // gutter tap with popup open: closes popup only
    await mp.touchscreen.tap(8,400);await mp.waitForTimeout(460);
    const closedOnly=await mp.evaluate(()=>({meaningHidden:document.getElementById('meaning').hidden,ch:document.body.classList.contains('chrome-hidden')}));
    assert.equal(closedOnly.meaningHidden,true,'gutter tap closes popup');assert.equal(closedOnly.ch,true,'popup-open gutter tap must not reveal bars');
    log('popup-open gutter tap: popup closed, bars still hidden');
    // second gutter tap reveals
    await mp.touchscreen.tap(8,400);await mp.waitForTimeout(460);
    st=await hidden();assert.equal(st.ch,false);log('gutter tap 3: bars shown');
    // chapter change hides bars
    await mp.locator('#next').tap();await mp.waitForFunction(()=>document.getElementById('chapter').textContent.startsWith('2'));
    st=await hidden();assert.equal(st.ch,true,'chapter change hides bars');log('chapter change: bars hidden again');
    // drawer opaque and reachable
    await mp.touchscreen.tap(8,400);await mp.waitForTimeout(460);
    await mp.locator('#panel').tap();await mp.waitForFunction(()=>{const a=document.querySelector('aside');return a&&getComputedStyle(a).visibility!=='hidden'&&a.getBoundingClientRect().width>0});
    const drawer=await mp.evaluate(()=>{const a=document.querySelector('aside');const cs=getComputedStyle(a);const m=cs.backgroundColor.match(/rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?/);return{bg:cs.backgroundColor,alpha:m?(m[4]===undefined?1:parseFloat(m[4])):1,width:a.getBoundingClientRect().width}});
    assert.ok(drawer.alpha>=0.99,'drawer must be opaque, got '+drawer.bg);
    log('drawer opaque:',drawer);
    await mp.touchscreen.tap(360,400);await mp.waitForTimeout(200);
    assert.equal(await mp.evaluate(()=>{const a=document.querySelector('aside');return a.getBoundingClientRect().width}),0,'shade tap closes drawer');
    assert.deepEqual(merr,[]);
    log('MOBILE chrome contract OK');
    await mctx.close();
    console.log('PASS: desktop full-screen chrome hide/reveal + phone chrome hide/reveal/swipe-drawer behavior verified');
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
