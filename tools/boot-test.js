const cp=require('node:child_process'),fs=require('node:fs'),path=require('node:path');
const emulator=path.join(process.env.LOCALAPPDATA,'Android','Sdk','emulator','emulator.exe');
const log=fs.openSync(path.join(__dirname,'emulator-boot.log'),'w');
const err=fs.openSync(path.join(__dirname,'emulator-boot-error.log'),'w');
let checker;
const args=['-avd','epub-reader-api22','-port','5580','-no-window','-no-audio','-no-snapshot','-partition-size','1024','-gpu','swiftshader_indirect','-memory','1024','-cores','2','-no-boot-anim'];
const handle=cp.spawn(emulator,args,{stdio:['ignore',log,err],windowsHide:true});
fs.writeFileSync(path.join(__dirname,'emulator-launch-args.txt'),args.join('\n'));
let finished=false;
function finish(){
  if(finished)return;finished=true;
  let status={state:'failed'};
  try{status=JSON.parse(fs.readFileSync(path.join(__dirname,'emulator-boot-status.json'),'utf8'))}catch{}
  if(status.state!=='booted'){
    try{cp.execFileSync(path.join(process.env.LOCALAPPDATA,'Android','Sdk','platform-tools','adb.exe'),['-s','emulator-5580','emu','kill'],{timeout:8000,stdio:'ignore'})}catch{}
    try{handle.kill()}catch{}
  }
  process.exit(status.state==='booted'?0:1);
}
handle.on('error',error=>{fs.writeFileSync(path.join(__dirname,'emulator-boot-status.json'),JSON.stringify({state:'failed',error:error.message},null,2));process.exit(1)});
handle.on('exit',(code,signal)=>{
  fs.writeFileSync(path.join(__dirname,'emulator-exit-status.json'),JSON.stringify({code,signal,time:new Date().toISOString()}));
  if(code!==0){if(checker)checker.kill();process.exitCode=1;setTimeout(()=>process.exit(1),2000)}
});
setTimeout(()=>{checker=cp.spawn(process.execPath,[path.join(__dirname,'check-emulator.js')],{stdio:'inherit',windowsHide:true});checker.on('exit',finish)},6000);
setTimeout(()=>{console.error('Boot-test watchdog elapsed without a result.');finish()},390000);
