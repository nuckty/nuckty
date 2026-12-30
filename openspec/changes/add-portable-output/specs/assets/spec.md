## ADDED Requirements

### Requirement: Portable assets
The project SHALL resolve CSS references per imported source before hashing root bundles.

#### Scenario: Portable assets contract
- **WHEN** two imported stylesheets use the same relative image name in different directories
- **THEN** each URL is resolved in its own source before merging and the final CSS bytes determine the filename
