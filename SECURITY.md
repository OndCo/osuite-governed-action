# Security Policy

Please report security issues privately to `jw@nd.im`.

Do not include OSuite API keys, GitHub secrets, private repository contents, or customer identifiers in public issues.

This action sends workflow metadata to the configured OSuite instance so the action can be evaluated, approved, and replayed. Store `OSUITE_API_KEY` in GitHub Actions secrets and scope it to the workspace that should receive the governed action records.
