import assert from "node:assert/strict";
import {setTimeout as delay} from "node:timers/promises";
import {meetingLink, submitMoodleLogin} from "../extension/schedule.js";
import {hasMoodleSignIn, saveMoodleSignIn, readMoodleSignIn, deleteMoodleSignIn} from "../extension/vault.js";

const moodle = "https://moodle.htw-berlin.de/";
const home = moodle+"my/";
const room = moodle+"mod/bigbluebuttonbn/view.php?id=412";
const login = moodle+"login/index.php";
const joinURL = moodle+"mod/bigbluebuttonbn/bbb_view.php?action=join&id=412&bn=4";
const meeting = "https://bbb7.rz.htw-berlin.de/html5client/";
const expected = {username:"fixture-user", password:"fixture-test-password"};
assert.equal(meetingLink(room).href,room);
assert.equal(meetingLink(meeting).href,meeting);
for(const value of ["https://evil.example/", "https://moodle.htw-berlin.de.evil.example/mod/bigbluebuttonbn/view.php?id=412", "https://moodle.htw-berlin.de/login/index.php", "https://someone@moodle.htw-berlin.de/mod/bigbluebuttonbn/view.php?id=412"]) {
  assert.equal(meetingLink(value),null);
}

const entries = new Map();
const db = {
  close(){},
  transaction(){
    const tx = {objectStore(){
      const op = callback => {
        const request={};
        queueMicrotask(() => { request.result=callback(); tx.oncomplete(); });
        return request;
      };
      return {getKey:key=>op(()=>entries.has(key) ? key : undefined),get:key=>op(()=>entries.get(key)),
        put:(value,key)=>op(()=>{entries.set(key,structuredClone(value));return key;}),
        delete:key=>op(()=>entries.delete(key))};
    }};
    return tx;
  }
};
globalThis.indexedDB = {open(){const req={result:db};queueMicrotask(()=>req.onsuccess());return req;}};
assert.equal(await hasMoodleSignIn(),false);
await saveMoodleSignIn(expected.username,expected.password);
assert.equal(await hasMoodleSignIn(),true);
assert.deepEqual(await readMoodleSignIn(),expected);
const protectedValue=[...entries.values()][0];
assert.equal(protectedValue.key.extractable,false);
assert.ok(!Buffer.from(protectedValue.encrypted).includes(expected.password));

const tab = {id: 42, url: home, status: "complete", active:true};
let clock = Date.now();
Date.now=()=>clock;
const start=clock+60*60000, end=start+60*60000;
let job, current, action, alarm, hear, downloadChanged, downloaded;
let loggedIn=false, audioConnected=false, microphoneClicks=0, cameraClicks=0, loginSubmits=0;
const commands=[];
const navigations=[];
const noop=async()=>{};
const hook={addListener(){}};
const ui=(name,attrs={},click=()=>{})=>({
  textContent:name,innerText:name,getAttribute:k=>attrs[k]??null,getClientRects:()=>[1],
  closest:()=>null,click,matches:t=>t==="a" && Boolean(attrs.href)
});
class FakeInput {
  set value(value){this.current=value;}
  get value(){return this.current;}
  matches(){return false;}
  getClientRects(){return [1];}
  dispatchEvent(){}
}
globalThis.HTMLInputElement=FakeInput;
const username=new FakeInput(), password=new FakeInput();
const loginForm={
  target:"",method:"post",getAttribute:k=>k==="action"?"/login/index.php":null,
  querySelector(q){return /username/.test(q)?username:/password/.test(q)?password:null;},
  requestSubmit(){
    assert.deepEqual({username:username.value,password:password.value},expected);
    loginSubmits++;loggedIn=true;tab.url=home;
  }
};
password.form=loginForm;
const roomJoin=ui("Teilnehmen",{href:joinURL});
const listen=ui("Nur zuhören",{},()=>{audioConnected=true;});
const mic=ui("Mit Mikrofon",{},()=>microphoneClicks++);
const cam=ui("Webcam freigeben",{},()=>cameraClicks++);
function render() {
  globalThis.location=new URL(tab.url);
  globalThis.window={};window.top=window;
  globalThis.document={
    querySelector(q) {
      if(tab.url!==login)return null;
      if(q==="form#login")return loginForm;
      if(q==="form input[type=password]")return password;
      return null;
    },
    featurePolicy:{allowsFeature:()=>false},
    querySelectorAll(q){
      if(!q.startsWith("button"))return [];
      if(tab.url===room)return [roomJoin];
      if(tab.url===meeting)return audioConnected?[cam,ui("Freischalten Audiogerät wechseln")]:[cam,mic,listen];
      return [];
    }
  };
}
tab.url="https://other.example/login/index.php";render();
assert.equal(submitMoodleLogin(expected),false);
assert.equal(password.value,undefined);
tab.url=home;
globalThis.chrome={
  action:{onClicked:{addListener(fn){action=fn;}},setBadgeText:noop,setBadgeBackgroundColor:noop,setTitle:noop},
  storage:{
    session:{get:async()=>({job:structuredClone(job)}),set:async value=>{job=structuredClone(value.job);},remove:async()=>{job=null;}},
    local:{get:async()=>({}),set:async value=>{current=value.status;}}
  },
  runtime:{id:"test-extension",getURL:x=>"chrome-extension://test/"+x,getContexts:async()=>[],
    onMessage:{addListener(fn){hear=fn;}},openOptionsPage:noop,
    sendMessage:async message=>{commands.push(message.command);return {ok:true,recorded:message.command==="stop"};}},
  offscreen:{createDocument:noop,closeDocument:noop},declarativeNetRequest:{updateSessionRules:noop},
  tabCapture:{getMediaStreamId:async()=> "fixture-capture"},
  power:{requestKeepAwake:noop,releaseKeepAwake:noop},
  alarms:{create:noop,clear:noop,onAlarm:{addListener(fn){alarm=fn;}}},
  tabs:{onRemoved:hook,get:async()=>tab,update:async(id,change)=>{
    navigations.push(change.url);
    tab.url=change.url===room&&!loggedIn?login:change.url===joinURL?meeting:change.url;
  }},
  webNavigation:{onBeforeNavigate:hook,getAllFrames:async()=>[{frameId:0,url:tab.url}]},
  downloads:{onChanged:{addListener(fn){downloadChanged=fn;}},download:async option=>{downloaded=option;return 313;}},
  scripting:{executeScript:async request=>{
    if(request.world==="MAIN")return [];
    render();
    return [{result:request.func(...request.args)}];
  }}
};
async function waitFor(fn){for(let i=0;i<80&&!fn();i++)await delay(5);assert.ok(fn(),current);}
const pulse=()=>alarm({name:"moodle-recorder"});
await import("../extension/worker.js");
const result=await new Promise(resolve=>hear({to:"worker-setup",command:"arm",tabId:42,url:room,start,end},
  {id:"test-extension",url:"chrome-extension://test/setup.html"},resolve));
assert.deepEqual(result,{ok:true});
assert.equal(tab.url,home);
assert.deepEqual(commands,["prepare"]);
assert.deepEqual(navigations,[]);
clock=start-240000;pulse();await waitFor(()=>tab.url===login);
pulse();await waitFor(()=>loginSubmits===1);
pulse();await waitFor(()=>tab.url===room);
pulse();await waitFor(()=>tab.url===meeting);
pulse();await waitFor(()=>audioConnected);
assert.deepEqual(commands,["prepare"],"The room can be joined early, but the file must not start early.");
assert.equal(microphoneClicks,0); assert.equal(cameraClicks,0);
clock=start;pulse();await waitFor(()=>job.recording===true);
assert.deepEqual(commands,["prepare","record"]);
clock=end;pulse();await waitFor(()=>commands.includes("stop"));
hear({to:"worker-capture",command:"file",url:"blob:mock",bytes:1200,sound:true,monitored:true},
  {id:"test-extension",url:"chrome-extension://test/capture.html"});
await waitFor(()=>job.download===313);
assert.equal(downloaded.saveAs,false);
downloadChanged({id:313,state:{current:"complete"}});
await waitFor(()=>current.includes("Video saved to Downloads"));
await waitFor(()=>!job);
await deleteMoodleSignIn();
assert.equal(await hasMoodleSignIn(),false);
console.log("Passed: local encrypted sign-in, scheduled join, safe credentials submission, recording dates, and automatic save.");
