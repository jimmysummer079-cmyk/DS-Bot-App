import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compileFunction} from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';
function load(file,names){const text=readFileSync(new URL('../entry/src/main/ets/logic/'+file,import.meta.url),'utf8').replace(/^import .*;\r?\n/gm,'');const js=stripTypeScriptTypes(text,{mode:'strip'}).replace(/^export /gm,'');return compileFunction(js+'\nreturn {'+names.join(',')+'};')();}
const {noteClientError,clearClientErrors,clientErrors}=load('ClientErrors.ts',['noteClientError','clearClientErrors','clientErrors']);

test('client error queue merges interleaved repeats, truncates message and code',()=>{
  clearClientErrors();
  noteClientError('memory','a',undefined,1000);
  noteClientError('usage','b',undefined,2000);
  noteClientError('memory','a',undefined,3000);
  noteClientError('panel','x'.repeat(400),'y'.repeat(200),4000);
  const entries=clientErrors();
  assert.equal(entries.length,3);
  assert.equal(entries[1].text,'memory: a (×2)');
  assert.equal(entries[1].time,3000);
  assert.equal(entries[2].text.length,'panel: '.length+300);
  assert.equal(entries[2].code.length,64);
});

test('queue is bounded at 30, window expiry splits, clear empties',()=>{
  clearClientErrors();
  noteClientError('schedules','late',undefined,0);
  noteClientError('schedules','late',undefined,5*60*1000+1);
  assert.equal(clientErrors().length,2);
  for(let i=0;i<40;i++)noteClientError('panel','e'+i,undefined,10000+i);
  const entries=clientErrors();
  assert.equal(entries.length,30);
  assert.equal(entries[entries.length-1].text,'panel: e39');
  clearClientErrors();
  assert.deepEqual(clientErrors(),[]);
});

test('settings diagnostics uploads the queue and sensitive writes stay fixed',()=>{
  const model=readFileSync(new URL('../entry/src/main/ets/relay/SettingsModel.ts',import.meta.url),'utf8');
  assert.ok(model.includes('clientErrors:clientErrors()'));
  assert.ok(!model.includes('clientErrors:[]'));
  assert.ok(model.includes("this.fail(error,'secret-set',true)"));
  assert.ok(model.includes('clearClientErrors();this.state.diagnosticsMarkdown'));
});
