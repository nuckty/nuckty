## ADDED Requirements

### Requirement: Portable html-output
The project SHALL use one layout with two page URL policies.

#### Scenario: Portable html-output contract
- **WHEN** a page at /docs/install links to /docs/usage
- **THEN** static emits ../usage/ and static-index emits ../usage/index.html with identical resource references

#### Scenario: Fallback markup and examples
- **WHEN** the document contains noscript markup, pre or code examples and CSS strings
- **THEN** both policies project fallback attributes, preserve literal content and reject actual inline CSS dependencies

#### Scenario: Standalone error images
- **WHEN** any srcset candidate on the error page needs a network resource
- **THEN** the build rejects the dependency even after a data URL

#### Scenario: Standalone error SVG
- **WHEN** SVG on the error page references a resource through href or xlink:href
- **THEN** both formats reject network dependencies but allow fragment references, data URLs and external navigation through anchors

#### Scenario: Inline image sets
- **WHEN** an inline style contains image-set() or its prefixed form
- **THEN** both formats reject URL functions and quoted image paths but allow gradient-only sets and unrelated string literals
