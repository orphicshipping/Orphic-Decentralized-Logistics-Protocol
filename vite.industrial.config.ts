import {defineConfig} from 'vite';
import {existsSync,readFileSync,mkdirSync,copyFileSync} from 'node:fs';
import {resolve} from 'node:path';
/** Local review transfer bytes only; default public build never imports this entry. */
export default defineConfig({base:'./',build:{target:'es2022',outDir:'dist-industrial',rollupOptions:{input:'industrial.html'},chunkSizeWarningLimit:1500},server:{host:'127.0.0.1'},plugins:[{name:'internal-review-data',closeBundle(){
  if(!existsSync('.industrial-data/index.json'))throw new Error('INSTALL_GSC_REVIEW_FIRST');
  const index=JSON.parse(readFileSync('.industrial-data/index.json','utf8'));
  if(!/^review-[0-9a-f]{64}\.json$/.test(index.file))throw new Error('INVALID_REVIEW_PATH');
  mkdirSync('dist-industrial/industrial-data',{recursive:true});
  for(const file of ['index.json',index.file])copyFileSync(resolve('.industrial-data',file),resolve('dist-industrial/industrial-data',file));
}}]});
