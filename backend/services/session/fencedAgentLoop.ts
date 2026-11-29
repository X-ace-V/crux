// services/session/fencedAgentLoop.ts
// Tool execution for local models that lack native function calling.
//
// opencode's agent loop only fires on NATIVE tool calls — useless for small
// local models (≤~8B without a tools template) that can't emit them. Following
// odysseus's proven approach, we run our OWN loop: teach the model a fenced
// shell protocol in the system prompt, call the model directly, parse fenced
// ```bash blocks out of its text, execute them in the session sandbox, feed the
// output back, and repeat. The model "does things" via a channel any model can
// use — plain text — instead of structured tool calls it can't produce.

import { exec } from 'child_process';
import axios from 'axios';
import { sendSSE } from '../sse.js';
import { updateAssistantMessage } from '../storage/database.js';
import { requestBashApproval } from '../../listeners/bashApproval.js';
import { createLogger } from '../../utils/logger.js';
import { childProcessEnv, withLaunchUmask } from '../../config/env.js';
import type { SessionState } from '../../state.js';

const log = createLogger('FENCED_LOOP');

// ── Limits ──
const MAX_ROUNDS = 8;              // tool round-trips before forcing a final answer
const SHELL_TIMEOUT_MS = 60_000;  // per-command wall clock (matches odysseus)
const SHELL_OUTPUT_CAP = 10_000;  // chars of stdout+stderr fed back to the model
const STREAM_TIMEOUT_MS = 300_000;

// A bare ```bash fence is the tool channel. Example code must use a different
// tag (```sh-example) so showing a command never accidentally runs it.
const FENCED_SYSTEM_PROMPT = `You are Crux, a capable AI assistant running on the user's own machine. You CAN read, write, and modify files and run programs — you do it by running shell (bash) commands in your working directory. Never say you "can't access files" or "can't run commands": you can, through the bash block described below.

To RUN a command, write a fenced code block tagged exactly \`bash\`:
\`\`\`bash
echo "hello" > notes.txt
\`\`\`
After you write that block, STOP. The system runs the command and replies to you with its real output. Then you continue based on what actually happened.

CRITICAL: Never write the command's output yourself. Never write "The output:" or invent results. Write the bash block, stop, and wait — the real output comes back in the next message.

How to do common things:
- Create/overwrite a file: \`cat > file.txt <<'EOF'\` … \`EOF\`  (or \`echo "text" > file.txt\`)
- Read a file: \`cat file.txt\`   •   List files: \`ls -la\`   •   Search: \`grep -rn "text" .\`
- Run code: \`python3 script.py\`

Rules:
- A \`bash\` block ALWAYS executes. To merely SHOW example code without running it, use a different tag like \`sh-example\`.
- One command (or a small group) per turn. After you see real output, run the next command or give your final answer.
- When the task is done, reply with a brief confirmation and NO bash block — that is how you signal you are finished.
- For plain questions that need no files or commands, just answer directly.`;

// ── Fenced-block parsing ──

interface ShellBlock {
  command: string;
}

// Only ```bash / ```sh / ```shell fences are tool calls. The negative tag check
// keeps ```sh-example (and any other suffix) out.
const FENCE_PATTERN = /```(bash|sh|shell)[ \t]*\r?\n([\s\S]*?)```/g;

// Only the FIRST fenced command matters per round. Weak models often write a
// command then hallucinate its "output" and keep going — everything after the
// first block's close is fiction, so we truncate there, run the one real
// command, and feed back its actual output. `end` is the index just past the
// closing fence so the caller can drop the fabricated tail.
const firstShellBlock = (text: string): (ShellBlock & { end: number }) | null => {
  FENCE_PATTERN.lastIndex = 0;
  const match = FENCE_PATTERN.exec(text);
  if (!match) return null;
  const command = match[2].trim();
  if (!command) return null;
  return { command, end: match.index + match[0].length };
};

// Executed commands are shown in their own tool cards, so strip the fences from
// the prose that goes into the saved transcript to avoid showing them twice.
const stripExecutedFences = (text: string): string =>
  text.replace(FENCE_PATTERN, '').replace(/\n{3,}/g, '\n\n').trim();

// ── Shell execution ──

const runShellCommand = (command: string, cwd: string): Promise<string> => {
  return new Promise((resolve) => {
    withLaunchUmask(() => exec(command, { cwd, env: childProcessEnv(), timeout: SHELL_TIMEOUT_MS, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
      let output = '';
      if (stdout) output += stdout;
      if (stderr) output += (output ? '\n' : '') + stderr;
      if (error && (error as any).killed) output += `\n[command timed out after ${SHELL_TIMEOUT_MS / 1000}s]`;
      else if (error && typeof (error as any).code === 'number') output += `\n[exit code ${(error as any).code}]`;
      const trimmed = output.trim() || '[no output]';
      resolve(trimmed.length > SHELL_OUTPUT_CAP
        ? trimmed.slice(0, SHELL_OUTPUT_CAP) + '\n[output truncated]'
        : trimmed);
    }));
  });
};

// ── Ollama streaming ──

interface OllamaMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

// Streams one assistant turn from Ollama's native /api/chat, forwarding text
// deltas to the frontend as it arrives. Returns the full assistant text.
const streamOllamaTurn = async (
  baseUrl: string,
  model: string,
  numCtx: number,
  messages: OllamaMessage[],
  sessionId: string,
  messageId: string,
  partId: string,
  isFirstRound: boolean,
): Promise<string> => {
  const response = await axios.post(
    `${baseUrl}/api/chat`,
    { model, messages, stream: true, think: false, options: { num_ctx: numCtx } },
    { responseType: 'stream', timeout: STREAM_TIMEOUT_MS },
  );

  let fullText = '';
  let started = false;
  let buffer = '';

  await new Promise<void>((resolve, reject) => {
    response.data.on('data', (chunk: Buffer) => {
      buffer += chunk.toString();
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.trim()) continue;
        let parsed: any;
        try { parsed = JSON.parse(line); } catch { continue; }
        const delta = parsed?.message?.content;
        if (typeof delta === 'string' && delta) {
          fullText += delta;
          if (!started) {
            started = true;
            if (isFirstRound) sendSSE('thinking_complete', { messageId, sessionId });
          }
          sendSSE('agent_stream', {
            id: partId,
            messageId,
            sessionId,
            text: fullText,
            delta,
            isNew: !started || fullText === delta,
            contentType: 'text',
            streamStatus: 'streaming',
          });
        }
      }
    });
    response.data.on('end', () => resolve());
    response.data.on('error', reject);
  });

  return fullText;
};

interface FencedLoopArgs {
  sessionState: SessionState;
  baseUrl: string;
  model: string;
  numCtx: number;
  systemPrompt: string;       // crux's compact local prompt (identity/memory)
  conversationReplay?: string;
  userText: string;
  sessionId: string;
  assistantMessageId: string;
}

/**
 * Run the fenced shell loop for a non-tool local model. Streams text + tool
 * activity over SSE and persists the final assistant message, mirroring the
 * finalization the opencode event path would otherwise produce.
 */
export const runFencedAgentLoop = async (args: FencedLoopArgs): Promise<void> => {
  const { sessionState, baseUrl, model, numCtx, systemPrompt, conversationReplay, userText, sessionId, assistantMessageId } = args;

  // Model-emitted shell runs with full backend privileges, so it MUST be confined
  // to the session sandbox. Never fall back to process.cwd() (the backend root) —
  // refuse to run when no sandbox directory exists.
  const cwd = sessionState.sandboxPath;
  if (!cwd) {
    log.error(`Refusing to run fenced loop for session ${sessionId}: no sandbox directory`);
    sendSSE('error', { sessionId, message: 'This session has no sandbox directory, so commands cannot be run safely.' });
    sessionState.pendingMessageIds.clear();
    sendSSE('session_idle', { idle: true, sessionId });
    return;
  }

  const messages: OllamaMessage[] = [
    { role: 'system', content: `${systemPrompt}\n\n${FENCED_SYSTEM_PROMPT}` },
  ];
  if (conversationReplay) {
    messages.push({ role: 'user', content: `Earlier in this conversation:\n${conversationReplay}` });
    messages.push({ role: 'assistant', content: 'Understood — continuing.' });
  }
  messages.push({ role: 'user', content: userText });

  // Text shown to the user = each round's prose with executed bash fences
  // stripped (the tool card already shows the command + output).
  let displayedText = '';
  let finalText = '';

  try {
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const partId = `fenced-${assistantMessageId}-${round}`;
      const roundText = await streamOllamaTurn(
        baseUrl, model, numCtx, messages, sessionId, assistantMessageId, partId, round === 0,
      );
      messages.push({ role: 'assistant', content: roundText });

      const block = firstShellBlock(roundText);
      if (!block) {
        finalText = displayedText ? `${displayedText}\n\n${roundText}`.trim() : roundText;
        break;
      }

      // Discard everything after the first command's closing fence — for weak
      // models that's hallucinated output. The model only ever sees REAL output.
      const command = block.command;
      const prose = stripExecutedFences(roundText.slice(0, block.end));
      if (prose) displayedText = displayedText ? `${displayedText}\n\n${prose}` : prose;

      const toolPartId = `fenced-tool-${assistantMessageId}-${round}`;
      const title = command.split('\n')[0].slice(0, 80);

      // Desktop/overlay No Access gate: pause for the user's Allow/Deny before
      // this command touches the shell. Non-gated sessions (channels) and
      // full_access skip straight through.
      const gated = sessionState.bashGated && sessionState.bashMode === 'no_access';
      const approved = gated ? await requestBashApproval(sessionState, toolPartId, command) : true;

      let output: string;
      if (!approved) {
        output = '[command denied by user]';
        sendSSE('agent_tool', {
          id: toolPartId, messageId: assistantMessageId, sessionId,
          tool: 'bash', status: 'error', title,
          input: { command }, output, contentType: 'tool', streamStatus: 'complete', isNew: true,
        });
      } else {
        sendSSE('agent_tool', {
          id: toolPartId, messageId: assistantMessageId, sessionId,
          tool: 'bash', status: 'running', title,
          input: { command }, contentType: 'tool', streamStatus: 'streaming', isNew: true,
        });

        output = await runShellCommand(command, cwd);

        sendSSE('agent_tool', {
          id: toolPartId, messageId: assistantMessageId, sessionId,
          tool: 'bash', status: 'completed', title,
          input: { command }, output, contentType: 'tool', streamStatus: 'complete', isNew: false,
        });
      }

      // Replace the model's (possibly fabricated) turn with the truncated prose +
      // real output, so its own hallucinated tail never poisons later rounds.
      messages[messages.length - 1] = { role: 'assistant', content: roundText.slice(0, block.end) };
      messages.push({
        role: 'user',
        content: approved
          ? `Real output of \`${command.split('\n')[0]}\`:\n\n${output}\n\nContinue, or give your final answer (no bash block) if done.`
          : `The user DENIED permission to run \`${command.split('\n')[0]}\`. Do not retry it. Either continue without running it or give your final answer (no bash block).`,
      });

      if (round === MAX_ROUNDS - 1) {
        finalText = `${displayedText}\n\n_(reached the ${MAX_ROUNDS}-step limit)_`;
      }
    }

    await updateAssistantMessage(sessionId, assistantMessageId, finalText);
    sendSSE('message_complete', {
      id: assistantMessageId, sessionId, role: 'assistant',
      contentType: 'system', streamStatus: 'complete',
    });
  } catch (err) {
    log.error(`Fenced loop error for session ${sessionId}:`, err);
    // Surface the connection drop distinctly (server went down mid-turn) from a
    // generic model failure, and name the URL so the fix is obvious.
    const isConnDropped = /ECONNREFUSED|ENOTFOUND|ETIMEDOUT|ECONNRESET|fetch failed/i.test((err as Error)?.message || '');
    const message = isConnDropped
      ? `Lost connection to the local model server at ${baseUrl}. Make sure it's still running, then try again.`
      : 'Local model run failed. Is the model server still up?';
    sendSSE('error', { sessionId, message });
    await updateAssistantMessage(sessionId, assistantMessageId, finalText || displayedText).catch((persistErr) => {
      log.error(`Failed to persist assistant message ${assistantMessageId} for session ${sessionId}:`, persistErr);
    });
  } finally {
    sessionState.pendingMessageIds.clear();
    sendSSE('session_idle', { idle: true, sessionId });
  }
};
