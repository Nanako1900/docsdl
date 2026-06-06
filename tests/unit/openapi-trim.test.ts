import { describe, expect, it } from 'vitest';
import { commonDirSegments, trimOpenApiPage } from '../../src/convert/openapi-trim.js';

const SPEC = {
  openapi: '3.1.0',
  info: { title: 'T', version: '1' },
  servers: [{ url: 'https://api.example.com' }],
  paths: {
    '/tokens': {
      post: {
        operationId: 'create-token',
        responses: { '200': { $ref: '#/components/responses/Ok' } },
      },
    },
    '/others': {
      get: { operationId: 'list-others', responses: {} },
    },
  },
  components: {
    responses: {
      Ok: {
        description: 'ok',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/Token' } } },
      },
    },
    schemas: {
      Token: { type: 'object', properties: { id: { type: 'string' } } },
      Unused: { type: 'string' },
    },
    securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer' } },
  },
};

const pageMarkdown = (spec: unknown): string =>
  `# Create Token\n\n\`\`\`json\n${JSON.stringify(spec, null, 2)}\n\`\`\``;

describe('trimOpenApiPage', () => {
  it('slug 匹配 operationId 时只保留该端点', () => {
    const result = trimOpenApiPage(pageMarkdown(SPEC), 'create-token');
    expect(result).not.toBeNull();
    const reduced = JSON.parse(/```json\n([\s\S]*?)\n```/.exec(result!.markdown)![1]);
    expect(Object.keys(reduced.paths)).toEqual(['/tokens']);
    expect(reduced.paths['/tokens'].post.operationId).toBe('create-token');
    expect(reduced.info).toEqual(SPEC.info);
  });

  it('$ref 递归闭包：带上被引用的 components，丢弃未引用的', () => {
    const result = trimOpenApiPage(pageMarkdown(SPEC), 'create-token');
    const reduced = JSON.parse(/```json\n([\s\S]*?)\n```/.exec(result!.markdown)![1]);
    expect(reduced.components.responses.Ok).toBeDefined();
    expect(reduced.components.schemas.Token).toBeDefined(); // Ok → Token 传递引用
    expect(reduced.components.schemas.Unused).toBeUndefined();
    expect(reduced.components.securitySchemes.bearerAuth).toBeDefined();
  });

  it('返回原始完整 spec 供另存', () => {
    const result = trimOpenApiPage(pageMarkdown(SPEC), 'create-token');
    expect(JSON.parse(result!.fullSpecJson)).toEqual(SPEC);
  });

  it('标题等围栏外内容保留', () => {
    const result = trimOpenApiPage(pageMarkdown(SPEC), 'create-token');
    expect(result!.markdown.startsWith('# Create Token\n')).toBe(true);
  });

  it('slug 无匹配 operationId → null（保持原内容）', () => {
    expect(trimOpenApiPage(pageMarkdown(SPEC), 'no-such-op')).toBeNull();
  });

  it('非 OpenAPI JSON → null', () => {
    expect(trimOpenApiPage('# T\n\n```json\n{"a": 1}\n```', 'a')).toBeNull();
  });

  it('无 JSON 围栏块 → null', () => {
    expect(trimOpenApiPage('# T\n\n普通文档内容', 'create-token')).toBeNull();
  });
});

describe('commonDirSegments', () => {
  it('取多个 URL 的公共目录前缀（不含最后一段）', () => {
    expect(
      commonDirSegments([
        'https://x.com/docs/api-reference/api/cloud-tokens/create-cloud-token',
        'https://x.com/docs/api-reference/api/applications/list-applications',
      ]),
    ).toEqual(['docs', 'api-reference', 'api']);
  });

  it('单个 URL 时取其所在目录', () => {
    expect(commonDirSegments(['https://x.com/docs/api/create'])).toEqual(['docs', 'api']);
  });
});
