# Architecture Gap Analysis

Target architecture layers:
- Telegram Input
- Message Normalizer
- Intent Router
- Parser Layer
- Application Core
- Use Cases
- Domain Modules
- Ports
- Adapters
- Google Sheets

This document maps the current implementation to the target architecture and flags missing layers, violations, and priorities.

---

## Telegram Input
- Exists today?: yes
- Files responsible:
  - `index.js`
  - `telegram.js`
- Missing pieces:
  - No dedicated input adapter separation beyond the Cloudflare webhook handler.
- Architecture violations:
  - `telegram.js` does too much after input receipt, combining webhook parsing with business decision logic.
- Priority: low

## Message Normalizer
- Exists today?: no
- Files responsible:
  - none dedicated
- Missing pieces:
  - dedicated normalization layer to convert raw Telegram text/audio/image content into a canonical message form before intent classification.
  - explicit preprocessing for text normalization, entity cleaning, or message type abstraction.
- Architecture violations:
  - normalization is embedded in `telegram.js` and in parser command flows rather than in a separate layer.
- Priority: high

## Intent Router
- Exists today?: yes
- Files responsible:
  - `telegram.js`
  - `ruleParser.js` (indirectly, by supporting intent decisions)
- Missing pieces:
  - dedicated router module for mapping normalized intent to handler workflows.
  - clearer separation between command routing and business processing.
- Architecture violations:
  - routing logic is distributed throughout `handleText` and scattered across multiple conditional branches.
  - `telegram.js` combines intent routing with validation, persistence decisions, and response generation.
- Priority: medium

## Parser Layer
- Exists today?: yes
- Files responsible:
  - `ruleParser.js`
  - `gemini.js`
  - `telegram.js` (parser orchestration)
- Missing pieces:
  - a dedicated parser abstraction that isolates rules-based parsing from AI parsing behind a common interface.
- Architecture violations:
  - `telegram.js` directly drives rule parsing and Gemini parsing orchestration instead of delegating to a parser service.
- Priority: medium

## Application Core
- Exists today?: yes
- Files responsible:
  - `accountingCore.js`
  - `accountingTelegram.js` (runtime bridge)
- Missing pieces:
  - an explicit application service layer encapsulating use cases and orchestration outside of domain logic.
- Architecture violations:
  - `accountingTelegram.js` is a thin bridge, but `telegram.js` still makes persistence decisions that should be handled by application core services.
- Priority: medium

## Use Cases
- Exists today?: no
- Files responsible:
  - none dedicated
- Missing pieces:
  - dedicated use case classes or service functions that represent application workflows such as `CreateTransaction`, `SaveReminder`, `GenerateReport`.
  - separation of orchestration from domain logic and adapters.
- Architecture violations:
  - use case behavior is split between `telegram.js`, `accountingTelegram.js`, and `accountingCore.js`.
- Priority: high

## Domain Modules
- Exists today?: yes
- Files responsible:
  - `accountingCore.js`
  - `accountTracking.js`
  - `ruleParser.js`
  - `reminders.js`
- Missing pieces:
  - better module boundaries for CRM, project, VPN sales, and inventory concerns.
- Architecture violations:
  - some domain concepts appear in `telegram.js` and `sheets.js` instead of being encapsulated in domain modules.
- Priority: medium

## Ports
- Exists today?: partial
- Files responsible:
  - `accountingRepository.js`
  - `sheets.js` (as the persistence boundary)
- Missing pieces:
  - explicit port interfaces for messaging, parsing, reporting, and Google Sheets persistence.
  - clear separation of port contracts from adapter implementations.
- Architecture violations:
  - `sheets.js` both exposes adapter functions and implements storage/reporting logic, blurring the port boundary.
  - `telegram.js` directly invokes `sheets.js` for reports/log logging, bypassing clean ports.
- Priority: high

## Adapters
- Exists today?: yes
- Files responsible:
  - `sheets.js`
  - `accountingRepository.js`
  - `accountingTelegram.js`
  - `gemini.js`
  - `reminders.js`
  - `aiQueue.js`
- Missing pieces:
  - dedicated adapter layer for normalizing and routing messages to parsers and use cases.
  - isolating `sheets.js` transport from reporting/business helpers.
- Architecture violations:
  - `sheets.js` mixes low-level Google Sheets transport, header metadata, business formatting, and reporting.
  - `accountingRepository.js` is the only clear adapter boundary, but it is still tightly coupled to `sheets.js` implementation details.
- Priority: high

## Google Sheets
- Exists today?: yes
- Files responsible:
  - `sheets.js`
  - `accountingRepository.js`
- Missing pieces:
  - runtime metadata mapping for sheet names and headers to support future localization.
- Architecture violations:
  - direct sheet writes and reporting calls are made from `telegram.js` and `accountingTelegram.js` rather than through a clean persistence adapter.
- Priority: medium

---

## Summary
The current implementation provides core layers for Telegram input, parsing, application core, domain modules, adapters, and Google Sheets. The primary gaps are missing dedicated message normalization and use case layers, insufficient port/interface separation, and boundary violations where `telegram.js` and `sheets.js` mix responsibilities.

Generated by read-only analysis of repository architecture documents and source files; no code changes were made.