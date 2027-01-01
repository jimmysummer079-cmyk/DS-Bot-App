import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMarkdown, inlineText } from '../entry/src/main/ets/logic/Markdown.ts';

test('intraword underscores and asterisks are not emphasis', () => {
  assert.equal(inlineText('snake_case_name'), 'snake_case_name');
  assert.equal(inlineText('a*b*c'), 'a*b*c');
  assert.equal(inlineText('_em_ and *em* and **bold**'), 'em and em and bold');
});

test('blocks parse and unsafe links lose their URL', () => {
  const blocks = parseMarkdown('# T\n- x\n> q\n```\n<b>code</b>\n```\n[ok](https://x.dev) [bad](javascript:alert(1))');
  assert.deepEqual(blocks.map((b) => b.kind), ['heading', 'bullet', 'quote', 'code', 'paragraph']);
  assert.equal(blocks[3].text, '<b>code</b>');
  assert.equal(blocks[4].text.includes('javascript:'), false);
  assert.equal(blocks[4].text.includes('https://x.dev'), true);
});

test('multiplication and double-underscore identifiers are not emphasis', () => {
  assert.equal(inlineText('2 * 3 * 4'), '2 * 3 * 4');
  assert.equal(inlineText('x__y__z'), 'x__y__z');
});
