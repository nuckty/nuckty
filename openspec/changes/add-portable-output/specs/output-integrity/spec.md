## ADDED Requirements

### Requirement: Portable output-integrity
The project SHALL reject collisions and unexpected static artifacts.

#### Scenario: Portable output-integrity contract
- **WHEN** a route would make an existing file a directory or a hook replaces an emitted page
- **THEN** the build fails rather than reporting a valid portable artifact

#### Scenario: Video corruption
- **WHEN** a hook modifies an emitted MP4 after HTML generation
- **THEN** verification rejects bytes inconsistent with its hashed filename
