# Configuration

The options and their defaults, generated from `capabilities.options`.

<!-- generated:configuration -->
| Option | Type | Default | Description |
|---|---|---|---|
| `access` | `all` \| `ask-changes` \| `read-only` | `"all"` | How much the plugin's methods may do. |
| `accounts` | object | none | One profile per account alias. Each alias signs in to its own Wispr Flow MCP server. |
| `allowUntestedHost` | boolean | `false` | Accepted and has no effect. The plugin starts on other OpenCode versions, and status reports them as untested. |
| `oauth` | object | none |  |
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

- `access` is the ceiling. `all` runs reads and local writes, asks before the non-local folder commits, and asks
  before the two contact-data reads. `ask-changes` runs reads and asks before every typed write, the non-local folder
  commits and those two reads. `read-only` runs reads and refuses every write with `PERMISSION_DENIED`; it still asks
  before the two contact-data reads, because an `ask` effect narrows a read and no level turns a read into a deny. For
  the eight raw MCP write and delete tools, the vendor's own tool asks every time and the action shows more before you
  decide (`read-only` still refuses them, and a commit asks at most once). A preview (`plan_*`) is a read at every level, so a change can be
  previewed before it is refused.
- `accounts` is one profile per alias. A profile has no fields today; the alias names the MCP server and its sign-in.
- `allowUntestedHost` is reserved for the beta and changes nothing. Leave it `false`: a release other than OpenCode 2.6.7
  starts and reports untested status.
