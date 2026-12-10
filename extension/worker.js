import {inspectPage, keepJoinInTab} from "./pages.js";
import {meetingLink, submitMoodleLogin} from "./schedule.js";
import {readMoodleSignIn} from "./vault.js";

const MOODLE = "moodle.htw-berlin.de";
const TIMER = "moodle-recorder";
const RULE = 1;
const MINUTE = 60000;
let tail = Promise.resolve();

function run(operation) {
  const next = tail.then(operation);
  tail = next.catch(error => console.warn("Conference recorder:", error.message));
  return next;
}

const getJob = async () => (await chrome.storage.session.get("job")).job;
const saveJob = job => chrome.storage.session.set({job});
const toOffscreen = (command, extras = {}) =>
  chrome.runtime.sendMessage({to: "capture", command, ...extras});

function allowed(raw) {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" && !u.username && !u.password &&
      (u.hostname === "htw-berlin.de" || u.hostname.endsWith(".htw-berlin.de"));
  } catch {
    return false;
  }
}

async function status(job, text, badge = "WAIT") {
  if (job.status === text) return;
  job.status = text;
  await saveJob(job);
  await Promise.all([
    chrome.storage.local.set({status: text}),
    chrome.action.setBadgeText({text: badge}),
    chrome.action.setBadgeBackgroundColor({color: badge === "REC" ? "#b42332" : "#285e55"}),
    chrome.action.setTitle({title: text})
  ]);
}

function recordingStatus(job, label) {
  return status(job, label + (job.soundDetected ? " Meeting sound detected." : "") +
    (job.end === null ? " Recording until the meeting ends." : ""), "REC");
}

async function continueRecording(job) {
  if (!job?.recording || job.finishing) {
    return {error: "If the last clip is done, click the H icon in the open BigBlueButton tab to start another."};
  }
  job.end = null;
  await saveJob(job);
  await recordingStatus(job, "Recording BigBlueButton. Microphone and camera are blocked.");
  return {ok: true};
}

async function clearProtection() {
  await chrome.declarativeNetRequest.updateSessionRules({removeRuleIds: [RULE]});
}

async function protect(tabId) {
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [RULE],
    addRules: [{
      id: RULE,
      priority: 1,
      action: {type: "modifyHeaders", responseHeaders: [{
        header: "permissions-policy", operation: "append", value: "microphone=(), camera=()"
      }]},
      condition: {tabIds: [tabId], requestDomains: ["htw-berlin.de"],
        resourceTypes: ["main_frame", "sub_frame"]}
    }]
  });
}

async function finish(job, message) {
  if (job.finishing) return;
  job.finishing = true;
  job.result = message;
  await status(job, message, job.recording ? "SAVE" : "");
  await saveJob(job);
  let response;
  try {
    response = await toOffscreen("stop");
  } catch {
    // The browser may already have torn down the stream.
  }
  if (!response?.recorded) await cleanup();
}

async function cleanup() {
  await Promise.allSettled([
    chrome.storage.session.remove("job"),
    chrome.alarms.clear(TIMER),
    clearProtection(),
    chrome.offscreen.closeDocument()
  ]);
  chrome.power.releaseKeepAwake();
}

async function launch(tab, plan) {
  const previous = await getJob();
  if (previous) {
    if (plan) return {error: "A conference is already armed. Stop it before saving a new schedule."};
    if (tab.id === previous.tabId && previous.recording && !previous.finishing) {
      return continueRecording(previous);
    }
    else await chrome.runtime.openOptionsPage();
    return;
  }
  if (!allowed(tab.url)) {
    if (plan) return {error: "Open a Moodle tab, then start the recorder from that tab."};
    await chrome.runtime.openOptionsPage();
    return;
  }
  const page = new URL(tab.url);
  const inPlace = !plan && page.hostname !== MOODLE && /\/html5client(\/|$)/i.test(page.pathname);
  const settings = plan || (await chrome.storage.local.get("settings")).settings;
  if (!inPlace && (page.hostname !== MOODLE || !settings || settings.end <= Date.now())) {
    if (plan) return {error: "Open a Moodle tab before arming a scheduled recording."};
    await chrome.runtime.openOptionsPage();
    return;
  }
  const activity = page.pathname === "/mod/bigbluebuttonbn/view.php" &&
    /^\d+$/.test(page.searchParams.get("id") || "");
  const job = {
    tabId: tab.id,
    keyword: settings?.keyword || "Career Service",
    inPlace,
    opens: inPlace ? Date.now() : settings.start - 4 * MINUTE,
    end: inPlace ? null : settings.end,
    recordAt: plan?.start || 0,
    openScheduledRoom: Boolean(plan),
    url: plan?.url || (activity ? page.href : ""),
    trail: plan ? [plan.url] : (activity ? [page.href] : []),
    started: Date.now(),
    name: "",
    protectedReloads: 0,
    lastJoin: 0,
    lastAudio: 0
  };
  try {
    const contexts = await chrome.runtime.getContexts({contextTypes: ["OFFSCREEN_DOCUMENT"]});
    if (contexts.length) await chrome.offscreen.closeDocument();
    await chrome.offscreen.createDocument({
      url: "capture.html",
      reasons: ["USER_MEDIA", "BLOBS"],
      justification: "Prepare tab capture and write conference audio and video to a local file."
    });
    await protect(tab.id);
    const streamId = await chrome.tabCapture.getMediaStreamId({targetTabId: tab.id});
    const response = await toOffscreen("prepare", {streamId});
    if (!response?.ok) throw new Error(response?.error || "Tab capture could not start.");
    chrome.power.requestKeepAwake("display");
    await status(job, plan ? "Armed. The recorder will open the meeting shortly before the start." :
      inPlace ? "Starting a new clip in this BigBlueButton tab." :
      activity ? "Moodle activity selected. Checking the room." :
      "Looking for the latest matching Moodle notification.");
    await chrome.alarms.create(TIMER, {periodInMinutes: 0.5});
    await check();
    return {ok: true};
  } catch (error) {
    await cleanup();
    await chrome.storage.local.set({status: "Could not arm capture. " + error.message});
    await chrome.action.setBadgeText({text: "ERR"});
    if (plan) return {error: "Could not arm capture. " + error.message};
    await chrome.runtime.openOptionsPage();
  }
}

async function framesFor(tabId, current) {
  const frames = await chrome.webNavigation.getAllFrames({tabId});
  const candidates = (frames || []).filter(frame => allowed(frame.url)).map(frame => frame.frameId);
  if (!candidates.includes(0) && allowed(current)) candidates.unshift(0);
  return candidates;
}

async function inspect(job, frameId, perform = null) {
  try {
    const [answer] = await chrome.scripting.executeScript({
      target: {tabId: job.tabId, frameIds: [frameId]},
      func: inspectPage,
      args: [{keyword: job.keyword, url: job.url || "", trail: job.trail}, perform]
    });
    return answer?.result;
  } catch {
    return null; // The document may have navigated while Chrome injected the check.
  }
}

async function navigate(job, raw) {
  if (!allowed(raw)) return false;
  await saveJob(job);
  await chrome.tabs.update(job.tabId, {url: raw});
  return true;
}

async function check() {
  const job = await getJob();
  if (!job || job.finishing) return;
  const now = Date.now();
  if (job.end !== null && now >= job.end) {
    const message = !job.recording ? "The scheduled window ended before BigBlueButton opened." :
      job.audioSeen ? "Scheduled recording finished." :
        "Scheduled recording finished. Conference audio connection was unconfirmed.";
    await finish(job, message);
    return;
  }
  const tab = await chrome.tabs.get(job.tabId).catch(() => null);
  if (!tab || !allowed(tab.url || "")) {
    await finish(job, tab ? "The tab left the HTW site. If Moodle asks for login, sign in and arm it again." :
      "The conference tab closed.");
    return;
  }
  if (job.openScheduledRoom) {
    if (now >= job.opens) {
      job.openScheduledRoom = false;
      await status(job, "Opening the scheduled room.");
      await navigate(job, job.url);
    }
    return;
  }
  if (tab.status === "loading") return;
  const frames = await framesFor(job.tabId, tab.url);
  const results = await Promise.all(frames.map(async frame => ({frame, result: await inspect(job, frame)})));
  const bbb = results.find(({result}) =>
    ["ended", "unprotected", "listening", "audio-ready", "lobby", "client"].includes(result?.type));
  if (bbb) {
    const {frame, result} = bbb;
    if (result.type === "ended") {
      await finish(job, "BigBlueButton ended the conference.");
      return;
    }
    if (result.type === "unprotected") {
      if (job.inPlace) {
        await finish(job, "This tab does not have the microphone and camera block. The meeting was left open.");
      } else if (job.protectedReloads < 1) {
        job.protectedReloads++;
        await status(job, "Reloading the room with microphone and camera blocked.");
        await chrome.tabs.reload(job.tabId, {bypassCache: true});
      } else {
        await finish(job, "Could not verify the microphone and camera block. Check the room before joining.");
      }
      return;
    }
    const shouldRecord = now >= (job.recordAt || 0);
    if (!job.recording && result.type !== "lobby" && shouldRecord) {
      const started = await toOffscreen("record");
      if (!started?.ok) {
        await finish(job, "Could not start the recording. " + (started?.error || ""));
        return;
      }
      job.recording = true;
      await saveJob(job);
    }
    if (result.type === "lobby") {
      await status(job, "Waiting for the BigBlueButton host to admit you.", job.recording ? "REC" : "WAIT");
    } else if (result.type === "listening") {
      job.audioSeen = true;
      if (job.recording) await recordingStatus(job, "Recording BigBlueButton. Microphone and camera are blocked.");
      else await status(job, "Joined with microphone and camera blocked. Waiting for the recording start time.");
    } else if (job.recording) {
      await recordingStatus(job, "Recording BigBlueButton. Connecting to conference audio.");
    } else {
      await status(job, "Joined BigBlueButton. Preparing audio before the recording start time.");
    }
    if (["audio-ready", "listening"].includes(result.type) && now - job.lastAudio >= 8000) {
      job.lastAudio = now;
      await saveJob(job);
      const audio = await inspect(job, frame, "audio");
      if (audio?.type === "listening") {
        job.audioSeen = true;
        await saveJob(job);
        if (job.recording) await recordingStatus(job, "Recording BigBlueButton. Microphone and camera are blocked.");
      }
    }
    return;
  }
  const page = results.find(({frame}) => frame === 0)?.result;
  if (!page) return;
  if (page.type === "login") {
    if (job.recording) {
      await finish(job, "Moodle returned to the sign-in screen during the recording.");
      return;
    }
    await recoverLogin(job, page);
    return;
  }
  if (job.recoveringLogin) {
    job.recoveringLogin = false;
    job.started = now;
    job.openedBell = 0;
    await saveJob(job);
    const returnTo = job.url || job.trail.at(-1);
    if (returnTo && tab.url !== returnTo && !job.pendingUrl) {
      delete job.pendingUrl;
      await navigate(job, returnTo);
      return;
    }
    if (!job.url && !returnTo) await status(job, "Signed in. Looking for the conference notification.");
  }
  if (job.recording) {
    await finish(job, "The conference tab left the BigBlueButton room.");
    return;
  }
  if (page.type === "join-ready") {
    if (now < job.opens) {
      await status(job, "Ready. Waiting until four minutes before the scheduled start." +
        (job.name ? " Selected notification: " + job.name : ""));
      return;
    }
    if (now - job.lastJoin < 20000) return;
    job.lastJoin = now;
    await saveJob(job);
    await chrome.scripting.executeScript({
      target: {tabId: job.tabId}, world: "MAIN", func: keepJoinInTab
    }).catch(() => {});
    const joined = await inspect(job, 0, "join");
    if (joined?.type === "navigate") await navigate(job, joined.url);
    if (joined?.type === "navigate" || joined?.clicked) {
      await status(job, "Join requested. Waiting for the BigBlueButton room.");
    } else {
      job.lastJoin = 0;
      await status(job, "The join button changed. Looking for it again.");
    }
    return;
  }
  if (page.type === "room-wait" || page.type === "embedded") {
    await status(job, now < job.opens ? "Found the Moodle activity. Waiting for the scheduled start." :
      "Waiting for the BigBlueButton room to become available.");
    if (page.type === "room-wait" && now >= job.opens && now - (job.lastReload || 0) >= MINUTE) {
      job.lastReload = now;
      await saveJob(job);
      await chrome.tabs.reload(job.tabId);
    }
    return;
  }
  if (job.pendingUrl) {
    if (now >= job.opens) {
      const next = job.pendingUrl;
      delete job.pendingUrl;
      await navigate(job, next);
    }
    return;
  }
  if (page.type === "room-url" || page.type === "read-url") {
    if (!allowed(page.url) || job.trail.length >= 6) {
      await finish(job, "Could not follow the conference link. Check the notification in Moodle.");
      return;
    }
    job.name ||= page.name;
    job.trail.push(page.url);
    if (page.type === "room-url") {
      job.url = page.url;
      const direct = !new URL(page.url).pathname.includes("/mod/bigbluebuttonbn/view.php");
      if (direct && now < job.opens) {
        job.pendingUrl = page.url;
        await status(job, "Conference link found. Waiting for the scheduled start." +
          (job.name ? " Selected notification: " + job.name : ""));
        return;
      }
    }
    await navigate(job, page.url);
    if (job.name) await status(job, "Selected notification: " + job.name);
    return;
  }
  if (page.type === "ambiguous") {
    await finish(job, "Several BigBlueButton rooms matched. Use more specific words from the exact notification title.");
    return;
  }
  if (page.type === "notification-wait" || page.type === "matched-no-link") {
    if (!job.openedBell || now - job.openedBell >= 12000) {
      if (page.fallback && job.openedBell) {
        await navigate(job, page.fallback);
      } else {
        job.openedBell = now;
        await saveJob(job);
        await inspect(job, 0, "notify");
      }
    }
    if (now - job.started > 45000) {
      await finish(job, page.type === "matched-no-link" ?
        "The matching Moodle notification had no recognizable conference or course link." :
        "No visible Moodle notification matched “" + job.keyword + "”.");
    }
  }
}

async function recoverLogin(job, page) {
  job.recoveringLogin = true;
  await saveJob(job);
  if (!job.loginAttempted) {
    if (page.autofill) {
      job.loginAttempted = true;
      await status(job, "Signing in with the details already filled by Chrome.");
      await inspect(job, 0, "login");
      return;
    }
    const credentials = await readMoodleSignIn().catch(() => null);
    if (credentials) {
      job.loginAttempted = true;
      await status(job, "Signing in to Moodle with the details saved on this PC.");
      const [login] = await chrome.scripting.executeScript({
        target: {tabId: job.tabId, frameIds: [0]},
        func: submitMoodleLogin,
        args: [credentials]
      }).catch(() => []);
      if (login?.result) return;
    }
  }
  await status(job, "Waiting for Moodle sign-in. Check the browser if Moodle asks for verification.");
}

async function onCapture(message) {
  const job = await getJob();
  if (!job) return;
  if (message.command === "pulse") return check();
  if (message.command === "sound" && job.recording && !job.finishing) {
    job.soundDetected = true;
    await saveJob(job);
    return;
  }
  if (message.command === "ended") return finish(job, "Chrome stopped capturing the conference tab.");
  if (message.command === "error") return finish(job, "Recording interrupted. " + message.error);
  if (message.command === "file") {
    job.result ||= "Chrome stopped the recording.";
    if (!message.bytes) {
      await status(job, job.result + " No video data was saved.", "ERR");
      await cleanup();
      return;
    }
    if (message.monitored && !message.sound) {
      job.result += " No meeting sound was detected in this clip.";
    }
    try {
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
      job.download = await chrome.downloads.download({
        url: message.url, filename: "HTW-Conference-" + stamp + ".webm",
        conflictAction: "uniquify", saveAs: false
      });
      await saveJob(job);
      await status(job, job.result + " Saving the video to Downloads.", "SAVE");
    } catch {
      await status(job, "The video was captured, but the download failed. Use Recover video in the extension settings.", "ERR");
      await cleanup();
    }
  }
}

chrome.action.onClicked.addListener(tab => { void run(() => launch(tab)); });
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === TIMER) void run(check);
});
chrome.tabs.onRemoved.addListener(tabId => {
  void run(async () => {
    const job = await getJob();
    if (job?.tabId === tabId) await finish(job, "The conference tab closed.");
  });
});
chrome.webNavigation.onBeforeNavigate.addListener(details => {
  if (details.frameId !== 0) return;
  const enteringLogin = allowed(details.url) && /^\/login\//.test(new URL(details.url).pathname);
  if (allowed(details.url) && !enteringLogin) return;
  void run(async () => {
    const job = await getJob();
    if (job?.tabId === details.tabId && job.recording) {
      await finish(job, "The conference tab navigated away. The recording was stopped.");
    }
  });
});
chrome.downloads.onChanged.addListener(item => {
  if (!item.state || item.state.current === "in_progress") return;
  void run(async () => {
    const job = await getJob();
    if (job?.download !== item.id) return;
    const complete = item.state.current === "complete";
    await status(job, job.result + (complete ?
      " Video saved to Downloads." : " Download interrupted. Use Recover video in the extension settings."),
      complete ? "DONE" : "ERR");
    await cleanup();
  });
});
chrome.runtime.onMessage.addListener((message, sender, answer) => {
  if (sender.id !== chrome.runtime.id) return;
  if (message.to === "worker-setup" && sender.url === chrome.runtime.getURL("setup.html")) {
    void run(async () => {
      const job = await getJob();
      if (message.command === "continue") return continueRecording(job);
      if (message.command === "stop") {
        if (job) await finish(job, "Stopped by you.");
        return {ok: true};
      }
      const tab = await chrome.tabs.get(message.tabId).catch(() => null);
      if (!tab?.active) return {error: "Open the meeting tab and click the recorder there."};
      if (message.command === "resume") return launch(tab);
      if (message.command !== "arm") return {error: "Unknown action."};
      const url = meetingLink(message.url);
      if (!url) return {error: "Paste the HTW Moodle BigBlueButton activity link or an HTW BigBlueButton room link."};
      const {start, end} = message;
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= Math.max(start, Date.now())) {
        return {error: "Set a stop time after the start and after the current time."};
      }
      return launch(tab, {url: url.href, start, end});
    }).then(answer, () => answer({error: "The recorder could not complete that action."}));
    return true;
  }
  if (message.to === "worker-capture" && sender.url === chrome.runtime.getURL("capture.html")) {
    void run(() => onCapture(message));
  }
  if (message.to === "worker-settings" && sender.url === chrome.runtime.getURL("settings.html") &&
      ["stop", "continue"].includes(message.command)) {
    void run(async () => {
      const job = await getJob();
      if (message.command === "continue") return continueRecording(job);
      if (job) await finish(job, "Stopped by you.");
      return {ok: true};
    }).then(answer, error => answer({error: error.message}));
    return true;
  }
});
