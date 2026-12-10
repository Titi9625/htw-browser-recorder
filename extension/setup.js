import {meetingLink} from "./schedule.js";
import {hasMoodleSignIn, saveMoodleSignIn, deleteMoodleSignIn} from "./vault.js";

const $ = id => document.getElementById(id);
const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
const page = new URL(tab?.url || "about:blank");
const moodle = page.origin === "https://moodle.htw-berlin.de";
const bbb = Boolean(meetingLink(page.href) && /\/html5client(?:\/|$)/i.test(page.pathname));
const currentRoom = moodle && meetingLink(page.href);
if (currentRoom) $("url").value = currentRoom.href;
const now = Date.now();
const toField = time => new Date(time - new Date(time).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const suggestedStart = Math.ceil(now / 900000) * 900000;
$("start").value = toField(suggestedStart);
$("end").value = toField(suggestedStart + 3600000);
let busy = false;

async function refresh() {
  const [{job}, {status}] = await Promise.all([
    chrome.storage.session.get("job"), chrome.storage.local.get("status")
  ]);
  $("status").textContent = status || "Choose the meeting and recording times.";
  $("schedule").hidden = Boolean(job) || !moodle;
  $("open").hidden = Boolean(job) || moodle || bbb;
  $("resume").hidden = Boolean(job) || !bbb;
  $("running").hidden = !job;
  $("continue").disabled = !job?.recording || job.finishing || job.end === null;
  $("stop").disabled = Boolean(job?.finishing);
  $("sign-in").hidden = Boolean(job) && !moodle;
}

async function refreshSignIn() {
  const saved = await hasMoodleSignIn();
  $("sign-in-label").textContent = saved ? "Moodle sign-in saved on this PC" : "Save Moodle sign-in once";
  $("forget-login").hidden = !saved;
}

async function perform(command, data = {}) {
  if (busy) return;
  busy = true;
  $("arm").disabled = true;
  $("resume-button").disabled = true;
  $("feedback").textContent = "";
  try {
    const response = await chrome.runtime.sendMessage({to: "worker-setup", command, tabId: tab?.id, ...data});
    if (response?.error) $("feedback").textContent = response.error;
    await refresh();
  } catch {
    $("feedback").textContent = "The recorder could not complete that action.";
  } finally {
    busy = false;
    $("arm").disabled = false;
    $("resume-button").disabled = false;
  }
}

$("schedule").addEventListener("submit", event => {
  event.preventDefault();
  void perform("arm", {
    url: $("url").value, start: new Date($("start").value).getTime(),
    end: new Date($("end").value).getTime()
  });
});
$("resume-button").onclick = () => { void perform("resume"); };
$("continue").onclick = () => { void perform("continue"); };
$("stop").onclick = () => { void perform("stop"); };
$("open-moodle").onclick = () => { void chrome.tabs.create({url: "https://moodle.htw-berlin.de/my/"}); };
$("options").onclick = () => { void chrome.runtime.openOptionsPage(); };

$("credentials").addEventListener("submit", async event => {
  event.preventDefault();
  $("save-login").disabled = true;
  try {
    await saveMoodleSignIn($("username").value, $("password").value);
    $("credentials").reset();
    await refreshSignIn();
    $("feedback").textContent = "Saved. The recorder can now sign in to Moodle when needed.";
    $("sign-in").open = false;
  } catch (error) {
    $("feedback").textContent = error.message || "The sign-in could not be saved.";
  } finally {
    $("save-login").disabled = false;
  }
});
$("forget-login").onclick = async () => {
  await deleteMoodleSignIn();
  await refreshSignIn();
  $("feedback").textContent = "Saved Moodle sign-in removed.";
};
chrome.storage.onChanged.addListener((changes, area) => {
  if ((area === "local" && changes.status) || (area === "session" && changes.job)) void refresh();
});
await Promise.all([refresh(), refreshSignIn().catch(() => {
  $("feedback").textContent = "The saved sign-in settings could not be checked.";
})]);
