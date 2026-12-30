## Decisions

Use one static artifact layout and shared hashed bundles. Project page URLs after template rendering. `static` uses relative directories with trailing slashes; `static-index` appends the explicit index filename for disk use. Preserve file references, query and fragment suffixes, and absolute publication metadata. Resolve imports before bundling. Use classic deferred scripts and standalone errors.

Serve both formats from their configured publication prefix on Node loopback. Resolve only regular files within the selected output, reject symlinks and unsafe segments and return the error document with status 404. Stop via per-project, per-target local IPC, never by trusting a PID. Keep nginx for legacy artifacts. Test unreleased ZIPs with packed dependencies, independently over HTTP and after relocation on disk.
