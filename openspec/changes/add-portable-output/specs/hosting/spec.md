## ADDED Requirements

### Requirement: Portable hosting
The project SHALL support directory indexes and direct disk entry without rewrites.

#### Scenario: Portable hosting contract
- **WHEN** either static type is built
- **THEN** no precompressed copy, FTP manifest, nginx or Apache configuration is produced

#### Scenario: Localized hosting example
- **WHEN** a reader adds both example targets beside main
- **THEN** each explicitly declares its language independently of main
