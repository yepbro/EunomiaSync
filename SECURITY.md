# Security Policy

## Supported Versions

EunomiaSync is under active development. Security fixes are applied to the latest release and the `main` branch.

| Version        | Supported          |
| -------------- | ------------------ |
| latest release | :white_check_mark: |
| older releases | :x:                |

## Reporting a Vulnerability

We take the security of EunomiaSync seriously. If you believe you have found a security vulnerability, please report it to us privately. **Do not report security vulnerabilities through public GitHub issues, discussions, or pull requests.**

Please report vulnerabilities by email to [denis@yepbro.pro](mailto:denis@yepbro.pro).

To help us better understand the nature and scope of the possible issue, please include as much of the following information as you can:

- The type of issue (e.g., buffer overflow, path traversal, privilege escalation)
- Step-by-step instructions to reproduce the issue
- Affected version(s) and operating system(s)
- The impact of the issue, including how an attacker might exploit it
- Proof-of-concept code, exploits, or configuration files, if available

## Response Timeline

- You will receive an acknowledgment of your report within 48 hours.
- We will investigate the report and keep you informed of our progress.
- Once the issue is confirmed, we will work on a fix and coordinate a release.
- We will credit you in the release notes, unless you prefer to remain anonymous.

## Disclosure Policy

We ask that you give us a reasonable amount of time to address the issue before any public disclosure. We are committed to fixing confirmed vulnerabilities promptly and will announce security-relevant releases in the changelog.

## Update Signing Keys

Update artifacts are signed with a minisign keypair. The operational procedure for this key — generation, the CI secrets that carry the private key and its password, rotation, and backup — lives in [docs/release-keys.md](docs/release-keys.md).

## Updater Residuals

Three updater facts are accepted residuals, recorded in [docs/release-checklist.md](docs/release-checklist.md) and DECISIONS.md (D-622/D-623): the signed artifact is fully buffered in memory before its signature is verified (the only bound is the 15-minute request budget — nothing installs before verification); the release notes and version shown before installation are unsigned, size-bounded display text (the signature gates the artifact, not the text); and the `.deb` update path may prompt for elevation (`pkexec`/`sudo`) to install a system package after the user confirms the update, while the AppImage path never elevates (the SEC-012 exception, spec §13).
