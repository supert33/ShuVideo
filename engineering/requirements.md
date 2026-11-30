# Admissions Interview Practice

Build a private, free-to-run local website for applicants preparing for McMaster Engineering, iBioMed and CS, U of T Engineering, Waterloo Engineering, Queen's Health Sciences and Western Engineering Casper. Run through one question or scenario at a time. Include the university's public question when available, attributed public practice material and original drills.

## Acceptance criteria

- A local build runs on Python 3.11+ with standard-library modules and serves everything without CDNs or credentials. A Windows launcher detects an installed Python or the local Codex bundle. No account, fee, or upload is required. Transcription and AI feedback are optional offline enhancements.
- A student selects a format and can choose mixed, original, or published questions where applicable. The interface shows provenance, source links, verified versus practice timing, and gives each prompt in a pool once before reuse.
- Camera and mic are checked before any timed prompt is shown. Prep transitions automatically to recording or writing. Deadline-based clocks advance after background throttling. One-take answers stop at the deadline, with early finish permitted while answering. Device failures preserve any usable recording and permit supported fallback.
- Video mode records locally, offers replay per answer and retains recordings through feedback for the current drill. Written mode disables browser writing assists and enforces Queen's 335 words across typing, paste, and API storage.
- The Casper drill supports a scenario-only reflection step, two successive one-minute video answers, and two typed answers on one shared clock. It simulates a single scenario.
- The student can paste or edit their own transcript, get descriptive feedback and review or delete local history. File and transcript inputs are private to the local server. The UI identifies optional hardware and install prerequisites. No institutional score or admissions prediction.
