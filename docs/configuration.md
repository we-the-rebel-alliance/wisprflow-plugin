# Configuration

The options and their defaults, generated from `capabilities.options`.

<!-- generated:configuration -->
| Option | Type | Default | Description |
|---|---|---|---|
| `access` | `all` \| `ask-changes` \| `read-only` | `"all"` | How much the plugin's methods may do: "all" runs every non-denied method without asking, "ask-changes" prompts for mutating methods, and "read-only" denies mutating methods. User OpenCode rules and a method's effect "deny" always apply. |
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

- `access` is the ceiling. Permissions are allow-by-default under `options.access: "all"`: every non-denied method and
  pass-through tool runs without forcing a prompt, while the person's own OpenCode rules (`ask` or `deny`), operator
  policies and a manifest `effect: "deny"` always apply. `ask-changes` runs reads and asks before every mutating call,
  including every typed commit and raw MCP mutation. `read-only` runs reads and denies every mutating call with
  `PERMISSION_DENIED`. A preview (`plan_*`) is a read at every level, so a change can be previewed before it is refused.
- The 26 raw MCP tools follow their declared class: under `ask-changes` every mutating tool asks and under `read-only`
  it is denied; under `all` a user rule is the one that asks or denies. The two contact-data reads
  (`get_participant_contacts` and `get_meeting_participants_enriched`) are ordinary reads under this policy, so add an
  explicit `ask` rule when the person wants a prompt for them.
- `accounts` is one profile per alias. A profile has no fields today; the alias names the MCP server and its sign-in.
- `allowUntestedHost` is accepted and has no effect. Leave it `false`: a release other than OpenCode 2.6.7 starts and
  reports untested status.
