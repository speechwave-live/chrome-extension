const fs = require("fs");
const os = require("os");
const path = require("path");
const { requireServerScript } = require("./e2e/support/speechwave");

describe("requireServerScript", () => {
  let root;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "speechwave-root-"));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  test("throws a message naming the missing script and the server issue", () => {
    const relPath = "scripts/extension_e2e/seed_active_session.exs";

    let error;
    try {
      requireServerScript(root, relPath);
    } catch (e) {
      error = e;
    }

    expect(error).toBeDefined();
    expect(error.message).toContain(path.join(root, relPath));
    expect(error.message).toContain("speechwave-live/speechwave#47");
  });

  test("does not throw when the script exists", () => {
    const relPath = "scripts/extension_e2e/cleanup_test_users.exs";
    fs.mkdirSync(path.join(root, "scripts/extension_e2e"), { recursive: true });
    fs.writeFileSync(path.join(root, relPath), "");

    expect(() => requireServerScript(root, relPath)).not.toThrow();
  });
});
