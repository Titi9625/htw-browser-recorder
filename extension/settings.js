const $ = id => document.getElementById(id);
const form = $("settings");
const toField = timestamp => {
  const d = new Date(timestamp);
  return new Date(timestamp - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

async function load() {
  const {settings, status} = await chrome.storage.local.get(["settings", "status"]);
  $("status").textContent = status || "Waiting for setup.";
  if (settings?.end > Date.now()) {
    $("keyword").value = settings.keyword;
    $("start").value = toField(settings.start);
    $("end").value = toField(settings.end);
  }
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.status) $("status").textContent = changes.status.newValue;
});

form.addEventListener("submit", async event => {
  event.preventDefault();
  const keyword = $("keyword").value.trim();
  const start = new Date($("start").value).getTime();
  const end = new Date($("end").value).getTime();
  if (!keyword || !Number.isFinite(start) || !Number.isFinite(end) || end <= Math.max(Date.now(), start)) {
    $("feedback").textContent = "Enter a notification title and a future stop time after the conference starts.";
    return;
  }
  if ((await chrome.storage.session.get("job")).job) {
    $("feedback").textContent = "Stop the current run before changing its schedule.";
    return;
  }
  await chrome.storage.local.set({settings: {keyword, start, end}, status: "Schedule saved. Arm the recorder from your signed-in Moodle tab."});
  $("feedback").textContent = "Schedule saved.";
});

$("continue").addEventListener("click", async () => {
  const result = await chrome.runtime.sendMessage({to: "worker-settings", command: "continue"});
  $("feedback").textContent = result?.error || "Recording will continue until the meeting ends.";
});

$("stop").addEventListener("click", async () => {
  const {job} = await chrome.storage.session.get("job");
  if (!job) {
    $("feedback").textContent = "There is no active recording.";
    return;
  }
  const result = await chrome.runtime.sendMessage({to: "worker-settings", command: "stop"});
  $("feedback").textContent = result?.error || "Stop requested.";
});

$("recover").addEventListener("click", async () => {
  try {
    const root = await navigator.storage.getDirectory();
    const candidates = [];
    for await (const [name, entry] of root.entries()) {
      if (entry.kind === "file" && /^conference-\d+\.webm$/.test(name)) candidates.push(entry);
    }
    for (const entry of candidates.sort((a, b) => b.name.localeCompare(a.name))) {
      const file = await entry.getFile();
      if (!file.size) continue;
      const link = document.createElement("a");
      link.href = URL.createObjectURL(file);
      link.download = "Recovered-HTW-" + entry.name;
      link.click();
      $("feedback").textContent = "Your last completed video is downloading.";
      return;
    }
    $("feedback").textContent = "No completed video is available to recover.";
  } catch (error) {
    $("feedback").textContent = "The video could not be recovered. " + error.message;
  }
});

void load();
