# HTW Moodle Conference Recorder

The objective is to let an HTW Berlin student schedule a recording of an authorized BigBlueButton webinar they cannot attend live. Enter the meeting link, choose a start and stop time, and arm the recorder once in Chrome. When the computer and browser stay running, the extension can open the room, join with the microphone and camera blocked, and save the meeting tab's video and audio as a local WebM file.

The extension was built for the HTW Berlin Moodle and BigBlueButton workflow. Use it for meetings you have permission to record.

## What it can do

| Feature | What happens |
| --- | --- |
| Schedule a meeting | The extension tries to open the room about four minutes before the start time. Recording starts at the selected time if the room is ready, or when the room becomes ready within the recording window. |
| Sign in if Moodle asks | The extension uses your current Moodle session. If the official Moodle sign-in form appears before recording starts, it can use the credentials you optionally saved in the extension. |
| Join and listen | The extension follows the Moodle join button, blocks the microphone and camera in the recording tab, and attempts to connect to the meeting audio. A host-controlled lobby still requires the host to admit you. |
| Save the file | The extension saves a file named `HTW-Conference-*.webm` to Chrome's configured download location. The recording includes the meeting tab and the sound that Chrome captures from it. |
| Keep recording or start a new clip | You can remove the scheduled stop time during a recording or start a new clip from the same protected room after the previous clip finishes. |

## Prerequisites

- Chrome 120 or later on a computer that can remain on and online for the full recording. The instructions below use Windows.
- An HTW Moodle account with access to the relevant activity or supported HTW BigBlueButton room.
- Enough free disk space for the recording and its download.

## Install the extension

1. Download the source from GitHub using **Code → Download ZIP**, then extract it. You can also clone the repository.

   ```bash
   git clone https://github.com/Titi9625/htw-browser-recorder.git
   ```

2. In Chrome, open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select the project's `extension` folder, which contains `manifest.json`.
4. Open Chrome's **Extensions** menu and pin **HTW Moodle Conference Recorder** so you can easily reach its toolbar icon.

## Schedule a recording

1. Open a dedicated HTW Moodle tab in the Chrome profile where you installed the extension.
2. Open the recorder from that tab. Paste the BigBlueButton activity link into **Meeting link**. If you already opened the Moodle activity, the recorder fills its link for you.
3. Enter the **Start time** and **Stop time** in your computer's local time zone. For example, enter 19:00 and 20:30 for a 90-minute evening session. The stop time must be after the start time and in the future.
4. If you expect your Moodle session to expire, expand **Save Moodle sign-in once**, enter your HTW credentials, and select **Save sign-in**. You can remove them later with **Forget sign-in**.
5. Click **Schedule and arm**. Wait for the popup to show **Armed**. This click gives Chrome permission to capture the selected tab.
6. Leave Chrome and the armed tab open, keep the computer connected, and make sure it will stay awake. You can use other tabs while the recorder uses this one.
7. After the meeting finishes, open `chrome://downloads` or the **Downloads** folder and play the WebM file to check the video and sound.

The activity link is the most direct input. The extension also accepts supported room and join URLs on HTW BigBlueButton hosts. A typical Moodle activity URL has the form `https://moodle.htw-berlin.de/mod/bigbluebuttonbn/view.php?id=12345`. Replace the sample ID with the actual activity link supplied by Moodle.

If you received the invitation as a Moodle notification, open it and follow its link to the BigBlueButton activity. Copy that activity's address into the popup.

### Keep recording when the meeting runs long

- **While recording**, click **Continue recording** before the scheduled stop. The same file continues until the meeting ends or you click **Stop and save**.
- **After the file is saved**, leave the BigBlueButton room open and click **Record in this tab** from the recorder popup. This creates a separate file from that point onward, provided the room still has the microphone and camera block in place.

## Troubleshooting

| What you see | What to check |
| --- | --- |
| The popup asks you to open Moodle | Switch to the HTW Moodle tab and reopen the popup from there. Select **Schedule and arm** before leaving. |
| The extension rejects the meeting link | Open the BigBlueButton activity in Moodle and copy its address into the popup. The link field expects a meeting or activity URL. |
| Moodle asks for sign-in | Verify your session or save your sign-in through the popup. Extra verification such as MFA or a CAPTCHA requires you to complete the sign-in yourself. |
| The recorder is waiting for the host | Check whether the session has opened and whether the host has admitted you. If the recording window ends while you are still waiting, there may be no clip to save. |
| The saved video is silent | Check the recording status for **Meeting sound detected** while a speaker is talking. Confirm that BigBlueButton has connected to meeting audio, then listen to the saved file using your current Windows output device. If you're switching between Bluetooth and speakers, replay the same file on both to distinguish a playback issue from missing audio in the capture. |
| The download was interrupted | Open **Recorder settings → Recover video** to download the most recent completed clip from the extension's local storage, if one is available. |
| The recording stopped after the computer shut down or Chrome closed | Arm a new run once Chrome is open again. An armed recording depends on the active browser session and recording tab. |

For an important meeting, try a short recording in an authorized test room first. Have someone speak, save the clip, and play it back. A recording can contain video even if the room audio did not connect or Chrome did not detect sound.

## How it works

The project is a Chrome Manifest V3 extension written in JavaScript, HTML, and CSS. It runs in Chrome and saves recordings on the computer where Chrome is running.

1. The popup validates the meeting link and schedule and sends the selected tab to the background service worker.
2. The worker arms Chrome Tab Capture, manages the schedule with Chrome Alarms, and follows the supported Moodle and BigBlueButton controls within that tab. It uses a tab-scoped permissions policy to block the microphone and camera.
3. An offscreen page captures the tab with Chrome Tab Capture and encodes the video and audio using `MediaRecorder`. It writes WebM chunks in the extension's local storage and checks for an audio signal during the session.
4. On stop, the worker sends the finished clip to Chrome's Downloads system. The settings page can recover the latest completed file if the normal download fails.

| Location | Role |
| --- | --- |
| `extension/setup.html` and `extension/setup.js` | Toolbar popup, scheduling form, and sign-in controls |
| `extension/settings.html` and `extension/settings.js` | Notification settings, recording controls, and file recovery |
| `extension/worker.js` | Schedule, navigation, device permissions, and downloads |
| `extension/pages.js` | Finds Moodle notifications, join buttons, and BigBlueButton audio controls |
| `extension/schedule.js` | Validates meeting URLs and checks the official Moodle sign-in form |
| `extension/capture.html` and `extension/capture.js` | Offscreen tab capture, audio detection, and WebM file writing |
| `extension/vault.js` | Optional encrypted Moodle sign-in storage in the local Chrome profile |
| `tests/` | Node.js simulations for the scheduling and recording flows |

### Data and scope

Recordings and optional saved credentials stay in the local Chrome profile and download location. Sign-in details are encrypted in Chrome's IndexedDB with Web Crypto and are submitted only to the official HTW Moodle sign-in form. The recorder handles one armed session at a time and targets the HTW Moodle and BigBlueButton hosts configured in the extension.

## Run the tests

From the project directory, run the following command using Node.js 22 or later.

```bash
node --test
```

The tests simulate link validation, scheduled sign-in, joining and recording, continuing or restarting a recording in the same room, and downloading the result. Use an authorized live test room to check actual Chrome capture and meeting audio on your machine.
