# Context Garden 1.5.0

Source available for noncommercial use under the [Context Garden Noncommercial License](LICENSE). Commercial use requires prior written permission. The build includes the license in the app bundle. Keep the [third-party notices](Web/LUCIDE-LICENSE.txt) with the bundled icons.

## Build

On an Apple Silicon Mac with Xcode Command Line Tools, run the following from this directory.

    ./build.sh

The app is written to build/Context Garden.app. Pass an absolute path to override the destination. The release uses a local ad hoc signature. Build from a clean directory. No Node dependency is needed by the installed application. The prebuilt app icon and the selected Lucide glyphs are included. Developers changing icons can optionally run make-assets.cjs with lucide and sharp installed. See Web/LUCIDE-LICENSE.txt.

## Structure

- Sources/main.swift implements the native AppKit window, menu bar, file panels, pasteboard, timer and private bridge to a file-only WKWebView. No HTTP service is exposed.
- Sources/garden.py handles one JSON request per process, serializes mutations with a file lock, consumes JSONL, reads only user-authored turns, verifies supporting quotes, writes Markdown atomically per file, and manages local Git history. The single-file writes do not form a multi-file transaction. A rebuild can repair derived views.
- Sources/organizer.py provides configuration, DeepSeek HTTPS calls with no redirects, local extraction rules and deterministic review summaries. The config template contains no credential. The live config lives in ~/Library/Application Support/Context Garden/config.ini and is not included in the app. Only a non-secret status object is returned to the render process. Editing the model or key takes effect at the next request. A failed inference falls back to explicit text rules. No CLI model invocation is performed.
- Sources/reader.py is an optional read-only, allowlisted stdio MCP server. It can read current filed notes while the main application is closed. Client configuration is only copied upon explicit request.
- Extension/ and Sources/host.py implement per-chat Chrome capture. No web credentials are requested. Native Messaging accepts only the bundled extension ID. The public manifest key keeps that ID stable.
- Web/ contains the offline interface, local SVG artwork and glyphs. Content from a note, file or model is escaped before rendering.

## Reading and reusing memories

At launch a read-only check opens the vault marker on a separate queue. While macOS waits for file permission the user can quit or choose an existing folder. A stale permission result cannot start the worker after another folder is selected. The check creates no files and sends no data.

- Web/bloom.js draws the portrait with local SVG paths. A category with n records uses a design radius of 78 + 85 × sqrt(n / maximum count). The radius describes relative frequency within the selected period. The labels carry the exact counts. An empty garden has a small inactive illustration. Neither a prompt nor a model is involved.
- Web/insights.js uses Intl.Segmenter, repeated terms across distinct entries, category hints and recency. Topic comparisons exclude imported files and Feishu material. The hour view applies when the range contains just one day with entries. Retrieval is lexical and may miss synonyms or join homonyms. A comparison deliberately shows both records and leaves interpretation to the reader.
- Web/garden.js renders the library, comparisons, review, source controls and handoff preview. Drafts stay in memory in the current WebKit process, separately per vault, until saved or quit. Background ticks preserve editor focus and IME composition. Saving a note uses a local worker request.
- Asking starts with a local shortlist. Explicit submission sends at most twelve selected records plus the question to DeepSeek. The worker checks IDs, bodies, dates, source types, categories, eligibility and size against the active vault. Only an ordinal, day, category, body and personal or document label enter the request for each item. A response point is visible only if every cited substring is present verbatim in the stated record. This validates excerpts only. The app never promotes an answer to memory or inserts it into the vault.
- Handoff previews are built on the Mac. Markdown and JSON contain the task when supplied, dates, categories, bodies and a distinction for material taken from documents. The application compares the rendered selection against a fresh read before copy or save. The MCP grant is separate and explicit.
- Archive keeps the Markdown and private provenance in place. It removes that ID from any currently issued grant, active context, topic comparisons, question scope and review files. Restoring an item never restores its old grant. Git history and previously copied text remain. Each note is portable across repositories via the optional `archived` boolean in the header.

Distillation favors one thought per note. Preserve qualifying language and evidence even when this exceeds the suggested length. Existing notes remain unchanged. Local review finds a short recap and one question for the period. A cloud review is requested explicitly and expires if any supporting memory changes.


## Codex discovery and trigger

The AppKit timer submits a serialized tick directly to the worker roughly every 25 seconds, even after the window closes. The initial page also requests a startup check. A local private state file records the activation instant, per-session byte cursors and persistent exclusions. A watch survives a restart. Disabling discovery keeps current watches. Re-enabling sets a new cutoff. Pause suspends discovery and processing until resumed.

Discovery uses the creation timestamp and ID from a complete interactive session_meta header. It never infers creation from a file modification. Only a new session's own user text is eligible. A completed or interrupted turn and the initial 300-second delay are both required. An opt-out prefix is checked before batching, including in unfinished turns. Restore starts at the current end of file. One background batch is processed per check. A missing file has a separate retry timer. Session files are an implementation detail of Codex and a future incompatible format may require a parser update.

The manual picker requests every eligible local session. It joins filenames and session metadata against the latest complete title in ~/.codex/session_index.jsonl. Helpers, duplicates and excluded threads are filtered before display. The picker does not request model-generated labels or use message bodies as titles. A missing or potentially sensitive title gets an unnamed label, time and a short ID. The full ID remains searchable. Titles are escaped for display, never added to memory or Git by this lookup.

## Web capture

The content script checks structural markers in the top-level chatgpt.com document. The legacy author attributes and the current accessibility-heading layout have separate parsers. A heading by itself is insufficient. The latter layout requires an isolated text region and the message-specific copy action within a single turn. Mixed or ambiguous markup is skipped. Reply controls, Markdown, attachments, editors and sidebar content are excluded. A website redesign or an unsupported locale may need new selectors.

Same-document navigation creates a new per-conversation state. A barrier holds back the previous turn elements until they disappear and the new view stabilizes. A popup on a previously open tab can reattach the scripts using [chrome.scripting](https://developer.chrome.com/docs/extensions/reference/api/scripting). Before dispatch, the worker checks the sender, frame, live tab, pending URL and current opt-in. Only an opted-in conversation can send text. Storage holds the pairing, opt-in and hashed checkpoints. Repeated prompts use the current node when available, plus adjacent hashes to disambiguate layouts without IDs. If a checkpoint falls out of the loaded window, capture pauses until the user loads it or picks a new start.

The [native host](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) uses a vault-specific inbox inside the private Application Support directory. Only the app needs access to the vault. A test writes an opaque marker and a subsequent app check acknowledges it without involving extraction. The receiver validates the extension origin, grant, pause state, batch shape and size. Updating the same connection preserves the grant. Disconnection clears pending web data and revokes access. When both sources stay busy, the background worker alternates between Codex and web batches. Old vault-local queues are drained during the upgrade.

## Checks

The Python tests use temporary directories and synthetic inputs. No Codex calls or real account credentials are required. The optional Node checks use Node 20 or newer. The interface and extension DOM tests require Playwright and Google Chrome on macOS. They use temporary profiles, local fixtures and temporary vaults. The extension DOM test connects the production popup, content script and worker through simulated browser messaging to the real length-prefixed native host and a rules-only vault. The interface test replaces AI responses with fixtures.

    /usr/bin/python3 -IB Tests/test_garden.py -v
    node Tests/extension.cjs
    node Tests/extension_dom.cjs
    node Tests/insights.cjs
    node Tests/interface.cjs
    codesign --verify --deep --strict "build/Context Garden.app"

The checks cover startup recovery, 49 page and window combinations, keyboard and pointer access, composition, draft retention, source and date filters, category counts, term matching, quote validation, archive and restore, stale selections, Git, Chrome capture, Markdown, JSON, MCP and Codex discovery. Use temporary storage and stubbed cloud responses. Never include personal files or API keys in the distribution.
