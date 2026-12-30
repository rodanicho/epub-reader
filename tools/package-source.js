const fs=require('node:fs'),path=require('node:path'),{zipSync}=require('fflate');
const root=path.resolve(__dirname,'..');
const paths=['src','data','build.js','package.json','package-lock.json','README.md','LICENSE','.gitignore','test.js','test-wsd.js','test-fixtures','android/MainActivity.java','android/AndroidManifest.xml','android/build.js','models/tokenizer-hf.json','models/model_metadata-hf.json','models/tokenizer_config-hf.json','models/calibration.json','models/config-hf.json','tools/finish-image.ps1','tools/create-test-device.ps1','tools/repair-sdk-metadata.ps1','tools/enable-emulator-acceleration.ps1','tools/check-emulator.js','tools/boot-test.js','tools/package-source.js','tools/repo.xml','tools/google-images.xml'];
const entries={};
function add(relative){
  if(relative.endsWith('.pem'))return;
  const absolute=path.join(root,relative);
  if(fs.statSync(absolute).isDirectory())for(const name of fs.readdirSync(absolute))add(relative+'/'+name);
  else entries['epub-reader/'+relative]=fs.readFileSync(absolute);
}
for(const p of paths)add(p);
fs.writeFileSync(path.join(root,'release','epub-reader-source.zip'),zipSync(entries));
console.log('Created source archive, without local signing keys or installed dependencies.');
