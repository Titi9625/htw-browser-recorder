import assert from "node:assert/strict";
import {setTimeout as delay} from "node:timers/promises";
const room = "https://moodle.htw-berlin.de/mod/bigbluebuttonbn/view.php?id=412";
const joinURL = "https://moodle.htw-berlin.de/mod/bigbluebuttonbn/bbb_view.php?action=join&id=412&bn=4";
const meeting = "https://bbb7.rz.htw-berlin.de/html5client/";
const tab = {id: 42, url: room, status: "complete"};
const settings = {keyword: "Career Service", start: Date.now() - 3 * 60000, end: Date.now() + 60 * 60000};
let job, current, click, alarm, hear, downloadChanged, downloaded, audioClicks=0, cameraClicks=0, microphoneClicks=0;
let stage = "moodle";
const commands = [];
const noop = async () => {};
const hook = {addListener(){}};
const ui = (name, attrs = {}, click = () => {}) => ({
  textContent:name, innerText:name, getAttribute:k=>attrs[k]??null, getClientRects:()=>[1],
  closest:()=>null, click, matches: t=>t==="a" && Boolean(attrs.href)
});
const moodleButton = ui("Teilnehmen", {href: joinURL, title: "In einem neuen Fenster öffnen"});
const mic = ui("Mit Mikrofon", {}, ()=>microphoneClicks++);
const cam = ui("Webcam freigeben", {}, ()=>cameraClicks++);
const render = () => {
  globalThis.location = new URL(tab.url);
  globalThis.window = {}; window.top=window;
  globalThis.document = {
    querySelector: ()=>null,
    featurePolicy: {allowsFeature: ()=>false},
    querySelectorAll: select => select.startsWith("button") ?
      stage==="moodle" ? [moodleButton] : stage==="audio" ? [mic,cam,ui("Nur zuhören",{},()=>{audioClicks++;stage="connected";})] :
      [cam,ui("Freischalten Audiogerät wechseln")] :
      select.startsWith("h1") && stage==="ended" ? [ui("Das Meeting wurde beendet.")] : []
  };
};
globalThis.chrome = {
  action: {onClicked: {addListener(fn){click = fn;}}, setBadgeText: noop, setBadgeBackgroundColor: noop, setTitle: noop},
  storage: {
    session: {get: async () => ({job: structuredClone(job)}), set: async value => {job = structuredClone(value.job);}, remove: async()=>{job=null;}},
    local: {get: async () => ({settings}), set: async value => {current = value.status;}}
  },
  runtime: {id:"test-extension",getURL: x=>"chrome-extension://test/"+x,getContexts: async () => [],
    onMessage:{addListener(fn){hear=fn;}},openOptionsPage: noop,
    sendMessage: async message => {commands.push(message.command); return {ok:true,recorded:message.command==="stop"};}},
  offscreen: {createDocument: noop,closeDocument:noop},
  declarativeNetRequest: {updateSessionRules: async request => {
    if(request.addRules) {
      assert.equal(request.addRules[0].condition.tabIds[0], tab.id);
      assert.match(request.addRules[0].action.responseHeaders[0].value, /microphone=\(\), camera=\(\)/);
    }
  }},
  tabCapture: {getMediaStreamId: async () => "capture-token"},
  power: {requestKeepAwake: noop,releaseKeepAwake:noop},
  alarms: {create:noop,clear:noop,onAlarm:{addListener(fn){alarm=fn;}}},
  tabs: {onRemoved:hook,get:async()=>tab,update:async(id,change)=>{assert.equal(id,tab.id);assert.equal(change.url,joinURL);tab.url=meeting;stage="audio";}},
  webNavigation: {onBeforeNavigate:hook,getAllFrames:async()=>[{frameId:0,url:tab.url}]},
  downloads: {onChanged:{addListener(fn){downloadChanged=fn;}},download:async option=>{downloaded=option;return 313;}},
  scripting: {executeScript: async request => {
    if(request.world==="MAIN") return [];
    assert.ok(request.args.every(value=>value!==undefined),"Chrome script arguments must be JSON values");
    render();
    return [{result:request.func(...request.args)}];
  }}
};
async function waitFor(fn){for(let i=0;i<60&&!fn();i++)await delay(10);assert.ok(fn(),current);}
const pulse = () => alarm({name:"moodle-recorder"});
await import("../extension/worker.js");
click(tab);
await waitFor(()=>tab.url===meeting);
pulse();
await waitFor(()=>audioClicks===1);
assert.deepEqual(commands,["prepare","record"]);
pulse();
await waitFor(()=>job.audioSeen===true);
assert.equal(cameraClicks,0); assert.equal(microphoneClicks,0);
const deadline = settings.end;
const response = await new Promise(resolve => hear({to:"worker-settings",command:"continue"},
  {id:"test-extension",url:"chrome-extension://test/settings.html"}, resolve));
assert.deepEqual(response, {ok:true});
await waitFor(()=>job.end===null);
click(tab);
await waitFor(()=>current.includes("Recording until the meeting ends"));
const realNow = Date.now;
Date.now = () => deadline + 1000;
pulse();
await delay(60);
Date.now = realNow;
assert.equal(job.recording,true,"The current recorder must keep running past its former deadline.");
assert.deepEqual(commands,["prepare","record"],"Continuing must not stop or start a new media capture.");
stage="ended";pulse();
await waitFor(()=>commands.includes("stop"));
hear({to:"worker-capture",command:"file",url:"blob:mock",bytes:1200},{id:"test-extension",url:"chrome-extension://test/capture.html"});
await waitFor(()=>job.download===313);
assert.equal(downloaded.saveAs,false);
assert.match(downloaded.filename,/^HTW-Conference-.*\.webm$/);
downloadChanged({id:313,state:{current:"complete"}});
await waitFor(()=>current.includes("Video saved to Downloads"));
await waitFor(()=>!job);
stage="connected";
settings.end = Date.now() - 10;
const oldCommandCount=commands.length;
click(tab);
await waitFor(()=>job?.recording===true);
assert.equal(tab.url,meeting,"Restart must leave the same BigBlueButton document open.");
assert.equal(job.end,null);
assert.deepEqual(commands.slice(oldCommandCount),["prepare","record"]);
assert.match(current,/Recording until the meeting ends/);
assert.equal(audioClicks,1,"Already connected audio must be retained.");
assert.equal(cameraClicks,0); assert.equal(microphoneClicks,0);
console.log("Passed: extended past the original deadline, saved, and restarted in the same live meeting tab without rejoining.");
