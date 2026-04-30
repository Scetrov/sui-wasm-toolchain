# Integration Fixtures

Fixture layout (one directory per fixture):

```
test/integration/fixtures/<class>/<name>/
├── Move.toml
├── Move.lock              # optional; required for offline / lock-first scenarios
├── sources/
│   └── <package>.move
├── fixture.json           # fixture metadata (see schema below)
└── expected.<version>.json  # cached CLI oracle dump per pinned Sui version
```

`fixture.json` schema:

```jsonc
{
  "name": "string",
  "environment": "mainnet" | "testnet" | "devnet" | "localnet",
  "fixtureClass": "nautilus" | "deepbook" | "apps" | "mvr",
  "skipCliParity": false,        // optional; true => quarantine
  "blocker": "string",           // required iff skipCliParity is true
  "notes": "string"              // optional, free text
}
```

Fixture classes:

- `nautilus` — small synthetic packages exercising basic compile/parity.
- `deepbook` — public deepbook / deepbook-v2 reproductions.
- `apps` — sample applications consuming multiple dependencies.
- `mvr` — Move Registry references: inline ref, version pin, offline lock,
  shared transitive (diamond) dependency.

Synthetic data only (constitution: no PII / payment / sensitive data).
