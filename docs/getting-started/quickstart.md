# Quick start

This path starts from nothing and ends with the agent reading one meeting and one transcript. It assumes the setup in
[Installation](installation.md) is done.

## 1. Install and sign in

```sh
opencode plugin add github:we-the-rebel-alliance/wisprflow-plugin#v0.0.0-beta.6
opencode mcp auth wisprflow
```

## 2. See who is signed in

Ask the agent:

```text
Who is signed in to Wispr Flow?
```

`status` answers with every alias and its state, and `probe` names the credential behind one alias. Neither call reads
a meeting.

## 3. Read meetings

Ask the agent:

```text
List my Wispr Flow meetings from the last week.
```

The agent calls `events_list` with `{ "account": "default", "since": "<seven days ago>" }`. A meeting appears once it
started two hours ago, when its notes are most likely done. On the free plan the provider locks meetings older than 30
days, so a read that starts more than 29 days ago answers a `gap` and restarts at 29 days ago.

Every event carries the meeting's id, start, title, attendees, summary in `text`, share link in `url`, and the labels
`shared` and `transcript` only when the provider supplied those flags. Private notes and transcript bodies stay in
Wispr Flow's own tools. A meeting whose title or summary holds a secret is refused and never listed.

The answer has a cursor. Keep it to read on from the same place:

```json
{ "account": "default", "cursor": "<the cursor from the page>" }
```

`events_list` with `{ "source": "wisprflow", "list": "meetings" }` answers up to 50 recent meeting titles instead,
newest first, for a view; it takes no cursor, `since` or `limit`.

## 4. Read a transcript or a note

Ask the agent:

```text
Read the transcript of my last Wispr Flow meeting.
```

The agent uses the host's `wisprflow_get_meeting` pass-through tool with `meeting_id` and `view_transcript: {}`, or
`wisprflow_search_meetings` to find the meeting first. A transcript, a summary, a Scratchpad note, a folder and a
calendar event are all Wispr Flow's own MCP tools. Each keeps the class the plugin declares: a read runs, and the two
contact-data tools ask at every access level.

Every typed write, for notes or folders, is a preview and a commit: the preview changes nothing, shows the exact text,
folder target and audience, and the commit runs only after the host asks or accepts a valid action grant. Non-local
folder commits ask at every access level; for the eight raw MCP write and delete tools, the vendor's own tool asks every
time and the action shows more before you decide (`read-only` still refuses them), and adding to an
external-company folder requires `confirm_external: true` after naming the folder's owner (removing works without it). The plugin cannot change a meeting's sharing setting or invite anyone; it returns
only the meeting's existing `"share_link"`, and the person changes sharing in the Wispr Flow app.

## 5. Add a second account

Add an alias, then sign in to its own server:

```json
{
  "plugins": [
    {
      "package": "github:we-the-rebel-alliance/wisprflow-plugin#v0.0.0-beta.6",
      "options": { "accounts": { "work": {}, "personal": {} } }
    }
  ]
}
```

```sh
opencode mcp auth wisprflow-work
opencode mcp auth wisprflow-personal
```

Every method that takes an account now needs one; leaving it out is `ACCOUNT_REQUIRED`. See
[Accounts](../accounts.md) and [Configuration](../configuration.md).

## Next

- [Automations](../automations.md) reads meetings on a timer.
- [Capabilities](../capabilities.md) lists every method and class.
- [Troubleshooting](../guides/troubleshooting.md) covers a refusal.
