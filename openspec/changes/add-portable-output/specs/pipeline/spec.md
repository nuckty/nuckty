## ADDED Requirements

### Requirement: Portable pipeline
The project SHALL check selected hooks before cleaning and omit server stages.

#### Scenario: Portable pipeline contract
- **WHEN** the last selected target uses a hook on a missing server finalizer
- **THEN** no selected output is cleaned, including an earlier server target
