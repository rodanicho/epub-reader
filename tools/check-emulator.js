const cp=require('node:child_process'),fs=require('node:fs'),path=require('node:path');
const adb=path.join(process.env.LOCALAPPDATA,'Android','Sdk','platform-tools','adb.exe');
const serial='emulator-5580';
const deadline=Date.now()+300000;
const statusPath=path.join(__dirname,'emulator-boot-status.json');
function adbCall(args,timeout=8000){
  const run=cp.spawnSync(adb,['-s',serial,...args],{encoding:'utf8',timeout});
  return {ok:!run.error&&run.status===0,out:(run.stdout||'').trim(),error:run.error,status:run.status};
}
function sleep(ms){Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,ms)}
const result={state:'booting',serial,started:new Date().toISOString()};
fs.writeFileSync(statusPath,JSON.stringify(result,null,2));
let lastState='';
while(Date.now()<deadline){
  const state=adbCall(['get-state']);
  if(state.ok){
    const boot=adbCall(['shell','getprop','sys.boot_completed']);
    const note='state='+state.out+' boot='+boot.out;
    if(note!==lastState){lastState=note;console.log(new Date().toISOString(),note)}
    if(boot.ok&&boot.out==='1'){
      const prop=name=>adbCall(['shell','getprop',name]).out;
      result.state='booted';result.android=prop('ro.build.version.release');result.api=prop('ro.build.version.sdk');result.time=new Date().toISOString();
      break;
    }
  }else if(Date.now()>deadline-285000){}
  sleep(3000);
}
if(result.state!=='booted'){result.state='failed';result.error='Device did not finish booting within 300 seconds.';result.time=new Date().toISOString()}
fs.writeFileSync(statusPath,JSON.stringify(result,null,2));
console.log(JSON.stringify(result,null,2));
try{adbCall(['emu','kill'])}catch{}
