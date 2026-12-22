const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const SPEECHWAVE_ROOT = path.join(__dirname, "..", "..", "..", "..", "speechwave");

// The seed and cleanup scripts live in the speechwave repo. Their file names,
// arguments and printed lines are a contract described in
// scripts/extension_e2e/README.md over there.
const SEED_SCRIPT = "scripts/extension_e2e/seed_active_session.exs";
const CLEANUP_SCRIPT = "scripts/extension_e2e/cleanup_test_users.exs";

// Fail with a readable message instead of a `mix` exception when the
// speechwave checkout doesn't have the script (an old branch, or a rename).
function requireServerScript(root, relPath) {
  const fullPath = path.join(root, relPath);
  if (!fs.existsSync(fullPath)) {
    throw new Error(
      `Missing speechwave script: ${fullPath}\n` +
        "The e2e suite needs a speechwave checkout that includes the scripts " +
        "added in speechwave-live/speechwave#47. Update it to main."
    );
  }
}

function parseKeyValueOutput(output) {
  const result = {};
  for (const line of output.split("\n")) {
    const match = line.match(/^(\w+)=(.*)$/);
    if (match) result[match[1]] = match[2];
  }
  return result;
}

function seedTalk(email) {
  requireServerScript(SPEECHWAVE_ROOT, SEED_SCRIPT);
  const output = execFileSync("mix", ["run", SEED_SCRIPT, email], {
    cwd: SPEECHWAVE_ROOT,
    encoding: "utf8",
  });
  const result = parseKeyValueOutput(output);
  // `mix run` in the dev environment interleaves Ecto debug query logging
  // into stdout alongside the script's key=value output, so verify parsing
  // actually found the fields we need instead of trusting an empty/partial
  // result silently — mirroring the safety net `fetchApiKey` uses above.
  const requiredFields = ["talk_slug", "email", "talk_id", "session_id"];
  const missing = requiredFields.filter((field) => !result[field]);
  if (missing.length > 0) {
    throw new Error(
      `seedTalk: missing expected field(s) [${missing.join(", ")}] in output:\n${output}`
    );
  }
  return result;
}

function fetchApiKey(email) {
  const output = execFileSync(
    "mix",
    [
      "run",
      "-e",
      `IO.puts(Speechwave.Accounts.get_user_by_email(${JSON.stringify(email)}).api_key)`,
    ],
    { cwd: SPEECHWAVE_ROOT, encoding: "utf8" }
  );
  // `mix run -e` in the dev environment interleaves Ecto debug query
  // logging into stdout alongside the IO.puts output, so pull the hex key
  // out with a regex instead of trusting the whole output is clean.
  const match = output.match(/\b[0-9a-f]{64}\b/i);
  if (!match) {
    throw new Error(`fetchApiKey: no 64-char hex API key found in output:\n${output}`);
  }
  return match[0];
}

function cleanupTestUser() {
  requireServerScript(SPEECHWAVE_ROOT, CLEANUP_SCRIPT);
  execFileSync("mix", ["run", CLEANUP_SCRIPT], {
    cwd: SPEECHWAVE_ROOT,
    stdio: "inherit",
  });
}

module.exports = { seedTalk, fetchApiKey, cleanupTestUser, requireServerScript };
