import { initAutomify } from "../src/index.js";

const automify = initAutomify({
  provider: {
    type: "anthropic",
    apiKey: process.env.ANTHROPIC_API_KEY,
    model: process.env.ANTHROPIC_MODEL ?? "claude-sonnet-5-6",
    maxTokens: 4096
  }
});

const cli = automify.cli({
  cwd: process.cwd()
});

const result = await cli.do("Inspect this project and tell me how to run the tests");
console.log(result.response);
