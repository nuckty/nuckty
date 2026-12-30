## ADDED Requirements

### Requirement: Portable ext-command-deploy-ftp
The project SHALL reject static deployment before connecting.

#### Scenario: Portable ext-command-deploy-ftp contract
- **WHEN** a static target is selected for deployment
- **THEN** the command fails before reading credentials or opening a connection
