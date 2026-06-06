import { describe, expect, it } from 'vitest';
import { fenceBareJsonBlocks } from '../../src/convert/fence-json.js';

describe('fenceBareJsonBlocks', () => {
  it('裸 JSON 对象被 ```json 围栏包裹', () => {
    const md = '# API\n\n{\n  "openapi": "3.2.0",\n  "$ref": "#/components"\n}\n\nafter';
    const out = fenceBareJsonBlocks(md);
    expect(out).toContain('```json\n{\n  "openapi": "3.2.0",');
    expect(out).toContain('}\n```\n\nafter');
  });

  it('字符串值含括号与 $ 符号时配对正确', () => {
    const md = '{\n  "label": "traefik {$x} }{ done",\n  "esc": "quote \\" brace }"\n}';
    const out = fenceBareJsonBlocks(md);
    expect(out.startsWith('```json\n{')).toBe(true);
    expect(out.endsWith('}\n```')).toBe(true);
  });

  it('已在代码围栏内的 JSON 不重复包裹', () => {
    const md = '```json\n{\n  "a": 1\n}\n```';
    expect(fenceBareJsonBlocks(md)).toBe(md);
  });

  it('非法 JSON（普通文本的花括号行）不动', () => {
    const md = '{\nthis is not json\n}';
    expect(fenceBareJsonBlocks(md)).toBe(md);
  });

  it('JSON 数组同样支持', () => {
    const md = '[\n  {"a": 1},\n  {"b": 2}\n]';
    const out = fenceBareJsonBlocks(md);
    expect(out.startsWith('```json\n[')).toBe(true);
  });

  it('多个 JSON 块各自围栏，中间文本保留', () => {
    const md = '{\n"a": 1\n}\n\ntext between\n\n{\n"b": 2\n}';
    const out = fenceBareJsonBlocks(md);
    expect(out.match(/```json/g)).toHaveLength(2);
    expect(out).toContain('text between');
  });
});
