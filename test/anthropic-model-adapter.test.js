import assert from "node:assert/strict";
import { test } from "node:test";

import { createAnthropicModelAdapter, initAutomify } from "../src/index.js";

test("Anthropic adapter converts CLI tool use to run_command calls", async () => {
  const requests = [];
  const adapter = createAnthropicModelAdapter({
    anthropicApiKey: "anthropic_key",
    fetchImpl: async (url, init) => {
      requests.push({ url, init, body: JSON.parse(init.body) });
      return new Response(
        JSON.stringify({
          id: "msg_1",
          content: [
            {
              type: "tool_use",
              id: "toolu_1",
              name: "run_command",
              input: { command: "npm test" }
            }
          ]
        }),
        { status: 200 }
      );
    }
  });

  const result = await adapter.createResponse(
    {
      model: "claude-test",
      input: [{ role: "user", content: [{ type: "input_text", text: "Run tests" }] }],
      tools: [{ type: "function", name: "run_command", description: "Run command", parameters: { type: "object" } }]
    },
    { surface: "cli", phase: "initial" }
  );

  assert.equal(requests[0].url, "https://api.anthropic.com/v1/messages");
  assert.equal(requests[0].init.headers["x-api-key"], "anthropic_key");
  assert.equal(requests[0].body.model, "claude-test");
  assert.equal(requests[0].body.messages[0].content[0].text, "Run tests");
  assert.equal(requests[0].body.tools[0].name, "run_command");
  assert.deepEqual(result.output[0], {
    type: "function_call",
    name: "run_command",
    call_id: "toolu_1",
    arguments: JSON.stringify({ command: "npm test" })
  });
});

test("Anthropic adapter converts computer tool use to computer calls", async () => {
  const adapter = createAnthropicModelAdapter({
    anthropicApiKey: "anthropic_key",
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          id: "msg_1",
          content: [
            {
              type: "tool_use",
              id: "toolu_1",
              name: "computer",
              input: { action: "left_click", coordinate: [10, 20] }
            }
          ]
        }),
        { status: 200 }
      )
  });

  const result = await adapter.createResponse(
    {
      model: "claude-test",
      input: [{ role: "user", content: [{ type: "input_text", text: "Click" }] }],
      tools: [{ type: "computer" }]
    },
    { surface: "computer", phase: "initial" }
  );

  assert.equal(result.output[0].type, "computer_call");
  assert.deepEqual(result.output[0].action, { type: "click", x: 10, y: 20, button: "left" });
});

test("Anthropic adapter selects the stable computer toolset for supported models", async () => {
  const requests = [];
  const adapter = createAnthropicModelAdapter({
    anthropicApiKey: "anthropic_key",
    fetchImpl: async (_url, init) => {
      requests.push({ headers: init.headers, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ id: "msg_1", content: [{ type: "text", text: "Done" }] }), {
        status: 200
      });
    }
  });

  await adapter.createResponse(
    {
      model: "claude-opus-5",
      input: [{ role: "user", content: [{ type: "input_text", text: "Look" }] }],
      tools: [{ type: "computer", displayWidth: 1280, displayHeight: 800 }]
    },
    { surface: "computer", phase: "initial" }
  );

  assert.equal(requests[0].headers["anthropic-beta"], undefined);
  assert.deepEqual(requests[0].body.tools[0], {
    type: "computer_toolset_20260801",
    configs: {
      cursor_position: { enabled: false },
      hold_key: { enabled: false },
      left_mouse_down: { enabled: false },
      left_mouse_up: { enabled: false },
      triple_click: { enabled: false },
      zoom: { enabled: false }
    }
  });
  assert.deepEqual(requests[0].body.tool_choice, { type: "auto", disable_parallel_tool_use: true });
});

test("Anthropic adapter selects current legacy computer versions by model", async () => {
  const requests = [];
  const adapter = createAnthropicModelAdapter({
    anthropicApiKey: "anthropic_key",
    fetchImpl: async (_url, init) => {
      requests.push({ headers: init.headers, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ id: `msg_${requests.length}`, content: [{ type: "text", text: "Done" }] }), {
        status: 200
      });
    }
  });
  const input = [{ role: "user", content: [{ type: "input_text", text: "Look" }] }];
  const tools = [{ type: "computer", displayWidth: 1024, displayHeight: 768 }];

  await adapter.createResponse({ model: "claude-opus-4-7", input, tools }, { surface: "computer", phase: "initial" });
  await adapter.createResponse(
    { model: "claude-sonnet-4-5-20250929", input, tools },
    { surface: "computer", phase: "initial" }
  );

  assert.equal(requests[0].headers["anthropic-beta"], "computer-use-2025-11-24");
  assert.equal(requests[0].body.tools[0].type, "computer_20251124");
  assert.equal(requests[0].body.tools[0].name, "computer");
  assert.equal(requests[1].headers["anthropic-beta"], "computer-use-2025-01-24");
  assert.equal(requests[1].body.tools[0].type, "computer_20250124");
});

test("Anthropic adapter covers the supported computer-use model families", async () => {
  const requests = [];
  const adapter = createAnthropicModelAdapter({
    anthropicApiKey: "anthropic_key",
    fetchImpl: async (_url, init) => {
      requests.push({ body: JSON.parse(init.body), headers: init.headers });
      return new Response(JSON.stringify({ id: `msg_${requests.length}`, content: [{ type: "text", text: "Done" }] }), {
        status: 200
      });
    }
  });
  const cases = [
    ["claude-opus-5-6", "computer_toolset_20260801"],
    ["claude-sonnet-5-6", "computer_toolset_20260801"],
    ["claude-fable-5-2", "computer_toolset_20260801"],
    ["claude-mythos-5-2", "computer_toolset_20260801"],
    ["claude-haiku-5-5", "computer_toolset_20260801"],
    ["claude-fable-5-1", "computer_toolset_20260801"],
    ["claude-fable-5", "computer_toolset_20260801"],
    ["claude-mythos-5-1", "computer_toolset_20260801"],
    ["claude-mythos-5", "computer_toolset_20260801"],
    ["claude-opus-5", "computer_toolset_20260801"],
    ["claude-opus-4-8", "computer_toolset_20260801"],
    ["claude-sonnet-5", "computer_toolset_20260801"],
    ["claude-opus-4-7", "computer_20251124"],
    ["claude-opus-4-6", "computer_20251124"],
    ["claude-opus-4-5-20251101", "computer_20251124"],
    ["claude-sonnet-4-6", "computer_20251124"],
    ["claude-sonnet-4-5-20250929", "computer_20250124"],
    ["claude-haiku-4-5-20251001", "computer_20250124"]
  ];

  for (const [model] of cases) {
    await adapter.createResponse(
      {
        model,
        input: [{ role: "user", content: [{ type: "input_text", text: "Look" }] }],
        tools: [{ type: "computer" }]
      },
      { surface: "computer", phase: "initial" }
    );
  }

  assert.deepEqual(
    requests.map(({ body }) => body.tools[0].type),
    cases.map(([, type]) => type)
  );
  for (const { body, headers } of requests) {
    if (body.tools[0].type === "computer_toolset_20260801") {
      assert.equal(headers["anthropic-beta"], undefined, body.model);
    }
  }
});

test("Anthropic adapter keeps computer protocol overrides available", async () => {
  const requests = [];
  const adapter = createAnthropicModelAdapter({
    anthropicApiKey: "anthropic_key",
    computerToolType: "computer_20251124",
    fetchImpl: async (_url, init) => {
      requests.push({ headers: init.headers, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ id: "msg_1", content: [{ type: "text", text: "Done" }] }), {
        status: 200
      });
    }
  });

  await adapter.createResponse(
    {
      model: "claude-opus-5",
      input: [{ role: "user", content: [{ type: "input_text", text: "Look" }] }],
      tools: [{ type: "computer" }]
    },
    { surface: "computer", phase: "initial" }
  );

  assert.equal(requests[0].body.tools[0].type, "computer_20251124");
  assert.equal(requests[0].headers["anthropic-beta"], "computer-use-2025-11-24");
});

test("Anthropic adapter translates stable computer member calls and results", async () => {
  const requests = [];
  const responses = [
    {
      id: "msg_1",
      content: [
        {
          type: "tool_use",
          id: "toolu_1",
          name: "left_click",
          toolset_name: "computer",
          input: { coordinate: [10, 20] }
        }
      ]
    },
    { id: "msg_2", content: [{ type: "text", text: "Done" }] }
  ];
  const adapter = createAnthropicModelAdapter({
    anthropicApiKey: "anthropic_key",
    fetchImpl: async (_url, init) => {
      requests.push(JSON.parse(init.body));
      return new Response(JSON.stringify(responses.shift()), { status: 200 });
    }
  });

  const first = await adapter.createResponse(
    {
      model: "claude-opus-5",
      input: [{ role: "user", content: [{ type: "input_text", text: "Click" }] }],
      tools: [{ type: "computer" }]
    },
    { surface: "computer", phase: "initial" }
  );
  await adapter.createResponse(
    {
      model: "claude-opus-5",
      previous_response_id: first.id,
      input: [
        {
          type: "computer_call_output",
          call_id: first.output[0].call_id,
          output: {
            type: "computer_screenshot",
            image_url: `data:image/png;base64,${pngHeader(1280, 800).toString("base64")}`
          }
        }
      ],
      tools: [{ type: "computer" }]
    },
    { surface: "computer", phase: "continue" }
  );

  assert.deepEqual(first.output[0].action, { type: "click", x: 10, y: 20, button: "left" });
  assert.deepEqual(requests[1].messages.at(-1).content[0], {
    type: "tool_result",
    tool_use_id: "toolu_1",
    toolset_name: "computer",
    content: [{ type: "text", text: "OK" }]
  });
});

test("Anthropic adapter declares the sent screenshot dimensions for computer use", async () => {
  const requests = [];
  const adapter = createAnthropicModelAdapter({
    anthropicApiKey: "anthropic_key",
    fetchImpl: async (_url, init) => {
      requests.push(JSON.parse(init.body));
      return new Response(
        JSON.stringify({
          id: "msg_1",
          content: [{ type: "text", text: "Done" }]
        }),
        { status: 200 }
      );
    }
  });

  await adapter.createResponse(
    {
      model: "claude-test",
      input: [
        {
          role: "user",
          content: [
            { type: "input_text", text: "Look" },
            {
              type: "input_image",
              image_url: `data:image/png;base64,${pngHeader(1440, 936).toString("base64")}`
            }
          ]
        }
      ],
      tools: [{ type: "computer", displayWidth: 2940, displayHeight: 1912 }]
    },
    { surface: "computer", phase: "initial" }
  );

  assert.equal(requests[0].tools[0].display_width_px, 1440);
  assert.equal(requests[0].tools[0].display_height_px, 936);
});

for (const [surface, model] of [
  ["browser", "claude-sonnet-5-6"],
  ["localComputer", "claude-haiku-5-5"]
]) {
  test(`Anthropic preserves signed history across ${surface} turns`, async () => {
    const requests = [];
    const replies = ["click", "screenshot"].map((name, index) => ({
      id: `msg_${index}`,
      content: [
        { type: "thinking", thinking: "", signature: `signature_${index}` },
        {
          type: "tool_use",
          id: `toolu_${index}`,
          toolset_name: "computer",
          name,
          input: name === "click" ? { coordinate: [10, 20] } : {}
        }
      ]
    }));
    replies.push({ id: "msg_done", content: [{ type: "text", text: "Done" }] });

    const automify = initAutomify({
      provider: {
        type: "anthropic",
        apiKey: "anthropic_key",
        model,
        fetchImpl: async (_url, init) => {
          assert.equal(init.headers["anthropic-beta"], undefined);
          requests.push(JSON.parse(init.body));
          return Response.json(replies[requests.length - 1]);
        }
      },
      requestOptions: { instructions: "Inspect this test fixture." },
      silent: true
    });
    let screenshots = 0;
    const actions = [];
    const runner = await automify[surface]({
      sendInitialScreenshot: true,
      computer: {
        async execute(action) {
          actions.push(action);
        },
        async screenshot() {
          return pngHeader(800 + screenshots++, 600);
        }
      }
    });

    try {
      const result = await runner.do("Inspect the window");
      assert.equal(result.completed, true);
      assert.equal(result.steps.length, 2);
    } finally {
      await runner.close();
    }

    assert.deepEqual(actions, [{ type: "click", x: 10, y: 20, button: "left" }, { type: "screenshot" }]);
    assert.deepEqual(
      requests[0].messages[0].content.map(({ type }) => type),
      ["text", "image"]
    );
    assert.deepEqual(
      requests.map(({ messages }) => messages.length),
      [1, 3, 5]
    );
    for (let index = 1; index < requests.length; index += 1) {
      const previous = requests[index - 1];
      const current = requests[index];
      assert.deepEqual(current.messages.slice(0, -1), [
        ...previous.messages,
        { role: "assistant", content: replies[index - 1].content }
      ]);
      assert.equal(current.system, previous.system);
      assert.deepEqual(current.tools, previous.tools);
      assert.equal(current.tools[0].type, "computer_toolset_20260801");
      const [toolResult] = current.messages.at(-1).content;
      assert.equal(toolResult.toolset_name, "computer");
      assert.equal(toolResult.tool_use_id, `toolu_${index - 1}`);
      assert.equal(toolResult.content[0].type, index === 1 ? "text" : "image");
    }
  });
}

test("Anthropic adapter turns structured output config into JSON instructions", async () => {
  const requests = [];
  const adapter = createAnthropicModelAdapter({
    anthropicApiKey: "anthropic_key",
    fetchImpl: async (_url, init) => {
      requests.push(JSON.parse(init.body));
      return new Response(
        JSON.stringify({
          id: "msg_1",
          content: [{ type: "text", text: '{"recordId":"rec_123"}' }]
        }),
        { status: 200 }
      );
    }
  });

  const result = await adapter.createResponse(
    {
      model: "claude-test",
      input: [{ role: "user", content: [{ type: "input_text", text: "Create the lead and return { recordId }" }] }],
      text: {
        format: {
          type: "json_schema",
          name: "created_lead",
          schema: {
            type: "object",
            properties: {
              recordId: { type: "string" }
            },
            required: ["recordId"],
            additionalProperties: false
          },
          strict: true
        }
      }
    },
    { surface: "cli", phase: "initial" }
  );

  const text = requests[0].messages[0].content[0].text;
  assert.match(text, /Create the lead/);
  assert.match(text, /Return only valid JSON matching this schema/);
  assert.match(text, /created_lead/);
  assert.match(text, /recordId/);
  assert.equal(result.output[0].content[0].text, '{"recordId":"rec_123"}');
});

test("Anthropic adapter repeats structured output instructions after tool results", async () => {
  const requests = [];
  const adapter = createAnthropicModelAdapter({
    anthropicApiKey: "anthropic_key",
    fetchImpl: async (_url, init) => {
      requests.push(JSON.parse(init.body));
      return new Response(
        JSON.stringify({
          id: "msg_2",
          content: [{ type: "text", text: '{"recordId":"rec_123"}' }]
        }),
        { status: 200 }
      );
    }
  });

  await adapter.createResponse(
    {
      model: "claude-test",
      previous_response_id: "msg_1",
      input: [{ type: "function_call_output", call_id: "toolu_1", output: JSON.stringify({ ok: true }) }],
      text: {
        format: {
          type: "json_schema",
          name: "created_lead",
          schema: {
            type: "object",
            properties: {
              recordId: { type: "string" }
            },
            required: ["recordId"],
            additionalProperties: false
          },
          strict: true
        }
      }
    },
    { surface: "cli", phase: "continue" }
  );

  assert.deepEqual(requests[0].messages[0].content[0], {
    type: "tool_result",
    tool_use_id: "toolu_1",
    content: JSON.stringify({ ok: true })
  });
  assert.equal(requests[0].messages[0].content[1].type, "text");
  assert.match(requests[0].messages[0].content[1].text, /Return only valid JSON matching this schema/);
});

test("Anthropic adapter normalizes prose-wrapped structured JSON responses", async () => {
  const adapter = createAnthropicModelAdapter({
    anthropicApiKey: "anthropic_key",
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          id: "msg_1",
          content: [
            {
              type: "text",
              text: 'Perfect! The saved record is:\n\n```json\n{"id":"1","firstName":"Ada","lastName":"Lovelace"}\n```'
            }
          ]
        }),
        { status: 200 }
      )
  });

  const result = await adapter.createResponse(
    {
      model: "claude-test",
      input: [{ role: "user", content: [{ type: "input_text", text: "Add this person" }] }],
      text: {
        format: {
          type: "json_schema",
          name: "person_record",
          schema: {
            type: "object",
            properties: {
              id: { type: "string" },
              firstName: { type: "string" },
              lastName: { type: "string" }
            },
            required: ["id", "firstName", "lastName"],
            additionalProperties: false
          },
          strict: true
        }
      }
    },
    { surface: "browser", phase: "initial" }
  );

  assert.equal(result.output[0].content[0].text, '{"id":"1","firstName":"Ada","lastName":"Lovelace"}');
});

test("Anthropic CLI preserves its system instructions after a tool call", async () => {
  const requests = [];
  const firstReply = {
    id: "msg_1",
    content: [
      { type: "thinking", thinking: "", signature: "signature" },
      { type: "tool_use", id: "toolu_1", name: "run_command", input: { command: "printf done" } }
    ]
  };
  const automify = initAutomify({
    provider: {
      type: "anthropic",
      apiKey: "anthropic_key",
      model: "claude-opus-5-6",
      fetchImpl: async (_url, init) => {
        requests.push(JSON.parse(init.body));
        return Response.json(
          requests.length === 1 ? firstReply : { id: "msg_2", content: [{ type: "text", text: "Done" }] }
        );
      }
    },
    silent: true
  });
  const cli = automify.cli({
    approval: "never",
    allowedCommands: ["printf"],
    runner: async () => ({ exitCode: 0, stdout: "done", stderr: "" })
  });

  const result = await cli.do("Check the output");

  assert.equal(result.response.id, "msg_2");
  assert.equal(requests[0].model, "claude-opus-5-6");
  assert.deepEqual(requests[0].tool_choice, { type: "auto" });
  assert.match(requests[0].system, /printf/);
  assert.equal(requests[1].system, requests[0].system);
  assert.deepEqual(requests[1].tools, requests[0].tools);
  assert.deepEqual(requests[1].messages.slice(0, -1), [
    ...requests[0].messages,
    { role: "assistant", content: firstReply.content }
  ]);
  assert.equal(requests[1].messages.at(-1).content[0].tool_use_id, "toolu_1");
});

function pngHeader(width, height) {
  const buffer = Buffer.alloc(24);
  buffer.writeUInt32BE(0x89504e47, 0);
  buffer.writeUInt32BE(0x0d0a1a0a, 4);
  buffer.writeUInt32BE(13, 8);
  buffer.write("IHDR", 12);
  buffer.writeUInt32BE(width, 16);
  buffer.writeUInt32BE(height, 20);
  return buffer;
}
