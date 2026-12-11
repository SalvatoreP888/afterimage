#!/bin/bash
# Open from Finder or Terminal; paths with spaces are supported.
set -e

fail() {
  printf '\n%s\n' "$1"
  printf '\nPress Return to close. '
  read -r _afterimage_close || true
  exit 1
}

cd "$(dirname "$0")" || fail "Could not open the Afterimage project folder."
command -v node >/dev/null 2>&1 || fail "Node.js was not found. Install Node.js 22.12 or newer from https://nodejs.org/, then reopen this file."
command -v npm >/dev/null 2>&1 || fail "npm was not found. Install a complete Node.js distribution from https://nodejs.org/, then reopen this file."
node -e 'const [major, minor] = process.versions.node.split(".").map(Number); process.exit(major > 22 || (major === 22 && minor >= 12) ? 0 : 1);' || fail "Afterimage requires Node.js 22.12 or newer. Update Node from https://nodejs.org/."
[ -f package-lock.json ] || fail "package-lock.json is missing. Extract the entire project folder before launching."

printf '\nAfterimage — preparing the local app\n'
printf 'Installing pinned packages. Internet access is required for initial setup.\n\n'
npm ci || fail "Package installation failed. Check the internet connection and try again."
printf '\nStarting Afterimage. Keep this window open; press Ctrl+C to stop.\n'
printf 'Your browser will open the local app. Choose Start webcam when ready.\n\n'
npm start || fail "The local app could not start. Review the message above and try again."
