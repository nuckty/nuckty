## ADDED Requirements

### Requirement: Portable targets
The project SHALL accept only static and static-index output types and a safe optional basePath.

#### Scenario: Portable targets contract
- **WHEN** a target omits output
- **THEN** the default server pipeline is unchanged
