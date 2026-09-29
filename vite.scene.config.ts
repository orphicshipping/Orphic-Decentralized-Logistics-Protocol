import {defineConfig} from 'vite';
import {readFileSync,existsSync,mkdirSync,cpSync} from 'node:fs';
import {resolve} from 'node:path';
import manifest from './scene-models.json';
const allowed=new Set(manifest.models.map(m=>m.file).concat('ATTRIBUTION.json'));
export default defineConfig({base:'./',build:{target:'es2022',outDir:'dist-scene',rollupOptions:{input:'scene.html'},chunkSizeWarningLimit:1500},
  plugins:[{name:'bounded-scene-assets',configureServer(server){server.middlewares.use((req,res,next)=>{
    const path=(req.url??'').split('?')[0];if(!path.startsWith('/models/'))return next();
    const name=path.slice(8);if(!allowed.has(name))return next();const file=resolve('.scene-assets',name);
    if(!existsSync(file)){res.statusCode=404;res.end('Model not installed');return;}
    res.setHeader('Content-Type',name.endsWith('.glb')?'model/gltf-binary':'application/json');res.end(readFileSync(file));
  });},closeBundle(){if(existsSync('.scene-assets')){mkdirSync('dist-scene/models',{recursive:true});
    for(const name of allowed){const f=resolve('.scene-assets',name);if(existsSync(f))cpSync(f,resolve('dist-scene/models',name));}}}}],server:{host:'127.0.0.1'}});
