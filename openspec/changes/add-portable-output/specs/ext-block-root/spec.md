## ADDED Requirements

### Requirement: Portable ext-block-root
The project SHALL use target-specific canonical URLs and omit shared resources on static errors.

#### Scenario: Portable ext-block-root contract
- **WHEN** a hosted static target and its language sibling use different base paths
- **THEN** canonical and alternate URLs each use their own target settings; static error pages omit both
