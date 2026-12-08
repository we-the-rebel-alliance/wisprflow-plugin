# Quick start

This path starts from nothing and ends with the agent reading one meeting and one transcript. It assumes the setup in
[Installation](installation.md) is done.

## 1. Install and sign in

```sh
opencode plugin add github:we-the-rebel-alliance/wisprflow-plugin#v0.0.10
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

The agent calls `events_list` with `{ "account": "default" }`. A meeting appears once it started two hours ago, when its
notes are most likely done. On the free plan the provider locks meetings older than 30 days, so a read that starts more
than 29 days ago answers a `gap` and restarts at 29 days ago.

Every event carries the meeting's id, start, title, attendees, summary in `text`, share link in `url`, and the labels
`shared` and `transcript` when they apply. A meeting whose title or summary holds a secret is refused and never listed.

The answer has a cursor. Keep it to read on from the same place:

```json
{ "account": "default", "cursor": "<the cursor from the page>" }
```

`events_list` with `{ "list": "meetings" }` answers up to 50 recent meeting titles instead, newest first, for a view.

## 4. Read a transcript or a note

Ask the agent:

```text
Read the transcript of my last Wispr Flow meeting.
```

The agent uses `get_meeting` with `view_transcript`, or `search_meetings` to find the meeting first. A transcript, a
summary, a Scratchpad note, a folder and a calendar event are all Wispr Flow's own MCP tools. Each keeps the class the
plugin declares: a read runs, and the two contact-data tools ask at every access level.

## 5. Add a second account

Add an alias, then sign in to its own server:

```json
{
  "plugins": [
    {
      "package": "github:we-the-rebel-alliance/wisprflow-plugin#v0.0.10",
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
