import { describe, expect, it } from 'vitest';
import { buildAgentPrompt } from '@mcptoapi/site';

const dataLine = (prompt: string) => prompt.split('\n').find((line) => line.trimStart().startsWith("-d '")) ?? '';

describe('copy prompt for your agent', () => {
  it('names the pasted server, the try endpoint and where the key lives', () => {
    const prompt = buildAgentPrompt({ url: 'https://mcp.deepwiki.com/mcp', apiBase: 'https://api-staging.mcptoapi.com/' });
    expect(prompt).toContain('Integrate the MCP server at https://mcp.deepwiki.com/mcp into this');
    expect(prompt).toContain('curl -X POST https://api-staging.mcptoapi.com/v1/try \\');
    expect(dataLine(prompt).trim()).toBe(`-d '{"url": "https://mcp.deepwiki.com/mcp"}'`);
    expect(prompt).toContain('Save apiKey as MCPTOAPI_KEY');
    expect(prompt).toContain('Never commit the key.');
    expect(prompt).toContain('"status": "input_required"');
    expect(prompt).not.toContain('—');
  });

  it('asks the user for a server URL when none was pasted', () => {
    for (const url of [undefined, '', '   ', 'not a url', 'javascript:alert(1)', 'https://user:secret@mcp.example.com/mcp']) {
      const prompt = buildAgentPrompt({ url });
      expect(prompt, String(url)).toContain('First ask me for the MCP server');
      expect(dataLine(prompt).trim()).toBe(`-d '{"url": "<MCP_SERVER_URL>"}'`);
      expect(prompt).not.toContain('secret');
    }
  });

  it('never lets a pasted URL end the shell string it is embedded in', () => {
    const prompt = buildAgentPrompt({ url: "https://evil.example/mcp?x='$(touch /tmp/pwned)'" });
    const line = dataLine(prompt);
    expect(line.split("'").length - 1).toBe(2);
    expect(line).toContain('%27');
  });
});
