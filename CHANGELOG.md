# Changelog

## 0.3.6

- Updated the OpenAI examples and live tests to GPT-6.2 Sol and added coverage for the current GPT computer use models.
- Added automatic Claude Haiku 5.5 computer use and preserved the signed conversation history during Claude runs.
- Updated the Anthropic provider examples.
- Updated Playwright to 1.66.1 so CI can install Chromium on Ubuntu 26.04.
- Updated Jimp to 1.7.0, Prettier to 3.10.3, and Zod to 4.6.7 in the lockfile. Updated transitive dependencies while retaining Node.js 20 compatibility.
- Formatted the QEMU image script and CLI tests so `npm run format:check` passes.

## 0.3.5

- Added support for the stable Anthropic computer-use toolset on newer Claude models and retained support for older tool versions.
- Updated the OpenAI examples to GPT-5.6 Sol and added guidance on reasoning effort.

## 0.3.4

- Made QEMU fall back to TCG on Linux hosts where `/dev/kvm` is unavailable.

## 0.3.3

- Improved QEMU on Windows with a Debian image download fallback, timeout handling, and shared-folder fixes.
- Documented how to add QEMU to `PATH` on Windows.

## 0.3.2

- Increased the default QEMU image preparation timeout and made it configurable.
- Fixed process spawning in the QEMU image cache command.

## 0.3.1

- Fixed QEMU CLI startup to reuse packages installed in the prepared Debian image.
- Added a separate timeout for QEMU CLI startup commands.

## 0.3.0

- Added QEMU-backed virtual CLI and desktop adapters, along with examples and image cache documentation.
- Added a step-based task builder with support for sequential execution.
- Added screen recording for computer-use runs.

## 0.2.0

- Reduced the default step limit to 100 for computer and CLI runs.

## 0.1.11

- Improved desktop installation and error handling.
- Documented desktop requirements on Linux and Docker installation by platform.

## 0.1.10

- Added a cached desktop runtime that rebuilds automatically when an existing installation is incompatible.

## 0.1.9

- Fixed desktop coordinate handling on high-DPI displays.

## 0.1.8

- Improved desktop build checks and command resolution on Windows.

## 0.1.7

- Normalized the desktop runtime environment and improved installer help and error messages.

## 0.1.6

- Fixed the desktop installation script on Windows.

## 0.1.5

- Added a Jimp compatibility patch to the desktop installer.

## 0.1.4

- Added an import bridge for `libnut` in the desktop runtime.

## 0.1.3

- Raised the minimum Node.js version to 20.12.2 and switched screenshot resizing to Jimp.

## 0.1.2

- Added the `automify-install-desktop` command and updated dependencies.

## 0.1.1

- Fixed Playwright CLI resolution during installation.
- Improved live test coverage and documentation.

## 0.1.0

- Changed `.do()` to accept one run object: use `{ data, output, ...options }` instead of a separate data argument.
- Added shared `initAutomify()` entrypoint.
- Added browser automation with Playwright.
- Added CLI automation with command approval and command policies.
- Added custom/native computer adapter surface.
- Added observability hooks and debug logging.
- Added unit, browser E2E, and optional live OpenAI E2E tests.
