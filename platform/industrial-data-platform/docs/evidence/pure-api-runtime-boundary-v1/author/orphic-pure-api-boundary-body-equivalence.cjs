const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict'), {execFileSync} = require('node:child_process'), {createHash}=require('node:crypto');
const root='/workspace/orphic-pure-api-runtime-boundary/platform/industrial-data-platform',ts=require(path.join(root,'node_modules/typescript'));
function baseline(file){return execFileSync('git',['show','cf56385:platform/industrial-data-platform/'+file],{cwd:root,encoding:'utf8'});}
function parsed(file,text){return ts.createSourceFile(file,text,ts.ScriptTarget.Latest,true);}
function bodies(file,text){const values=new Map();for(const n of parsed(file,text).statements)if(ts.isFunctionDeclaration(n)&&n.name&&n.body)values.set(n.name.text,n.body.getText());return values;}
const checks=[];
for(const [oldFile,currentFiles,exceptions] of [
 ['src/pilot/runtime-handlers.ts',['src/pilot/runtime-handlers.ts','src/pilot/runtime-output.ts'],[]],
 ['src/pilot/julia-covariance.ts',['src/pilot/julia-covariance.ts','src/pilot/julia-covariance-contract.ts'],['validateModelBinding']],
 ['src/pilot/node-kernel-process.ts',['src/pilot/node-kernel-process.ts'],[]],
]){const current=new Map(currentFiles.flatMap(f=>[...bodies(f,fs.readFileSync(path.join(root,f),'utf8'))]));for(const[name,body]of bodies(oldFile,baseline(oldFile))){if(exceptions.includes(name))continue;assert.equal(current.get(name),body,oldFile+'::'+name);checks.push(oldFile+'::'+name);}}
const source=(file,text)=>parsed(file,text).statements;
const initializer=(nodes,name)=>nodes.flatMap(n=>ts.isVariableStatement(n)?[...n.declarationList.declarations]:[]).find(n=>n.name.getText()===name).initializer.getText();
assert.equal(initializer(source('old',baseline('src/pilot/runtime-handlers.ts')),'OUTPUT_DECLARATIONS'),initializer(source('new',fs.readFileSync(path.join(root,'src/pilot/runtime-output.ts'),'utf8')),'OUTPUT_DECLARATIONS'));
const untouched=['src/pilot/process-guardian.ts','native/process-guardian.c','julia/covariance/Project.toml','julia/covariance/Manifest.toml','julia/covariance/pushforward.jl','julia/Project.toml','julia/Manifest.toml','julia/corridor_delay.jl','src/capabilities/catalog.ts'];
for(const file of untouched)assert.equal(fs.readFileSync(path.join(root,file),'utf8'),baseline(file),file);
const report={baseline:'cf56385',exactFunctionBodies:checks,exactOutputDeclarations:true,unchangedLaunchAndModelSources:untouched,intentionalException:'validateModelBinding additionally checks new executor-source-sha256; relocated validator source hash points to pure contract. Capability definition catalog bytes unchanged.'};fs.writeFileSync('/tmp/orphic-pure-api-boundary-body-equivalence.json',JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({exactFunctionBodies:checks.length,unchangedFiles:untouched.length}));
