/**
 * Visible-text extraction from subagent output content.
 *
 * @module dsh-btw/text
 */

import type { ContentBlock } from '@deepseek-ai/dsh-llm'

/**
 * Join the visible text blocks of a content array into one answer string.
 *
 * Reasoning blocks are the child's thinking, not its answer, so they are
 * skipped; everything else that is not plain text is skipped too.
 *
 * @param blocks The child's final output content.
 * @returns The joined, trimmed answer, or `undefined` when no visible text
 *   exists — callers must treat that as a failure, not as empty success.
 */
export function extractText(blocks: readonly ContentBlock[]): string | undefined {
  const texts: string[] = []
  for (const block of blocks) {
    if (block.type === 'text') texts.push(block.text.trim())
  }
  const joined = texts.join('\n\n').trim()
  return joined === '' ? undefined : joined
}
