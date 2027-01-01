import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { compileFunction } from 'node:vm';
function load(file, names) {
 const source=readFileSync(new URL('../entry/src/main/ets/'+file,import.meta.url),'utf8').replace(/^import .*;\r?\n/gm,'');
 const js=stripTypeScriptTypes(source,{mode:'strip'}).replace(/^export /gm,'');
 return compileFunction(js+'\nreturn {'+names.join(',')+'};',[])();
}
const {collectHistory,conversationExport}=load('logic/HistoryExport.ts',['collectHistory','conversationExport']);
const {voiceReply,endVoiceTurn,speechText}=load('logic/Voice.ts',['voiceReply','endVoiceTurn','speechText']);
const message=(id,seq,text)=>({id,sessionId:'s',seq,role:'assistant',text,createdAt:seq});
test('history export traverses saved parts, excludes unfinished streams and updates tool records',async()=>{
 const pages=[
  {messages:[message('new',3,'新消息'),{...message('stream',4,'partial'),pending:true}],cursor:'older',sessionId:'s'},
  {messages:[message('old',1,'Earlier'),{...message('new',2,'stale')}],cursor:null,sessionId:'s'}
 ];
 const calls=[];
 const result=await collectHistory({messages:async(id,opts)=>{calls.push(opts.cursor);return pages.shift();}},'bot');
 assert.deepEqual(calls,[undefined,'older']);
 assert.deepEqual(result.map(m=>m.id),['old','new']);
 assert.equal(result[1].text,'新消息');
 const conv={id:'bot',kind:'bot',name:'中文🐟'};
 const text=conversationExport(conv,result,'markdown',new Date('2026-12-05T00:00:00Z'));
 assert.ok(text.includes('新消息')); assert.ok(text.startsWith('# 中文🐟'));
 assert.equal(JSON.parse(conversationExport(conv,result,'json')).messages.length,2);
});
test('export rejects repeated cursors and does not silently truncate a large history',async()=>{
 const reader={messages:async()=>({messages:[message('1',1,'x')],cursor:'repeated',sessionId:'s'})};
 await assert.rejects(collectHistory(reader,'bot'),/repeated/);
 await assert.rejects(collectHistory({messages:async()=>({messages:[message('1',1,'中文🐟')],cursor:null,sessionId:'s'})},'bot',{maxBytes:1}),/too large/);
});
test('voice response stops at the next user message and excludes pending or interrupted replies',()=>{
 const submission={requestId:'req',sessionId:'s'};
 const messages=[{...message('user',1,'question'),role:'user',requestId:'req'},message('a',2,'answer'),
  {...message('p',3,'unfinished'),pending:true},{...message('u2',4,'next'),role:'user'},message('a2',5,'different answer')];
 assert.equal(voiceReply(messages,submission),'answer');
 assert.equal(voiceReply(messages,{requestId:'missing',sessionId:'s'}),null);
 assert.equal(endVoiceTurn({heard:false,lastSound:0},60000),true);
 assert.equal(endVoiceTurn({heard:true,lastSound:1000},2200),true);
 assert.equal(speechText('**Hello** [world](https://example.test)\n```js\nsecret\n```'),'Hello world');
});


const voice = load('logic/Voice.ts', ['voiceTransition', 'transcribePayload', 'appendTranscript', 'voiceErrorMessage']);
test('voice state machine covers record, transcribe, error and dismiss', () => {
  let s = { phase: 'idle', message: '' };
  s = voice.voiceTransition(s, 'start');
  assert.equal(s.phase, 'recording');
  assert.match(s.message, /只发送到你的电脑/);
  s = voice.voiceTransition(s, 'stop');
  assert.equal(s.phase, 'transcribing');
  s = voice.voiceTransition(s, 'done');
  assert.deepEqual(s, { phase: 'idle', message: '' });
  s = voice.voiceTransition(s, 'fail', '麦克风权限被拒绝');
  assert.equal(s.phase, 'error');
  s = voice.voiceTransition(s, 'cancel');
  assert.equal(s.phase, 'idle');
  // Invalid transitions keep state instead of losing it.
  assert.equal(voice.voiceTransition(s, 'stop').phase, 'idle');
});
test('transcribe payload validates size and transcript appends to draft', () => {
  assert.deepEqual(voice.transcribePayload('QUJD', 'audio/mp4'),
    { name: 'voice.m4a', mediaType: 'audio/mp4', data: 'QUJD' });
  assert.throws(() => voice.transcribePayload('', 'audio/mp4'), /录音为空/);
  assert.throws(() => voice.transcribePayload('A'.repeat(15 * 1024 * 1024), 'audio/mp4'), /10 MiB/);
  assert.equal(voice.appendTranscript('', ' 你好 '), '你好');
  assert.equal(voice.appendTranscript('已有草稿 ', '继续'), '已有草稿 继续');
  assert.equal(voice.appendTranscript('草稿', '  '), '草稿');
});
test('voice errors map permission, host and offline causes', () => {
  assert.match(voice.voiceErrorMessage(new Error('permission denied')), /麦克风权限/);
  assert.match(voice.voiceErrorMessage(new Error('transcribe unavailable')), /主机未开通语音转写/);
  assert.match(voice.voiceErrorMessage(new Error('connect offline')), /连接已断开/);
});
test('unknown voice errors use fixed copy, never raw host text', () => {
  assert.equal(voice.voiceErrorMessage(new Error('internal stack detail xyz')),
    '语音输入失败，请重试。');
});
