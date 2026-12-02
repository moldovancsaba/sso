import winston from 'winston'
import { Writable } from 'node:stream'
import { redactString, redactLogEntry, redactSecrets } from '../lib/logger.mjs'

const HEX = 'f'.repeat(64)

describe('logger redaction', () => {
  test('redacts 64-hex values', () => {
    expect(redactString(`token ${HEX} end`)).toBe('token [redacted] end')
  })

  test('redacts session cookie pairs', () => {
    expect(redactString('public-session=abc.def; Path=/')).toBe('public-session=[redacted]; Path=/')
    expect(redactString('Cookie: admin-session=eyJ0b2tlbiI6IngifQ==')).toBe('Cookie: admin-session=[redacted]')
  })

  test('redacts nested values without touching the caller object', () => {
    const caller = { a: { b: [`x ${HEX}`], c: 'public-session=zzz' } }
    const info = redactLogEntry({ level: 'info', message: 'm', meta: caller })
    expect(JSON.stringify(info)).not.toContain(HEX)
    expect(JSON.stringify(info)).not.toContain('zzz')
    expect(caller.a.b[0]).toContain(HEX)
  })

  test('leaves a 16-character hash prefix untouched', () => {
    expect(redactString('hash prefix 0123456789abcdef...')).toBe('hash prefix 0123456789abcdef...')
  })

  test('the winston format redacts the message and fields end to end', () => {
    const lines = []
    const sink = new Writable({ write(chunk, _enc, cb) { lines.push(chunk.toString()); cb() } })
    const logger = winston.createLogger({
      format: winston.format.combine(redactSecrets(), winston.format.json()),
      transports: [new winston.transports.Stream({ stream: sink })],
    })
    logger.info(`cookie public-session=${HEX}`, { nested: { token: HEX } })
    expect(lines.join('')).not.toContain(HEX)
    expect(lines.join('')).toContain('[redacted]')
  })
})
