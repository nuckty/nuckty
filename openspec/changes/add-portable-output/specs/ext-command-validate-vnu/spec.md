## ADDED Requirements

### Requirement: Portable ext-command-validate-vnu
The project SHALL validate nested static HTML.

#### Scenario: Portable ext-command-validate-vnu contract
- **WHEN** a static target contains a nested index and a root error page
- **THEN** validation traverses the output root instead of requiring an html directory
