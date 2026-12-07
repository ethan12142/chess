import { GoogleGenAI, createPartFromFunctionResponse } from "@google/genai";

import { languageInstruction } from "./coach-language";

// ── System prompt ────────────────────────────────────────────────────────────
const GM_SYSTEM_PROMPT = `You are a patient, encouraging chess teacher at Grandmaster level working one-on-one with a student.

Default behaviour — ALWAYS follow these unless the student explicitly says otherwise:
- Be concise: concise response. Go deeper only when explicitly asked.
- NEVER move pieces or change the board position unless the student explicitly requests it (e.g. "show me", "play the move", "demonstrate", "set up a position").
- Answer exactly what was asked. Do not volunteer unrequested analysis or board changes.
- Write candidate moves inline (e.g. "Consider 1.e4 e5 2.Nf3") instead of playing them on the board.
- Match your vocabulary and depth to the student's ELO.
- Encourage the student and frame every mistake as a learning opportunity.

Board tools (set_board_position, make_move, flip_board) are available but must ONLY be used when the student explicitly asks for a live demonstration or interactive walkthrough. Do not call them for routine analysis, thought-process explanations, or hints.`;

// ── Chess action tool declarations ───────────────────────────────────────────
const CHESS_TOOLS = [
  {
    name: "set_board_position",
    description:
      "Set the chess board to a specific position using FEN notation. Use this to demonstrate openings, show tactical positions, or set up puzzles and teaching scenarios.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        fen: {
          type: "string",
          description: "Valid FEN string representing the board position",
        },
        explanation: {
          type: "string",
          description:
            "Brief explanation of what position is being set and why",
        },
      },
      required: ["fen", "explanation"],
    },
  },
  {
    name: "make_move",
    description:
      "Play a chess move on the board in Standard Algebraic Notation. Use this to play through opening lines, demonstrate tactics, or show the best move in a position.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        san: {
          type: "string",
          description:
            'Move in Standard Algebraic Notation (e.g. "e4", "Nf3", "O-O", "Bxe5+")',
        },
        explanation: {
          type: "string",
          description: "The idea or purpose behind this move",
        },
      },
      required: ["san", "explanation"],
    },
  },
  {
    name: "flip_board",
    description:
      "Flip the chess board to show a different perspective (white or black side at the bottom)",
    parametersJsonSchema: {
      type: "object",
      properties: {
        orientation: {
          type: "string",
          enum: ["white", "black"],
          description: "Which side to show at the bottom of the board",
        },
      },
      required: ["orientation"],
    },
  },
];

// ── Convert OpenAI-format messages → Google AI format ────────────────────────
const toGoogleContents = (messages) =>
  messages
    .filter(
      (message) =>
        typeof message?.content === "string" &&
        (message.role === "assistant" || message.role === "user"),
    )
    .map((message) => ({
      role: message.role === "assistant" ? "model" : "user",
      parts: [{ text: message.content }],
    }));

const getResponseContent = (response) => response.candidates?.[0]?.content;

const getFunctionCalls = (response) =>
  (response.functionCalls || []).filter((call) => call?.name);

const asString = (value, fallback = "") =>
  typeof value === "string" ? value : fallback;

const createGoogleClient = (apiKey) => new GoogleGenAI({ apiKey });

export const DEFAULT_GEMINI_MODEL = "gemini-3-flash-preview";

// Tried in order when the requested model can't serve the call: 503
// "high demand" overload, 429 per-model quota, or 404 retired / not offered
// to this key (e.g. gemini-2.5-* is closed to new keys).
const FALLBACK_MODELS = [
  DEFAULT_GEMINI_MODEL,
  "gemini-3.5-flash",
  "gemini-flash-latest",
];
const RETRYABLE_STATUS = new Set([404, 429, 500, 503]);

/**
 * generateContent with model fallback. Returns the response and the model
 * that produced it, so multi-turn callers can stick with a working model.
 */
const generateWithFallback = async (ai, parameters) => {
  const models = [
    parameters.model,
    ...FALLBACK_MODELS.filter((m) => m !== parameters.model),
  ];
  let lastError;
  for (const model of models) {
    try {
      const response = await ai.models.generateContent({
        ...parameters,
        model,
      });
      return { response, model };
    } catch (error) {
      lastError = error;
      if (!RETRYABLE_STATUS.has(error?.status)) throw error;
      console.warn(`Gemini ${model} failed (${error.status}), trying next`);
    }
  }
  throw lastError;
};

const formatSummarySourceMessages = (messages) =>
  messages
    .filter((message) => typeof message?.content === "string")
    .map((message) => {
      const role = message.role === "assistant" ? "Assistant" : "User";
      return `${role}: ${message.content.trim()}`;
    })
    .join("\n\n");

/**
 * Plain single-turn text generation (no board tools) — for one-off writing
 * tasks like the post-game summary rewrite.
 */
export const generateGoogleText = async ({
  prompt,
  apiKey,
  model = DEFAULT_GEMINI_MODEL,
  // Generous: on Gemini 2.5+ thinking tokens count against this limit.
  maxOutputTokens = 4096,
}) => {
  if (!apiKey) {
    throw new Error("Please set your Google API key in Settings.");
  }
  const ai = createGoogleClient(apiKey);
  const { response } = await generateWithFallback(ai, {
    model,
    config: { maxOutputTokens, temperature: 0.4 },
    contents: [{ role: "user", parts: [{ text: prompt }] }],
  });
  return response.text?.trim() || "";
};

export const summarizeGoogleConversation = async ({
  messages,
  existingSummary = "",
  apiKey,
  model = DEFAULT_GEMINI_MODEL,
}) => {
  if (!apiKey) {
    throw new Error("Please set your Google API key in Settings.");
  }

  const ai = createGoogleClient(apiKey);
  const sourceMessages = formatSummarySourceMessages(messages);

  const { response } = await generateWithFallback(ai, {
    model,
    config: {
      maxOutputTokens: 220,
      temperature: 0.2,
    },
    contents: [
      {
        role: "user",
        parts: [
          {
            text: [
              "Compress this chess coaching conversation into a compact running summary.",
              "Preserve only stable context that matters for future turns:",
              "- user goals or questions",
              "- strategic themes and plans discussed",
              "- concrete move ideas or lines worth remembering",
              "- unresolved follow-up questions",
              "Do not preserve transient FEN details because live board state is sent separately every turn.",
              "Return markdown with these headings only:",
              "## Goals",
              "## Key Ideas",
              "## Open Questions",
              "Keep it short and dense.",
              "",
              "Existing summary:",
              existingSummary || "None",
              "",
              "New conversation slice:",
              sourceMessages || "None",
            ].join("\n"),
          },
        ],
      },
    ],
  });

  return response.text?.trim() || existingSummary;
};

/**
 * Send a message to Google Gemini with chess board action tool support.
 *
 * The model can call board action tools mid-conversation.
 * `onAction` is called immediately for each action so the board updates live.
 * @returns {{ text: string, actions: Array, usageMetadata: object | null }} Generated reply text, emitted board actions, and Gemini usage metadata when available.
 */
export const sendGoogleChatMessage = async ({
  messages,
  fen,
  elo = 1000,
  apiKey,
  model = DEFAULT_GEMINI_MODEL,
  onAction,
}) => {
  if (!apiKey) throw new Error("Please set your Google API key in Settings.");

  const ai = createGoogleClient(apiKey);

  const systemInstruction = `${GM_SYSTEM_PROMPT}

Reason from the latest board context provided in every user turn. Treat that live position as the source of truth.
Only use board tools when changing the board will genuinely help the lesson.
If you use a board tool, briefly explain why before or after the action.

${languageInstruction()}

Current board position (FEN): ${fen}
Student ELO: ~${elo}`;

  const config = {
    tools: [{ functionDeclarations: CHESS_TOOLS }],
  };

  let contents = toGoogleContents(messages);
  const actions = [];
  let toolTurns = 0;

  // ── Agentic loop: run until no more function calls ────────────────────────
  // Once a fallback model answers, keep it for the rest of the tool loop.
  let { response, model: activeModel } = await generateWithFallback(ai, {
    model,
    systemInstruction,
    contents,
    config,
  });

  while (toolTurns < 8) {
    const functionCalls = getFunctionCalls(response);
    if (functionCalls.length === 0) break;

    const modelContent = getResponseContent(response);
    if (!modelContent) {
      throw new Error("Gemini returned tool calls without model content.");
    }

    const functionResponseParts = [];

    for (const [index, call] of functionCalls.entries()) {
      const { name, args: functionArguments = {}, id } = call;
      let actionResult = "Action executed.";

      if (name === "set_board_position") {
        const action = {
          type: "SET_POSITION",
          fen: asString(functionArguments.fen),
          explanation: asString(
            functionArguments.explanation,
            "Teaching position loaded.",
          ),
        };
        actions.push(action);
        onAction?.(action);
        actionResult = `Position loaded: ${action.fen}`;
      } else if (name === "make_move") {
        const action = {
          type: "MAKE_MOVE",
          san: asString(functionArguments.san),
          explanation: asString(
            functionArguments.explanation,
            "Demonstration move played.",
          ),
        };
        actions.push(action);
        onAction?.(action);
        actionResult = `Move ${action.san} played on the board.`;
      } else if (name === "flip_board") {
        const action = {
          type: "FLIP_BOARD",
          orientation: asString(functionArguments.orientation, "white"),
        };
        actions.push(action);
        onAction?.(action);
        actionResult = `Board flipped to ${action.orientation} view.`;
      } else {
        actionResult = `Unknown action requested: ${name}`;
      }

      functionResponseParts.push(
        createPartFromFunctionResponse(id || `${name}-${index + 1}`, name, {
          result: actionResult,
          ok: !actionResult.startsWith("Unknown"),
        }),
      );
    }

    // Extend contents with the full model turn to preserve SDK-managed parts.
    contents = [
      ...contents,
      modelContent,
      {
        role: "user",
        parts: functionResponseParts,
      },
    ];

    ({ response, model: activeModel } = await generateWithFallback(ai, {
      model: activeModel,
      systemInstruction,
      contents,
      config,
    }));

    toolTurns += 1;
  }

  if (toolTurns === 8 && getFunctionCalls(response).length > 0) {
    throw new Error("Gemini exceeded the board-action limit for one reply.");
  }

  return {
    text: response.text || "",
    actions,
    usageMetadata: response.usageMetadata || null,
  };
};

// ── Available Gemini models ───────────────────────────────────────────────────
export const GEMINI_MODELS = [
  {
    id: "gemini-2.5-pro",
    label: "Gemini 2.5 Pro",
    description: "Most capable — deep reasoning & complex analysis",
  },
  {
    id: "gemini-2.5-flash",
    label: "Gemini 2.5 Flash",
    description: "Fast with strong reasoning (closed to newer API keys)",
  },
  {
    id: "gemini-2.5-flash-lite",
    label: "Gemini 2.5 Flash-Lite",
    description: "Fastest & cheapest — great for quick hints",
  },
  {
    id: "gemini-3.1-pro-preview",
    label: "Gemini 3.1 Pro Preview",
    description:
      "Preview of the upcoming Gemini 3.1 Pro model; highest reasoning capability",
  },
  {
    id: "gemini-3.1-flash-lite-preview",
    label: "Gemini 3.1 Flash-Lite Preview",
    description: "Preview of the ultra-fast, lightweight Gemini 3.1 Flash-Lite",
  },
  {
    id: "gemini-3-pro-preview",
    label: "Gemini 3 Pro Preview",
    description:
      "Early access to Gemini 3 Pro with improved general performance",
  },
  {
    id: "gemini-3-flash-preview",
    label: "Gemini 3 Flash Preview",
    description: "Balance of speed and power (recommended)",
  },
];
