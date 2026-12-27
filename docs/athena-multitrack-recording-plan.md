# Athena multi-track recording for Show Runner

Status: planning only; recording is not implemented. This is a hand-off for
work on the Windows PC.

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
- Show Runner's Videos workflow accepts **three recordings total**: normally
  camera plus two screens. It uses voice as the timeline and exposes per-feed
  offsets. A camera plus three screens needs changes in Show Runner, including
  its selection limits, source handling, layouts, preview, rendering and
  editing. Do not silently drop a screen.
- Show Runner's optional watch folder recognises Riverside files; it is not an
  Athena import mechanism. The agreed hand-off is manual file selection, so
  do not rely on that watcher or create projects automatically.
- The previous suggestion to save only a separate audio file is superseded:
  the camera file needs the microphone for the existing Show Runner workflow.

## Decisions to confirm before implementation

Follow the repository's clarification rules and ask before choosing:

- Where recording controls belong in Athena, how they relate to the existing
  presentation experience, and what remains available during recording.
- Whether system audio is needed, and if so which sources and how it should be
  recorded without doubling the voice or changing the manual hand-off.
- Output folder selection, filenames, preferred video format and quality, and
  what should happen when recording stops or the application closes.
- Whether to implement the optional third screen now, including the necessary
  Show Runner changes, or defer it while retaining support for two screens.
- What Athena can read or control for a recording, including any transcript or
  frame analysis. Local media must not be uploaded or analysed without the
  owner's approval.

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
