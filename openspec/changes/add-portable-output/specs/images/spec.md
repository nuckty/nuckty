## ADDED Requirements

### Requirement: Portable images
The project SHALL emit original and variants at the root with hashed names.

#### Scenario: Portable images contract
- **WHEN** a PNG has WebP and AVIF variants
- **THEN** all three files share the existing representation hash and references include the original .png extension

#### Scenario: Imported stylesheet crosses levels
- **WHEN** a relative URL in an imported file has a same-named image at the level root
- **THEN** both formats normalize the stylesheet path and resolve the image beside it before fallback, trimming URL controls before classification and decoding, not encoded spaces

#### Scenario: Image URL crosses levels
- **WHEN** a stylesheet or an imported stylesheet references an image on another level
- **THEN** both formats resolve the URL from that stylesheet and use the destination level's relative path before basename fallback, preserving the query and fragment
