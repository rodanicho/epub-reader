const fs=require('fs'),path=require('path'),cp=require('child_process'),{unzipSync,zipSync}=require('fflate');
const root=path.resolve(__dirname,'..');process.chdir(root);
const sdk=process.env.ANDROID_HOME||path.join(process.env.LOCALAPPDATA,'Android','Sdk');
const java=path.join(process.env.ProgramFiles,'Android','Android Studio','jbr','bin');
const tool=path.join(sdk,'build-tools','36.0.0');
const jar=path.join(sdk,'platforms','android-35','android.jar');
const build=path.join(root,'android','build'),assets=path.join(build,'assets');
for(const p of [build,assets,path.join(build,'classes'),path.join(build,'dex'),path.join(build,'res','drawable')])fs.mkdirSync(p,{recursive:true});
// The context model is not offered in the Android app (no network permission, low-memory devices),
// so the inert runtime blobs are stripped from the packaged page.
const page=fs.readFileSync('release/epub-reader.html','utf8').replace(/<script type="text\/plain" id="wsd-[^"]+">[^<]*<\/script>/g,'');
fs.writeFileSync(path.join(assets,'index.html'),page);fs.copyFileSync('release/web/192.png',path.join(build,'res','drawable','icon.png'));
function run(exe,args){console.log(path.basename(exe),args.join(' '));cp.execFileSync(exe,args,{stdio:'inherit',env:{...process.env,JAVA_HOME:path.dirname(java)}})}
run(path.join(java,'javac.exe'),['--release','8','-classpath',jar,'-d',path.join(build,'classes'),'android/MainActivity.java']);
run(path.join(java,'java.exe'),['-cp',path.join(tool,'lib','d8.jar'),'com.android.tools.r8.D8','--lib',jar,'--min-api','21','--output',path.join(build,'dex'),...fs.readdirSync(path.join(build,'classes','local','epub','reader')).map(f=>path.join(build,'classes','local','epub','reader',f))]);
run(path.join(tool,'aapt.exe'),['package','-f','-M','android/AndroidManifest.xml','-I',jar,'-A',assets,'-S',path.join(build,'res'),'-F',path.join(build,'unsigned.apk')]);
const files=unzipSync(fs.readFileSync(path.join(build,'unsigned.apk')));files['classes.dex']=fs.readFileSync(path.join(build,'dex','classes.dex'));files['resources.arsc']=[files['resources.arsc'],{level:0}];fs.writeFileSync(path.join(build,'with-dex.apk'),zipSync(files));
run(path.join(tool,'zipalign.exe'),['-f','4',path.join(build,'with-dex.apk'),path.join(build,'aligned.apk')]);
const key=path.join(__dirname,'local-signing.p12');
if(!fs.existsSync(key))run(path.join(java,'keytool.exe'),['-genkeypair','-keystore',key,'-storepass','epub-reader-local','-alias','epub-reader','-keyalg','RSA','-keysize','2048','-validity','10000','-dname','CN=epub-reader local build']);
const signjar=path.join(tool,'lib','apksigner.jar');
run(path.join(java,'java.exe'),['-jar',signjar,'sign','--ks',key,'--ks-pass','pass:epub-reader-local','--out','release/epub-reader.apk',path.join(build,'aligned.apk')]);
run(path.join(java,'java.exe'),['-jar',signjar,'verify','--verbose','release/epub-reader.apk']);
run(path.join(tool,'aapt.exe'),['dump','badging','release/epub-reader.apk']);
