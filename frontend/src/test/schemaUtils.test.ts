import { describe, expect, it } from 'vitest'
import { validateSchemaParams } from '@/components/deploy/schemaUtils'
import type { JsonSchemaObject } from '@/types/api'

describe('validateSchemaParams edge cases', () => {
  it('enforces required fields for undefined, empty string, and falls back to key when title is missing', () => {
    const schema: JsonSchemaObject = {
      type: 'object',
      properties: {
        model: { type: 'string', title: '模型名称' },
        tag: { type: 'string' },
        optional: { type: 'string', title: '可选参数', minLength: 3 },
      },
      required: ['model', 'tag'],
    }

    expect(validateSchemaParams(schema, { model: '', optional: '' })).toEqual({
      model: '模型名称 为必填项',
      tag: 'tag 为必填项',
    })
  })

  it('validates string minLength, maxLength, pattern with hint, pattern without hint, and ignores invalid regex', () => {
    const schema: JsonSchemaObject = {
      type: 'object',
      properties: {
        short: { type: 'string', title: '短文本', minLength: 4 },
        long: { type: 'string', title: '长文本', maxLength: 3 },
        hinted: {
          type: 'string',
          title: '模型文件',
          pattern: '^[a-z]+\\.gguf$',
          'x-pattern-hint': '仅允许小写字母并以 .gguf 结尾',
        },
        plain: { type: 'string', title: '标签', pattern: '^v\\d+$' },
        brokenRegex: { type: 'string', title: '异常正则', pattern: '[unclosed' },
      },
    }

    expect(
      validateSchemaParams(schema, {
        short: 'abc',
        long: 'abcd',
        hinted: 'BAD.bin',
        plain: 'latest',
        brokenRegex: 'anything',
      }),
    ).toEqual({
      short: '短文本 长度不能少于 4 个字符',
      long: '长文本 长度不能超过 3 个字符',
      hinted: '模型文件：仅允许小写字母并以 .gguf 结尾',
      plain: '标签 格式不符合要求',
    })

    expect(
      validateSchemaParams(schema, {
        short: 'abcd',
        long: 'abc',
        hinted: 'qwen.gguf',
        plain: 'v2',
        brokenRegex: 'anything',
      }),
    ).toEqual({})
  })

  it('validates numeric NaN, integer, minimum, maximum, and accepts valid zero or float values', () => {
    const schema: JsonSchemaObject = {
      type: 'object',
      properties: {
        notNum: { type: 'number', title: '学习率' },
        port: { type: 'integer', title: '端口', minimum: 1024, maximum: 65535 },
        ratio: { type: 'number', title: '比例', minimum: 0, maximum: 1 },
      },
      required: ['ratio'],
    }

    expect(
      validateSchemaParams(schema, {
        notNum: 'abc',
        port: 8188.5,
        ratio: -0.1,
      }),
    ).toEqual({
      notNum: '学习率 必须是数字',
      port: '端口 必须是整数',
      ratio: '比例 不能小于 0',
    })

    expect(
      validateSchemaParams(schema, {
        notNum: 0.001,
        port: 80,
        ratio: 1.5,
      }),
    ).toEqual({
      port: '端口 不能小于 1024',
      ratio: '比例 不能大于 1',
    })

    expect(
      validateSchemaParams(schema, {
        notNum: 0.001,
        port: 70000,
        ratio: 0,
      }),
    ).toEqual({
      port: '端口 不能大于 65535',
    })

    expect(
      validateSchemaParams(schema, {
        notNum: 0.5,
        port: 8188,
        ratio: 0,
      }),
    ).toEqual({})
  })

  it('validates enum membership and preserves enum error precedence when combined with string/numeric constraints', () => {
    const schema: JsonSchemaObject = {
      type: 'object',
      properties: {
        precision: {
          type: 'string',
          title: '精度',
          minLength: 4,
          enum: ['auto', 'fp16', 'bf16'],
        },
      },
    }

    expect(validateSchemaParams(schema, { precision: 'x' })).toEqual({
      precision: '精度 必须是允许的选项之一',
    })
    expect(validateSchemaParams(schema, { precision: 'fp16' })).toEqual({})
  })
})
