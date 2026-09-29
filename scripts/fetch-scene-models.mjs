/** Explicit asset installation for the separate scene build. No default-page fetch. */
import {readFile,mkdir,writeFile,rename} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const manifest=JSON.parse(await readFile(new URL('../scene-models.json',import.meta.url),'utf8'));
const root=new URL('../.scene-assets/',import.meta.url);await mkdir(root,{recursive:true});
for(const m of manifest.models){
  const file=new URL(m.file,root);let bytes;
  try{bytes=await readFile(file);}catch{}
  const digest=b=>createHash('sha1').update(`blob ${b.length}\0`).update(b).digest('hex');
  if(!bytes||digest(bytes)!==m.blob){
    const url=`https://raw.githubusercontent.com/${manifest.upstream}/${manifest.commit}/public/models/${m.file}`;
    const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(20000)});
    if(!response.ok)throw new Error(`ASSET_DOWNLOAD_FAILED:${m.id}`);
    const chunks=[];let size=0;
    for await(const chunk of response.body){size+=chunk.byteLength;if(size>m.bytes)throw new Error('ASSET_SIZE_MISMATCH');chunks.push(chunk);}
    bytes=Buffer.concat(chunks);
  }
  if(bytes.length!==m.bytes||digest(bytes)!==m.blob)throw new Error(`ASSET_INTEGRITY_FAILED:${m.id}`);
  if(bytes.readUInt32LE(0)!==0x46546c67||bytes.readUInt32LE(4)!==2||bytes.readUInt32LE(8)!==bytes.length)throw new Error('INVALID_GLB');
  const data=JSON.parse(bytes.subarray(20,20+bytes.readUInt32LE(12)).toString('utf8'));
  for(const entry of [...(data.buffers??[]),...(data.images??[])])if(entry.uri)throw new Error('EXTERNAL_GLB_RESOURCE');
  const temp=new URL(`${m.file}.tmp`,root);await writeFile(temp,bytes);await rename(temp,file);
  console.log(`${m.id}: verified ${bytes.length} bytes ${m.blob}`);
}
await writeFile(new URL('ATTRIBUTION.json',root),JSON.stringify(manifest,null,2));
