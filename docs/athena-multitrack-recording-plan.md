# Athena multi-track recording for Show Runner

Status: implemented in Athena Desktop, the Athena site and the backend, and
four-feed support has been added to Show Runner (`745ae2d`). Recording reaches the
desktop app only in the next desktop release. The hardware proofs below have
not been run yet.

## Goal and agreed workflow

Record a webcam and at least two screens simultaneously as separate video
streams, with a possible third screen. Save the finished files locally and
select them manually in [Show Runner](https://github.com/richardichogan/show-runner).
Show Runner remains the editor; automatic project creation and upload are not
part of the agreed workflow.

Put microphone audio in the camera recording: Show Runner uses the recording
with voice as its timeline. Record screens as independent video files, not a
composited output. Save timing information alongside them so offsets can be
determined; Show Runner does not currently import an Athena timing manifest.
Do not assume the streams have identical start times or remain in sync.

## Existing capabilities and constraints

- `athena-desktop` is the Windows Electron app. Its presentation integration
  already lists and identifies displays (`src/elgato.ts`), and
  `assets/visualVideo.js` uses camera capture. These are useful integration
  points, not an existing recording feature. The desktop preload exposes
  origin-checked, sandboxed IPC (`src/preload.ts`).
- Show Runner's Videos workflow originally accepted **three recordings total**,
  normally camera plus two screens; it now accepts four. It uses voice as the
  timeline and exposes per-feed offsets.
- Show Runner's optional watch folder recognises Riverside files; it is not an
  Athena import mechanism. The agreed hand-off is manual file selection, so
  do not rely on that watcher or create projects automatically.
- The previous suggestion to save only a separate audio file is superseded:
  the camera file needs the microphone for the existing Show Runner workflow.

## Agreed decisions

The owner approved these recommendations:

1. **Controls.** A Record button sits beside Stop presenting in the script
   Present flow. It opens a source picker, then becomes Stop with the elapsed
   time. Recordings take the script's title and note ID.
2. **Audio.** There is no system audio. The microphone is recorded only in the
   camera file.
3. **Files.** A folder is chosen once per PC. Video is captured at up to
   1920×1080 and 30 fps, preferring MP4 (H.264/AAC) and falling back to WebM.
   Each recording gets its own folder with a timing manifest.
4. **Screens and windows.** Up to three screens or windows are captured, each
   with a role (Slides, Teleprompter or Screen), and Show Runner accepts four
   feeds. A single window, such as a browser sized to about 1920×1080 on the
   widescreen monitor, can be recorded instead of a whole display. The owner
   sizes the window himself.
5. **Athena access.** Athena can read the status, the usual sources and the
   saved files. She can propose start or stop; it happens only when the owner
   confirms. Media is not uploaded or analysed.
6. **Stopping.** Stop finalises every file. Closing the window or quitting
   while recording asks first. A crash leaves playable partial files, flagged
   in the manifest.

## As built

- **Desktop** (`athena-desktop`):
  - `src/recording.ts` (RecordingManager) owns the settings in
    `userData\recording.json`, the session folders, the file writes, the
    manifest, free-space checks (at least 5 GB to start; recording stops and
    saves below 1 GB) and the `recording:*` IPC.
  - Capture runs in a hidden recorder window (`assets/recorder.html`,
    `recorder.js`, `src/recorderPreload.ts`). It uses one MediaRecorder per
    source with 1-second chunks, which are streamed to the main process and
    appended to disk.
  - Screens are matched to displays through `desktopCapturer` `display_id`.
  - `src/recordingOverlays.ts` draws a border round each chosen screen or
    window (dashed blue "Will record" while choosing in the dialog, solid red
    "Recording" while recording; window borders follow the window) and a
    floating, resizable camera preview that can be hidden with its ×. Both use
    `setContentProtection`, so they never appear in screen or window captures.
    The dialog drives them through `recording.preview`.
  - Windows come from `desktopCapturer` window sources. Windows under
    200×150, untitled windows and the recorder itself are excluded, and the
    rest are listed largest first with their pixel size from
    `src/windowSize.ts` (DWM extended frame bounds). A window is captured at up
    to 1920×1080, keeping its aspect ratio. If it closes, its track ends and
    the recording is marked partial while the others continue. A window keeps
    its capture ID only while it stays open, so the dialog and Athena's start
    fall back to matching a remembered window by its title.
  - Pure rules live in `src/recordingPlan.ts`: names, request validation,
    offsets and status.
  - The window close handler and `before-quit` ask before stopping a
    recording. Stream Deck and presentation shutdown wait for that answer.
- **Files:** each recording folder is named `<script title> <yyyy-mm-dd hh.mm.ss>`.
  - Files are named by role only (`camera.mp4`, `slides.mp4`,
    `teleprompter.mp4`, `screen.mp4`), so Show Runner's name-based role guess
    assigns presenter, slides, teleprompter and screen correctly.
  - `manifest.json` records each track's file, role, label, MIME type, start
    time, first-chunk time, stop time, bytes and early-end reason, plus its
    `offsetMs` from the camera.
  - The manifest status is `recording`, `complete`, `partial` or
    `interrupted`. A manifest still marked `recording` when the app starts is
    marked `interrupted`.
- **Site** (`knowledge-hub-web`):
  - Record button: `RecordButton` in `notes/ScriptTools.tsx`, and
    `components/HeaderRecord.tsx` in the app header on every page. Recordings
    started from the header are not linked to a note.
  - Source picker: `notes/RecordingDialog.tsx`, which remembers the usual
    sources on this PC.
  - Shared state: `services/desktopRecording.ts`.
  - The live recording and the five latest saved recordings appear in the
    Updates panel (`BackgroundWork.tsx`), which also passes them to Athena's
    background-work context.
- **Athena:** every chat turn from Athena Desktop sends the recorder state.
  - `knowledge-hub-backend/src/ai/recording.ts` adds `read_recording_status`
    and `propose_recording`.
  - A proposal returns as `recordingActions` and is shown as a
    `RecordingActionCard` with Start/Stop and Cancel. Starting uses the usual
    sources and refuses if any are disconnected.
- **Show Runner:**
  - Up to four recordings across the API, watcher and UI.
  - **All feeds** tiles four feeds in a 2×2 grid.

## Implementation approach

1. On the Windows PC, inspect the current versions of both repositories and
   the real camera, microphone, displays and available encoders. Confirm the
   decisions above and preserve existing presentation and editor controls.
2. Prototype simultaneous independent capture and incremental local writing.
   Evaluate Electron capture against an appropriate native or FFmpeg-backed
   approach using the actual machine; do not assume multiple encoder sessions,
   formats or display identifiers work until measured.
3. Implement a coordinated recording session with selected sources, clear
   start/stop and status, bounded resource usage, and an explicit destination.
   Measure actual timestamps against a common clock, capture offsets and
   duration in a local manifest, and account for drift and encoder delays.
   Keep files usable if a display disconnects, space runs out, a process exits,
   or the app is interrupted; surface partial or failed recordings honestly.
4. Provide typed, permission-checked desktop integration and Athena access to
   the selected sources, session state and saved recording metadata through
   supported tools. Define recording actions and any access to content with the
   owner first. Do not claim Athena has watched or edited media it has not
   actually accessed. Use existing job/notification conventions for long
   operations and keep normal presentation behaviour intact.
5. Verify the files can be selected manually in Show Runner and that camera
   audio drives its timeline. If the third screen is approved, implement and
   verify four-feed support in Show Runner rather than truncating inputs.
   Keep any automatic import outside this scope unless separately approved.

## Proof before completion

- Record camera, microphone and two different displays concurrently on the
  target PC. Open all three files in Show Runner, confirm distinct screen
  content, audible voice, durations and alignment at the start and end.
- Measure drift, dropped frames, encoder load and disk growth over a realistic
  recording; agree acceptable limits before claiming the result is reliable.
  If a third screen is approved, repeat with four video feeds.
- Check camera/microphone permission denial, missing or disconnected display,
  low disk space, interrupted capture and application shutdown. Existing saved
  files must remain intact, and failures must not be presented as success.
- Verify Athena can retrieve the actual session state and permitted recording
  metadata, and that controls respect the agreed confirmation boundaries.
- Follow current repository test, type-check, browser-permission and release
  rules. Distinguish proofs written from those actually run, and do not deploy
  or release the desktop app without explicit instruction.
