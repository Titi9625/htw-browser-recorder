let stream;
let recorder;
let writer;
let file;
let pulse;
let writes = Promise.resolve();
let bytes = 0;
let failed = false;
let stopping = false;
let monitor;
let monitored = false;
let sound = false;
let monitorTimer;

const report = (command, fields = {}) =>
  chrome.runtime.sendMessage({to: "worker-capture", command, ...fields}).catch(() => {});

function monitorAudio() {
  try {
    monitor = new AudioContext();
    const source = monitor.createMediaStreamSource(stream);
    const meter = monitor.createAnalyser();
    const silent = monitor.createGain();
    silent.gain.value = 0;
    source.connect(meter);
    meter.connect(silent);
    silent.connect(monitor.destination);
    const samples = new Float32Array(meter.fftSize);
    void monitor.resume().catch(() => {});
    monitorTimer = setInterval(() => {
      if (monitor.state !== "running" || sound) return;
      monitored = true;
      meter.getFloatTimeDomainData(samples);
      if (samples.some(sample => Math.abs(sample) > 0.004)) {
        sound = true;
        void report("sound");
      }
    }, 200);
  } catch {
    // Recording can proceed even when audio measurement is unavailable.
  }
}

function stopMonitor() {
  clearInterval(monitorTimer);
  if (monitor?.state !== "closed") void monitor?.close().catch(() => {});
}

async function prepare(streamId) {
  const tab = {mandatory: {chromeMediaSource: "tab", chromeMediaSourceId: streamId}};
  stream = await navigator.mediaDevices.getUserMedia({
    audio: tab,
    video: {mandatory: {...tab.mandatory, maxFrameRate: 15, maxWidth: 1920, maxHeight: 1080}}
  });
  if (!stream.getVideoTracks().length || !stream.getAudioTracks().length) {
    stream.getTracks().forEach(track => track.stop());
    throw new Error("Chrome did not provide both tab audio and video.");
  }
  for (const track of stream.getTracks()) {
    track.addEventListener("ended", () => {
      if (!stopping) void report("ended");
    }, {once: true});
  }
  pulse = setInterval(() => { void report("pulse"); }, 4000);
  return {ok: true};
}

async function record() {
  if (recorder) return {ok: true};
  if (!stream?.active) throw new Error("The conference tab capture has already stopped.");
  const root = await navigator.storage.getDirectory();
  file = await root.getFileHandle("conference-" + Date.now() + ".webm", {create: true});
  writer = await file.createWritable();
  const mimeType = ["video/webm;codecs=vp8,opus", "video/webm"]
    .find(type => MediaRecorder.isTypeSupported(type));
  if (!mimeType) {
    await writer.abort();
    throw new Error("This browser does not support WebM recording.");
  }
  const instance = new MediaRecorder(stream,
    {mimeType, videoBitsPerSecond: 1700000, audioBitsPerSecond: 96000});
  instance.ondataavailable = ({data}) => {
    if (!data?.size || failed) return;
    writes = writes.then(async () => {
      if (failed) return;
      await writer.write(data);
      bytes += data.size;
    }).catch(error => {
      failed = true;
      void report("error", {error: error.message});
    });
  };
  instance.onerror = event => void report("error", {error: event.error?.message || "Browser encoder error."});
  instance.onstop = async () => {
    clearInterval(pulse);
    stopMonitor();
    stream.getTracks().forEach(track => track.stop());
    await writes;
    try {
      await writer.close();
      const finished = await file.getFile();
      const url = URL.createObjectURL(finished);
      await report("file", {url, bytes, sound, monitored});
    } catch (error) {
      await report("file", {bytes: 0, error: error.message});
    }
  };
  instance.start(2000);
  recorder = instance;
  monitorAudio();
  return {ok: true};
}

function stop() {
  stopping = true;
  clearInterval(pulse);
  if (recorder?.state === "recording") recorder.stop();
  else {
    stopMonitor();
    stream?.getTracks().forEach(track => track.stop());
  }
  return {recorded: Boolean(recorder)};
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message.to !== "capture" || sender.id !== chrome.runtime.id || sender.tab) return;
  const operations = {prepare: () => prepare(message.streamId), record, stop};
  if (!Object.hasOwn(operations, message.command)) return;
  Promise.resolve().then(operations[message.command]).then(respond,
    error => respond({ok: false, error: error.message}));
  return true;
});
