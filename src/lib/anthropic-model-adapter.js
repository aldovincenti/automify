import {
  computerCall,
  getFunctionOutputs,
  getLastComputerScreenshot,
  getInputText,
  message,
  parseDataUrl,
  response,
  runCommandCall
} from "./adapter-toolkit.js";
import { AutomifyError } from "./errors.js";
import { buildOutputInstruction } from "./result.js";

const DEFAULT_ANTHROPIC_BASE_URL = "https://api.anthropic.com/v1";
const DEFAULT_ANTHROPIC_VERSION = "2023-06-01";
const DEFAULT_MAX_TOKENS = 4096;
const STABLE_COMPUTER_TOOL_TYPE = "computer_toolset_20260801";
const LEGACY_COMPUTER_TOOL_TYPE = "computer_20251124";
const OLDEST_COMPUTER_TOOL_TYPE = "computer_20250124";
const DEFAULT_COMPUTER_TOOLSET_CONFIGS = {
  cursor_position: { enabled: false },
  hold_key: { enabled: false },
  left_mouse_down: { enabled: false },
  left_mouse_up: { enabled: false },
  triple_click: { enabled: false },
  zoom: { enabled: false }
};

export function createAnthropicModelAdapter(options = {}) {
  return new AnthropicModelAdapter(options);
}

export class AnthropicModelAdapter {
  constructor({
    anthropicApiKey,
    baseURL = DEFAULT_ANTHROPIC_BASE_URL,
    version = DEFAULT_ANTHROPIC_VERSION,
    betas,
    fetchImpl = globalThis.fetch,
    maxTokens = DEFAULT_MAX_TOKENS,
    computerToolType,
    computerToolsetConfigs,
    requestTransform,
    responseTransform
  } = {}) {
    this.anthropicApiKey = anthropicApiKey;
    this.baseURL = baseURL.replace(/\/$/, "");
    this.version = version;
    this.betas = betas;
    this.fetch = fetchImpl;
    this.maxTokens = maxTokens;
    this.computerToolType = computerToolType;
    this.computerToolsetConfigs = computerToolsetConfigs;
    this.requestTransform = requestTransform;
    this.responseTransform = responseTransform;
    this.transcripts = new Map();

    if (!this.anthropicApiKey) {
      throw new AutomifyError("An anthropicApiKey is required.");
    }

    if (typeof this.fetch !== "function") {
      throw new AutomifyError("A fetch implementation is required. Use Node 18+ or pass fetchImpl.");
    }
  }

  async createResponse(payload, context = {}) {
    const request = await this.#toAnthropicRequest(payload, context);
    const finalRequest =
      typeof this.requestTransform === "function"
        ? await this.requestTransform(request, { payload, context })
        : request;

    const res = await this.fetch(`${this.baseURL}/messages`, {
      method: "POST",
      headers: this.#headers(finalRequest),
      body: JSON.stringify(finalRequest)
    });
    const text = await res.text();
    const data = parseJson(text);

    if (!res.ok) {
      throw new AutomifyError(`Anthropic request failed: ${data?.error?.message ?? data?.message ?? res.statusText}`);
    }

    const finalData =
      typeof this.responseTransform === "function"
        ? await this.responseTransform(data, { payload, context, request: finalRequest })
        : data;
    const automifyResponse = this.#fromAnthropicResponse(finalData, context, payload);
    const previous = payload.previous_response_id ? (this.transcripts.get(payload.previous_response_id) ?? []) : [];
    this.transcripts.set(
      automifyResponse.id,
      compactMessagesForStorage(
        [
          ...previous,
          ...this.#userMessagesFromPayload(payload, context, previous),
          { role: "assistant", content: finalData.content ?? [] }
        ],
        context
      )
    );

    return automifyResponse;
  }

  #headers(request) {
    const headers = {
      "x-api-key": this.anthropicApiKey,
      "anthropic-version": this.version,
      "content-type": "application/json"
    };

    const betas = this.betas === undefined ? inferredComputerBetas(request?.tools) : this.betas;
    if (betas?.length) {
      headers["anthropic-beta"] = Array.isArray(betas) ? betas.join(",") : betas;
    }

    return headers;
  }

  async #toAnthropicRequest(payload, context) {
    const previous = payload.previous_response_id ? (this.transcripts.get(payload.previous_response_id) ?? []) : [];
    const messages = compactMessagesForRequest(
      [...previous, ...this.#userMessagesFromPayload(payload, context, previous)],
      context
    );
    const tools = this.#toolsFromPayload(payload);
    const usesStableComputerToolset = tools.some((tool) => tool.type === STABLE_COMPUTER_TOOL_TYPE);

    return removeUndefined({
      model: assertModel(payload.model),
      max_tokens: payload.max_tokens ?? payload.maxTokens ?? this.maxTokens,
      temperature: payload.temperature,
      top_p: payload.top_p,
      top_k: payload.top_k,
      stop_sequences: payload.stop_sequences,
      system: payload.system ?? payload.instructions,
      metadata: payload.metadata,
      thinking: payload.thinking,
      tool_choice:
        payload.tool_choice ??
        payload.toolChoice ??
        (usesStableComputerToolset ? { type: "auto", disable_parallel_tool_use: true } : undefined),
      messages,
      tools: tools.length ? tools : undefined
    });
  }

  #userMessagesFromPayload(payload, context, previous = []) {
    const outputInstruction = buildOutputInstruction(payload.text);

    if (context.phase === "continue") {
      const content = [];

      for (const item of payload.input ?? []) {
        if (item.type === "computer_call_output") {
          content.push(...computerToolResults(item, previous));
        }

        if (item.type === "function_call_output") {
          content.push({
            type: "tool_result",
            tool_use_id: item.call_id,
            content: typeof item.output === "string" ? item.output : JSON.stringify(item.output)
          });
        }
      }

      if (outputInstruction) {
        content.push({ type: "text", text: outputInstruction });
      }

      if (content.length) return [{ role: "user", content }];
    }

    const content = [];
    const text = getInputText(payload);
    const finalText = [text, outputInstruction].filter(Boolean).join("\n\n");
    if (finalText) content.push({ type: "text", text: finalText });

    for (const item of payload.input ?? []) {
      for (const block of item.content ?? []) {
        if ((block.type === "input_image" || block.type === "computer_screenshot") && block.image_url) {
          content.push(imageBlock(block.image_url));
        }
      }
    }

    if (content.length === 0) {
      content.push({ type: "text", text: "Continue." });
    }

    return [{ role: "user", content }];
  }

  #toolsFromPayload(payload) {
    const tools = [];
    const screenshotDimensions = imageDimensions(getLastComputerScreenshot(payload)?.buffer);
    const computerToolType = this.computerToolType ?? computerToolTypeForModel(payload.model);

    for (const tool of payload.tools ?? []) {
      if (tool.type === "computer") {
        if (computerToolType === STABLE_COMPUTER_TOOL_TYPE) {
          tools.push({
            type: computerToolType,
            configs: mergeToolsetConfigs(DEFAULT_COMPUTER_TOOLSET_CONFIGS, this.computerToolsetConfigs)
          });
        } else {
          tools.push({
            type: computerToolType,
            name: "computer",
            display_width_px: screenshotDimensions?.width ?? tool.display_width ?? tool.displayWidth ?? 1024,
            display_height_px: screenshotDimensions?.height ?? tool.display_height ?? tool.displayHeight ?? 768
          });
        }
      } else if (tool.type === "function") {
        tools.push({
          name: tool.name,
          description: tool.description,
          input_schema: tool.parameters
        });
      }
    }

    return tools;
  }

  #fromAnthropicResponse(data, context, payload = {}) {
    const output = [];
    const stableComputerUses = (data.content ?? []).filter(isStableComputerToolUse);

    for (const item of data.content ?? []) {
      if (item.type === "text" && item.text) {
        output.push(message(normalizeStructuredText(item.text, payload.text)));
      }

      if (item.type === "tool_use") {
        if (isStableComputerToolUse(item)) continue;

        if (item.name === "run_command") {
          output.push(
            runCommandCall(item.input?.command ?? "", {
              callId: item.id,
              cwd: item.input?.cwd,
              timeoutMs: item.input?.timeoutMs
            })
          );
        } else if (item.name === "computer") {
          output.push(computerCall(mapAnthropicComputerAction(item.input), { callId: item.id }));
        } else {
          output.push({
            type: "function_call",
            name: item.name,
            call_id: item.id,
            arguments: JSON.stringify(item.input ?? {})
          });
        }
      }
    }

    if (stableComputerUses.length) {
      const actions = stableComputerUses.flatMap((item) => mapAnthropicComputerActions(item.name, item.input));
      output.push(
        computerCall(actions[0] ?? { type: "screenshot" }, {
          callId: stableComputerUses[0].id,
          actions
        })
      );
    }

    return response({
      id: data.id ?? `anthropic_${Date.now()}`,
      output
    });
  }
}

function compactMessagesForRequest(messages, context) {
  if (context.surface !== "computer" || context.phase !== "continue") return messages;

  const currentUser = messages.at(-1);
  const latestAssistant = [...messages].reverse().find((item) => item?.role === "assistant");
  const initialUser = messages.find((item) => item?.role === "user");
  if (!currentUser || currentUser.role !== "user" || !latestAssistant || !initialUser) return messages;

  return [textOnlyUserMessage(initialUser), latestAssistant, currentUser].filter(Boolean);
}

function compactMessagesForStorage(messages, context) {
  if (context.surface !== "computer") return messages;

  const latestAssistant = [...messages].reverse().find((item) => item?.role === "assistant");
  const initialUser = messages.find((item) => item?.role === "user");
  if (!latestAssistant || !initialUser) return messages;

  return [textOnlyUserMessage(initialUser), latestAssistant].filter(Boolean);
}

function textOnlyUserMessage(message) {
  const content = Array.isArray(message?.content)
    ? message.content.filter((block) => block?.type === "text" && typeof block.text === "string")
    : [];
  if (content.length === 0) return null;
  return { role: "user", content };
}

function imageDimensions(value) {
  if (!value) return null;
  const buffer = Buffer.from(value);
  if (buffer.length < 24) return null;
  if (
    buffer[0] !== 0x89 ||
    buffer[1] !== 0x50 ||
    buffer[2] !== 0x4e ||
    buffer[3] !== 0x47 ||
    buffer[4] !== 0x0d ||
    buffer[5] !== 0x0a ||
    buffer[6] !== 0x1a ||
    buffer[7] !== 0x0a
  ) {
    return null;
  }

  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20)
  };
}

function computerResultContent(item) {
  const content = [];

  if (item.current_url) {
    content.push({ type: "text", text: `Current URL: ${item.current_url}` });
  }

  if (item.output?.image_url) {
    content.push(imageBlock(item.output.image_url));
  }

  return content.length ? content : "Done.";
}

function computerToolResults(item, previous) {
  const latestAssistant = [...previous].reverse().find((message) => message?.role === "assistant");
  const stableUses = (latestAssistant?.content ?? []).filter(isStableComputerToolUse);

  if (stableUses.length && stableUses.some((toolUse) => toolUse.id === item.call_id)) {
    return stableUses.map((toolUse) => ({
      type: "tool_result",
      tool_use_id: toolUse.id,
      toolset_name: "computer",
      content: stableComputerResultContent(toolUse, item)
    }));
  }

  return [
    {
      type: "tool_result",
      tool_use_id: item.call_id,
      content: computerResultContent(item)
    }
  ];
}

function stableComputerResultContent(toolUse, item) {
  if (toolUse.name === "screenshot" || toolUse.name === "zoom") {
    return computerResultContent(item);
  }

  const text = item.current_url ? `OK\nCurrent URL: ${item.current_url}` : "OK";
  return [{ type: "text", text }];
}

function isStableComputerToolUse(item) {
  return item?.type === "tool_use" && item.toolset_name === "computer";
}

function imageBlock(imageUrl) {
  const image = parseDataUrl(imageUrl);
  return {
    type: "image",
    source: {
      type: "base64",
      media_type: image.mediaType,
      data: image.base64
    }
  };
}

function mapAnthropicComputerAction(input = {}) {
  const action = input.action ?? input.type;
  const coordinate = input.coordinate ?? input.coordinates;
  const x = input.x ?? coordinate?.[0] ?? 0;
  const y = input.y ?? coordinate?.[1] ?? 0;

  switch (action) {
    case "left_click":
    case "click":
      return { type: "click", x, y, button: "left" };
    case "right_click":
      return { type: "click", x, y, button: "right" };
    case "middle_click":
      return { type: "click", x, y, button: "middle" };
    case "double_click":
      return { type: "double_click", x, y, button: "left" };
    case "mouse_move":
      return { type: "move", x, y };
    case "type":
      return { type: "type", text: input.text ?? "" };
    case "key":
      return { type: "keypress", keys: [input.text ?? input.key].filter(Boolean) };
    case "scroll": {
      const amount = input.scroll_amount ?? input.amount ?? 0;
      const direction = input.scroll_direction ?? input.direction;
      return {
        type: "scroll",
        x,
        y,
        scroll_x: direction === "left" ? -amount : direction === "right" ? amount : 0,
        scroll_y: direction === "up" ? -amount : amount
      };
    }
    case "screenshot":
      return { type: "screenshot" };
    case "wait":
      return {
        type: "wait",
        duration_ms: Math.max(0, Number(input.duration ?? 1) || 0) * 1000
      };
    default:
      return input.type ? input : { ...input, type: action ?? "unknown" };
  }
}

function mapAnthropicComputerActions(name, input = {}) {
  if (name === "key") {
    const repeat = Math.min(100, Math.max(1, Number.parseInt(input.repeat, 10) || 1));
    return Array.from({ length: repeat }, () => mapAnthropicComputerAction({ ...input, action: name }));
  }

  if (name === "left_click_drag") {
    const start = input.start_coordinate ?? [0, 0];
    const end = input.coordinate ?? start;
    return [{ type: "drag", x: start[0] ?? 0, y: start[1] ?? 0, path: [{ x: end[0] ?? 0, y: end[1] ?? 0 }] }];
  }

  return [mapAnthropicComputerAction({ ...input, action: name })];
}

function computerToolTypeForModel(model) {
  const value = String(model ?? "").toLowerCase();

  if (
    /claude-(?:fable|mythos)-5(?:-1)?(?:$|[-:])/.test(value) ||
    /claude-opus-(?:4-8|5)(?:$|[-:])/.test(value) ||
    /claude-sonnet-5(?:$|[-:])/.test(value)
  ) {
    return STABLE_COMPUTER_TOOL_TYPE;
  }

  if (/claude-opus-4-(?:5|6|7)(?:$|[-:])/.test(value) || /claude-sonnet-4-6(?:$|[-:])/.test(value)) {
    return LEGACY_COMPUTER_TOOL_TYPE;
  }

  return OLDEST_COMPUTER_TOOL_TYPE;
}

function inferredComputerBetas(tools = []) {
  const types = new Set(tools.map((tool) => tool?.type));
  if (types.has(LEGACY_COMPUTER_TOOL_TYPE)) return ["computer-use-2025-11-24"];
  if (types.has(OLDEST_COMPUTER_TOOL_TYPE)) return ["computer-use-2025-01-24"];
  return [];
}

function mergeToolsetConfigs(defaults, overrides) {
  if (!overrides) return defaults;
  const result = { ...defaults };
  for (const [name, config] of Object.entries(overrides)) {
    result[name] = { ...(defaults[name] ?? {}), ...config };
  }
  return result;
}

function removeUndefined(object) {
  return Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined));
}

function normalizeStructuredText(text, textConfig) {
  const format = textConfig?.format;
  if (!format || format.type === "text") return text;

  return extractJsonText(text) ?? text;
}

function extractJsonText(text) {
  if (typeof text !== "string") return null;

  const trimmed = text.trim();
  if (!trimmed) return null;

  if (isJson(trimmed)) return trimmed;

  for (const match of trimmed.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)) {
    const candidate = match[1].trim();
    if (isJson(candidate)) return candidate;
  }

  for (let index = 0; index < trimmed.length; index += 1) {
    const char = trimmed[index];
    if (char !== "{" && char !== "[") continue;

    const candidate = balancedJsonCandidate(trimmed, index);
    if (candidate && isJson(candidate)) return candidate;
  }

  return null;
}

function balancedJsonCandidate(text, start) {
  const stack = [];
  let inString = false;
  let escaped = false;

  for (let index = start; index < text.length; index += 1) {
    const char = text[index];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }

    if (char === '"') {
      inString = true;
      continue;
    }

    if (char === "{" || char === "[") {
      stack.push(char);
      continue;
    }

    if (char === "}" || char === "]") {
      const open = stack.pop();
      if ((char === "}" && open !== "{") || (char === "]" && open !== "[")) return null;
      if (stack.length === 0) return text.slice(start, index + 1).trim();
    }
  }

  return null;
}

function isJson(text) {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

function parseJson(text) {
  if (!text) return null;

  try {
    return JSON.parse(text);
  } catch (error) {
    throw new AutomifyError("Anthropic request returned invalid JSON.", { cause: error });
  }
}

function assertModel(model) {
  if (typeof model !== "string" || model.trim() === "") {
    throw new AutomifyError("A model is required for Anthropic requests.");
  }

  return model;
}
