# Active Runtime Graph (selected files)

Mermaid diagram of the runtime call/dependency flow among the selected files.

```mermaid
flowchart TD
  subgraph Entry[Startup]
    IDX[index.js]
  end

  subgraph Runtime[Runtime modules]
    TLG[telegram.js]
    ATG[accountingTelegram.js]
    ACR[accountingCore.js]
    ARP[accountingRepository.js]
    SHS[sheets.js]
  end

  IDX --> TLG
  TLG --> SHS
  TLG --> ATG
  ATG --> ACR
  ACR --> ARP
  ARP --> SHS

  SHS --> DIAG[diagnostics.js]
  SHS --> CFG[accountingConfig.js]
  IDX --> AIQ[aiQueue.js]
  IDX --> RMD[reminders.js]

  style IDX fill:#f9f,stroke:#333,stroke-width:1px
  style TLG fill:#9fe,stroke:#333,stroke-width:1px
  style ATG fill:#9fe,stroke:#333,stroke-width:1px
  style ACR fill:#9ff,stroke:#333,stroke-width:1px
  style ARP fill:#ffd,stroke:#333,stroke-width:1px
  style SHS fill:#efe,stroke:#333,stroke-width:1px
```

Notes
- `index.js` is the Cloudflare Worker entry and schedules calls to `reminders.js` and `aiQueue.js` for background tasks.
- `telegram.js` is the main runtime orchestrator; it both uses `sheets.js` for reporting/logging and delegates accounting persistence to `accountingTelegram.js`.
- `accountingCore.js` contains business workflows and uses an injected repository; the Sheets-backed repository (`accountingRepository.js`) uses `sheets.js` for concrete persistence.

