## ADDED Requirements

### Requirement: Portable markdown
The project SHALL keep logical destinations through anchor resolution.

#### Scenario: Portable markdown contract
- **WHEN** a Markdown link names another source with a query and heading fragment
- **THEN** the logical target resolves its hierarchical heading before conversion to a relative file URL
