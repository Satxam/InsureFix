// test/_env.js — import this FIRST in a test file. ES module imports run before
// the importing file's own code, so setting process.env in the test body is
// too late: server/config.js would already have read .env (on a fresh clone,
// an empty TOOL_TOKEN). Importing this module first fixes the order and keeps
// tests independent of whatever is in the developer's .env.
process.env.TOOL_TOKEN = 'test-tool-token-0123456789abcdef';
process.env.BOLNA_API_KEY = 'test-fake-bolna-key-should-never-leak';
process.env.PUBLIC_BASE_URL = '';
