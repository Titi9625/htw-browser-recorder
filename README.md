# HTW Moodle Conference Recorder

A Chrome extension that schedules a BigBlueButton recording from an HTW Moodle activity link. It opens the room, signs in if needed, joins with the microphone and camera blocked, and saves the tab video and audio as a WebM file.

## Use it

1. Open `chrome://extensions` in Chrome 120 or later, turn on Developer mode, and choose **Load unpacked**. Select the `extension` folder.
2. Open HTW Moodle and click the recorder icon. If you want it to sign in for you later, expand **Save Moodle sign-in once** and save your username and password there.
3. Paste the Moodle activity link, enter the start and stop times, and click **Schedule and arm**. Leave Chrome, the armed tab, and the computer running.
4. Open **Downloads** after the meeting finishes. The saved file is named `HTW-Conference-*.webm`.

The recorder opens the room a few minutes early and starts the file at the scheduled time if the room is ready. Click **Continue recording** to keep an active clip running past its stop time. To start another clip after a save, choose **Record in this tab** from the open BigBlueButton room.

## How it works

The popup collects the schedule. A Chrome extension service worker coordinates the timer, Moodle and BigBlueButton navigation, microphone and camera permissions, and the final download. An offscreen page records the tab using Chrome Tab Capture and MediaRecorder. Chrome requires an initial action in the tab to arm capture.

Optional sign-in details are encrypted in the local Chrome profile and used on the official HTW Moodle login form. Recordings are saved locally. Record meetings you have permission to record.

## Verify the code

Run `node --test` from the project directory with Node.js 22 or later. The included browser simulations cover scheduled sign-in, joining with the devices blocked, continuing or restarting a recording in place, and the download flow.

Live meeting audio depends on the room and browser audio path. Version 1.4 checks for a signal and reports when it saves a clip without detecting meeting sound.
