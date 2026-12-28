// Claude as the agent. The SDK runs the loop: Claude asks for a tool, our code checks the rules and answers.
import Anthropic from '@anthropic-ai/sdk';
import { betaTool } from '@anthropic-ai/sdk/helpers/beta/json-schema';
import { toolList } from '../public/core/tools.js';
import { instructions, transcript } from '../public/core/claude.js';

export function claudeAgent({ model = 'claude-opus-5-6', client = new Anthropic({ timeout: 60_000, maxRetries: 2 }) } = {}) {
  return async ({ ws, lead, run }) => {
    const final = await client.beta.messages.toolRunner({
      model,
      max_tokens: 16000,
      max_iterations: 12,
      output_config: { effort: 'low' }, // short chat turns: quick answers matter more than long deliberation
      // If a safety classifier declines a message, another model answers instead.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: instructions(ws, lead),
      messages: transcript(lead),
      tools: toolList.map(t => betaTool({ ...t, run: input => JSON.stringify(run(t.name, input)) })),
    });
    if (final.stop_reason !== 'end_turn') throw new Error(`Claude stopped early: ${final.stop_reason}`);
    return final.content.filter(b => b.type === 'text').map(b => b.text).join('\n');
  };
}
