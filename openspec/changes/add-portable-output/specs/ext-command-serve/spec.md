## ADDED Requirements

### Requirement: Portable ext-command-serve
The project SHALL use Node loopback for both static formats and nginx only for default output.

#### Scenario: Portable ext-command-serve contract
- **WHEN** a preview starts under /repo/
- **THEN** directory requests serve index files with correct media types, missing files return 404, and stop closes only the selected preview

#### Scenario: Recovering a Unix preview
- **WHEN** a preview exits without closing its socket
- **THEN** stop or serve can reclaim its refused endpoint without replacing live listeners or unrelated files

#### Scenario: Output policy changes
- **WHEN** output changes or disappears on the same target
- **THEN** stop releases its running preview without stopping other targets
