# Configuration

The options and their defaults, generated from `capabilities.options`.

<!-- generated:configuration -->
| Option | Type | Default | Description |
|---|---|---|---|
| `access` | `all` \| `ask-changes` \| `read-only` | `"all"` | How much the plugin's methods may do. |
| `accounts` | object | none | One profile per account alias. Each alias signs in to its own Wispr Flow MCP server. |
| `allowUntestedHost` | boolean | `false` | Start outside the tested OpenCode range. |
<!-- /generated:configuration -->

## Configure two accounts

```json
{
  "access": "ask-changes",
  "accounts": {
    "work": {},
    "personal": {}
  },
  "allowUntestedHost": false
}
```

- `access` is the ceiling. `all` runs every method, and the two contact-data tools ask first. `ask-changes` runs every
  read and asks before each of the eight writes and the MCP write and delete tools, as well as those two. `read-only`
  runs every read and refuses those writes with `PERMISSION_DENIED`; it still asks before the two contact-data tools,
  because an `ask` effect narrows a read and no level turns a read into a deny. A preview (`plan_*`) is a read at every
  level, so a change can be previewed before it is refused.
- `accounts` is one profile per alias. A profile has no fields today; the alias names the MCP server and its sign-in.
- `allowUntestedHost` starts the plugin outside `>=2.5.1 <2.7.0`. Leave it `false`: the plugin refuses an untested host
  with `HOST_UNTESTED` and a next step.
