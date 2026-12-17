// server/bolna/agent.js — the ONE Bolna agent's definition, source of truth
// (per spec §2 Decisions: "exactly one agent, defined in code"). scripts/
// sync_agent.js pushes this to Bolna's real POST/PUT /v2/agent API.
//
// IMPORTANT -- template syntax is UNVERIFIED pending Phase 4 probe P3.
// Bolna's own docs disagreed with each other (cached copies of the same
// pages gave different answers): one set says prompt variables use
// {{double_braces}} substituted from user_data, and custom-function
// params use Python-style %(name)s format specifiers; an older cached
// copy implied plain {single_braces} everywhere. This file goes with the
// more detailed, more recently fetched pages ({{double}} in prompts,
// %(name)s in tool params) but this MUST be confirmed by placing one real
// test call and reading server/index.js's temporary P3 debug log of the
// raw tool request body, before relying on it. If the real call shows a
// different syntax, fix system_prompt.md and the `param` strings below
// to match, then remove this comment.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SYSTEM_PROMPT = readFileSync(
  path.join(__dirname, '..', '..', 'agent', 'system_prompt.md'),
  'utf8'
);

// Dev vs demo call length per spec §7. Pass 'dev' during Phase 4/5 testing
// and 'demo' only for the final rehearsed demo.
const CALL_TERMINATE_SECONDS = { dev: 180, demo: 600 };

export function buildAgentConfig({ publicBaseUrl, toolToken, mode = 'dev', agentName = 'InsureFix' }) {
  if (!publicBaseUrl) throw new Error('buildAgentConfig requires publicBaseUrl (the tunnel/deploy URL)');
  if (!toolToken) throw new Error('buildAgentConfig requires toolToken');

  const searchPolicyUrl = `${publicBaseUrl.replace(/\/$/, '')}/tools/search_policy`;
  const webhookUrl = `${publicBaseUrl.replace(/\/$/, '')}/webhooks/bolna?token=${encodeURIComponent(toolToken)}`;
  const addCardItemUrl = `${publicBaseUrl.replace(/\/$/, '')}/tools/add_card_item`;

  return {
    agent_config: {
      agent_name: agentName,
      // Status-update webhook (§10). Field name UNVERIFIED pending P4 -- sync
      // reads the agent back to confirm Bolna actually stored it.
      webhook_url: webhookUrl,
      // Spoken once while the opening searches run, so the user knows why there
      // is a short pause (replaces Bolna's per-tool-call filler, see below).
      agent_welcome_message:
        'नमस्ते! मैं InsureFix हूँ। आपकी पॉलिसी पढ़ने में बस कुछ सेकंड लगेंगे, फिर आप मुझसे कुछ भी पूछ सकते हैं।',
      tasks: [
        {
          task_type: 'conversation',
          toolchain: {
            execution: 'parallel',
            pipelines: [['transcriber', 'llm', 'synthesizer']],
          },
          tools_config: {
            llm_agent: {
              agent_type: 'simple_llm_agent',
              agent_flow_type: 'streaming',
              llm_config: {
                provider: 'openai',
                model: 'gpt-5.4-mini',
                // 200 truncated the show_policy_card call (four lists of quotes)
                // so it never reached us. Spoken replies stay short via the prompt.
                max_tokens: 1500,
                temperature: 1,
              },
            },
            // Real validation feedback (sync_agent.js, first attempt against
            // the live API) said provider_config.voice_id and .model are
            // required, which the docs' own prose omitted for a Sarvam
            // example. Using the exact elevenlabs provider/voice/model from
            // Bolna's documented example (known to pass validation) as a
            // starting point -- tune for Hindi/Hinglish voice quality after
            // a real test call in Phase 5, since this is a quality knob,
            // not a correctness one.
            synthesizer: {
              provider: 'elevenlabs',
              provider_config: {
                voice: 'Angelica',
                voice_id: 'IkSv4tkouLJ6kYsQA7XD',
                model: 'eleven_v4_turbo',
              },
              stream: true,
              buffer_size: 250,
              audio_format: 'wav',
            },
            transcriber: {
              provider: 'deepgram',
              model: 'nova-3',
              language: 'hi',
              stream: true,
              encoding: 'linear16',
              sampling_rate: 16000,
              endpointing: 500,
            },
            input: { provider: 'plivo', format: 'wav' },
            output: { provider: 'plivo', format: 'wav' },
            api_tools: {
              tools: [
                {
                  name: 'search_policy',
                  key: 'custom_task',
                  // Bolna defaults this to "Just give me a moment, I'll be back with
                  // you." and speaks it before EVERY call (verified live: 4x, then 5x even
                  // with '' stored -- Bolna treats empty as unset). A single space is the
                  // next try: UNVERIFIED until a live call.
                  pre_call_message: ' ',
                  description:
                    "Search the user's uploaded insurance policy. Call this BEFORE answering any question about their policy. Write the query in English insurance terms even if the user spoke Hindi, e.g. 'waiting period knee replacement', 'room rent limit', 'co-payment'. Returns passages with page numbers. found=false means the policy does not mention it.",
                  parameters: {
                    type: 'object',
                    properties: {
                      query: { type: 'string', description: 'Short English search query.' },
                    },
                    required: ['query'],
                  },
                },
                {
                  name: 'add_card_item',
                  key: 'custom_task',
                  pre_call_message: ' ',
                  description:
                    'Add ONE point to the on-screen Policy Card. Call it 4-8 times right after the six opening searches, one call per point, before speaking your summary. quote must be 12+ characters copied word-for-word from a search result; points whose quote is not in the document are rejected.',
                  parameters: {
                    type: 'object',
                    properties: {
                      section: {
                        type: 'string',
                        enum: ['covered', 'not_covered', 'key_numbers', 'red_flags'],
                        description: 'Which part of the card this point belongs to.',
                      },
                      text: { type: 'string', description: 'Plain-language point in English, max 120 characters.' },
                      page: { type: 'integer', description: 'Page number from the search result.' },
                      quote: { type: 'string', description: 'Exact words copied from that search result.' },
                    },
                    required: ['section', 'text', 'page', 'quote'],
                  },
                },
              ],
              tools_params: {
                search_policy: {
                  method: 'POST',
                  url: searchPolicyUrl,
                  api_token: toolToken,
                  // session_id comes from user_data at call-mint time (§3), not
                  // from the LLM -- %(session_id)s is Bolna's context-variable
                  // substitution (UNVERIFIED syntax, see file header).
                  param: JSON.stringify({ session_id: '%(session_id)s', query: '%(query)s' }),
                },
                add_card_item: {
                  method: 'POST',
                  url: addCardItemUrl,
                  api_token: toolToken,
                  param: JSON.stringify({
                    session_id: '%(session_id)s',
                    section: '%(section)s',
                    text: '%(text)s',
                    page: '%(page)s',
                    quote: '%(quote)s',
                  }),
                },
              },
            },
          },
          task_config: {
            call_terminate: CALL_TERMINATE_SECONDS[mode] ?? CALL_TERMINATE_SECONDS.dev,
            hangup_after_silence: 20,
            // Let the agent end the call when the user asks (verified field
            // names from GET /v2/agent; behaviour verified by a live call).
            hangup_after_LLMCall: true,
            call_cancellation_prompt:
              "End the call when the user says goodbye or asks to end, stop or cut the call, in any language (e.g. 'bye', 'that's all', 'call band karo', 'बस, धन्यवाद', 'फ़ोन रखो').",
            call_hangup_message: 'धन्यवाद! आपकी पॉलिसी इस सेशन के साथ हटा दी जाएगी। नमस्ते।',
            number_of_words_for_interruption: 2,
          },
        },
      ],
    },
    agent_prompts: {
      task_1: {
        system_prompt: SYSTEM_PROMPT,
      },
    },
  };
}
