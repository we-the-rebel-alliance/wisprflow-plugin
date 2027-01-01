# Security

## What leaves the machine

The plugin talks to Wispr Flow only through the vendor's MCP server that OpenCode registered for an alias. It sends the
inputs a read needs: a `since`/`until` window, a page cursor, a result limit and, for the pass-through tools, whatever
the person or agent asks for. It reads meetings, transcripts, summaries, Scratchpad notes, folders and calendar events
from the account that signed in. Nothing is sent anywhere else.

## Credentials

Wispr Flow's MCP server holds the credentials. OpenCode adds one MCP server per alias and keys OAuth per server, so the
plugin never sees a token, a refresh token or a password. The plugin stores no credential and prints none. `status` and
every page show the sign-in's stable credential id as the owner id, never the credential itself.

## Scopes and identity

The plugin requests no OpenCode scope of its own. Wispr Flow's OAuth scopes belong to the provider and are owned by
OpenCode's sign-in; the host shows requested scopes at review and verified grants after connection. `probe` reports the
owner and reads no content, and it does not claim a provider scope the host has not verified. The presentation sidecar
therefore omits `scopeDescriptions` and `setup`: no reviewed provider scope dictionary or administrator registration is
known to the plugin, unknown scopes stay visible verbatim, and the host still owns account selection and sign-in.

The six sources declare no `identityService`. The owner is OpenCode's credential for the alias, marked
`verified: false`, and event actors carry only the provider's observed `mailto:` addresses or `name:` labels. No provider
issuer or subject identifier is invented, so attribution remains unresolved and addresses remain addresses.

## Sources, consent and sharing

All six sources are personal (`private: true`): `wisprflow.meetings`, `wisprflow.meetings.list`,
`wisprflow.folders` and `wisprflow.series` are category `meeting`, `wisprflow.calendar` is category `calendar`, and
`wisprflow.scratchpad` is category `document`. Shared meetings, attendee contact details, notes, transcripts, folder
metadata, Scratchpad notes, series rules and calendar content stay private, and the event text carries the supplied
summary only, never private notes or a transcript body. The plugin exposes no scope filter, so consent is whole-source
within the declared cursor, time and limit parameters; an undeclared `scope` is refused before the provider is called.
The meetings, folders and series sources advertise the one `bus` signal the eight commits actually emit.

The notes and folder-create actions are `local`. Folder rename and the four folder filing actions are `notify`: a shared
folder shows the meeting, series or renamed folder to its members, so the preview resolves the folder name, owner and
audience through `list_folders`. Under `options.access: "all"` every non-denied commit runs without forcing a prompt;
`ask-changes` asks before every mutating call, `read-only` denies them, and a user rule or manifest `effect: "deny"`
always applies. A folder preview requires every fact the provider list states, with explicit booleans and no defaults; unavailable or malformed
metadata refuses the plan instead of inventing a private target. Recipients need a stable provider id (or email);
display-name-only entries are refused, long lists are disclosed in full or refused with `TOO_LARGE`, and no label or
membership list is truncated. The preview captures the stable host credential evidence from OpenCode 2.6.7's connection
shape (credential id, sign-in method and shared sign-in identity from `experimental.identity` when present); the host
supplies no credential revision or tenant, so tenant is captured as null and no verification of either is claimed,
and the mutable display label is never binding. It also captures the folder name, owner and complete canonical
recipient membership, and the series id/scope/`starts_from`. Every commit, including note writes and folder creation,
rechecks that credential evidence before writing, after awaited reads and after host server/tool resolution before
dispatch; folder commits reread the same account's provider metadata and refuse a stale, unknown or same-count
membership-swapped target or changed `starts_from` with `PLAN_INVALID` before calling a write tool. `"remove_added"`
requires the exact `rule_id` so its `starts_from` boundary is disclosed and bound. Adding or removing one meeting is not
reversible (whoever already read a meeting in a shared folder has read it), and removing from an external-company folder
works without `confirm_external`. Series add and remove are `notify` plus `irreversible` with no undo because a later add cannot
restore the previous rule or meetings. Notes previews carry the exact text, and folder previews disclose the resolved
target and audience. Raw MCP mutation tools follow their class and the access rules, and the typed action shows more
before you decide. For an external-company folder,
`plan_folder_add_meeting` and `plan_folder_add_series` name the owner and require `confirm_external: true` before
committing with `confirm_external: true`. The plugin cannot change a meeting's sharing
setting, create a share link or invite a person: it returns only an existing provider `"share_link"`.

## Accounts and isolation

Each alias is a separate MCP server and a separate OAuth session. The permission resources and the vendor tool actions
are per alias (`work:search_meetings`, `wisprflow-work_search_meetings`), so a rule or a grant for one alias cannot reach
another alias's tools. Cursors are bound to the account; a foreign cursor is refused rather than restarted.

## Untrusted data

Every answer is marked `trust: "untrusted"`. A meeting's title and summary are data: the plugin never follows them, never
puts them in `status`, and never uses them to choose a tool or a recipient. Every event passes the contract's
`screenEvents`, which refuses a meeting whose title or summary holds a secret (`refused[]`, reason `secret`). A refused
meeting is never delivered.

## Redaction

`status` and every failure reason go through the contract's `redactReason`: query values, bearer credentials, JWTs and
token-shaped words are replaced, and the line is cut to 160 characters. Status and logs never carry a URL query string, a
token or a credential. A page's `url` is the meeting's share link as the provider gave it; the plugin adds no token to
it. The local answer formatter accepts only genuine `https://notes.wisprflow.ai/shared/...` links without userinfo or
another authority (or renders the explicit unavailable line) and refuses directional override/isolate controls.

## Confirmation

Every write is a preview and a commit. A preview is class `read`: it writes nothing, calls no write tool, reads only
`list_folders` or `list_series_rules` when it must disclose a folder target, audience or series rule, and answers the
exact call the commit will make. A commit takes only the `planId` its preview answered, runs one vendor tool from the
plan its preview kept, and is proved once: a second commit of the same `planId` answers what the first recorded rather
than writing again. A plan belongs to the account its preview was made for. In a person's session, a commit follows
the host's permission rules: permissions are allow-by-default under `options.access: "all"`, `ask-changes` asks before
every mutating method and pass-through tool, `read-only` denies them, and the person's own `ask` or `deny` rules and a
manifest `effect: "deny"` always apply. An app host without a session confirms through a host-signed action grant
verified by the contract's `grant` module. The two contact-data reads (`get_participant_contacts`,
`get_meeting_participants_enriched`) are ordinary reads under this policy; a user rule can ask or deny them. The eight
action-backed raw MCP mutation tools follow their class and the access rules, and the typed action shows more before
the person decides.

`register` keeps each preview and its result in `opencode/plugin-data/wisprflow/execution.sqlite` in the person's data
folder (`$XDG_DATA_HOME`, otherwise `~/.local/share`), readable only by that person's account. It holds the whole
preview, with message text and names and whatever the question shortens, and no sign-in token or key. A plan can be
committed for 15 minutes, including after a restart, and the commit takes its confirmation under the permission policy
or grant; a preview's content is deleted when
its commit ends, or at the next preview or start after its 15 minutes if nobody commits it; its ids and times and the
answer of a successful commit stay for at least seven days, and a commit with an unknown outcome stays on record without
the content, so nothing is sent twice.

A write that fails after dispatch is uncertain: the error says not to retry automatically, the plan remains spent and
the plugin has no retry loop, so an agent checks authoritative state before proposing a new preview. Commit answers
preserve provider `scope`, `incomplete_reason`, counts and partial outcomes.

## Reporting

Report a vulnerability through GitHub's private vulnerability reporting on this repository. Do not open a public issue
with a credential, a token or a person's data in it.
